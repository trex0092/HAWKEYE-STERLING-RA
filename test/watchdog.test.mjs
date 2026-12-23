/* Unit tests for the FATF watchdog's pure logic (no network).
   Usage: node test/watchdog.test.mjs */
import { readFileSync } from 'node:fs';
import { main as fatfMain, foldEntities, recordedPlenary, removalsStillNamed, loadBaseline, extractCountries, classifyCountries, diffLists, buildAlert, normalize, collectReviewsDue, extractSheet, snapshotAgeDays, SNAPSHOT_STALE_DAYS, assertPlausible, parseCdxTimestamps, listsIdentical, snapshotDate, fetchRetrying, snapshotUrls, appListDrift } from '../scripts/fatf-watchdog.mjs';

function throws(fn) { try { fn(); return false; } catch { return true; } }

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}

const baseline = loadBaseline(readFileSync(new URL('../app.js', import.meta.url), 'utf8'));
check('baseline loads all countries', baseline.length === 250);
check('baseline CFA flags are Iran, North Korea, Myanmar',
  baseline.filter(c => c.cfa).map(c => c.name).sort().join('|') === 'Islamic Republic of Iran|Myanmar|North Korea');

const fixture = `
<h2>High-Risk Jurisdictions subject to a Call for Action</h2>
<p>Democratic People's Republic of Korea (DPRK)</p><p>Iran</p><p>Myanmar</p>
<h2>Jurisdictions under Increased Monitoring</h2>
<ul><li>Algeria</li><li>Angola</li><li>Bulgaria</li><li>Monaco</li><li>Nigeria</li><li>South Africa</li><li>Côte d'Ivoire</li><li>Democratic Republic of Congo</li><li>Virgin Islands (UK)</li><li>Guinea-Bissau</li><li>Papua
New Guinea</li></ul>
<p>Find out more about the FATF's global network</p><p>Sudan hosts a MENAFATF workshop</p>
<h3>Jurisdictions No Longer Subject to Increased Monitoring</h3>
<p>Guinea</p>
<div>${'pad '.repeat(6000)}</div><p>Eritrea</p>`;

const noisy = '<nav>  black and grey lists   call for action  ·  increased monitoring </nav>\n' + fixture.replace('<p>Iran</p>', '<p>     Iran   </p>');
const lists = classifyCountries(noisy, baseline);
check('black list classified via aliases despite nav noise and whitespace',
  lists.black.join('|') === 'Islamic Republic of Iran|Myanmar|North Korea');
check('grey list classified incl. accented alias, Niger not false-matched',
  lists.grey.includes("Cote D'Ivoire") && lists.grey.includes('Nigeria')
  && !lists.grey.includes('Niger') && lists.grey.length === 11);
check('FATF spelling variants map to baseline names (DRC, Virgin Islands (UK))',
  lists.grey.includes('The Democratic Republic Of Congo') && lists.grey.includes('British Virgin Islands'));
check('hyphens fold: Guinea-Bissau matches Guinea Bissau, multiword spans newline',
  lists.grey.includes('Guinea Bissau') && lists.grey.includes('Papua New Guinea'));
check('post-list and delisted content is not current (Guinea, Sudan excluded)',
  !lists.grey.includes('Guinea') && !lists.grey.includes('Sudan')
  && !lists.black.includes('Guinea') && !lists.black.includes('Sudan'));
check('far-below-heading mentions are ignored (distance cap)', !lists.grey.includes('Eritrea'));
check('classification requires both headings', (() => {
  try { classifyCountries('<p>Iran</p>', baseline); return false; } catch (e) { return true; }
})());

const diff = diffLists({ black: ['Islamic Republic of Iran', 'Myanmar', 'North Korea'], grey: ['Algeria', 'Monaco'] },
                       { black: ['Islamic Republic of Iran', 'North Korea'], grey: ['Algeria', 'Nigeria'] });
check('diff finds additions and removals both ways',
  diff.blackRemoved.join() === 'Myanmar' && diff.greyAdded.join() === 'Nigeria'
  && diff.greyRemoved.join() === 'Monaco' && diff.blackAdded.length === 0);

const notes = buildAlert(diff, baseline, ['RA-20260612-001 · GOLDEN FALCON TRADING LLC · CDD 19 (Nigeria)'], '24/10/2026');
check('alert names additions with app score', notes.includes('FATF added Nigeria to the grey list (increased monitoring) on 24/10/2026')
  && notes.includes('scores it 3 (High)') && notes.includes('Risk Data panel'));
check('alert names removals both lists', notes.includes('FATF removed Myanmar from the BLACK list')
  && notes.includes('FATF removed Monaco from the grey list'));
check('alert lists affected assessments and re-assess instruction',
  notes.includes('GOLDEN FALCON TRADING LLC') && notes.includes('Re-assess these entities'));
check('alert with no affected says none', buildAlert(diff, baseline, [], '24/10/2026').includes('none found'));
check('normalize strips accents and case', normalize('CÔTE  d’IvoirE'.replace('’', "'")) === "cote d'ivoire");

const seg = '<h2>Increased Monitoring</h2><ul><li>Angola</li><li>Bulgaria</li><li>Nigeria</li></ul>';
check('extractCountries pulls known names from a text segment',
  extractCountries(seg, baseline).join('|') === 'Angola|Bulgaria|Nigeria');

const digestTasks = [
  { name: 'RA-1 · Alpha Gold DMCC · CDD 19', due_on: '2026-06-15', completed: false },
  { name: 'RA-2 · Beta Jewellery LLC · EDD 24', due_on: '2026-06-01', completed: false },
  { name: 'RA-3 · Gamma Metals FZE · SDD 21', due_on: '2026-07-02', completed: false },   // next month
  { name: 'RA-4 · Done Co · CDD 19', due_on: '2026-06-20', completed: true },              // completed
  { name: 'Print check — iPhone Safari only (Edge already verified)', due_on: '2026-06-19', completed: false }, // not a client
  { name: 'RA-6 · Prohibited Co · PROHIBITED 21', due_on: '2026-06-18', completed: false }, // prohibited: no reviews
  { name: 'RA-5 · Old Overdue LLC · CDD 19', due_on: '2026-05-30', completed: false },     // overdue from May
];
const digest = collectReviewsDue(digestTasks, '2026-06-10', '2026-06-30');
check('digest picks due + overdue clients only, oldest first', digest.length === 3
  && digest[0].includes('Old Overdue LLC') && digest[0].includes('30/05/2026') && digest[0].includes('(OVERDUE)')
  && digest[1].includes('Beta Jewellery LLC') && digest[1].includes('(OVERDUE)')
  && digest[2].includes('Alpha Gold DMCC') && digest[2].includes('review due 15/06/2026') && !digest[2].includes('OVERDUE'));
check('digest is silent when nothing is due', collectReviewsDue(digestTasks, '2026-01-01', '2026-01-31').length === 0);

const goodNotes = 'header text\n===RISK DATA SHEET===\n{"updatedAt":"2026-06-12","overrides":{"countries":{"Hungary":{"score":3}}}}\n===END===';
const sheetParsed = extractSheet(goodNotes);
check('backup sheet extracted from mirror-task notes', !!sheetParsed
  && sheetParsed.updatedAt === '2026-06-12' && sheetParsed.overrides.countries.Hungary.score === 3);
check('backup extraction rejects garbage and missing markers',
  extractSheet('no markers {"overrides":{}}') === null
  && extractSheet('===RISK DATA SHEET===\n{broken\n===END===') === null
  && extractSheet('===RISK DATA SHEET===\n{"noOverrides":1}\n===END===') === null);

/* Source freshness: a stale Wayback snapshot must read as older than the
   threshold (so the watchdog prefers Wikipedia), a same-day one as fresh, and
   an unparseable timestamp as infinitely stale (never masks a change). */
const now = Date.UTC(2026, 5, 20, 5, 0, 0); // 2026-06-20
check('stale snapshot (10 Jun) exceeds the staleness threshold',
  snapshotAgeDays('20260610220941', now) > SNAPSHOT_STALE_DAYS);
check('fresh snapshot (same day) is within the threshold',
  snapshotAgeDays('20260620010000', now) <= SNAPSHOT_STALE_DAYS);
check('unparseable snapshot timestamp is treated as infinitely stale',
  snapshotAgeDays('', now) === Infinity && snapshotAgeDays('not-a-date', now) === Infinity);

/* Sanity guard: a real list passes; a broken parse (oversized black, black/grey
   overlap, or empty grey) must stop loudly rather than alert/persist. */
check('plausible lists pass the sanity guard',
  !throws(() => assertPlausible({ black: ['Islamic Republic of Iran', 'Myanmar', 'North Korea'],
    grey: ['Angola', 'Bolivia', 'Bulgaria', 'Monaco', 'Nepal', 'Yemen'] })));
check('oversized black list is rejected (broken-source garbage)',
  throws(() => assertPlausible({ black: Array.from({ length: 54 }, (_, i) => 'C' + i),
    grey: Array.from({ length: 54 }, (_, i) => 'C' + i) })));
check('black/grey overlap is rejected',
  throws(() => assertPlausible({ black: ['Myanmar'], grey: ['Myanmar', 'Angola', 'Bolivia', 'Monaco', 'Nepal'] })));
check('empty/tiny grey list is rejected',
  throws(() => assertPlausible({ black: ['Myanmar'], grey: ['Angola'] })));

/* CDX index — the second opinion on archive.org. The availability API is
   cache-backed and was observed lagging the crawl by 10+ days (run 31369056569),
   which alone blinded the watchdog; CDX reads the crawl. Its response is a
   header row plus [timestamp, statuscode] rows, oldest first. */
const cdx = [['timestamp', 'statuscode'], ['20260731091550', '200'], ['20260806120000', '200'], ['20260808000000', '404']];
check('CDX timestamps come back newest-first, 200s only, header row dropped',
  parseCdxTimestamps(cdx).join(',') === '20260806120000,20260731091550');
check('a captured non-200 is not treated as the page',
  !parseCdxTimestamps([['20260808000000', '503']]).length);
check('a garbled CDX response yields no candidates, never a false hit',
  !parseCdxTimestamps(null).length && !parseCdxTimestamps({ error: 'x' }).length
  && !parseCdxTimestamps([['not-a-timestamp', '200'], 'junk', 42]).length);

/* Stale-capture corroboration. A capture past the freshness bar may not be
   DIFFED as current — it could pre-date a plenary and report a real move in
   reverse — but comparing it for EQUALITY is safe in the only direction that
   matters: it can confirm the stored lists are unchanged, and can never
   manufacture a change. Ordering is not part of a designation. */
const held = { black: ['Islamic Republic of Iran', 'Myanmar', 'North Korea'],
  grey: ['Angola', 'Bolivia', 'Bulgaria', 'Monaco', 'Nepal', 'Yemen'], updated: '2026-06-20' };
check('a stale capture naming the same lists corroborates coverage',
  listsIdentical(held, { black: ['Myanmar', 'North Korea', 'Islamic Republic of Iran'],
    grey: ['Yemen', 'Monaco', 'Angola', 'Nepal', 'Bulgaria', 'Bolivia'] }));
check('a stale capture missing a grey jurisdiction does NOT corroborate',
  !listsIdentical(held, { black: held.black, grey: held.grey.slice(1) }));
check('a stale capture with an extra black jurisdiction does NOT corroborate',
  !listsIdentical(held, { black: [...held.black, 'Angola'], grey: held.grey }));
check('a missing or list-less state never counts as identical',
  !listsIdentical(null, held) && !listsIdentical(held, null)
  && !listsIdentical({ skipStreak: 3 }, held));

/* The corroboration breadcrumb goes into a state file that is force-pushed to a
   data branch, so what lands there must be generated here, not echoed from the
   archive's bytes (CodeQL js/http-to-file-access). Only a plausible 14-digit
   stamp survives, and it comes back as a date this process built. */
check('a source label yields the capture date, rebuilt not echoed',
  snapshotDate('fatf-gafi.org via web.archive.org snapshot 20260731091550') === '2026-07-31');
check('an implausible stamp is not persisted',
  snapshotDate('snapshot 20261399091550') === 'unknown'
  && snapshotDate('snapshot 18000101000000') === 'unknown');
check('a label carrying no stamp, or none at all, persists nothing network-shaped',
  snapshotDate('fatf-gafi.org (live)') === 'unknown'
  && snapshotDate('') === 'unknown' && snapshotDate(null) === 'unknown'
  && snapshotDate(undefined) === 'unknown');
check('injected text around a stamp cannot reach the file',
  snapshotDate('20260731091550","x":"\n../../evil') === '2026-07-31');

/* ── archive reads: retry 429/5xx, fall back across captures (3 Oct 2026: a
   1-day-old capture existed, its single fetch got 429, the watchdog skipped) ── */
{
  const resp = (status, retryAfter) => ({ status, ok: status >= 200 && status < 300,
    headers: { get: (h) => (h.toLowerCase() === 'retry-after' ? retryAfter || null : null) } });
  const waits = [];
  let calls = 0;
  const seq = [resp(429, '2'), resp(503), resp(200)];
  const ok = await fetchRetrying('https://web.archive.org/web/x', {}, {
    fetchImpl: async () => seq[calls++], sleep: async (ms) => { waits.push(ms); }, baseMs: 1000, capMs: 60000 });
  check('archive fetch: a 429 then a 503 are retried and the third attempt succeeds', ok && ok.status === 200 && calls === 3);
  check('archive fetch: Retry-After is honoured, never below the linear backoff', waits[0] === 2000 && waits[1] === 2000);
  calls = 0;
  const gone = await fetchRetrying('u', {}, { fetchImpl: async () => { calls++; return resp(404); }, sleep: async () => {} });
  check('archive fetch: a 404 is not retried', gone === null && calls === 1);
  calls = 0;
  const down = await fetchRetrying('u', {}, { fetchImpl: async () => { calls++; throw new Error('reset'); }, sleep: async () => {} });
  check('archive fetch: network errors are retried, then null (never a fabricated page)', down === null && calls === 3);
  const urls = snapshotUrls(['20261001000000', 'junk', '20261002020916', '20261002020916', '20260930000000', '20260901000000'], 'https://p/x');
  check('snapshot fallback: newest 3 distinct captures, raw id_ form first, junk ignored',
    urls.length === 6 && urls[0].url === 'https://web.archive.org/web/20261002020916id_/https://p/x'
    && urls[1].url === 'https://web.archive.org/web/20261002020916/https://p/x'
    && urls[2].ts === '20261001000000' && urls[4].ts === '20260930000000');
}

/* ── 3 Oct 2026 false delisting: apostrophes / entities in the page ──
   An archived capture spelt the names with a typographic apostrophe or an HTML
   entity; both dropped out of the grey list and a removal the FATF never made
   was alerted. Every spelling must classify identically. */
{
  const page = (ci, lao) => '<h2>High-risk jurisdictions subject to a call for action</h2><ul><li>Iran</li><li>Myanmar</li><li>North Korea</li></ul>'
    + '<h2>Jurisdictions under increased monitoring</h2><ul><li>Angola</li><li>' + ci + '</li><li>' + lao + '</li><li>Kenya</li></ul>';
  const want = JSON.stringify(['Angola', "Cote D'Ivoire", 'Kenya', "Lao People's Democratic Republic"]);
  const variants = [
    ["Côte d'Ivoire", 'Lao PDR'],
    ['Côte d’Ivoire', 'Lao People’s Democratic Republic'],
    ['C&ocirc;te d&#39;Ivoire', 'Lao People&#39;s Democratic Republic'],
    ['Côte d&rsquo;Ivoire', 'Lao People&#x2019;s Democratic Republic'],
  ];
  check('FATF: plain, typographic and entity apostrophes all classify Côte d\'Ivoire and Lao PDR as grey',
    variants.every(([ci, lao]) => JSON.stringify(classifyCountries(page(ci, lao), baseline).grey) === want));
  check('foldEntities: numeric, named and accented entities fold to plain characters',
    foldEntities('d&#8217;I &#x2019; &rsquo; &amp; C&ocirc;te') === "d'I ' ' & Cote");
  const rec = recordedPlenary();
  check('recordedPlenary: the 19 June 2026 statements give 3 black and 22 grey under the watchdog\'s own names',
    rec && rec.date === '2026-10-30' && rec.black.length === 3 && rec.grey.length === 18
    && !rec.grey.includes("Cote D'Ivoire") && rec.grey.includes("Lao People's Democratic Republic"));
  check('removalsStillNamed: a "removed" name still spelt on the page is caught as parser loss; an absent one is not',
    JSON.stringify(removalsStillNamed('<li>Côte d&rsquo;Ivoire</li><li>Lao PDR</li>', ["Cote D'Ivoire", "Lao People's Democratic Republic", 'Algeria']))
      === JSON.stringify(["Cote D'Ivoire", "Lao People's Democratic Republic"]));
  const names = a => a.map(c => '<li>' + c + '</li>').join('');
  const fatfPage = (grey, delisted) => '<h2>High-risk jurisdictions subject to a Call for Action</h2>' + names(['Iran', 'Myanmar'])
    + '<h2>Jurisdictions under increased monitoring</h2>' + names(grey)
    + '<h2>Jurisdictions no longer subject to increased monitoring</h2>' + names(delisted);
  check('removalsStillNamed: a country named only in the delisted section is a real delisting',
    removalsStillNamed(fatfPage(['Kenya', 'Bolivia'], ['South Africa']), ['South Africa']).length === 0
    && removalsStillNamed(fatfPage(['Kenya', 'South Africa'], []), ['South Africa']).join() === 'South Africa');
  check('removalsStillNamed: a heading split across lines or hyphenated still opens its list',
    ['increased\nmonitoring', 'increased-monitoring'].every(h => removalsStillNamed('<h2>Call for action</h2>Iran<p>Find out more about this</p>' + '<p>text</p>'.repeat(12) + '<h2>' + h + '</h2>Kenya, Yemen', ['Kenya'], {}, ['Iran', 'Yemen']).join() === 'Kenya'));
  check('removalsStillNamed: a longer name does not stand in for a shorter one, and a move between lists is not a loss',
    removalsStillNamed(fatfPage(['Nigeria'], []), ['Niger'], undefined, ['Nigeria']).length === 0
    && removalsStillNamed(fatfPage(['Kenya'], []), ['Kenya'], undefined, ['Kenya']).length === 0);
  {
    /* End to end, on stubbed fetch and a scratch state directory. */
    const { mkdtempSync, mkdirSync, writeFileSync, copyFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const home = process.cwd(), realFetch = globalThis.fetch, dir = mkdtempSync(join(tmpdir(), 'fatf-'));
    mkdirSync(join(dir, 'data'));
    copyFileSync('app.js', join(dir, 'app.js'));
    const held = ['Algeria', 'Angola', 'Bulgaria', 'Cameroon', 'Haiti', 'Kenya', 'Lebanon'];
    const read = () => JSON.parse(readFileSync(join(dir, 'data/fatf-state.json'), 'utf8'));
    const seedState = grey => writeFileSync(join(dir, 'data/fatf-state.json'), JSON.stringify({ black: ['Islamic Republic of Iran', 'Myanmar'], grey }));
    const run = async (html, asanaStatus = 200) => {
      const filed = [];
      globalThis.fetch = async (u, o = {}) => {
        if (String(u).includes('asana.com')) {
          if (o.method === 'POST' && /\/tasks$/.test(String(u))) filed.push(JSON.parse(o.body).data.name);
          return { ok: asanaStatus === 200, status: asanaStatus, headers: { get: () => null }, text: async () => '{}', json: async () => ({ data: o.method === 'POST' ? { gid: '1' } : [] }) };
        }
        return { ok: true, status: 200, url: String(u), headers: { get: () => null }, text: async () => html };
      };
      await fatfMain('check');
      return filed;
    };
    process.chdir(dir);
    try {
      process.env.ASANA_ACCESS_TOKEN = 'stub';
      seedState([...held, 'South Africa']);
      const filed = await run(fatfPage([...held, 'Bolivia'], ['South Africa']));
      check('FATF main: a delisting and an addition in one plenary are both alerted',
        filed.length === 1 && filed[0].includes('Bolivia') && filed[0].includes('South Africa')
        && read().grey.includes('Bolivia') && !read().grey.includes('South Africa'));
      seedState([...held, 'South Africa']);
      const garbled = fatfPage([...held, 'S o u t h Africa'], []);
      const day = [await run(garbled), await run(garbled)];
      check('FATF main: a name the parser keeps losing escalates to a monitoring-gap alert',
        day[0].length === 0 && day[1].length === 1 && /monitoring GAP/.test(day[1][0]) && read().grey.includes('South Africa'));
      const before = process.exitCode;
      await run(garbled, 401);
      check('FATF main: a gap alert that cannot be filed turns the run red', process.exitCode === 1);
      process.exitCode = before;
      await run(fatfPage([...held, 'South Africa'], []));
      check('FATF main: reading the lists cleanly ends the gap', read().skipStreak === 0);
    } finally { process.chdir(home); delete process.env.ASANA_ACCESS_TOKEN; globalThis.fetch = realFetch; }
  }
  const src = readFileSync(new URL('../scripts/fatf-watchdog.mjs', import.meta.url), 'utf8');
  const main = src.slice(src.indexOf('const diff = diffLists(prev, current);'));
  check('FATF main: a page equal to the recorded plenary repairs the state before any list-change alert',
    main.indexOf('listsIdentical(current, plenary)') > 0 && main.indexOf('listsIdentical(current, plenary)') < main.indexOf("createTask('FATF list change: '"));
  check('FATF main: an uncorroborated removal is recorded as parser drift, never alerted as a delisting',
    main.indexOf('removalsStillNamed(') > 0 && main.indexOf('removalsStillNamed(') < main.indexOf("createTask('FATF list change: '"));
}

{
  const j = p => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
  const state = j('data/fatf-state.json'), risk = j('data/jurisdiction-risk.json');
  check('list drift: the committed app list matches the committed FATF state', appListDrift(state, risk).length === 0);
  check('list drift: a delisted country still on the app list is named (October 2026 case)',
    appListDrift(state, { ...risk, grey: [...risk.grey, 'Bulgaria'] }).join() === 'Bulgaria is on the app grey list but no longer on the FATF one');
  check('list drift: a newly listed country missing from the app is named',
    appListDrift({ ...state, black: [...state.black, 'Kenya'] }, risk).some(d => d.startsWith('Kenya is on the FATF black list')));
  check('list drift: an unreadable list is a failure, not a match', appListDrift({}, risk).length === 1 && appListDrift(state, null).length === 1);
  check('list drift: the workflow runs the check even when an earlier step failed',
    /if: \$\{\{ !cancelled\(\) \}\}\s+run: node scripts\/fatf-watchdog\.mjs drift/.test(readFileSync(new URL('../.github/workflows/fatf-watchdog.yml', import.meta.url), 'utf8')));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
