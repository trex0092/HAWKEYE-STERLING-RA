/* Unit tests for adverse-media screening pure logic (no network).
   Usage: node test/adverse-media.test.mjs */
import { adverseMediaUrl, adverseMediaUrlAr, gdeltUrl, parseRss, parseGdelt, scoreAdverseMedia, ADVERSE_TERMS, ADVERSE_TERMS_AR,
  LANG_TERMS, ALL_TERMS, LOCALES, adverseMediaUrlFor, activeLocales, dedupItems, mapPool,
  canonicalLink, sourceTierFor, resolveLocaleBudget, budgetedLocales, rotationCycleDays, CORE_LOCALE_IDS,
  bingNewsUrl, yahooNewsUrl, GDELT_REQUIRED, YAHOO_REQUIRED, YAHOO_MIN_INTERVAL_MS, noteGnewsResult, gnewsBreakerOpen, resetGnewsBreaker, googleNewsRateState, GNEWS_PACING_CAP_MS,
  RequestStartGate, GNEWS_MIN_INTERVAL_MS, GDELT_MIN_INTERVAL_MS, BING_MIN_INTERVAL_MS, ADVERSE_BACKBONE_MAX_ATTEMPTS, resetAdverseMediaRateGates,
  GDELT_RISK_TERMS, GDELT_EXTRA_TERMS, gdeltTerms, gdeltQueryString, GDELT_QUERY_MAX,
  gdeltFailureClass, gdeltCanFallbackToBase, gdeltResponseObservations,
  gdeltBreakerState, GDELT_BREAKER_AFTER, gdeltBreakerRecordFailure, gdeltBreakerRecordSuccess, resetGdeltBreaker,
  checkAdverseMedia } from '../scripts/adverse-media.mjs';
import { readFileSync } from 'node:fs';

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}
check('run-global adverse-media feed gates have safe non-zero production defaults',
  GNEWS_MIN_INTERVAL_MS >= 250 && GDELT_MIN_INTERVAL_MS >= 1000 && BING_MIN_INTERVAL_MS >= 750
  && ADVERSE_BACKBONE_MAX_ATTEMPTS >= 3);

{
  const gate = new RequestStartGate(20);
  const starts = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    await gate.wait();
    starts.push(Date.now());
  }));
  const deltas = starts.slice(1).map((t, i) => t - starts[i]);
  check('RequestStartGate serialises concurrent callers and spaces request starts globally',
    starts.length === 4 && deltas.every(d => d >= 15));
}

check('adverseMediaUrl targets Google News RSS with quoted name + risk terms',
  adverseMediaUrl('Acme Co').startsWith('https://news.google.com/rss/search?q=') &&
  decodeURIComponent(adverseMediaUrl('Acme Co')).includes('"Acme Co"') &&
  decodeURIComponent(adverseMediaUrl('Acme Co')).includes('money laundering'));

const rss = '<rss><channel>' +
  '<item><title>Acme Co director charged with money laundering</title><link>http://x/1</link><source url="http://news">Reuters</source><pubDate>Mon, 01 Jun 2026</pubDate></item>' +
  '<item><title><![CDATA[Unrelated Acme bakery wins award]]></title><link>http://x/2</link></item>' +
  '</channel></rss>';
const items = parseRss(rss);
check('parseRss extracts items incl. CDATA titles', items.length === 2 && items[0].source === 'Reuters' && items[1].title === 'Unrelated Acme bakery wins award');
/* Same coverage decision as parseGdelt: a locale that could not be asked must
   not score as a locale that answered clean. Google News serves HTTP 200 with a
   consent/interstitial page when it throttles a runner IP — no <item> tags, and
   the old parser read that as "no adverse media about this subject". */
check('parseRss: a consent/interstitial page is "could not ask" (null), not a clean locale',
  parseRss('<!DOCTYPE html><html><body>Before you continue to Google</body></html>') === null
  && parseRss('') === null && parseRss(null) === null);
check('parseRss rejects partial RSS documents even if they contain feed-looking tags',
  parseRss('<rss><channel><title>partial') === null
  && parseRss('<rss><channel></rss>') === null
  && parseRss('<feed><title>unsupported Atom</title></feed>') === null);
check('parseRss rejects a truncated article rather than claiming an empty feed',
  parseRss('<rss><channel><item><title>Incomplete') === null
  && parseRss('<rss><channel><item><title>Unclosed</title></channel></rss>') === null);
check('parseRss rejects malformed item titles instead of certifying a clean search',
  parseRss('<rss><channel><item><link>https://example.org/one</link></item></channel></rss>') === null);
check('parseRss accepts a complete standard item with attributes',
  parseRss('<rss><channel><item id="one"><title>Valid coverage</title></item></channel></rss>')?.[0]?.title === 'Valid coverage');
check('parseRss: a real feed with no matching stories still means zero results',
  Array.isArray(parseRss('<rss><channel><title>q</title></channel></rss>'))
  && parseRss('<rss><channel><title>q</title></channel></rss>').length === 0);

const score = scoreAdverseMedia('Acme Co', items);
check('scoreAdverseMedia flags a name+risk-term headline as a strong hit',
  score.hit === true && score.band === 'high' && score.terms.includes('money laundering') && score.count === 1);

const noTerm = scoreAdverseMedia('Acme Co', [{ title: 'Acme Co opens new office', link: '' }]);
check('scoreAdverseMedia does not flag a clean headline', noTerm.hit === false);

const noName = scoreAdverseMedia('Zzz Holdings', items);
check('scoreAdverseMedia requires the customer name in the headline', noName.hit === false);

const weak = scoreAdverseMedia('Acme Co', [{ title: 'Acme Co accused of corruption', link: '' }]);
check('scoreAdverseMedia uses medium band for a non-strong risk term', weak.hit === true && weak.band === 'medium');

check('ADVERSE_TERMS covers core AML predicates', ADVERSE_TERMS.includes('sanctions') && ADVERSE_TERMS.includes('terrorism'));

/* Corporate boilerplate must not be required in the headline: a UAE-shaped legal
   name still matches a headline that carries only its distinctive tokens. */
const corpHit = scoreAdverseMedia('Al Haramain General Trading LLC',
  [{ title: 'Al Haramain investigated for money laundering', link: '' }]);
check('scoreAdverseMedia matches despite dropped "General Trading LLC" boilerplate',
  corpHit.hit === true && corpHit.terms.includes('money laundering'));
/* A pure surname must still require a risk term (no over-broad match). */
const corpClean = scoreAdverseMedia('Al Haramain General Trading LLC',
  [{ title: 'Al Haramain opens a new showroom', link: '' }]);
check('boilerplate-stripped name still needs a risk term', corpClean.hit === false);

/* ── GDELT (second English/global source) ──────────────────────────────────── */
check('gdeltUrl targets the GDELT DOC 2.0 artlist JSON API with the quoted name',
  gdeltUrl('Acme Co').startsWith('https://api.gdeltproject.org/api/v2/doc/doc?query=') &&
  decodeURIComponent(gdeltUrl('Acme Co')).includes('"Acme Co"') &&
  gdeltUrl('Acme Co').includes('format=json') && gdeltUrl('Acme Co').includes('mode=artlist'));

/* GDELT DOC parser treats an unquoted dash as an illegal keyword
   character. The production extra-terms set contains "dual-use": previously
   every widened request that included it could be rejected at HTTP 200.
   Quoting it preserves the exact term and the complete AML query. */
check('GDELT: hyphenated and multiword risk terms are quoted without dropping recall',
  gdeltQueryString('Acme Co', ['fraud', 'dual-use', 'money laundering']) ===
    '"Acme Co" (fraud OR "dual-use" OR "money laundering")');
check('GDELT: embedded name quotes and parentheses cannot break query grammar',
  gdeltQueryString('  Acme ("Trading") Holdings  ', ['sanctions']) ===
    '"Acme Trading Holdings" (sanctions)');
check('GDELT: widened production query quotes the dual-use typology when included',
  gdeltQueryString('Acme Co', gdeltTerms('Acme Co')).includes('"dual-use"'));
check('GDELT: smart quotes and newlines in an entity name cannot inject syntax',
  gdeltQueryString('A “Sample”\n(Business)', ['fraud']) ===
    '"A Sample Business" (fraud)');

const gd = parseGdelt(JSON.stringify({ articles: [
  { title: 'Acme Co probed in money laundering case', url: 'http://g/1', domain: 'apnews.com', seendate: '20260601T000000Z' },
  { title: '', url: 'http://g/2' },
] }));
check('parseGdelt extracts articles (title/link/source/date), dropping empty titles',
  gd.length === 1 && gd[0].source === 'apnews.com' && gd[0].link === 'http://g/1');
/* NULL vs [] is a coverage decision, not a parsing detail. checkAdverseMedia
   reads `gd !== null` to decide whether the worldwide backbone answered at all;
   an unparseable body returned as [] scored as "GDELT swept the global index
   and found nothing" — a false clear. GDELT replies HTTP 200 with plain text
   when it rejects a query and with an HTML page when it is overloaded, so this
   is the ordinary failure mode, not an exotic one. */
check('parseGdelt: malformed JSON is "could not ask" (null), NEVER a clean sweep',
  parseGdelt('{not json') === null);
check('parseGdelt: an HTML error page or plain-text complaint is null, not zero results',
  parseGdelt('<html><body>Service Unavailable</body></html>') === null
  && parseGdelt('Your query was rejected.') === null);
check('parseGdelt: valid JSON with no articles array is an error envelope, not zero results',
  parseGdelt('{"status":"error"}') === null && parseGdelt('[]') === null);
check('parseGdelt: GDELT\'s real zero-result shapes still mean zero results',
  Array.isArray(parseGdelt('{"articles":[]}')) && parseGdelt('{"articles":[]}').length === 0
  && Array.isArray(parseGdelt('')) && Array.isArray(parseGdelt('   \n')));

check('GDELT: only an explicit rejected query permits a shorter retry',
  [400, 413, 414, 422].every(s => gdeltCanFallbackToBase(s))
  && [0, 200, 403, 429, 500, 502, 503, 504].every(s => !gdeltCanFallbackToBase(s))
  && gdeltCanFallbackToBase(200, 'query-rejection')
  && !gdeltCanFallbackToBase(200, 'throttle')
  && !gdeltCanFallbackToBase(200, 'malformed'));
check('GDELT: HTTP 200 throttle messages are not mistaken for an invalid long query',
  gdeltFailureClass(200, 'Please limit requests to one every 5 seconds') === 'throttle'
  && gdeltFailureClass(200, 'Too many requests, retry after 30s') === 'throttle'
  && gdeltFailureClass(200, 'Service temporarily unavailable') === 'malformed'
  && gdeltFailureClass(200, 'Error: query syntax is invalid') === 'query-rejection'
  && gdeltFailureClass(200, '{"error":"unknown"}') === 'malformed');
check('GDELT: real DOC API grammar rejection texts trigger only syntax fallback',
  ['One or more of your parenthetical clauses had an error in it.',
    'One or more of your keywords contained an illegal character. To use a dash in a word, place it in quotes like "f-16".',
    "Queries containing OR'd terms must be surrounded by ()",
    'Your query was too short or too long.']
    .every(body => gdeltFailureClass(200, body) === 'query-rejection')
  && gdeltFailureClass(200, 'Please limit requests to one every 5 seconds') === 'throttle'
  && gdeltFailureClass(200, 'Service temporarily unavailable') === 'malformed');

check('GDELT: genuine provider errors stay distinct from query syntax errors',
  gdeltFailureClass(0) === 'transport'
  && gdeltFailureClass(429) === 'throttle'
  && gdeltFailureClass(503) === 'provider'
  && gdeltFailureClass(400) === 'query-rejection');

const gdScore = scoreAdverseMedia('Acme Co', gd);
check('GDELT items score through the same scorer', gdScore.hit === true && gdScore.terms.includes('money laundering'));

/* ── Arabic-language adverse media (Unicode-aware matching) ─────────────────── */
check('adverseMediaUrlAr targets Arabic Google News (hl=ar, AE locale) with Arabic terms',
  adverseMediaUrlAr('شركة المثال').includes('hl=ar') && adverseMediaUrlAr('شركة المثال').includes('ceid=AE:ar') &&
  decodeURIComponent(adverseMediaUrlAr('شركة المثال')).includes('عقوبات'));

const arItems = [{ title: 'شركة المثال متورطة في غسل الأموال', link: 'http://a/1' }];
const arScore = scoreAdverseMedia('شركة المثال', arItems, ADVERSE_TERMS_AR);
check('Arabic name matches an Arabic headline with an Arabic risk term (strong)',
  arScore.hit === true && arScore.band === 'high' && arScore.terms.includes('غسل الأموال'));

const latinVsArabic = scoreAdverseMedia('Acme Co', arItems, [...ADVERSE_TERMS, ...ADVERSE_TERMS_AR]);
check('a Latin-only name does NOT falsely match an unrelated Arabic headline', latinVsArabic.hit === false);

const arDiacritics = scoreAdverseMedia('محمد', [{ title: 'مُحَمَّد قيد التحقيق بتهمة الفساد', link: '' }], ADVERSE_TERMS_AR);
check('Arabic matching is harakat-insensitive (diacritics stripped)', arDiacritics.hit === true);

check('ADVERSE_TERMS_AR covers core Arabic AML predicates',
  ADVERSE_TERMS_AR.includes('عقوبات') && ADVERSE_TERMS_AR.includes('غسل الأموال'));

/* Short multi-token names (every token <3 chars, e.g. East-Asian names) must
   still be matchable — previously the ≥3-char token filter emptied the set and
   the subject was silently never flagged. */
const shortName = scoreAdverseMedia('Xi Bo', [{ title: 'Xi Bo arrested for terrorism financing', link: '' }]);
check('short multi-token name (e.g. "Xi Bo") is still matched (no silent false-negative)', shortName.hit === true);

/* ── Global coverage: worldwide locale matrix + multilingual terms ──────────── */
check('LOCALES spans many countries incl. the en-US primary and non-English press',
  LOCALES.length >= 25 && LOCALES.some(l => l.id === 'en-US') &&
  LOCALES.some(l => l.lang === 'zh') && LOCALES.some(l => l.lang === 'ru') && LOCALES.some(l => l.lang === 'es'));

check('LANG_TERMS covers the major world languages with native AML terms',
  ['en', 'ar', 'es', 'fr', 'de', 'pt', 'ru', 'zh', 'ja', 'tr', 'hi'].every(k => Array.isArray(LANG_TERMS[k]) && LANG_TERMS[k].length) &&
  LANG_TERMS.es.includes('lavado de dinero') && LANG_TERMS.zh.includes('洗钱') && LANG_TERMS.ru.includes('отмывание денег'));

check('ALL_TERMS is the de-duplicated union across every language',
  ALL_TERMS.includes('money laundering') && ALL_TERMS.includes('غسل الأموال') && ALL_TERMS.includes('洗钱') &&
  ALL_TERMS.length === new Set(ALL_TERMS).size);

check('adverseMediaUrlFor pins a locale and uses that language\'s terms',
  (() => {
    const es = LOCALES.find(l => l.id === 'es-MX');
    const u = adverseMediaUrlFor('Acme SA', es);
    return u.startsWith('https://news.google.com/rss/search?q=') && u.includes('ceid=MX:es-419') &&
      u.includes('gl=MX') && decodeURIComponent(u).includes('lavado de dinero');
  })());

check('a Chinese headline flags via the multilingual union (洗钱 = strong/high)',
  (() => {
    const r = scoreAdverseMedia('中国铝业', [{ title: '中国铝业 涉嫌 洗钱', link: 'http://z/1' }], ALL_TERMS);
    return r.hit === true && r.band === 'high' && r.terms.includes('洗钱');
  })());

check('a Spanish headline flags via the union (lavado de dinero = strong/high)',
  (() => {
    const r = scoreAdverseMedia('Grupo Ejemplo', [{ title: 'Grupo Ejemplo investigado por lavado de dinero', link: 'http://s/1' }], ALL_TERMS);
    return r.hit === true && r.band === 'high' && r.terms.includes('lavado de dinero');
  })());

check('a Russian headline flags via the union (санкции)',
  scoreAdverseMedia('Пример', [{ title: 'Пример попал под санкции', link: 'http://r/1' }], ALL_TERMS).hit === true);

check('activeLocales honours the ADVERSE_MEDIA_LOCALES env override',
  (() => {
    process.env.ADVERSE_MEDIA_LOCALES = 'en-US,ar-AE,zh-CN';
    const sel = activeLocales();
    delete process.env.ADVERSE_MEDIA_LOCALES;
    return sel.length === 3 && sel.every(l => ['en-US', 'ar-AE', 'zh-CN'].includes(l.id)) && activeLocales().length === LOCALES.length;
  })());

/* ── Per-run locale budget + rotation (screen.py parity) ──
   The unbudgeted full-matrix sweep is the measured way to LOSE coverage (the
   Python workflow records 14 locales tripping Google's per-IP limiter → 805/838
   subjects with zero adverse coverage), so the default must be a small budget. */
check('resolveLocaleBudget defaults to 8 on unset/junk and clamps to [1, total]',
  resolveLocaleBudget(undefined, 70) === 8 && resolveLocaleBudget('soon', 70) === 8 &&
  resolveLocaleBudget('0', 70) === 1 && resolveLocaleBudget('999', 70) === 70 && resolveLocaleBudget('12', 70) === 12);
check('resolveLocaleBudget honours all/full/max/* as the whole matrix',
  ['all', 'full', 'max', '*'].every(s => resolveLocaleBudget(s, 70) === 70));
check('budgetedLocales sweeps exactly the budget with every core edition pinned',
  (() => {
    const day = new Date('2026-08-05T00:00:00Z');
    const set = budgetedLocales(day, 8);
    const ids = set.map(l => l.id);
    return set.length === 8 && CORE_LOCALE_IDS.every(c => ids.includes(c));
  })());
check('budgetedLocales is deterministic within a day and rotates across days',
  (() => {
    const a1 = budgetedLocales(new Date('2026-08-05T01:00:00Z'), 8).map(l => l.id).join(',');
    const a2 = budgetedLocales(new Date('2026-08-05T23:00:00Z'), 8).map(l => l.id).join(',');
    const b = budgetedLocales(new Date('2026-08-06T01:00:00Z'), 8).map(l => l.id).join(',');
    return a1 === a2 && a1 !== b;
  })());
check('budget rotation reaches EVERY edition within the stated cycle',
  (() => {
    const days = rotationCycleDays(8);
    const seen = new Set();
    for (let d = 0; d < days; d++) {
      for (const l of budgetedLocales(new Date(Date.UTC(2026, 7, 1 + d)), 8)) seen.add(l.id);
    }
    return days > 0 && seen.size === LOCALES.length;
  })());
check('a budget at/below the core count never rotates (cycle 0 = disclosed as never)',
  rotationCycleDays(5) === 0 && budgetedLocales(new Date('2026-08-05T00:00:00Z'), 5).length === 5);
check('an explicit ADVERSE_MEDIA_LOCALES id-list is respected by activeLocales while the budget path stays capped',
  (() => {
    process.env.ADVERSE_MEDIA_LOCALES = 'en-US,zh-CN';
    const explicit = activeLocales().length;
    delete process.env.ADVERSE_MEDIA_LOCALES;
    process.env.ADVERSE_LOCALES = '6';
    const budgeted = budgetedLocales(new Date('2026-08-05T00:00:00Z')).length;
    delete process.env.ADVERSE_LOCALES;
    return explicit === 2 && budgeted === 6;
  })());

check('dedupItems collapses the same story surfaced across editions (by link)',
  dedupItems([{ title: 'A', link: 'http://x/1' }, { title: 'A (mirror)', link: 'http://x/1' }, { title: 'B', link: 'http://x/2' }]).length === 2);

check('mapPool preserves order and runs every item under a concurrency bound',
  (await mapPool([1, 2, 3, 4, 5], 2, async n => n * 2)).join(',') === '2,4,6,8,10');

check('gdeltUrl broadened default terms still target the global artlist JSON',
  gdeltUrl('Acme Co').includes('maxrecords=250') && decodeURIComponent(gdeltUrl('Acme Co')).includes('terrorist financing'));

/* ── GDELT term-set alignment (JS backbone widened to the Python comprehensive
   set) + worldwide language expansion (2026-08-05, adversarially-verified) ── */
check('GDELT query carries the full predicate-offence cluster incl. proliferation financing',
  ['proliferation financing', 'organized crime', 'cartel', 'narcotics', 'smuggling', 'asset freeze', 'convicted', 'arrested']
    .every(t => GDELT_RISK_TERMS.includes(t))
  && GDELT_RISK_TERMS.length >= 26);
check('gdeltUrl query includes the widened terms (GDELT translates → reaches every language)',
  ['proliferation financing', 'organized crime', 'narcotics', 'asset freeze']
    .every(t => decodeURIComponent(gdeltUrl('Acme Co')).includes(t)));
check('gdeltUrl fetches at the GDELT API max (250) by default, env-tunable and clamped', (() => {
  const prev = process.env.ADVERSE_MEDIA_MAXRECORDS;
  process.env.ADVERSE_MEDIA_MAXRECORDS = '9999';
  const clamped = gdeltUrl('X').includes('maxrecords=250');
  process.env.ADVERSE_MEDIA_MAXRECORDS = '40';
  const tuned = gdeltUrl('X').includes('maxrecords=40');
  process.env.ADVERSE_MEDIA_MAXRECORDS = '';
  const dflt = gdeltUrl('X').includes('maxrecords=250');
  if (prev == null) delete process.env.ADVERSE_MEDIA_MAXRECORDS; else process.env.ADVERSE_MEDIA_MAXRECORDS = prev;
  return clamped && tuned && dflt;
})());
check('LANG_TERMS gains the high-risk-region languages with native-script terms', (() => {
  const added = ['az', 'kk', 'uz', 'ka', 'hy', 'ne', 'si', 'pa', 'mr', 'my', 'km', 'ha', 'so', 'am', 'af', 'sq', 'hr', 'sl', 'lt', 'lv', 'et', 'mk'];
  return added.every(k => Array.isArray(LANG_TERMS[k]) && LANG_TERMS[k].length >= 8)
    && LANG_TERMS.kk.includes('ақшаны жылыстату') && LANG_TERMS.ka.includes('ფულის გათეთრება')
    && LANG_TERMS.hy.includes('փողերի լվացում') && LANG_TERMS.sq.includes('pastrim parash');
})());
check('LOCALES keeps lt-LT and drops the 2026-09-26-audited fallbacks, still deduped by id',
  ['lt-LT'].every(id => LOCALES.some(l => l.id === id))
  && ['az-AZ', 'kk-KZ', 'ka-GE', 'hy-AM', 'my-MM', 'sq-AL', 'fa-IR', 'ur-PK', 'tl-PH', 'da-DK',
      'sw-KE', 'sw-TZ', 'ne-NP', 'si-LK', 'km-KH', 'af-ZA', 'hr-HR']
    .every(id => !LOCALES.some(l => l.id === id))
  && LOCALES.length === new Set(LOCALES.map(l => l.id)).size);
check('a native-language adverse headline scores a hit in a newly-added language (Kazakh)',
  scoreAdverseMedia('Нурлан Бектас', [{ title: 'Нурлан Бектас ақшаны жылыстату ісі бойынша қамауға алынды', link: 'http://k/1' }], ALL_TERMS).hit === true);
check('a strong native predicate (Georgian money laundering) escalates to high band',
  scoreAdverseMedia('გიორგი', [{ title: 'გიორგი ფულის გათეთრება ბრალდებით დააკავეს', link: 'http://g/1' }], ALL_TERMS).band === 'high');
check('a terms-only language with no Google News edition still scores via GDELT titles (Somali)',
  scoreAdverseMedia('Cabdi Xasan', [{ title: 'Cabdi Xasan oo lagu xiray dhaqidda lacagta', link: 'http://so/1' }], ALL_TERMS).hit === true);
check('2026-10-08 audit: fr-CH, te-IN, ml-IN and gu-IN editions are in the matrix with their own term lists',
  ['fr-CH', 'te-IN', 'ml-IN', 'gu-IN'].every(id => LOCALES.some(l => l.id === id))
  && ['te', 'ml', 'gu'].every(k => Array.isArray(LANG_TERMS[k]) && LANG_TERMS[k].length >= 4)
  && LOCALES.filter(l => ['te', 'ml', 'gu'].includes(l.lang)).every(l => LANG_TERMS[l.lang]));
check('2026-10-08 audit: rejected fallbacks (served another country\'s edition) stay out of the matrix',
  ['kn-IN', 'es-CU', 'ru-BY', 'ru-KZ', 'fr-LU', 'de-LU', 'el-CY', 'ar-SY', 'ar-YE', 'pt-MZ',
    'es-HN', 'es-SV', 'es-NI', 'es-PR', 'en-JM', 'en-TT', 'en-ZM', 'en-RW', 'en-MW', 'en-BN',
    'en-FJ', 'en-PG', 'pt-CV']
    .every(id => !LOCALES.some(l => l.id === id)));
check('a native money-laundering headline escalates to high band in Telugu, Malayalam and Gujarati', [
  ['రమేష్ రెడ్డి', 'రమేష్ రెడ్డి మనీ లాండరింగ్ కేసులో అరెస్ట్'],
  ['സുരേഷ് കുമാർ', 'സുരേഷ് കുമാർ കള്ളപ്പണം വെളുപ്പിക്കൽ കേസിൽ അറസ്റ്റ്'],
  ['રમેશ પટેલ', 'રમેશ પટેલ મની લોન્ડરિંગ કેસમાં ધરપકડ'],
].every(([name, title]) => scoreAdverseMedia(name, [{ title, link: 'http://in/1' }], ALL_TERMS).band === 'high'));
check('the Python daily screen sweeps exactly the audited JS editions (screen.py GNEWS_LOCALES, both directions)', (() => {
  const src = readFileSync(new URL('../screen.py', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('GNEWS_LOCALES = ['), src.indexOf('\n]', src.indexOf('GNEWS_LOCALES = [')));
  const py = new Set([...block.matchAll(/^\s*\("[^"]+",\s*"[A-Z]+",\s*"([^"]+)"/gm)].map(m => m[1]));
  const js = new Set(LOCALES.map(l => l.ceid));
  // A Python-only edition is one the JS audits removed or never confirmed:
  // it would claim a market whose feed is really another edition's.
  return py.size >= 80 && [...js].every(c => py.has(c)) && [...py].every(c => js.has(c));
})());
check('REGRESSION: a native-script Indic name is not shredded by normalisation (Hindi name, Hindi headline)',
  scoreAdverseMedia('राम कुमार', [{ title: 'राम कुमार मनी लॉन्ड्रिंग मामले में गिरफ्तार', link: 'http://in/2' }], ALL_TERMS).hit === true
  && scoreAdverseMedia('राम कुमार', [{ title: 'श्याम वर्मा मनी लॉन्ड्रिंग मामले में गिरफ्तार', link: 'http://in/3' }], ALL_TERMS).hit === false);

/* ── Bing News — the THIRD global backbone (independent rate-limit pool) ── */
check('bingNewsUrl targets the Bing News RSS endpoint with quoted name + risk terms',
  bingNewsUrl('Acme Co').startsWith('https://www.bing.com/news/search?q=')
  && bingNewsUrl('Acme Co').includes('format=rss')
  && decodeURIComponent(bingNewsUrl('Acme Co')).includes('"Acme Co"')
  && decodeURIComponent(bingNewsUrl('Acme Co')).includes('money laundering'));

/* ── Google News run-level breaker — refusals stop the hammering, loudly ── */
check('breaker: refusal shapes accumulate and open at the threshold; success resets', (() => {
  resetGnewsBreaker();
  for (let i = 0; i < 24; i++) noteGnewsResult(false, 429);
  const notOpenYet = !gnewsBreakerOpen();
  noteGnewsResult(true, 200);                      // success resets the streak
  for (let i = 0; i < 24; i++) noteGnewsResult(false, 429);
  const stillClosed = !gnewsBreakerOpen();
  noteGnewsResult(false, 0);                       // network failure counts
  const nowOpen = gnewsBreakerOpen();
  resetGnewsBreaker();
  return notOpenYet && stillClosed && nowOpen && !gnewsBreakerOpen();
})());
check('breaker: a non-refusal failure (e.g. HTTP 500 parse path) never opens it', (() => {
  resetGnewsBreaker();
  for (let i = 0; i < 60; i++) noteGnewsResult(false, 500);
  const closed = !gnewsBreakerOpen();
  resetGnewsBreaker();
  return closed;
})());

/* Adaptive refusal recovery must slow requests after evidence of refusal,
   and only validated RSS can earn the rate back. All tests are offline. */
{
  resetGnewsBreaker();
  const base = googleNewsRateState();
  noteGnewsResult(false, 429);
  const refused = googleNewsRateState();
  check('Google News HTTP 429 increases shared pacing and records rate-limited failures',
    refused.rateLimited === 1 && refused.paceMs > base.paceMs
    && refused.paceMs <= GNEWS_PACING_CAP_MS);
  noteGnewsResult(false, 403);
  const forbidden = googleNewsRateState();
  check('HTTP 403 extends polite provider backoff rather than claiming coverage',
    forbidden.forbidden === 1 && forbidden.paceMs >= refused.paceMs);
  noteGnewsResult(true, 200);
  const recovered = googleNewsRateState();
  check('only validated feed responses decay pacing toward its safe base',
    recovered.ok === 1 && recovered.paceMs < forbidden.paceMs
    && recovered.paceMs >= GNEWS_MIN_INTERVAL_MS);
  noteGnewsResult(false, 200);
  const badFeed = googleNewsRateState();
  check('HTTP 200 without valid RSS is recorded as invalid coverage and slows pacing',
    badFeed.invalidFeed === 1 && badFeed.paceMs > recovered.paceMs);
  noteGnewsResult(false, 500);
  check('HTTP 500 does not masquerade as a Google rate-limit signal',
    googleNewsRateState().paceMs === badFeed.paceMs);
  resetGnewsBreaker();
  const reset = googleNewsRateState();
  check('test/run reset restores initial Google News pacing and clears aggregate errors',
    reset.paceMs === GNEWS_MIN_INTERVAL_MS && reset.ok === 0
    && reset.rateLimited === 0 && reset.invalidFeed === 0);
}
/* ── Phase-4 hardening: description scanning, tiers, canonical dedup ──────── */
const descRss = '<rss><channel><item><title>Acme Corp restructures Gulf operations</title>'
  + '<link>https://www.ft.com/content/acme-restructure?utm_source=rss</link>'
  + '<source>FT</source><pubDate>Mon, 20 Jul 2026 08:00:00 GMT</pubDate>'
  + '<description>&lt;p&gt;The shake-up follows a &lt;b&gt;money laundering&lt;/b&gt; probe into two units.&lt;/p&gt;</description>'
  + '</item></channel></rss>';
const descItems = parseRss(descRss);
check('parseRss captures and tag-strips the item description',
  descItems.length === 1 && descItems[0].description.includes('money laundering')
  && !descItems[0].description.includes('<'));
check('scoreAdverseMedia flags on a description-only risk term (was headline-blind)',
  scoreAdverseMedia('Acme Corp', descItems, ALL_TERMS).hit === true
  && scoreAdverseMedia('Acme Corp', [{ title: descItems[0].title }], ALL_TERMS).hit === false);
check('weak-only generic terms flag at tier weak / 75 / medium (for the record, not escalation)',
  (() => {
    const r = scoreAdverseMedia('Atlas Group', [{ title: 'Atlas Group faces lawsuit over lease' }], ALL_TERMS);
    return r.hit === true && r.tier === 'weak' && r.score === 75 && r.band === 'medium';
  })());
check('a strong term keeps 90/high/tier strong; a normal crime term 80/medium/normal',
  scoreAdverseMedia('Acme', [{ title: 'Acme money laundering probe' }], ALL_TERMS).tier === 'strong'
  && scoreAdverseMedia('Acme', [{ title: 'Acme fraud charges filed' }], ALL_TERMS).tier === 'normal');
check('stem terms close the exact-word gaps (sanctioned / laundered / kickback / guilty)',
  scoreAdverseMedia('Gulf Falcon', [{ title: 'Gulf Falcon sanctioned by OFAC' }], ALL_TERMS).hit
  && scoreAdverseMedia('Waleed Nasser', [{ title: 'Waleed Nasser laundered proceeds, court told' }], ALL_TERMS).hit
  && scoreAdverseMedia('Ibrahim Yildiz', [{ title: 'Ibrahim Yildiz kickback investigation widens' }], ALL_TERMS).hit
  && scoreAdverseMedia('Rashid Al Marri', [{ title: 'Rashid Al Marri guilty of insider trading' }], ALL_TERMS).hit);
check('canonicalLink strips tracking params, fragments, www and trailing slashes',
  canonicalLink('https://www.apnews.com/article/x?utm_source=rss&ncid=tw#frag') === 'apnews.com/article/x'
  && canonicalLink('https://apnews.com/article/x/') === 'apnews.com/article/x'
  && canonicalLink('not a url') === '');
check('dedupItems collapses the same article under rotating tracking params (was 3 items)',
  dedupItems([
    { title: 'A', link: 'https://apnews.com/article/x?utm_source=rss' },
    { title: 'A2', link: 'https://www.apnews.com/article/x?ncid=tw' },
    { title: 'A3', link: 'https://apnews.com/article/x?ref=daily' },
  ]).length === 1);
check('sourceTierFor ranks known wires tier 1, regionals tier 2, unknowns tier 3',
  sourceTierFor({ link: 'https://www.reuters.com/world/x' }) === 1
  && sourceTierFor({ link: 'https://www.cnn.com/x' }) === 2
  && sourceTierFor({ link: 'https://blog.example.xyz/p' }) === 3
  && sourceTierFor({ source: 'Reuters' }) === 1);


/* Cross-engine parity: screen.py's ADVERSE_KEYWORDS are the flagging contract —
   both engines screen the same customers daily, and sanctions-screen.mjs only
   pushes an adverse-media list entry / escalates the band on am.hit, so a term
   only Python knows is a SILENT JS miss, not a loud one. Weak-tier generics must
   stay weak (screen.py KEYWORD_TIER_WEAK) and a clean headline must still clear. */
check('scoring covers the screen.py keyword classes the JS term set used to miss', (() => {
  const s = t => scoreAdverseMedia('Al Noor Gold Trading', [{ title: 'Al Noor Gold Trading ' + t }], ALL_TERMS);
  const pyOnly = [
    'tied to cartel gold shipments', 'linked to a proliferation financing network',
    'debarred by the World Bank over sourcing', 'boss jailed after theft and blackmail charges',
    'linked to a mafia network in Dubai', 'hit by ransomware, darknet leak follows',
    'accused of modern slavery and forced labour', 'refinery sourced conflict minerals',
    'flagged in a dual-use export control probe', 'named in an arms embargo breach probe'
  ];
  return pyOnly.every(t => { const r = s(t); return r.hit === true && r.tier !== 'weak'; })
    && s('publishes a human rights policy update').tier === 'weak'
    && s('opens a new showroom in Deira').hit === false;
})());
check('parity terms widen SCORING only — the Google News query URL stays short (a rejected query returns zero items)',
  adverseMediaUrl('Al Noor Gold Trading').length < 2000);

/* ── GDELT retrieval breadth ─────────────────────────────────────────────────
   PY_PARITY_TERMS were added SCORING-only and kept out of the Google News query
   for a good reason: that query is already ~1.5KB per locale and one Google
   rejects returns zero items. The reasoning does not transfer to GDELT — a
   separate engine, one request per subject — which was still asking for only 26
   terms. So an article about a subject's ransomware indictment or
   modern-slavery prosecution scored perfectly IF something else surfaced it.
   Nothing asked. These check the expansion is real and cannot backfire. */
{
  const name = 'Mohammed Abdullah Al-Rashid';
  const wide = gdeltTerms(name);
  check('gdelt: the query now asks for the typologies the scorer already knew',
    wide.length > GDELT_RISK_TERMS.length + 30
    && ['ransomware', 'kleptocracy', 'modern slavery', 'human trafficking', 'chemical weapons']
      .every(t => wide.includes(t)));
  check('gdelt: the proven base terms are never dropped to make room',
    GDELT_RISK_TERMS.every(t => wide.includes(t)));
  check('gdelt: the extras are the typology set, admitted on top of the base',
    GDELT_EXTRA_TERMS.length >= 40
    && GDELT_EXTRA_TERMS.every(t => !GDELT_RISK_TERMS.includes(t)));
  check('gdelt: the built query stays inside the length cap',
    gdeltQueryString(name, wide).length <= GDELT_QUERY_MAX);
  /* A query GDELT rejects returns null from fetchSource, which costs the whole
     worldwide backbone for that subject — strictly worse than asking narrowly.
     A pathological subject name must therefore still yield a capped query with
     the base set intact. */
  const long = 'A'.repeat(400);
  const wideLong = gdeltTerms(long);
  check('gdelt: a pathological subject name caps the query instead of overrunning it',
    gdeltQueryString(long, wideLong).length <= GDELT_QUERY_MAX
    && GDELT_RISK_TERMS.every(t => wideLong.includes(t)));
  check('gdelt: the fetch falls back to the base set if the wide query is rejected',
    /GDELT rejected the/.test(readFileSync(new URL('../scripts/adverse-media.mjs', import.meta.url), 'utf8')));
  /* 'politic' is the one typology deliberately NOT retrieved: the query is
     name-scoped and GDELT caps a subject at 250 records, so for any public
     figure — and the PEP layer is 422,223 office-holders — it returns ordinary
     political coverage that crowds real financial-crime reporting out of the
     cap. Scoring keeps it; retrieval must not ask for it. */
  check('gdelt: "politic" stays a SCORING signal and is never a retrieval term',
    ALL_TERMS.includes('politic') && !wide.includes('politic'));
  check('gdelt: every retrieval term is also a scoring term (retrieval can never outrun scoring)',
    wide.every(t => ALL_TERMS.some(a => a.toLowerCase() === t.toLowerCase()
      || t.toLowerCase().includes(a.toLowerCase()))));
}

/* ── GDELT circuit breaker (2026-09-19: ported from screen.py's
   GDELT_BREAKER_AFTER after the JS engine's own run logs showed the exact
   throttling pattern screen.py's breaker already exists to stop -- dozens of
   "GDELT rejected" lines in a single run, some of them reproduced directly
   against the live API even on the smallest 26-term base query, i.e. a
   429/hard-down feed, not a too-long query. Pure state-transition logic
   only; no network. ── */
resetGdeltBreaker();
check('gdelt breaker: starts closed with a zero counter',
  gdeltBreakerState.open === false && gdeltBreakerState.consecutiveFailures === 0);

resetGdeltBreaker();
for (let i = 0; i < GDELT_BREAKER_AFTER - 1; i++) gdeltBreakerRecordFailure();
check('gdelt breaker: stays closed one failure short of the threshold',
  gdeltBreakerState.open === false && gdeltBreakerState.consecutiveFailures === GDELT_BREAKER_AFTER - 1);

gdeltBreakerRecordFailure();
check('gdelt breaker: opens on the Nth CONSECUTIVE failure (default 5, screen.py parity)',
  gdeltBreakerState.open === true && gdeltBreakerState.consecutiveFailures === GDELT_BREAKER_AFTER);

resetGdeltBreaker();
for (let i = 0; i < GDELT_BREAKER_AFTER - 1; i++) gdeltBreakerRecordFailure();
gdeltBreakerRecordSuccess();
check('gdelt breaker: a success resets the counter before the breaker trips',
  gdeltBreakerState.open === false && gdeltBreakerState.consecutiveFailures === 0);

resetGdeltBreaker();
for (let i = 0; i < GDELT_BREAKER_AFTER + 3; i++) gdeltBreakerRecordFailure();
const openedAt = gdeltBreakerState.consecutiveFailures;
gdeltBreakerRecordSuccess();
check('gdelt breaker: once OPEN, a later success does not silently re-close it '
  + '(only resetGdeltBreaker, called once per fresh run/process, may)',
  gdeltBreakerState.open === true && openedAt > GDELT_BREAKER_AFTER);
resetGdeltBreaker();

/* ── checkAdverseMedia's live GDELT path, against a stubbed fetch (no network).
   Locales [] and BING_NEWS=0 isolate GDELT as the only backbone, so the
   result shape shows exactly what the GDELT call path did. ── */
{
  const realFetch = globalThis.fetch;
  const realBing = process.env.BING_NEWS;
  const realYahoo = process.env.YAHOO_NEWS;
  const realWarn = console.warn;
  process.env.BING_NEWS = '0';
  process.env.YAHOO_NEWS = '0';
  console.warn = () => {};
  const subject = 'Acme Trading LLC';
  const baseUrl = gdeltUrl(subject, GDELT_RISK_TERMS);
  const wideUrl = gdeltUrl(subject);
  const hitBody = JSON.stringify({ articles: [
    { title: 'Acme Trading LLC director charged with money laundering', url: 'http://x/g1', domain: 'example.org', seendate: '20260901T000000Z' }] });
  // fetchSource reads only ok / status / text() — a plain stand-in, no Response global needed.
  const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => body });
  let calls = [];
  const stub = (route) => { calls = []; globalThis.fetch = async (url) => { calls.push(String(url)); return route(String(url)); }; };
  const opts = { timeoutMs: 2000, locales: [] };
  try {
    resetGdeltBreaker();
    stub(url => url === wideUrl ? reply(400, 'query too long') : reply(200, hitBody));
    const r = await checkAdverseMedia(subject, opts);
    check('gdelt live path: a rejected wide query is retried on the base set, and the base-set hit is found',
      calls.length === 2 && calls[0] === wideUrl && calls[1] === baseUrl && r.hit === true && !r.errored && !r.partial);
    check('gdelt live path: a rejected wide query rescued by the base set does not count toward the breaker',
      gdeltBreakerState.consecutiveFailures === 0 && gdeltBreakerState.open === false);

    stub(() => reply(200, hitBody));
    const r2 = await checkAdverseMedia(subject, opts);
    check('gdelt live path: an accepted wide query costs one request (no retry)',
      calls.length === 1 && calls[0] === wideUrl && r2.hit === true);

    resetGdeltBreaker();
    stub(() => reply(503, 'temporarily unavailable'));
    let allErrored = true;
    for (let i = 0; i < GDELT_BREAKER_AFTER; i++) allErrored = (await checkAdverseMedia(subject, opts)).errored === true && allErrored;
    check('gdelt live path: provider HTTP 503 is NOT retried as a shorter query; the breaker opens',
      gdeltBreakerState.open === true && calls.length === GDELT_BREAKER_AFTER
      && calls.every(url => url === wideUrl));
    check('gdelt live path: provider status diagnostics contain no subject names or fetched articles',
      gdeltResponseObservations().provider === GDELT_BREAKER_AFTER
      && Object.keys(gdeltResponseObservations()).every(key => !/subject|article|name/i.test(key)));
    check('gdelt live path: a subject GDELT could not answer is errored, never a silent clear',
      allErrored);
    stub(() => reply(200, hitBody));
    const r3 = await checkAdverseMedia(subject, opts);
    check('gdelt live path: once the breaker is open GDELT is not asked again, and the subject degrades loudly',
      calls.length === 0 && r3.errored === true);
    resetGdeltBreaker();
    resetAdverseMediaRateGates();
    stub(() => reply(429, 'Too many requests'));
    const throttled = await checkAdverseMedia(subject, opts);
    check('gdelt live path: an HTTP 429 produces exactly one request and remains unscreened',
      throttled.errored === true && calls.length === 1 && gdeltResponseObservations().throttle === 1);

    resetGdeltBreaker();
    resetAdverseMediaRateGates();
    stub(() => reply(200, 'Please limit requests to one every 5 seconds'));
    const hiddenThrottle = await checkAdverseMedia(subject, opts);
    check('gdelt live path: HTTP 200 throttling text never triggers an immediate second query',
      hiddenThrottle.errored === true && calls.length === 1
      && gdeltResponseObservations().throttle === 1);

    resetGdeltBreaker();
    resetAdverseMediaRateGates();
    stub(url => url === wideUrl
      ? reply(200, 'Error: query syntax is invalid') : reply(200, hitBody));
    const queryRejected = await checkAdverseMedia(subject, opts);
    check('gdelt live path: explicit HTTP 200 query rejection recovers through exact base terms',
      calls.length === 2 && calls[0] === wideUrl && calls[1] === baseUrl
      && queryRejected.hit === true && !queryRejected.errored);

  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
    if (realBing === undefined) delete process.env.BING_NEWS; else process.env.BING_NEWS = realBing;
    if (realYahoo === undefined) delete process.env.YAHOO_NEWS; else process.env.YAHOO_NEWS = realYahoo;
    resetGdeltBreaker();
  }
}

/* ── GDELT_NEWS=0 / YAHOO_NEWS=0 kill-switches: a switched-off backbone is never
   asked and is reported as disabled, not as available (MLRO decision of
   December 01, 2026: keep the news sources that answer). ── */
{
  const realFetch = globalThis.fetch;
  const saved = { g: process.env.GDELT_NEWS, b: process.env.BING_NEWS, y: process.env.YAHOO_NEWS };
  process.env.GDELT_NEWS = '0'; process.env.YAHOO_NEWS = '0'; process.env.BING_NEWS = '1';
  const subject = 'Acme Trading LLC';
  const rss = '<rss><channel><item><title>Acme Trading LLC director charged with money laundering</title>'
    + '<link>http://x/b1</link><pubDate>Tue, 01 Sep 2026 00:00:00 GMT</pubDate></item></channel></rss>';
  let calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, text: async () => rss };
  };
  try {
    resetGdeltBreaker();
    const r = await checkAdverseMedia(subject, { timeoutMs: 2000, locales: [] });
    check('kill-switch: GDELT_NEWS=0 and YAHOO_NEWS=0 send no request to GDELT or Yahoo',
      calls.length > 0 && !calls.some(u => u.includes('gdeltproject.org') || u.includes('yahoo.com')));
    check('kill-switch: Bing still answers and the subject is screened',
      calls.some(u => u.includes('bing.com')) && r.hit === true && !r.errored);
    check('kill-switch: a switched-off backbone is reported disabled, never available',
      r.backbones.gdeltEnabled === false && r.backbones.gdelt === false
      && r.backbones.yahooEnabled === false && r.backbones.yahoo === false && r.backbones.bing === true);
    delete process.env.GDELT_NEWS;
    calls = [];
    const again = await checkAdverseMedia(subject, { timeoutMs: 2000, locales: [] });
    check('kill-switch: with GDELT_NEWS unset GDELT is asked as before',
      calls.some(u => u.includes('gdeltproject.org')) && again.backbones.gdeltEnabled === true);
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of [['GDELT_NEWS', saved.g], ['BING_NEWS', saved.b], ['YAHOO_NEWS', saved.y]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    resetGdeltBreaker();
  }
}

/* ── Last-resort independent-backbone retry ─────────────────────────────── */
{
  const realFetch = globalThis.fetch;
  const realBing = process.env.BING_NEWS;
  const realYahoo = process.env.YAHOO_NEWS;
  const realRetry = process.env.ADVERSE_BACKBONE_RETRY_MS;
  process.env.BING_NEWS = '1';
  process.env.YAHOO_NEWS = '1';
  process.env.ADVERSE_BACKBONE_RETRY_MS = '1';
  resetGdeltBreaker();
  resetGnewsBreaker();
  resetAdverseMediaRateGates();
  let bingCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('api.gdeltproject.org')) {
      return { ok: false, status: 429, text: async () => 'rate limited' };
    }
    if (u.includes('www.bing.com')) {
      bingCalls++;
      if (bingCalls < 3) return { ok: false, status: 503, text: async () => 'try again' };
      return { ok: true, status: 200, text: async () => '<rss><channel><title>ok</title></channel></rss>' };
    }
    if (u.includes('news.search.yahoo.com')) {
      return { ok: false, status: 503, text: async () => 'yahoo down' };
    }
    throw new Error('unexpected fetch in retry test: ' + u);
  };
  try {
    const r = await checkAdverseMedia('Retry Recovery LLC', { timeoutMs: 2000, locales: [] });
    check('last-resort adverse retry recovers coverage when Bing succeeds within the bounded retry ladder',
      !r.errored && r.retryAttempted === true && r.retryRecovered === true
      && r.backbones.bing === true && bingCalls === 3
      && r.backboneStatus.bingAttempts === 3);
    check('Yahoo is best effort: its failure alone does not narrow redundancy, and stays recorded as unavailable',
      r.partial !== true && r.backbones.yahoo === false && r.backbones.bing === true);
  } finally {
    globalThis.fetch = realFetch;
    if (realBing === undefined) delete process.env.BING_NEWS; else process.env.BING_NEWS = realBing;
    if (realYahoo === undefined) delete process.env.YAHOO_NEWS; else process.env.YAHOO_NEWS = realYahoo;
    if (realRetry === undefined) delete process.env.ADVERSE_BACKBONE_RETRY_MS; else process.env.ADVERSE_BACKBONE_RETRY_MS = realRetry;
    resetGdeltBreaker();
    resetGnewsBreaker();
    resetAdverseMediaRateGates();
  }
}

/* ── Yahoo News RSS: third worldwide backbone (replaces GDELT as required) ─── */
check('yahoo news url: free key-less RSS search with the exact-name phrase',
  yahooNewsUrl('Acme Co').startsWith('https://news.search.yahoo.com/rss?p=')
  && decodeURIComponent(yahooNewsUrl('Acme Co')).includes('"Acme Co"'));
check('yahoo news pacing is polite by default and GDELT is best effort, not required',
  YAHOO_MIN_INTERVAL_MS >= 1000 && GDELT_REQUIRED === false);
check('Yahoo is best effort by default, YAHOO_REQUIRED=1 restores it as a requirement', YAHOO_REQUIRED === false);
{
  const realFetch = globalThis.fetch;
  const saved = { b: process.env.BING_NEWS, y: process.env.YAHOO_NEWS, r: process.env.ADVERSE_BACKBONE_RETRY_MS };
  process.env.BING_NEWS = '1'; process.env.YAHOO_NEWS = '1'; process.env.ADVERSE_BACKBONE_RETRY_MS = '1';
  resetGdeltBreaker(); resetGnewsBreaker(); resetAdverseMediaRateGates();
  const rss = '<rss><channel><title>ok</title><item><title>Acme Co probe</title><link>https://example.org/a</link></item></channel></rss>';
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('api.gdeltproject.org')) return { ok: false, status: 429, text: async () => 'Please limit requests' };
    if (u.includes('www.bing.com') || u.includes('news.search.yahoo.com')) return { ok: true, status: 200, text: async () => rss };
    throw new Error('unexpected fetch in yahoo test: ' + u);
  };
  try {
    const r = await checkAdverseMedia('Acme Co', { timeoutMs: 2000, locales: [] });
    check('yahoo answers: backbone recorded and its item is scanned',
      r.backbones.yahoo === true && r.backbones.bing === true && r.itemsScanned >= 1);
    check('GDELT failing alone does not narrow redundancy: subject is not partial',
      r.backbones.gdelt === false && !r.errored && !r.partial);
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of [['BING_NEWS', saved.b], ['YAHOO_NEWS', saved.y], ['ADVERSE_BACKBONE_RETRY_MS', saved.r]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    resetGdeltBreaker(); resetGnewsBreaker(); resetAdverseMediaRateGates();
  }
}

console.log('\n' + passed + ' passed, ' + failed + ' failed\n');
process.exit(failed ? 1 : 0);

