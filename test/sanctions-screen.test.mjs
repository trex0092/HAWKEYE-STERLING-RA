/* Unit tests for the Sanctions Screen pure logic (no network).
   Exercises the real /api/screen/batch response shape:
     { name, entityType, topScore (0-100), band, recommendation, hitCount, lists[] }
   Usage: node test/sanctions-screen.test.mjs */
import {
  normalizeName, parseSubject, parseSubjects, parsePrincipals, subjectLabel, normalizeHit, parseEmployeeSubjects, normalizeResult, normalizeScreenResponse,
  isMatch, diffState, hitDetail, matchSummary, buildScreenReport, buildScreenHtml, buildChangesArtifact,
  GOVERNANCE_NOTE, DEFAULT_THRESHOLD, resolveThreshold, resolveShadowThreshold, shadowBandRow, foldAliasSources,
  formatHumanDate, buildAmPepNotes, AM_KEYWORD_COUNT, belowFloor, omCardToSkip,
  whitelistKey, buildWhitelistMap, applyWhitelist, parseOfacApiResponse,
  getByPath, fetchPaginatedJson, PAGINATE_HARD_CAP, rotateByDay, loadSanctionsLists
} from '../scripts/sanctions-screen.mjs';
import { buildIndex, screenName, parseIdbCsv } from '../scripts/sanctions-match.mjs';
const scr = await import('../scripts/sanctions-screen.mjs');
const pep_classify = (h, o) => scr.classifyHit(h, o || {});
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}

/* A successful second-pass response replaces, never accumulates, the
   original subject's partial-coverage observation. Coverage failures remain
   governed separately by amErrors and independent sourceQuality assurance. */
check('second pass clears partial tally after complete recovery',
  scr.reconcileAdversePartialCount(3, true, false) === 2);
check('second pass preserves partial tally when still reduced redundancy',
  scr.reconcileAdversePartialCount(3, true, true) === 3);
check('second pass records newly partial result exactly once',
  scr.reconcileAdversePartialCount(3, false, true) === 4);

/* Independent media and PEP checks may overlap, but they MUST preserve
   both actual provider observations. Never substitute a skip/success on error. */
{
  const starts = [];
  let releaseMedia, releasePep;
  const mediaPending = new Promise(resolve => { releaseMedia = resolve; });
  const pepPending = new Promise(resolve => { releasePep = resolve; });
  const pending = scr.fetchIndependentEnrichment('Synthetic Subject', {
    adverseMedia: true, pep: true, timeoutMs: 777,
  }, {
    mediaLookup: (name, opts) => {
      starts.push('media:' + name + ':' + opts.timeoutMs);
      return mediaPending;
    },
    pepLookup: (name, opts) => {
      starts.push('pep:' + name + ':' + opts.timeoutMs);
      return pepPending;
    },
  });
  check('enrichment: media and PEP requests both start without waiting for the other',
    starts.join('|') === 'media:Synthetic Subject:777|pep:Synthetic Subject:777');
  let finished = false;
  pending.then(() => { finished = true; });
  releaseMedia({ errored: true, backbones: { bing: false } });
  await Promise.resolve();
  check('enrichment: one completed provider is not treated as two completed checks',
    finished === false);
  releasePep({ errored: false, hit: true });
  const [media, pep] = await pending;
  check('enrichment: true provider outcomes remain separate, including failure evidence',
    media.errored === true && media.backbones.bing === false &&
    pep.errored === false && pep.hit === true);

  let called = 0;
  const service = { mediaLookup: async () => { called++; return { hit: false }; },
    pepLookup: async () => { called++; return { hit: false }; } };
  const disabled = await scr.fetchIndependentEnrichment('Synthetic Subject', {
    adverseMedia: false, pep: false,
  }, service);
  check('enrichment: disabled services never issue requests or invent verified results',
    called === 0 && disabled[0] === null && disabled[1] === null);
  const pepOnly = await scr.fetchIndependentEnrichment('Synthetic Subject', {
    adverseMedia: false, pep: true,
  }, service);
  check('enrichment: PEP-only routing does not secretly query adverse media',
    called === 1 && pepOnly[0] === null && pepOnly[1].hit === false);
  const mediaOnly = await scr.fetchIndependentEnrichment('Synthetic Subject', {
    adverseMedia: true, pep: false,
  }, service);
  check('enrichment: media-only routing preserves disabled PEP',
    called === 2 && mediaOnly[0].hit === false && mediaOnly[1] === null);

  let rejected = false;
  try {
    await scr.fetchIndependentEnrichment('Synthetic Subject', {
      adverseMedia: true, pep: false,
    }, { mediaLookup: async () => { throw new Error('synthetic outage'); },
      pepLookup: async () => ({ hit: false }) });
  } catch (e) { rejected = e.message === 'synthetic outage'; }
  check('enrichment: unexpected lookup exceptions still fail closed', rejected);
  const source = readFileSync(new URL('../scripts/sanctions-screen.mjs', import.meta.url), 'utf8');
  check('enrichment: the production per-subject loop actually uses the parallel helper',
    source.includes('const [am, pp] = enrich') &&
    source.includes('await fetchIndependentEnrichment(s.name, {'));
}

/* ── name folding ── */
check('normalizeName folds case, punctuation and diacritics',
  normalizeName('YÜKSEL KIYMETLİ MADENLER TİCARET A.Ş.') === normalizeName('yuksel kiymetli madenler ticaret a s'));

/* ── subject parsing ── */
const task = { gid: '111', name: 'WPM INT LLC', completed: false, notes: 'Jurisdiction : United Arab Emirates\nTrade Licence : DMCC-12345\n' };
const s = parseSubject(task);
check('parseSubject pulls name + jurisdiction + licence + gid',
  s.name === 'WPM INT LLC' && s.jurisdiction === 'United Arab Emirates' && s.idNumber === 'DMCC-12345' && s.gid === '111' && s.entityType === 'organisation');
const subs = parseSubjects([task, { name: 'Done Co', completed: true }, { name: 'WPM Int  LLC', completed: false }, { name: 'Xafari DMCC', completed: false }]);
const personTask = {
  gid: 'p1', name: 'Example Gold LLC',
  notes: 'SECTION 4 — IDENTIFICATIONS\nIndividual 1 — UBO\nName: Ahmad Example\nNationality: Jordan\nDate of Birth: 09/04/1980\nPassport No.: N-12345\nSECTION 5 — NEXT'
};
const identityPrincipals = parsePrincipals(personTask);
check('parsePrincipals preserves nationality, DOB and passport for identity corroboration',
  identityPrincipals.length === 1 && identityPrincipals[0].nationality === 'Jordan'
  && identityPrincipals[0].dob === '09/04/1980' && identityPrincipals[0].passport === 'N-12345');
const personSubjects = parseSubjects([personTask]);
const person = personSubjects.find(x => x.entityType === 'individual');
check('parseSubjects carries structured identity attributes into the screening subject',
  person && person.nationality === 'Jordan' && person.dob === '09/04/1980' && person.passport === 'N-12345');
// 2026-09-24: parseSubjects no longer filters on `completed` (see the NOTE
// at its definition) — this function is shared with the HR - Employees
// fetch, where "completed" means "training finished", not "off-boarded",
// and every employee task was marked completed, so the old filter silently
// zeroed that population. `completed: true` rows are included here now;
// only the case/spacing-duplicate "WPM Int  LLC" is still deduped away.
check('parseSubjects does not filter on completed, still dedups by key', subs.length === 3 && subs.map(x => x.name).sort().join('|') === 'Done Co|WPM INT LLC|Xafari DMCC');

/* ── principal / UBO extraction (so individuals are screened, not just the company) ── */
const cddNotes = [
  'SECTION 1 — CUSTOMER INFORMATION',
  '    Company: AMBER INTERNATIONAL FZCO',
  '    Country: United Arab Emirates',
  'SECTION 4 — IDENTIFICATIONS',
  '    Individual 1 — Shareholder & Director',
  '    Name: Rahul Natvarlal Acharya',
  '    Nationality: India',
  '    Shares %: 50%',
  '    Individual 2 — Shareholder & Director',
  '    Name: Raj Hasmukhbhai Majithia',
  '    Nationality: New Zealand',
  'SECTION 5 — PROLIFERATION FINANCING (PF) ASSESSMENT',
  '    UN PF Sanctions Match: Low — Name: should-not-be-captured (outside section 4)',
].join('\n');
const cddTask = { gid: '777', name: 'Amber International FZCO', completed: false, notes: cddNotes };
const principals = parsePrincipals(cddTask);
check('parsePrincipals extracts every Section-4 individual (name + role + nationality)',
  principals.length === 2 &&
  principals[0].name === 'Rahul Natvarlal Acharya' && /Shareholder/.test(principals[0].role) && principals[0].nationality === 'India' &&
  principals[1].name === 'Raj Hasmukhbhai Majithia' && principals[1].nationality === 'New Zealand');
check('parsePrincipals does NOT capture names outside the identifications section',
  !principals.some(p => /should-not-be-captured/.test(p.name)));
check('parsePrincipals is empty for a record with no identifications section',
  parsePrincipals({ name: 'Co', notes: 'SECTION 1 — CUSTOMER INFORMATION\n    Company: CO' }).length === 0);

/* A corporate owner or natural-person UBO named outside Section 4 is still
   a sanctions screening subject. This follows the Python daily engine's
   owner-line extraction, without turning arbitrary narrative into a party. */
{
  const ownerTask = { gid: 'owner-1', name: 'Synthetic Importer FZCO', notes: [
    'SECTION 1 - CUSTOMER INFORMATION',
    'Parent Company: Meridian Holdings LLC (51%)',
    'Ultimate Beneficial Owner: Nadir Example',
    'SECTION 5 - PF ASSESSMENT',
    'A paragraph mentioning Owner: Narrative Only must not create a subject.',
    'Shareholder: N/A',
  ].join('\n') };
  const owners = parsePrincipals(ownerTask);
  const ownerSubjects = parseSubjects([ownerTask]);
  check('owner-line extraction screens corporate parent even without Section 4',
    owners.some(p => p.name === 'Meridian Holdings LLC' && p.corporate === true)
    && ownerSubjects.some(p => p.name === 'Meridian Holdings LLC'
      && p.entityType === 'organisation' && p.parent === 'Synthetic Importer FZCO'));
  check('owner-line extraction includes explicitly named natural-person UBO',
    owners.some(p => p.name === 'Nadir Example' && p.corporate === false)
    && ownerSubjects.some(p => p.name === 'Nadir Example' && p.entityType === 'individual'));
  check('owner-line extraction refuses placeholders and narrative mentions',
    owners.length === 2 && !owners.some(p => /Narrative Only|N\/A/.test(p.name)));
  const mixedOwnerTask = { gid: 'owner-2', name: 'Second Synthetic Co', notes: [
    'SECTION 4 - IDENTIFICATIONS',
    'Individual 1 - Director',
    'Name: Alpha Example',
    'Nationality: Testland',
    'SECTION 5 - REVIEW',
    'Shareholder: Meridian Holdings LLC',
    'Beneficial Owner: Alpha Example',
  ].join('\n') };
  const combined = parsePrincipals(mixedOwnerTask);
  check('owner-line evidence adds corporate holders beside structured Section-4 identities',
    combined.length === 2 && combined.some(p => p.name === 'Meridian Holdings LLC' && p.corporate)
    && combined.some(p => p.name === 'Alpha Example'));
}

/* Regression: recognised structured identities do not suppress additional
   Name: rows written under a drifted Individual header in Section 4. */
{
  const drifted = { gid: 'drifted-1', name: 'Synthetic Metals FZCO', notes: [
    'SECTION 4 — IDENTIFICATIONS',
    'Individual 1 — Director',
    'Name: Synthetic Director',
    'Nationality: Exampleland',
    'Individual 2, Shareholder',
    'Name: Synthetic Shareholder',
    'Name: N/A',
    'SECTION 5 — PF REVIEW',
    'Match context: Name: Fake Sanctions Match',
  ].join('\n') };
  const parties = parsePrincipals(drifted);
  const subjects = parseSubjects([drifted]);
  check('mixed recognized and drifted Section-4 identity headers retain every named party',
    parties.length === 2 && parties.some(x => x.name === 'Synthetic Director' && x.nationality === 'Exampleland')
      && parties.some(x => x.name === 'Synthetic Shareholder')
      && subjects.length === 3);
  check('Section-4 identity fallback still excludes placeholders and later report narratives',
    !parties.some(x => /Fake Sanctions Match|^N\/A$/.test(x.name)));
}

/* Two distinct Asana customer records may legitimately share a trade name.
   The name-only entity deduper must not quietly screen only the first. */
{
  const collision = [
    {gid:'customer-a',name:'Synthetic Holdings LLC',notes:'SECTION 4 — IDENTIFICATIONS\nIndividual 1 — Director\nName: Synthetic Person A'},
    {gid:'customer-b',name:'synthetic holdings llc',notes:'SECTION 4 — IDENTIFICATIONS\nIndividual 1 — Director\nName: Synthetic Person B'},
  ];
  const both = parseSubjects(collision);
  check('two source task GIDs with one normalized entity name are both screened, never one skipped',
    both.length === 4 && ['customer-a', 'customer-b'].every(g => both.filter(x => x.gid === g).length === 2));
  check('different legal entity names still produce separate source records',
    parseSubjects([{gid:'customer-c',name:'Synthetic Company A'}, {gid:'customer-d',name:'Synthetic Company B'}]).length === 2);
}

const withPpl = parseSubjects([cddTask]);
check('parseSubjects emits the entity PLUS each principal as its own subject',
  withPpl.length === 3 &&
  withPpl[0].entityType === 'organisation' && withPpl[0].name === 'Amber International FZCO' &&
  withPpl.filter(x => x.entityType === 'individual').length === 2);
check('each individual subject carries the parent customer gid + role for the alert',
  withPpl.filter(x => x.entityType === 'individual').every(x => x.gid === '777' && x.parent === 'Amber International FZCO' && x.role && x.jurisdiction));
check('subjectLabel marks an individual with role + parent, entity stays plain',
  subjectLabel(withPpl.find(x => x.entityType === 'individual')).includes('[individual]') &&
  subjectLabel(withPpl[0]) === 'Amber International FZCO');

/* A CDD record states each party's kind ("Individual / Corporate: Company").
   Corporate shareholders were screened as individuals (their case asked for a
   DOB/passport), and every HR employee task was screened as an ORGANISATION
   (PEP hits read "entity type differs", no DOB/passport/nationality). Keys are
   unchanged so standing matches are not re-raised. */
{
  const mixed = parseSubjects([{ gid: '9', name: 'ZAVERI AND CO TRADING FZCO', notes:
    'SECTION 4 - IDENTIFICATIONS\n    Individual 1 - Shareholder\n    Name: PRANJIVANDAS ZAVERI LLP\n    Individual / Corporate: Company\n    Nationality: India\n'
    + '    Individual 2 - Director\n    Name: MITESH JITENDRA RAICHURA\n    Individual / Corporate: Individual\n    Nationality: India\n    Date of Birth / Registration: March 24, 1986\n'
    + 'SECTION 5 - PF\n' }]);
  const corp = mixed.find(x => x.name === 'PRANJIVANDAS ZAVERI LLP');
  const person = mixed.find(x => x.name === 'MITESH JITENDRA RAICHURA');
  check('a corporate shareholder is screened as an organisation, still linked to its customer and role',
    corp && corp.entityType === 'organisation' && corp.parent === 'ZAVERI AND CO TRADING FZCO' && corp.role === 'Shareholder'
    && corp.key === 'pranjivandas zaveri llp|ubo|9');
  check('a natural-person director stays an individual', person && person.entityType === 'individual');
  check('a corporate shareholder alert still names its customer',
    subjectLabel(corp) === 'PRANJIVANDAS ZAVERI LLP — Shareholder of ZAVERI AND CO TRADING FZCO [organisation]');
  const emp = parseEmployeeSubjects([{ gid: 'e1', completed: true, name: 'LUISA FERNANDA MEJIA LOPEZ', notes:
    'Name: Luisa Fernanda Mejia Lopez\nDate of Birth: November 05, 1992\nNationality: Colombia\nPassport number: AX514261\nExpiry Date: August 26, 2031\n' }]);
  check('an HR employee is screened as an individual employee with DOB, nationality and passport (key unchanged)',
    emp.length === 1 && emp[0].entityType === 'individual' && emp[0].role === 'Employee'
    && emp[0].dob === 'November 05, 1992' && emp[0].nationality === 'Colombia' && emp[0].passport === 'AX514261'
    && emp[0].key === 'luisa fernanda mejia lopez');
  const src = readFileSync(new URL('../scripts/sanctions-screen.mjs', import.meta.url), 'utf8');
  check('the employee population is fetched through the employee parser',
    /employees = await fetchAsanaEmployeeSubjects\(EMPLOYEE_PROJECT_GID/.test(src));
}

/* Records sharing one legal name are each screened under their own key.
   Until December 22, 2026 a single shared name stopped the whole run, which
   left EVERY customer unscreened. Without a gid it still fails closed. */
const dupA = { gid: 'A', name: 'Acme LLC', completed: false,
  notes: 'SECTION 4 — IDENTIFICATIONS\n    Individual 1 — Director\n    Name: Alpha Person\n    Nationality: India' };
const dupB = { gid: 'B', name: 'Acme LLC', completed: false,
  notes: 'SECTION 4 — IDENTIFICATIONS\n    Individual 1 — Director\n    Name: Bravo Person\n    Nationality: UAE' };
{
  const other = { gid: 'C', name: 'Other LLC', notes: '' };
  const rows = parseSubjects([dupA, dupB, other]);
  const ents = rows.filter(x => x.entityType === 'organisation');
  check('duplicate-named customers: both records and both sets of principals are screened',
    ents.filter(x => x.name === 'Acme LLC').map(x => x.gid).sort().join() === 'A,B'
    && rows.some(x => x.name === 'Alpha Person' && x.gid === 'A')
    && rows.some(x => x.name === 'Bravo Person' && x.gid === 'B')
    && new Set(rows.map(x => x.key)).size === rows.length);
  const keys = (t) => parseSubjects(t).map(x => x.key).sort().join('\n');
  check('duplicate-named customers: keys do not depend on source order', keys([dupA, dupB]) === keys([dupB, dupA]));
  check('duplicate-named customers: the record gid is the third key segment, and no record keeps the shared key',
    ents.filter(x => x.name === 'Acme LLC').every(x => x.key.split('|')[2] === x.gid)
    && !ents.some(x => x.key === normalizeName('Acme LLC')));
  check('duplicate-named customers: a uniquely named record keeps its plain key (state continuity)',
    ents.find(x => x.gid === 'C').key === normalizeName('Other LLC'));
  const nameless = { name: 'Acme LLC', notes: '' };
  const throws = (t) => { try { parseSubjects(t); return false; } catch { return true; } };
  check('duplicate-named customers: a record that would be omitted (GID-less namesake, repeated GID) still fails closed',
    throws([nameless, dupA]) && throws([dupA, dupB, nameless]) && throws([dupA, dupA]));

  /* A standing match under the old shared key is held, never cleared or
     transferred, and a match on one record does not mark the other. */
  const prev = { subjects: { [normalizeName('Acme LLC')]: { name: 'Acme LLC', band: 'high', topScore: 90, lists: [{ list: 'UN', hitName: 'ACME' }], lastSeen: '2026-12-20' } } };
  const res = ents.filter(x => x.name === 'Acme LLC').map(x => ({ ...x, band: x.gid === 'A' ? 'high' : '', topScore: x.gid === 'A' ? 90 : 0,
    recommendation: x.gid === 'A' ? 'review' : 'clear', lists: x.gid === 'A' ? [{ list: 'UN', hitName: 'ACME', score: 90 }] : [] }));
  const d = scr.diffState(prev, res, '2026-12-22', 0.8, ['UN']);
  check('duplicate-named customers: a prior match is held, and only the matching record alerts',
    d.cleared.length === 0 && d.notScreened.length === 1 && d.alerts.length === 1 && d.alerts[0].gid === 'A');

  const said = [];
  scr.warnSameNameRecords(rows, m => said.push(m));
  check('duplicate-named customers: the run warns with a count and never a name',
    said.length === 1 && said[0].startsWith('::warning') && said[0].includes('2 customer records') && !/acme/i.test(said[0]));
  const quiet = [];
  scr.warnSameNameRecords(parseSubjects([dupA, other]), m => quiet.push(m));
  check('duplicate-named customers: no warning when every name is unique', quiet.length === 0);
  check('duplicate-named customers: the report discloses them',
    /share a legal name/.test(scr.buildScreenReport([], [], '2026-12-22', { screened: 5, sameNameRecords: 2 }))
    && !/share a legal name/.test(scr.buildScreenReport([], [], '2026-12-22', { screened: 5, sameNameRecords: 0 })));
}
check('duplicate-named customers: each source record retains its own principal',
  parseSubjects([dupA]).some(x => x.name === 'Alpha Person' && x.gid === 'A') &&
  parseSubjects([dupB]).some(x => x.name === 'Bravo Person' && x.gid === 'B'));

/* Distinct unscreenable names retain distinct raw keys and MANUAL REVIEW.
   Identical raw names under different source GIDs are still a reconciliation
   collision, not permission to omit the second source record. */
const symbolTasks = [
  { gid: 'S1', name: '☠☠', completed: false, notes: '' },
  { gid: 'S2', name: '♛♛♛', completed: false, notes: '' },
];
const symbolSubs = parseSubjects(symbolTasks);
check('two distinct symbol-only customers BOTH survive parsing with distinct stable keys',
  symbolSubs.length === 2 && new Set(symbolSubs.map(x => x.key)).size === 2
  && symbolSubs.every(x => x.key && x.key.startsWith('raw:')));
const duplicateSymbolTask = { ...symbolTasks[0], gid: 'S3' };
check('same raw symbol name on distinct source GIDs keeps both records, in either order',
  [[symbolTasks[0], duplicateSymbolTask], [duplicateSymbolTask, symbolTasks[0]]]
    .every(t => new Set(parseSubjects(t).map(x => x.key)).size === 2));
const symbolIdx = buildIndex([{ id: 'o', name: 'OFAC SDN', names: ['SOME ENTITY LLC'] }]);
check('both symbol-only customers produce MANUAL REVIEW rows (neither silently dropped)',
  symbolSubs.every(x => {
    const r = normalizeResult(screenName(x.name, symbolIdx, 85), x);
    return r.key === x.key && r.recommendation === 'review' && r.lists[0].list === 'MANUAL REVIEW';
  }));

/* a principal whose name collides with a legal entity (or a same-named principal
   of another customer) must NOT be dropped — every recorded person is screened */
const collide = parseSubjects([
  { gid: 'A', name: 'Ali Hassan', completed: false, notes: '' },                       // entity named like a person
  { gid: 'B', name: 'Beta Trading FZE', completed: false,
    notes: 'SECTION 4 — IDENTIFICATIONS\n    Individual 1 — Director\n    Name: Ali Hassan\n' },  // UBO with the SAME name
  { gid: 'C', name: 'Gamma DMCC', completed: false,
    notes: 'SECTION 4 — IDENTIFICATIONS\n    Individual 1 — Director\n    Name: Ali Hassan\n' },  // another UBO, same name, different customer
]);
const aliSubjects = collide.filter(x => normalizeName(x.name) === normalizeName('Ali Hassan'));
check('name collision never drops a subject: entity + both UBOs all screened (3), keyed distinctly',
  aliSubjects.length === 3 && new Set(collide.map(x => x.key)).size === collide.length &&
  aliSubjects.filter(x => x.entityType === 'individual').length === 2);
check('the same person repeated under the SAME customer is deduped',
  parseSubjects([{ gid: 'D', name: 'Delta', completed: false,
    notes: 'SECTION 4 — IDENTIFICATIONS\n    Individual 1 — Director\n    Name: Sam Lee\n    Individual 2 — Shareholder\n    Name: Sam Lee\n' }])
    .filter(x => x.entityType === 'individual').length === 1);

/* ── hit/list entry normalisation (string OR object) ── */
check('normalizeHit handles a plain string list name', normalizeHit('OFAC SDN').list === 'OFAC SDN');
check('normalizeHit maps an object entry', (() => { const h = normalizeHit({ list: 'EU FSF', matchScore: 96, hitName: 'ACME' }); return h.list === 'EU FSF' && h.score === 96 && h.hitName === 'ACME'; })());

/* ── result normalisation (real engine shape) ── */
const kim = { name: 'Kim Jong Un', entityType: 'individual', topScore: 100, band: 'critical', hitCount: 0, recommendation: 'match', lists: [] };
const subjects = [{ key: normalizeName('Kim Jong Un'), name: 'Kim Jong Un', jurisdiction: 'KP', gid: '9' }];
const nr = normalizeResult(kim, subjects[0]);
check('normalizeResult maps band/score/recommendation and keeps subject jurisdiction',
  nr.band === 'critical' && nr.topScore === 100 && nr.recommendation === 'match' && nr.jurisdiction === 'KP' && nr.gid === '9');
const resp = normalizeScreenResponse({ results: [kim], count: 1 }, subjects);
check('normalizeScreenResponse reads {results:[…]} and re-keys to the subject', resp.results.length === 1 && resp.results[0].jurisdiction === 'KP');
check('normalizeScreenResponse propagates degraded', normalizeScreenResponse({ degraded: true, results: [] }).degraded === true);

/* ── materiality: trust the engine's recommendation, fall back to band/score/lists ── */
check('isMatch true on a "match" recommendation', isMatch(normalizeResult(kim)) === true);
check('isMatch false on a "clear" recommendation with no hits',
  isMatch(normalizeResult({ name: 'Trafigura PTE LTD', topScore: 12, band: 'low', recommendation: 'clear', lists: [] })) === false);
check('isMatch overrides a "clear" recommendation when there IS a list hit',
  isMatch(normalizeResult({ name: 'X', recommendation: 'clear', band: 'low', lists: ['OFAC SDN'] })) === true);
check('isMatch true on a high band with no recommendation',
  isMatch(normalizeResult({ name: 'Y', band: 'high', lists: [] })) === true);
check('isMatch true when score clears the threshold (0-100 vs 0.85)',
  isMatch(normalizeResult({ name: 'Z', topScore: 90, lists: [] })) === true);
check('isMatch false on a clean low-score subject',
  isMatch(normalizeResult({ name: 'Q', topScore: 30, band: 'low', recommendation: '', lists: [] })) === false);
check('DEFAULT_THRESHOLD is 0.85', DEFAULT_THRESHOLD === 0.85);

/* ── diff / state machine ── */
const listed = normalizeResult({ name: 'A Co', topScore: 96, band: 'high', hitCount: 1, recommendation: 'match', lists: [{ list: 'OFAC SDN', matchScore: 96 }] }, { key: 'a', name: 'A Co', jurisdiction: 'AE', gid: '1' });
const d1 = diffState({ updated: null, subjects: {} }, [listed], '2026-06-19', 0.85);
check('diffState flags a brand-new match', d1.alerts.length === 1 && d1.alerts[0].isNew === true && d1.alerts[0].name === 'A Co');
check('diffState records the match with firstSeen + signature', d1.nextState.subjects.a && d1.nextState.subjects.a.firstSeen === '2026-06-19' && !!d1.nextState.subjects.a.signature);

/* State record detail: `lists` stays the names-only array (signature/planner
   compatibility, pre-migration records) while gid/entityType/hits ADD the
   identity + evidence the case board was missing — entity cases titled
   CASE-XXXXXX with no customer link, and no matched designated name anywhere. */
check('diffState persists the subject gid/entityType and per-hit evidence detail',
  d1.nextState.subjects.a.gid === '1'
  && Array.isArray(d1.nextState.subjects.a.hits)
  && d1.nextState.subjects.a.hits[0].list === 'OFAC SDN'
  && d1.nextState.subjects.a.hits[0].score === 96
  && JSON.stringify(d1.nextState.subjects.a.lists) === '["OFAC SDN"]');
check('artifact hit detail (hitDetail) carries mechanism/confidence and drops junk rows',
  (() => {
    const d = hitDetail([{ list: 'OFAC SDN', hitName: 'ACME', score: 96, mechanism: 'fuzzy', confidence: 'STRONG' },
                         { carriedForward: true }, null]);
    return d.length === 1 && d[0].mechanism === 'fuzzy' && d[0].confidence === 'STRONG' && d[0].hitName === 'ACME';
  })());

/* Report-only ("every hit is a cleared false positive") must be recomputed
   AFTER carry-forward merges: a run whose sanctions hits are all whitelisted
   but that carries un-re-verified adverse-media evidence is NOT report-only —
   copying the flag closed the MLRO case on a live adverse signal. */
check('diffState: carried-forward adverse evidence defeats whitelistedOnly (case opens for a live signal)', (() => {
  const prior = diffState({ updated: null, subjects: {} },
    [normalizeResult({ name: 'W Co', topScore: 92, band: 'high', recommendation: 'match',
      lists: [{ list: 'OFAC SDN' }, { list: 'Adverse media (Google News)' }] }, { key: 'w', name: 'W Co' })],
    '2026-06-19', 0.85);
  const wlRun = normalizeResult({ name: 'W Co', topScore: 92, band: 'high', recommendation: 'match',
    lists: [{ list: 'OFAC SDN', whitelisted: true }] }, { key: 'w', name: 'W Co' });
  wlRun.whitelistedOnly = true;
  wlRun.enrichmentIncomplete = true;            // adverse-media lookup could not re-verify
  const next = diffState(prior.nextState, [wlRun], '2026-06-20', 0.85);
  const rec = next.nextState.subjects.w;
  return !!rec && rec.lists.includes('Adverse media (Google News)') && rec.whitelistedOnly !== true;
})());
check('diffState: a genuinely all-whitelisted run with nothing carried STAYS report-only', (() => {
  const wlRun = normalizeResult({ name: 'V Co', topScore: 92, band: 'high', recommendation: 'match',
    lists: [{ list: 'OFAC SDN', whitelisted: true }] }, { key: 'v', name: 'V Co' });
  wlRun.whitelistedOnly = true;
  const next = diffState({ updated: null, subjects: {} }, [wlRun], '2026-06-20', 0.85);
  return next.nextState.subjects.v.whitelistedOnly === true;
})());

const d2 = diffState(d1.nextState, [listed], '2026-06-20', 0.85);
check('diffState does NOT re-alert a standing (same-signature) match', d2.alerts.length === 0);
check('diffState preserves original firstSeen on a standing match', d2.nextState.subjects.a.firstSeen === '2026-06-19');

const escalated = normalizeResult({ name: 'A Co', topScore: 98, band: 'critical', recommendation: 'match', lists: [{ list: 'OFAC SDN' }, { list: 'EU FSF' }] }, { key: 'a', name: 'A Co' });
const d3 = diffState(d1.nextState, [escalated], '2026-06-20', 0.85);
check('diffState RE-alerts when the match changes (new list / escalated band)', d3.alerts.length === 1);

const cleanA = normalizeResult({ name: 'A Co', topScore: 10, band: 'low', recommendation: 'clear', lists: [] }, { key: 'a', name: 'A Co' });
const d4 = diffState(d1.nextState, [cleanA], '2026-06-21', 0.85);
check('diffState clears a subject that is no longer a match', d4.alerts.length === 0 && d4.cleared.length === 1 && !d4.nextState.subjects.a);

const d5 = diffState(d1.nextState, [{ key: 'a', name: 'A Co', errored: true }], '2026-06-20', 0.85);
check('diffState carries prior state forward for an errored subject (never false-clear)', d5.alerts.length === 0 && d5.cleared.length === 0 && !!d5.nextState.subjects.a);

/* A standing PEP/adverse-media (enrichment-only) match must NOT be cleared on a
   run whose enrichment lookup errored/was budget-skipped — it wasn't re-verified. */
const pepListed = normalizeResult({ name: 'P Co', topScore: 80, band: 'high', recommendation: 'review', lists: [{ list: 'PEP (Wikidata)', matchScore: 80 }] }, { key: 'p', name: 'P Co' });
const p1 = diffState({ updated: null, subjects: {} }, [pepListed], '2026-06-19', 0.85);
const pIncomplete = normalizeResult({ name: 'P Co', topScore: 0, band: 'low', recommendation: 'clear', lists: [] }, { key: 'p', name: 'P Co' });
pIncomplete.enrichmentIncomplete = true;
const p2 = diffState(p1.nextState, [pIncomplete], '2026-06-20', 0.85);
check('enrichment-only match is carried forward (not cleared) when the lookup could not be re-verified',
  p2.cleared.length === 0 && !!p2.nextState.subjects.p && p2.nextState.subjects.p.firstSeen === '2026-06-19');
/* …but once enrichment completes and genuinely clears, it IS cleared. */
const pClear = normalizeResult({ name: 'P Co', topScore: 0, band: 'low', recommendation: 'clear', lists: [] }, { key: 'p', name: 'P Co' });
const p3 = diffState(p1.nextState, [pClear], '2026-06-21', 0.85);
check('enrichment-only match clears normally once the lookup succeeds and returns no hit',
  p3.cleared.length === 1 && !p3.nextState.subjects.p);
/* A prior SANCTIONS hit still clears on genuine de-listing even if enrichment was incomplete. */
const sIncomplete = normalizeResult({ name: 'A Co', topScore: 0, band: 'low', recommendation: 'clear', lists: [] }, { key: 'a', name: 'A Co' });
sIncomplete.enrichmentIncomplete = true;
const d6 = diffState(d1.nextState, [sIncomplete], '2026-06-22', 0.85);
check('a prior sanctions hit (re-checked locally) still clears on de-listing despite incomplete enrichment',
  d6.cleared.length === 1 && !d6.nextState.subjects.a);

/* Degrade-loudly: a standing SANCTIONS match must NOT be auto-cleared when the
   list that produced it failed to load this run (coverage artefact, not a
   de-listing). */
const twoList = normalizeResult({ name: 'B Co', topScore: 95, band: 'high', recommendation: 'match',
  lists: [{ list: 'UK OFSI' }, { list: 'EU FSF' }] }, { key: 'b', name: 'B Co' });
const b1 = diffState({ updated: null, subjects: {} }, [twoList], '2026-06-19', 0.85, ['OFAC SDN', 'UK OFSI', 'EU FSF']);
const bClean = normalizeResult({ name: 'B Co', topScore: 0, band: 'low', recommendation: 'clear', lists: [] }, { key: 'b', name: 'B Co' });
// This run only OFAC loaded (UK OFSI + EU FSF failed) → subject no longer matches, but we did not re-verify it.
const bDegraded = diffState(b1.nextState, [bClean], '2026-06-20', 0.85, ['OFAC SDN']);
check('a standing sanctions match is carried forward when its originating list failed to load',
  bDegraded.cleared.length === 0 && !!bDegraded.nextState.subjects.b);
// Control: when every originating list DID load and the subject is clean, it clears normally.
const bFull = diffState(b1.nextState, [bClean], '2026-06-21', 0.85, ['OFAC SDN', 'UK OFSI', 'EU FSF']);
check('a standing sanctions match clears on de-listing when all its lists were screened',
  bFull.cleared.length === 1 && !bFull.nextState.subjects.b);

/* Every carry-forward must read as STILL ACTIVE (lastSeen = today): the case
   planner (screening-cases.mjs planCaseActions) auto-clears + completes the
   Asana case of any registry subject whose lastSeen is stale — with a false
   "not flagged" audit comment — and a cleared case never re-opens. */
check('carry-forward on a failed originating list marks the subject still-active (lastSeen bumped)',
  bDegraded.nextState.subjects.b.lastSeen === '2026-06-20');
check('carry-forward on incomplete enrichment marks the subject still-active (lastSeen bumped)',
  p2.nextState.subjects.p.lastSeen === '2026-06-20');
check('carry-forward on an errored subject marks it still-active with firstSeen intact',
  d5.nextState.subjects.a.lastSeen === '2026-06-20' && d5.nextState.subjects.a.firstSeen === '2026-06-19');

/* ── rendering ── */
check('matchSummary names band, score and lists', matchSummary(d1.alerts[0]).includes('HIGH') && matchSummary(d1.alerts[0]).includes('OFAC SDN'));
const report = buildScreenReport(d1.alerts, [], '2026-06-19', { screened: 42, degraded: true, errored: 1 });
check('report names the customer, the match and the governance note',
  report.includes('A Co') && report.includes('OFAC SDN') && report.includes('MLRO') && report.includes('four-eyes'));
check('report surfaces a degraded engine and unscreened subjects',
  report.includes('degraded') && report.includes('could not be screened'));
check('report with no alerts says no new matches', buildScreenReport([], [], '2026-06-19', { screened: 5 }).includes('No **new** sanctions/watchlist matches'));

const html = buildScreenHtml(d1.alerts, { runLink: 'https://example/run', today: '2026-06-19', degraded: true });
check('html alert is one rooted body with the customer + four-eyes note',
  html.startsWith('<body>') && html.endsWith('</body>') && html.includes('A Co') && html.includes(GOVERNANCE_NOTE.slice(0, 20)) && html.includes('degraded'));

const artifact = buildChangesArtifact(d1.alerts, '2026-06-19');
check('changes artifact carries {date,mode,changes[]} with the matched list',
  artifact.mode === 'screen' && artifact.changes.length === 1 && artifact.changes[0].status === 'new' && artifact.changes[0].lists.includes('OFAC SDN'));

/* ── Ongoing Monitoring — audit-trail note builders ── */
check('formatHumanDate renders ISO as "DD Mon YYYY"', formatHumanDate('2026-06-24') === '24 Jun 2026');
check('formatHumanDate is tolerant of junk', formatHumanDate('') === '' && formatHumanDate('2026-12-01') === '1 Dec 2026');

const amClear = buildAmPepNotes({ today: '2026-06-24', tomorrow: '2026-06-25', run: 'https://example/run', subjects: 325 });
check('AM/PEP CLEAR note shows the clear status and NONE results',
  amClear.includes('STATUS: ✅ CLEAR') && amClear.includes('New adverse media hits:       NONE') && amClear.includes('Subjects checked:             325'));
check('AM/PEP CLEAR note names the keyword count and next run',
  amClear.includes(AM_KEYWORD_COUNT + ' keywords') && amClear.includes('Next run: 2026-06-25'));

const amResults = [
  { key: 'a', name: 'Acme DMCC', lists: [{ list: 'Adverse media (Google News)', hitName: 'Acme probed for fraud [fraud]', score: 80 }] },
  { key: 'b', name: 'Beta FZE', lists: [{ list: 'PEP (Wikidata)', hitName: 'Jane Beta — minister', score: 90 }] }
];
const amHit = buildAmPepNotes({ today: '2026-06-24', tomorrow: '2026-06-25', subjects: 325,
  amHits: amResults.filter(r => r.lists.some(h => h.list.includes('Adverse media'))),
  pepHits: amResults.filter(r => r.lists.some(h => h.list.includes('PEP'))),
  newMatchKeys: ['a'],
  regUrl: 'https://app.asana.com/0/1/2' });
check('AM/PEP HIT note flags review, counts hits and lists each subject',
  amHit.includes('STATUS: ⚠ REVIEW REQUIRED') && amHit.includes('Adverse media hits:           1 (1 new, 0 standing)') &&
  amHit.includes('PEP identifications:          1 (0 new, 1 standing)') && amHit.includes('Acme DMCC') && amHit.includes('Beta FZE'));
check('AM/PEP HIT note tags each hit NEW or STANDING at subject level',
  /Acme DMCC.*\| NEW/.test(amHit) && /Beta FZE.*\| STANDING \(previously reported\)/.test(amHit));
check('AM/PEP HIT note links the Regulations alert when provided',
  amHit.includes('https://app.asana.com/0/1/2') && amHit.includes('see alert card in Regulations project'));
const amHitNoReg = buildAmPepNotes({ today: '2026-06-24', tomorrow: '2026-06-25', subjects: 325,
  amHits: amResults.slice(0, 1), pepHits: [] });
check('AM/PEP HIT note without a posted alert card claims neither the card nor a link',
  amHitNoReg.includes('STATUS: ⚠ REVIEW REQUIRED') && !amHitNoReg.includes('Regulations'));
check('AM/PEP HIT note without diff info counts hits without claiming they are new',
  !amHitNoReg.includes('New adverse media hits') && amHitNoReg.includes('Adverse media hits:           1') && !amHitNoReg.includes('| NEW'));

/* Module-state honesty: a switched-off module must never render ACTIVE with
   NONE results — that reads as a clearance no lookup ever produced. */
const amOff = buildAmPepNotes({ today: '2026-06-24', tomorrow: '2026-06-25', subjects: 325, amActive: false, pepActive: false });
check('AM/PEP note renders OFF (not ACTIVE) for disabled modules',
  amOff.includes('Adverse media module:         OFF (SCREEN_ADVERSE_MEDIA=0') &&
  amOff.includes('PEP module:                   OFF (SCREEN_PEP=0') && !amOff.includes('ACTIVE'));
check('AM/PEP note says NOT EVALUATED (never NONE) for a disabled module\'s results',
  amOff.includes('New adverse media hits:       NOT EVALUATED (module off)') &&
  amOff.includes('New PEP identifications:      NOT EVALUATED (module off)') && !amOff.includes('hits:       NONE'));
check('AM/PEP CLEAR status is qualified when a module was off (no blanket clear)',
  amOff.includes('STATUS: ✅ CLEAR (evaluated modules only — adverse media + PEP OFF, not cleared)'));
check('AM/PEP CLEAR status stays unqualified when every module ran',
  amClear.includes('STATUS: ✅ CLEAR') && !amClear.includes('evaluated modules only'));

/* Human-action rows: on a hit day they are OPEN WORK, not "N/A". */
check('AM/PEP HIT note marks MLRO action rows pending (never N/A)',
  amHit.includes('C. ACTIONS (MLRO — human decisions, not automated)') &&
  amHit.includes('EDD triggered:                pending MLRO review') && !amHit.includes('N/A'));
check('AM/PEP CLEAR note marks action rows not-required (no findings)',
  amClear.includes('EDD triggered:                not required (no new findings this run)'));
check('AM/PEP HIT note tracks false-positive review as pending disposition (no placeholder)',
  amHit.includes('False-positive review:        pending MLRO disposition') && !amHit.includes('[to be reviewed by MLRO]'));

/* CHANGED tag: a standing match that escalated this run must not read
   "previously reported". */
const amChanged = buildAmPepNotes({ today: '2026-06-24', tomorrow: '2026-06-25', subjects: 325,
  amHits: amResults.filter(r => r.lists.some(h => h.list.includes('Adverse media'))),
  pepHits: amResults.filter(r => r.lists.some(h => h.list.includes('PEP'))),
  newMatchKeys: ['a'], changedMatchKeys: ['b'] });
check('AM/PEP note tags an escalated standing match CHANGED, not previously-reported',
  /Beta FZE.*\| CHANGED \(escalated\/updated this run\)/.test(amChanged) && !/Beta FZE.*STANDING/.test(amChanged));
check('AM/PEP note counts changed matches separately when diff info allows',
  amChanged.includes('PEP identifications:          1 (0 new, 1 changed, 0 standing)'));

/* Coverage honesty on the alert/report surfaces. */
const covMeta = { screened: 42, loadedLists: ['OFAC SDN', 'UN Consolidated'], failures: ['EU FSF: HTTP 503'] };
const covReport = buildScreenReport(d1.alerts, [], '2026-06-19', covMeta);
check('report states the lists ACTUALLY loaded, not the configured scope as fact',
  covReport.includes('against 2 loaded list(s): OFAC SDN · UN Consolidated') && covReport.includes('Configured scope:'));
check('report names lists that did NOT load as unscreened',
  covReport.includes('Not loaded this run (their designations were NOT screened): EU FSF: HTTP 503'));
const covHtml = buildScreenHtml(d1.alerts, { today: '2026-06-19', loadedLists: ['OFAC SDN'], failures: ['UN: timeout'] });
check('html alert separates loaded-this-run from configured scope',
  covHtml.includes('Screened against (loaded this run):') && covHtml.includes('OFAC SDN')
  && covHtml.includes('Configured scope:') && covHtml.includes('Not loaded this run'));

/* ── threshold clamp (regression: SCREEN_MATCH_THRESHOLD=85 — screen.py's
   0-100 convention — became an effective cutoff of 8500 and silently cleared
   every fuzzy match; out-of-range values must fall back loudly) ── */
check('resolveThreshold accepts a valid MORE-SENSITIVE fraction', resolveThreshold(0.5) === 0.5 && resolveThreshold('0.8') === 0.8 && resolveThreshold(String(DEFAULT_THRESHOLD)) === DEFAULT_THRESHOLD);
check('resolveThreshold defaults when unset/blank', resolveThreshold(undefined) === DEFAULT_THRESHOLD && resolveThreshold('') === DEFAULT_THRESHOLD);
check('resolveThreshold rejects the 0-100 scale (85 → default, never 8500)', resolveThreshold('85') === DEFAULT_THRESHOLD);
check('resolveThreshold rejects zero, negatives and garbage', resolveThreshold('0') === DEFAULT_THRESHOLD && resolveThreshold('-1') === DEFAULT_THRESHOLD && resolveThreshold('abc') === DEFAULT_THRESHOLD);
/* ONE-WAY rule (champion/challenger): raising above the champion default needs
   the explicit override flag — a bare raise is rejected loudly to the default. */
{
  const orig = process.env.SCREEN_MATCH_THRESHOLD_ALLOW_RAISE;
  delete process.env.SCREEN_MATCH_THRESHOLD_ALLOW_RAISE;
  check('resolveThreshold rejects a bare raise above the champion default (one-way rule)',
    resolveThreshold('0.9') === DEFAULT_THRESHOLD && resolveThreshold('0.95') === DEFAULT_THRESHOLD);
  process.env.SCREEN_MATCH_THRESHOLD_ALLOW_RAISE = '1';
  check('resolveThreshold accepts a raise only with SCREEN_MATCH_THRESHOLD_ALLOW_RAISE=1',
    resolveThreshold('0.9') === 0.9);
  if (orig === undefined) delete process.env.SCREEN_MATCH_THRESHOLD_ALLOW_RAISE;
  else process.env.SCREEN_MATCH_THRESHOLD_ALLOW_RAISE = orig;
}
/* Shadow challenger resolver + band row: log-only evidence, never an alert. */
check('resolveShadowThreshold off when unset; validates the (0, threshold) range',
  resolveShadowThreshold(undefined, 0.85) === null
  && resolveShadowThreshold('0.80', 0.85) === 0.80
  && resolveShadowThreshold('0.85', 0.85) === null
  && resolveShadowThreshold('0.9', 0.85) === null
  && resolveShadowThreshold('80', 0.85) === null
  && resolveShadowThreshold('abc', 0.85) === null);
check('shadowBandRow captures a clear result inside the band and nothing else',
  shadowBandRow({ name: 'X', recommendation: 'clear', topScore: 82 }, 0.80, 0.85) !== null
  && shadowBandRow({ name: 'X', recommendation: 'clear', topScore: 79 }, 0.80, 0.85) === null
  && shadowBandRow({ name: 'X', recommendation: 'clear', topScore: 86 }, 0.80, 0.85) === null
  && shadowBandRow({ name: 'X', recommendation: 'sanctions-match', topScore: 82 }, 0.80, 0.85) === null
  && shadowBandRow({ name: 'X', recommendation: 'clear', topScore: 82 }, null, 0.85) === null);

/* ── OFAC alias fold (regression: sdn.csv carries only primary names; the aka
   file alt.csv was never fetched, so every SDN alias was unscreened) ── */
check('foldAliasSources merges alias names into the primary list under ITS name', (() => {
  const lists = [{ id: 'ofac-sdn', name: 'OFAC SDN', names: ['A CO'] }, { id: 'ofac-sdn-alt', name: 'OFAC aka', names: ['B CO', 'A CO'] }];
  const r = foldAliasSources(lists, [{ id: 'ofac-sdn-alt', name: 'OFAC aka', mergeInto: 'ofac-sdn' }]);
  return lists.length === 1 && lists[0].name === 'OFAC SDN' && lists[0].names.join('|') === 'A CO|B CO'
    && r.folded.length === 1 && r.notes.length === 0 && !lists[0].partial;
})());
check('foldAliasSources marks the primary PARTIAL when the alias file failed (alias coverage missing, noted)', (() => {
  const lists = [{ id: 'ofac-sdn', name: 'OFAC SDN', names: ['A CO'] }];
  const r = foldAliasSources(lists, [{ id: 'ofac-sdn-alt', name: 'OFAC aka', mergeInto: 'ofac-sdn' }]);
  return lists[0].partial === true && r.notes.length === 1 && /alias coverage degraded/.test(r.notes[0]);
})());
check('foldAliasSources never screens aliases ALONE when the primary list failed', (() => {
  const lists = [{ id: 'ofac-sdn-alt', name: 'OFAC aka', names: ['B CO'] }];
  const r = foldAliasSources(lists, [{ id: 'ofac-sdn-alt', name: 'OFAC aka', mergeInto: 'ofac-sdn' }]);
  return lists.length === 0 && r.notes.length === 1 && /NOT screened alone/.test(r.notes[0]);
})());
check('the shipped sources config wires alt.csv into the primary SDN list', (() => {
  const cfg = JSON.parse(readFileSync(join(ROOT, 'data/sanctions-sources.json'), 'utf8'));
  const alt = (cfg.sources || []).find(s => s.id === 'ofac-sdn-alt');
  return !!alt && alt.parser === 'ofacalt' && alt.mergeInto === 'ofac-sdn' && /alt\.csv/.test(alt.url);
})());

/* ── MANUAL REVIEW flow through the diff (screen.py parity: an unscreenable
   subject is a reviewable finding, never a clear — and never a permanently
   stuck one: the marker clears once the subject screens cleanly) ── */
const mrRow = normalizeResult({ name: 'Yu Li', topScore: 0, band: 'medium', recommendation: 'review',
  lists: [{ list: 'MANUAL REVIEW', score: 0 }] }, { key: 'y', name: 'Yu Li' });
check('a MANUAL REVIEW row is material (isMatch) — surfaced, not cleared', isMatch(mrRow) === true);
const mr1 = diffState({ updated: null, subjects: {} }, [mrRow], '2026-07-25', 0.85, ['OFAC SDN']);
check('MANUAL REVIEW alerts once and is recorded standing', mr1.alerts.length === 1 && mr1.nextState.subjects.y.lists.join() === 'MANUAL REVIEW');
check('a standing MANUAL REVIEW is not re-alerted daily', diffState(mr1.nextState, [mrRow], '2026-07-26', 0.85, ['OFAC SDN']).alerts.length === 0);
const mrClean = normalizeResult({ name: 'Yu Li', topScore: 10, band: 'low', recommendation: 'clear', lists: [] }, { key: 'y', name: 'Yu Li' });
const mr2 = diffState(mr1.nextState, [mrClean], '2026-07-27', 0.85, ['OFAC SDN']);
check('MANUAL REVIEW clears once the subject screens cleanly (a local marker is no "unloaded list")',
  mr2.cleared.length === 1 && !mr2.nextState.subjects.y);

/* ── enrichment evidence carried through a lookup failure (regression: a
   sanctions+PEP standing match whose PEP lookup errored lost the PEP evidence
   from state AND fired a spurious "changed match" alert) ── */
const mixedPrior = normalizeResult({ name: 'M Co', topScore: 96, band: 'high', recommendation: 'sanctions-match',
  lists: [{ list: 'OFAC SDN', matchScore: 96 }, { list: 'PEP (Wikidata)', matchScore: 80 }] }, { key: 'm', name: 'M Co' });
const mx1 = diffState({ updated: null, subjects: {} }, [mixedPrior], '2026-07-25', 0.85, ['OFAC SDN']);
const sanctionsOnly = normalizeResult({ name: 'M Co', topScore: 96, band: 'high', recommendation: 'sanctions-match',
  lists: [{ list: 'OFAC SDN', matchScore: 96 }] }, { key: 'm', name: 'M Co' });
sanctionsOnly.enrichmentIncomplete = true;
const mx2 = diffState(mx1.nextState, [sanctionsOnly], '2026-07-26', 0.85, ['OFAC SDN']);
check('an errored enrichment lookup neither drops the PEP evidence nor fires a spurious changed-alert',
  mx2.alerts.length === 0 && mx2.nextState.subjects.m.lists.sort().join() === 'OFAC SDN,PEP (Wikidata)');
const sanctionsOnlyOk = normalizeResult({ name: 'M Co', topScore: 96, band: 'high', recommendation: 'sanctions-match',
  lists: [{ list: 'OFAC SDN', matchScore: 96 }] }, { key: 'm', name: 'M Co' });
const mx3 = diffState(mx1.nextState, [sanctionsOnlyOk], '2026-07-26', 0.85, ['OFAC SDN']);
check('once enrichment completes and the PEP hit is gone, the record updates (one changed-alert)',
  mx3.alerts.length === 1 && mx3.nextState.subjects.m.lists.join() === 'OFAC SDN');

/* ── "not re-checked" must never read as "checked and clear" ──────────────────
   Three routes to the same false negative, all of which ended in the record
   being DELETED and its MLRO case auto-completed with the comment "not flagged
   by the … screening run" — a false statement in a ten-year audit trail, and a
   completed case never re-opens. */
const ALL_SIGNALS = ['Adverse media (Google News)', 'PEP (Wikidata)', 'Interpol Red Notice'];
const mixedStanding = () => ({ updated: null, subjects: { m: {
  name: 'M Co', band: 'high', topScore: 96, recommendation: 'sanctions-match',
  lists: ['OFAC SDN', 'PEP (Wikidata)'], signature: 's', firstSeen: '2026-07-01', lastSeen: '2026-07-25' } } });
const clearRow = (extra = {}) => Object.assign(normalizeResult(
  { name: 'M Co', topScore: 0, band: 'low', recommendation: 'clear', lists: [] },
  { key: 'm', name: 'M Co' }), extra);

// 1. MIXED prior whose SANCTIONS half genuinely clears while enrichment was
//    budget-skipped. The old guard required prior.lists.EVERY(enrichment), so a
//    mixed prior fell through it and the unverified PEP evidence was deleted.
const un1 = diffState(mixedStanding(), [clearRow({ enrichmentIncomplete: true })],
  '2026-07-26', 0.85, ['OFAC SDN'], ALL_SIGNALS);
check('a MIXED standing match is not wiped when enrichment could not be re-verified',
  un1.cleared.length === 0 && !!un1.nextState.subjects.m
  && un1.nextState.subjects.m.lists.includes('PEP (Wikidata)'));

// 2. The enrichment MODULE was switched off (SCREEN_PEP=0 — the knob most
//    likely to be reached for DURING a Wikidata outage). No lookup runs, so no
//    per-subject flag is set and the row is indistinguishable from a verified
//    clear: every PEP-derived match in the book cleared at once.
const un2 = diffState(mixedStanding(), [clearRow({ enrichmentIncomplete: false })],
  '2026-07-26', 0.85, ['OFAC SDN'], ['Adverse media (Google News)']);   // PEP not evaluated
check('a standing match is not cleared by a signal whose MODULE did not run',
  un2.cleared.length === 0 && !!un2.nextState.subjects.m);

// 3. The subject left the fetched population entirely (task completed, renamed,
//    deleted, or a project GID narrowed). diffState only iterates `results`, so
//    the subject kept a stale lastSeen that the case planner reads as
//    "no longer flagged" and auto-completes on.
const un3 = diffState(mixedStanding(), [], '2026-07-26', 0.85, ['OFAC SDN'], ALL_SIGNALS);
check('a subject that left the population is HELD, not cleared',
  un3.cleared.length === 0 && !!un3.nextState.subjects.m);
check('its case is kept open (lastSeen bumped) and the reason recorded',
  un3.nextState.subjects.m.lastSeen === '2026-07-26'
  && un3.nextState.subjects.m.notScreenedOn === '2026-07-26');
check('the population change is surfaced to the caller, not silently absorbed',
  un3.notScreened.length === 1 && un3.notScreened[0].key === 'm'
  && un3.notScreened[0].lastScreened === '2026-07-25');

// CONTROL — the guards must not freeze state forever: a genuine de-listing,
// fully re-screened with every signal evaluated, must STILL clear.
const un4 = diffState(mixedStanding(), [clearRow({ enrichmentIncomplete: false })],
  '2026-07-26', 0.85, ['OFAC SDN'], ALL_SIGNALS);
check('a genuine de-listing still clears when everything WAS re-verified',
  un4.cleared.length === 1 && !un4.nextState.subjects.m);
// Back-compat: callers that pass no evaluatedSignals (external engine path,
// older tests) keep the previous behaviour — the guard is inactive, not fatal.
const un5 = diffState(mixedStanding(), [clearRow({ enrichmentIncomplete: false })],
  '2026-07-26', 0.85, ['OFAC SDN']);
check('omitting evaluatedSignals leaves behaviour unchanged (guard inactive)',
  un5.cleared.length === 1);

/* ── hardening audit 2026-08-05: match-branch module-off + narrowed-coverage
   carry-forward (findings 2/7 + 1/3/6), and the OFAC latin-1 decode (finding 4) ── */
// Finding 2/7: a STILL-MATCHING subject (OFAC hit present) whose PEP MODULE was
// off this run must not have its standing PEP evidence silently erased — the
// clear-branch already guarded this, the match-branch did not.
const mmPrior = diffState({ updated: null, subjects: {} }, [mixedPrior], '2026-07-25', 0.85, ['OFAC SDN'], ALL_SIGNALS);
const stillMatchPepOff = normalizeResult({ name: 'M Co', topScore: 96, band: 'high', recommendation: 'sanctions-match',
  lists: [{ list: 'OFAC SDN', matchScore: 96 }] }, { key: 'm', name: 'M Co' });
const mmOff = diffState(mmPrior.nextState, [stillMatchPepOff], '2026-07-26', 0.85, ['OFAC SDN'],
  ['Adverse media (Google News)', 'Interpol Red Notice']);   // PEP module not evaluated
check('match-branch: a still-matching subject keeps its PEP evidence when the PEP module was off (finding 2/7)',
  mmOff.alerts.length === 0 && mmOff.nextState.subjects.m.lists.sort().join() === 'OFAC SDN,PEP (Wikidata)');
// Finding 2/7 band: an enrichment-driven prior band must not silently downgrade
// when the module that drove it was off this run.
const amBandPrior = diffState({ updated: null, subjects: {} },
  [normalizeResult({ name: 'B Co', topScore: 90, band: 'high', recommendation: 'sanctions-match',
    lists: [{ list: 'OFAC SDN', matchScore: 90 }, { list: 'Adverse media (Google News)', matchScore: 85 }] }, { key: 'b', name: 'B Co' })],
  '2026-07-25', 0.85, ['OFAC SDN'], ALL_SIGNALS);
const amBandOff = diffState(amBandPrior.nextState,
  [normalizeResult({ name: 'B Co', topScore: 90, band: 'medium', recommendation: 'sanctions-match',
    lists: [{ list: 'OFAC SDN', matchScore: 90 }] }, { key: 'b', name: 'B Co' })],
  '2026-07-26', 0.85, ['OFAC SDN'], ['PEP (Wikidata)']);   // adverse-media module off
check('match-branch: a prior band driven up by an off-module signal is preserved, not downgraded',
  amBandOff.nextState.subjects.b.band === 'high');

// Findings 1/3/6: a standing adverse-media match must NOT clear on a NARROWED
// (budget-rotated / disclosed-partial) sweep — the originating edition may not
// have been queried; r.unverified names the signal that was not re-checked.
const amStanding = () => ({ updated: null, subjects: { a: {
  name: 'A Co', band: 'medium', topScore: 75, recommendation: 'review',
  lists: ['Adverse media (Google News)'], signature: 'x', firstSeen: '2026-07-01', lastSeen: '2026-07-25' } } });
const amClearNarrowed = Object.assign(
  normalizeResult({ name: 'A Co', topScore: 0, band: 'low', recommendation: 'clear', lists: [] }, { key: 'a', name: 'A Co' }),
  { unverified: ['Adverse media (Google News)'] });
const an1 = diffState(amStanding(), [amClearNarrowed], '2026-07-26', 0.85, ['OFAC SDN'], ALL_SIGNALS);
check('clear-branch: a standing adverse-media match is HELD on a narrowed/budget-rotated sweep (findings 1/3/6)',
  an1.cleared.length === 0 && !!an1.nextState.subjects.a);
// CONTROL: a FULL sweep that re-verified the story is gone must still clear it —
// the guard preserves recall, it must not freeze adverse-media matches forever.
const an2 = diffState(amStanding(),
  [normalizeResult({ name: 'A Co', topScore: 0, band: 'low', recommendation: 'clear', lists: [] }, { key: 'a', name: 'A Co' })],
  '2026-07-26', 0.85, ['OFAC SDN'], ALL_SIGNALS);
check('clear-branch: a standing adverse-media match DOES clear once a full sweep re-verifies it gone',
  an2.cleared.length === 1 && !an2.nextState.subjects.a);
// Match-branch narrowed carry-forward: still-matching OFAC, adverse narrowed.
const amMixStanding = diffState({ updated: null, subjects: {} },
  [normalizeResult({ name: 'C Co', topScore: 96, band: 'high', recommendation: 'sanctions-match',
    lists: [{ list: 'OFAC SDN', matchScore: 96 }, { list: 'Adverse media (Google News)', matchScore: 85 }] }, { key: 'c', name: 'C Co' })],
  '2026-07-25', 0.85, ['OFAC SDN'], ALL_SIGNALS);
const amMixNarrowed = Object.assign(
  normalizeResult({ name: 'C Co', topScore: 96, band: 'high', recommendation: 'sanctions-match',
    lists: [{ list: 'OFAC SDN', matchScore: 96 }] }, { key: 'c', name: 'C Co' }),
  { unverified: ['Adverse media (Google News)'] });
const amMix = diffState(amMixStanding.nextState, [amMixNarrowed], '2026-07-26', 0.85, ['OFAC SDN'], ALL_SIGNALS);
check('match-branch: a narrowed adverse-media sweep keeps the standing adverse hit, no spurious alert',
  amMix.alerts.length === 0 && amMix.nextState.subjects.c.lists.includes('Adverse media (Google News)'));

// Finding 4: OFAC SDN/alt must be decoded latin-1 (screen.py does; the JS
// r.text() UTF-8 path mangled every ñ/accented designation into a split token).
const _ofacSrc = JSON.parse(readFileSync(join(ROOT, 'data/sanctions-sources.json'), 'utf8'));
check('OFAC SDN + alt.csv declare charset latin1 so fetchListBody decodes them like screen.py (finding 4)',
  _ofacSrc.sources.find(s => s.id === 'ofac-sdn').charset === 'latin1'
  && _ofacSrc.sources.find(s => s.id === 'ofac-sdn-alt').charset === 'latin1');
const _pena = Buffer.from('PEÑA', 'latin1');
check('latin1 decode preserves the ñ token (→ pena); the old UTF-8 decode split it (finding 4)',
  normalizeName(new TextDecoder('latin1').decode(_pena)) === normalizeName('PENA')
  && normalizeName(new TextDecoder('utf-8').decode(_pena)) !== normalizeName('PENA'));

/* ── wiring pins: red unscreened bail + retry/liveness contract ── */
const screenSrc = readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8');
const screenYml = readFileSync(join(ROOT, '.github/workflows/sanctions-screen.yml'), 'utf8');
const retryYml = readFileSync(join(ROOT, '.github/workflows/control-retry.yml'), 'utf8');
const bailBlock = screenSrc.match(/function bailUnscreened[\s\S]*?\n\}/);
check('bailUnscreened turns the run RED via process.exitCode (green bail suppressed control-retry + freshness)',
  !!bailBlock && /process\.exitCode = 1/.test(bailBlock[0]) && !/process\.exit\(/.test(bailBlock[0]));
check('the issue step is always()-guarded so it still fires after the red bail',
  /if: always\(\) && \(steps\.screen\.outputs\.screen_error == 'true'/.test(screenYml));
check('control-retry heals on missing SUCCESS (a red bail is now re-dispatched)',
  /conclusion.*success/.test(retryYml) && /sanctions-screen\.yml/.test(retryYml));
check('operational sanctions screen is schedule/manual only — code pushes are validated by CI instead',
  !/^\s*push:/m.test(screenYml)
  && /^\s*schedule:/m.test(screenYml)
  && /^\s*workflow_dispatch:/m.test(screenYml));
check('sanctions runtime concurrency cannot be confused with source-code validation runs',
  /group:\s*sanctions-screen-runtime/.test(screenYml)
  && /cancel-in-progress:\s*false/.test(screenYml));

/* ── contract pin: the Asana credential is checked where Asana is CALLED, not
   at import. screen.py used to read ASANA_TOKEN with an unguarded
   os.environ[...] at module load, so every consumer that only wanted the
   matcher had to inject a placeholder credential (this workflow, the fuzz and
   benchmark CI steps, and the daily-screen runner all did). It now accepts
   either env name, resolves to '' when neither is set, and refuses the call
   inside asana_request() — so a matcher-only consumer holds NO credential, and
   an unauthenticated Asana call is still impossible. Both halves are pinned:
   drop the guard and an unauthenticated read would parse as zero customers and
   file as an all-clear. ── */
const screenPy = readFileSync(join(ROOT, 'screen.py'), 'utf8');
check('screen.py accepts either ASANA_ACCESS_TOKEN or ASANA_TOKEN and does not KeyError at import',
  /ASANA_TOKEN\s*=\s*os\.environ\.get\("ASANA_TOKEN"\)\s*or\s*os\.environ\.get\("ASANA_ACCESS_TOKEN"\)\s*or\s*""/.test(screenPy)
  /* the subscript READ is what raised KeyError; the write-back that normalises
     the resolved value onto one name is deliberate and must stay allowed */
  && !/=\s*os\.environ\["ASANA_TOKEN"\]/.test(screenPy));
const asanaReq = screenPy.match(/def asana_request\([\s\S]*?\n    kw\.setdefault\("headers"/);
check('asana_request refuses to call Asana without a credential (the check the import used to do)',
  !!asanaReq && /if not ASANA_TOKEN:/.test(asanaReq[0]) && /raise SystemExit/.test(asanaReq[0]));
const eocnYml = readFileSync(join(ROOT, '.github/workflows/eocn-reconcile.yml'), 'utf8');
const reconcileStep = eocnYml.match(/- name: Reconcile the local list[\s\S]*?(?=\n {6}- name: )/);
check('the matcher-only eocn-reconcile step now holds no Asana credential at all',
  !!reconcileStep && !/ASANA_TOKEN:/.test(reconcileStep[0]));

/* ── Per-source coverage floors (minNames) ────────────────────────────────────
   A list parsing far below its known size is the 0-names false-negative class
   (truncated download / parser drift), not a mass de-listing. The engine marks
   it partial + degraded; these pin the classifier and that the registries
   actually carry floors — a floor that exists but is configured nowhere is the
   multi-homing bug class again. */
check('belowFloor: under the floor classifies as truncated',
  belowFloor({ minNames: 9000 }, Array.from({ length: 50 }, (_, i) => 'N' + i)));
check('belowFloor: at/above the floor passes',
  !belowFloor({ minNames: 3 }, ['A', 'B', 'C']));
check('belowFloor: a source with no floor never classifies (alias files, curated extras)',
  !belowFloor({}, []) && !belowFloor(null, null));
const srcReg = JSON.parse(readFileSync(join(ROOT, 'data/sanctions-sources.json'), 'utf8')).sources;
const extraReg = JSON.parse(readFileSync(join(ROOT, 'data/sanctions-extra.json'), 'utf8')).sources;
for (const s of srcReg.filter(s => !s.mergeInto)) {
  check(`sources registry: ${s.id} carries a coverage floor`, Number(s.minNames) > 0);
}
for (const s of extraReg.filter(s => s.enabled !== false && !s.optional)) {
  check(`extra registry: enabled non-optional ${s.id} carries a coverage floor`, Number(s.minNames) > 0);
}
check('the optional internal watchlist carries NO floor (empty is a valid state)',
  !extraReg.find(s => s.id === 'internal-watchlist').minNames);

/* ── A truncated ALIAS file must not read as full coverage ────────────────────
   Alias sources were exempted from floors on the theory that the fold's
   `partial` machinery covered them. It does not: that machinery only fires when
   the alias file is TOTALLY ABSENT. A truncated-but-nonzero alt.csv (partial
   body, or an OFAC column shift) folded into the primary as if complete — and
   because alias hits are recorded under the PRIMARY list's name, an
   alias-derived standing match then cleared as though re-verified, with its
   MLRO case auto-completed. Two halves, both needed. */
const aliasSrc = srcReg.find(s => s.id === 'ofac-sdn-alt');
check('the alias file carries its own coverage floor', Number(aliasSrc.minNames) > 0);
check('a truncated alias parse is below that floor',
  belowFloor(aliasSrc, Array.from({ length: 800 }, (_, i) => 'A' + i)));
check('a healthy alias parse is not',
  !belowFloor(aliasSrc, Array.from({ length: 17000 }, (_, i) => 'A' + i)));
// The fold splices the alias row out, so a `partial` flag on it must be
// PROPAGATED onto the primary or it vanishes silently.
const _fl = [{ id: 'ofac-sdn', name: 'US OFAC — SDN list (CSV)', names: ['REAL PRIMARY'] },
             { id: 'ofac-sdn-alt', name: 'US OFAC — SDN a.k.a. list (alt.csv)', names: ['ONE ALIAS'], partial: true }];
const _fold = foldAliasSources(_fl, srcReg);
check('reduced alias coverage marks the PRIMARY partial (it survives the fold)',
  _fl[0].partial === true);
check('and says so, so the report is not silently narrower',
  _fold.notes.some(n => /INCOMPLETE a\.k\.a\./.test(n)));
// A fully-loaded alias must NOT mark the primary partial, or every run degrades.
const _fl2 = [{ id: 'ofac-sdn', name: 'US OFAC — SDN list (CSV)', names: ['REAL PRIMARY'] },
              { id: 'ofac-sdn-alt', name: 'US OFAC — SDN a.k.a. list (alt.csv)', names: ['ALIAS ONE'] }];
foldAliasSources(_fl2, srcReg);
check('a COMPLETE alias fold leaves the primary fully re-verified',
  !_fl2[0].partial && _fl2[0].names.includes('ALIAS ONE'));
// End-to-end: partial primary must be excluded from screenedLists, which is what
// makes diffState carry standing matches instead of clearing them.
const _screened = [_fl[0]].filter(L => !L.partial).map(L => L.name);
check('a partial primary is excluded from screenedLists (matches carried, not cleared)',
  _screened.length === 0);

/* ── same-day Ongoing-Monitoring dedup is DIRECTION-AWARE ──
   Both card names carry the words "Adverse Media", so the old flat
   date + keyword match treated CLEAR and HIT as interchangeable: whichever
   landed first suppressed the other. A run earlier in the day that found
   nothing — or found nothing because its feed was degraded — therefore
   suppressed a later run's HIT card, leaving Ongoing Monitoring showing CLEAR
   for a day on which hits were found. Reachable via workflow_dispatch or a
   re-run, i.e. exactly what you do after noticing a degraded run. */
const _omDate = '29 Jul 2026';
const _omClear = 'Adverse Media & PEP — CLEAR — ' + _omDate;
const _omHit = '\u26a0 Adverse Media / PEP HIT — ' + _omDate + ' — 3 subject(s)';

check('a HIT card is POSTED even though today already has a CLEAR card',
  omCardToSkip([_omClear], _omDate, true) === null);
check('a CLEAR card does not repeat over today\'s CLEAR card',
  omCardToSkip([_omClear], _omDate, false) === _omClear);
check('nothing supersedes a HIT card — a later HIT run does not duplicate it',
  omCardToSkip([_omHit], _omDate, true) === _omHit);
check('a CLEAR card never overwrites the day after a HIT was reported',
  omCardToSkip([_omHit], _omDate, false) === _omHit);
check('with both cards present, a further HIT run is redundant',
  omCardToSkip([_omClear, _omHit], _omDate, true) === _omHit);
check('an empty project posts the first card of the day (CLEAR)',
  omCardToSkip([], _omDate, false) === null);
check('an empty project posts the first card of the day (HIT)',
  omCardToSkip([], _omDate, true) === null);
// The boundary guard the original dedup already had must survive: "9 Jul 2026"
// is a substring of "19 Jul 2026".
check('another day\'s card never dedupes today',
  omCardToSkip(['Adverse Media & PEP — CLEAR — 9 Jul 2026'], _omDate, true) === null);
check('a same-prefix date does not collide (9 Jul vs 19 Jul)',
  omCardToSkip(['Adverse Media & PEP — CLEAR — 19 Jul 2026'], '9 Jul 2026', false) === null);
// Unrelated Ongoing-Monitoring cards on the same date must not dedupe either.
check('an unrelated same-day OM card does not suppress the AM/PEP card',
  omCardToSkip(['Quarterly review — ' + _omDate], _omDate, true) === null);

/* ── Cleared-FP registry (whitelist) — demote, never suppress ── */
const _wlCurated = [{ subject_key: 'acme llc', hit_name: 'ACME L.L.C.', list: 'US OFAC — SDN list (CSV)',
  cleared_by: 'MLRO', cleared_at: '2026-08-01', case_gid: '123', reason: 'different entity, disambiguated' }];
const _wlCases = { 'bravo|ubo|999': { taskGid: 't1', disposition: { kind: 'false-positive', at: '2026-08-02', caseGid: 't1',
  hits: [{ hitName: 'BRAVO TRADING', list: 'UK OFSI — Consolidated list of targets (CSV)' }] } } };
const _wl = buildWhitelistMap(_wlCurated, _wlCases);
check('whitelist map holds curated + disposition pairs', _wl.size === 2);
check('whitelist key normalises the designated name (punctuation churn survives)',
  whitelistKey('acme llc', 'ACME L.L.C.', 'US OFAC — SDN list (CSV)')
  === whitelistKey('acme llc', 'ACME LLC', 'US OFAC — SDN list (CSV)'));
const _wlHits = [
  { list: 'US OFAC — SDN list (CSV)', hitName: 'ACME L.L.C.', score: 90 },
  { list: 'UN Security Council — Consolidated list (XML)', hitName: 'OTHER NAME', score: 70 }];
check('applyWhitelist annotates ONLY the cleared pair — the other hit is untouched',
  applyWhitelist('acme llc', _wlHits, _wl) === 1
  && _wlHits[0].whitelisted === true && _wlHits[0].clearedVia === 'registry file'
  && !_wlHits[1].whitelisted);
check('a disposition-sourced pair cites its case as evidence',
  _wl.get(whitelistKey('bravo|ubo|999', 'BRAVO TRADING', 'UK OFSI — Consolidated list of targets (CSV)')).clearedVia === 'case t1');
check('normalizeHit carries the whitelist annotation through the rebuild',
  (() => { const h = normalizeHit({ list: 'L', hitName: 'N', score: 80, whitelisted: true, clearedVia: 'case t1' });
    return h.whitelisted === true && h.clearedVia === 'case t1'; })());
check('hitDetail persists the whitelist annotation into the state record',
  (() => { const d = hitDetail([{ list: 'L', hitName: 'N', score: 80, whitelisted: true, clearedAt: '2026-08-01' }]);
    return d[0].whitelisted === true && d[0].clearedAt === '2026-08-01'; })());

/* ── OFAC-API second-opinion parser (shape-tolerant, unavailable ≠ clear) ── */
check('OFAC-API: matches present → corroborated with count + top score',
  (() => { const p = parseOfacApiResponse({ results: [{ name: 'X', matches: [{ score: 92 }, { score: 71 }] }] });
    return p.status === 'corroborated' && p.matchCount === 2 && p.topScore === 92; })());
check('OFAC-API: empty matches → no-match (never silently corroborated)',
  parseOfacApiResponse({ results: [{ name: 'X', matches: [] }] }).status === 'no-match');
check('OFAC-API: error payload → unavailable with the reason',
  (() => { const p = parseOfacApiResponse({ errorMessage: 'invalid api key' });
    return p.status === 'unavailable' && p.error.includes('invalid api key'); })());
check('OFAC-API: unrecognised shape → unavailable, never a guess',
  parseOfacApiResponse({ totally: 'different' }).status === 'unavailable');
check('OFAC-API: non-object → unavailable', parseOfacApiResponse(null).status === 'unavailable');

/* ── Ad-hoc batch screening (scripts/batch-screen.mjs — pure parts) ── */
const { parseNamesInput, buildBatchReport } = await import('./../scripts/batch-screen.mjs');
check('batch: header-aware CSV takes the name column',
  JSON.stringify(parseNamesInput('country,name\nAE,"ACME LLC"\nSG,Bravo')) === '["ACME LLC","Bravo"]');
check('batch: plain one-per-line list works, blanks dropped',
  JSON.stringify(parseNamesInput('ACME LLC\n\nBravo Trading\n')) === '["ACME LLC","Bravo Trading"]');
check('batch: empty input yields no names', parseNamesInput('').length === 0);
const _batchRep = buildBatchReport(
  [{ name: 'A|B', band: 'high', topScore: 90, recommendation: 'sanctions-match',
     lists: [{ list: 'US OFAC — SDN list (CSV)', hitName: 'A', score: 90 }] },
   { name: 'Clean Co', band: 'low', topScore: 0, recommendation: 'clear', lists: [] }],
  { date: '2026-08-05', threshold: 85, listsLoaded: 10,
    failures: ['UN Security Council — fetch failed'], governanceNote: 'GOV-NOTE' });
check('batch report: counts, pipe-escaping, clear rows, governance note',
  _batchRep.includes('1 of 2 name(s)') && _batchRep.includes('A\\|B')
  && _batchRep.includes('no list match') && _batchRep.includes('GOV-NOTE'));
check('batch report: a pre-escaped backslash-pipe cannot re-arm the pipe (CodeQL)',
  buildBatchReport([{ name: 'X\\|Y', band: 'low', topScore: 0, recommendation: 'clear', lists: [] }],
    { date: '2026-08-05', threshold: 85, listsLoaded: 10, failures: [], governanceNote: '' })
    .includes('X\\\\\\|Y'));
check('batch report: failed lists are disclosed as reduced coverage',
  _batchRep.includes('Reduced coverage') && _batchRep.includes('UN Security Council — fetch failed'));

/* ── yente benchmark (experimental, shadow-only — pure functions) ── */
const yb = await import('./../scripts/yente-bench.mjs');
const _e1 = yb.ftmEntity('ACME Trading LLC', 'r001');
check('yente: ftmEntity id is stable, prefixed, and seed-derived',
  /^hb-[0-9a-f]{16}$/.test(_e1.id) && _e1.id === yb.ftmEntity('ACME Trading LLC', 'r001').id
  && _e1.id !== yb.ftmEntity('ACME Trading LLC', 'r002').id);
check('yente: ftmEntity carries name + sanction topic on LegalEntity',
  _e1.schema === 'LegalEntity' && _e1.properties.name[0] === 'ACME Trading LLC'
  && _e1.properties.topics[0] === 'sanction');
check('yente: manifest declares the custom dataset and its container path',
  yb.buildManifest('/data/hawkeye-bench.ftm.json').includes(`name: ${yb.DATASET}`)
  && yb.buildManifest('/data/hawkeye-bench.ftm.json').includes('path: /data/hawkeye-bench.ftm.json')
  && yb.buildManifest('/data/x').includes('self-generated'));
check('yente: matchQuery wraps the subject as a LegalEntity name query',
  JSON.stringify(yb.matchQuery('Bob')) === '{"schema":"LegalEntity","properties":{"name":["Bob"]}}');
const _ybPairs = [
  { subject: 'A', mechanism: 'exact' }, { subject: 'B', mechanism: 'alias' },
  { subject: 'C', mechanism: 'alias' }];
const _ybNegs = [{ subject: 'N1' }, { subject: 'N2' }];
const _ybRes = new Map([['A', 0.9], ['B', 0.65], ['C', 0.4], ['N1', 0.75], ['N2', 0.1]]);
const _ybEval = yb.evaluate(_ybPairs, _ybNegs, _ybRes, 0.6);
check('yente: evaluate scores recall and false positives at the threshold',
  _ybEval.recall.hits === 2 && _ybEval.recall.total === 3
  && _ybEval.false_positives.fps === 1 && _ybEval.false_positives.total === 2);
check('yente: evaluate breaks recall down by mechanism',
  _ybEval.recall.by_mechanism.exact.hits === 1 && _ybEval.recall.by_mechanism.alias.hits === 1
  && _ybEval.recall.by_mechanism.alias.total === 2);
check('yente: a subject yente never scored counts as a miss, not a crash',
  yb.evaluate([{ subject: 'ghost', mechanism: 'exact' }], [], new Map(), 0.5).recall.hits === 0);
const _ybMd = yb.report([yb.evaluate(_ybPairs, _ybNegs, _ybRes, 0.5), _ybEval,
  yb.evaluate(_ybPairs, _ybNegs, _ybRes, 0.7)]);
check('yente: report renders the threshold table and per-mechanism recall',
  _ybMd.includes('| 0.5 |') && _ybMd.includes('| 0.7 |') && _ybMd.includes('alias: 1/2')
  && _ybMd.includes('no external data downloaded'));
check('yente: report frames adoption as governed by the recall-monotone invariant',
  _ybMd.includes('recall-monotone') && _ybMd.includes('baseline.json'));

/* ── Aho-Corasick benchmark (experimental, shadow-only, dependency-free) ── */
const ac = await import('./../scripts/aho-corasick-bench.mjs');
const _acSets = (pats, text) => {
  const a = ac.buildAutomaton(pats);
  return [...ac.scan(a, text)].map(id => a.patterns[id]).sort();
};
check('aho-corasick: finds overlapping and suffix names ("ab" and "b" inside "cabd")',
  JSON.stringify(_acSets(['ab', 'b', 'cabd', 'bd'], 'xcabdx')) === JSON.stringify(['ab', 'b', 'bd', 'cabd']));
check('aho-corasick: ignores empty and duplicate names and is case and space insensitive',
  JSON.stringify(_acSets(['', 'Acme  Gold', 'acme gold'], 'The ACME GOLD LLC')) === JSON.stringify(['acme gold']));
check('aho-corasick: finds Arabic-script names',
  JSON.stringify(_acSets(['محمد علي'], 'قال محمد علي إن')) === JSON.stringify(['محمد علي']));
check('aho-corasick: no match when the name is absent',
  _acSets(['alpha beta'], 'alpha gamma beta').length === 0);
const _acNames = ac.loadNames();
const _acCorpus = ac.buildCorpus(_acNames, 300);
check('aho-corasick: the synthetic corpus is deterministic',
  JSON.stringify(_acCorpus) === JSON.stringify(ac.buildCorpus(_acNames, 300)));
const _acEval = ac.evaluate(_acNames, _acCorpus);
check('aho-corasick: on the benchmark corpus it finds exactly what one-name-at-a-time search finds',
  _acEval.differing === 0 && _acEval.matches > 0);
check('aho-corasick: every planted name is found',
  _acEval.planted > 0 && _acEval.plantedFound === _acEval.planted);
check('aho-corasick: the report states the result and that timings are information only',
  ac.report(_acEval).includes('found exactly what the plain search found')
  && ac.report(_acEval).includes('information only'));
check('aho-corasick: a disagreement is reported as a failure',
  ac.report({ ..._acEval, differing: 1 }).includes('FAILED'));

/* ── watchman benchmark (experimental, shadow-only — pure functions) ── */
const wb = await import('./../scripts/watchman-bench.mjs');
const _wbCsv = wb.buildCsv(new Map([['Acme "Gold" LLC', 'r1'], ['Jane Doe', 'r2']]));
check('watchman: CSV has the mapped header and one row per listed name',
  _wbCsv.split('\n')[0] === 'name,source_id' && _wbCsv.trim().split('\n').length === 3);
check('watchman: CSV escapes embedded quotes',
  _wbCsv.includes('"Acme ""Gold"" LLC","r1"'));
const _wbCfg = wb.buildConfig();
check('watchman: config loads no government list',
  _wbCfg.includes('IncludedLists: []'));
check('watchman: config declares a person and a business ingest type mapped to the CSV',
  _wbCfg.includes(wb.SOURCES.person + ':') && _wbCfg.includes(wb.SOURCES.business + ':')
  && _wbCfg.includes('default: "person"') && _wbCfg.includes('default: "business"')
  && (_wbCfg.match(/column: name/g) || []).length === 4);
check('watchman: thresholds include the documented screening line (0.80)',
  wb.THRESHOLDS.includes(0.8));
const _wbMd = wb.report([yb.evaluate(_ybPairs, _ybNegs, _ybRes, 0.7)]);
check('watchman: report frames adoption as governed by the recall-monotone invariant',
  _wbMd.includes('recall-monotone') && _wbMd.includes('No sanctions data downloaded'));

/* ── worldwide expansion: CSL parser, ODS parser, FBI Wanted signal ── */
const wm = await import('./../scripts/sanctions-match.mjs');
const _csl = wm.parseCslCsv(
  'source,entity_number,type,programs,name,title,addresses,alt_names\n'
  + 'Entity List (EL) - Bureau of Industry and Security,,Entity,,ACME PRECISION CO LTD,,Somewhere,"ACME PRECISION; APC TRADING"\n'
  + 'Denied Persons List (DPL) - Bureau of Industry and Security,,Individual,,John Q Denied,,,\n');
check('CSL: primary names + ;-separated alt_names all screen',
  _csl.includes('ACME PRECISION CO LTD') && _csl.includes('APC TRADING')
  && _csl.includes('John Q Denied') && _csl.length === 4);
check('CSL: a body with no name column parses 0 names (degrades, never guesses)',
  wm.parseCslCsv('foo,bar\n1,2\n').length === 0);
const _odsXml = '<office:document-content>'
  + '<table:table-row><table:table-cell><text:p>Naam</text:p></table:table-cell><table:table-cell><text:p>Voornaam</text:p></table:table-cell></table:table-row>'
  + '<table:table-row><table:table-cell><text:p>Jansen</text:p></table:table-cell><table:table-cell><text:p>Pieter</text:p></table:table-cell></table:table-row>'
  + '<table:table-row><table:table-cell table:number-columns-repeated="2"/></table:table-row>'
  + '<table:table-row><table:table-cell><text:p>Stichting X</text:p></table:table-cell><table:table-cell/></table:table-row>'
  + '</office:document-content>';
check('ODS: Dutch name columns located by header, names joined across them',
  JSON.stringify(wm.parseOdsContent(_odsXml)) === '["Jansen Pieter","Stichting X"]');
/* XLSX inline strings carry rich text as multiple <t> runs that CONCATENATE —
   reading only the first run truncated a designated name mid-string. */
check('XLSX: an inlineStr cell joins every rich-text run (no mid-name truncation)',
  JSON.stringify(wm.parseSheetRows('<row r="1"><c r="A1" t="inlineStr"><is><r><t>ISLAMIC REVOLUTIONARY</t></r><r><t> GUARD CORPS</t></r></is></c></row>', []))
  === '[["ISLAMIC REVOLUTIONARY GUARD CORPS"]]');
check('ODS: a self-closed empty cell keeps its column (the greedy attr group ate the next cell)', (() => {
  const xml = '<table:table-row><table:table-cell><text:p>Nr</text:p></table:table-cell>'
    + '<table:table-cell><text:p>Naam</text:p></table:table-cell></table:table-row>'
    + '<table:table-row><table:table-cell/><table:table-cell><text:p>Jansen Piet</text:p></table:table-cell></table:table-row>';
  return JSON.stringify(wm.parseOdsContent(xml)) === '["Jansen Piet"]';
})());
/* Merged cells: <table:covered-table-cell> holds the grid positions under a
   merge. Skipping them shifted later cells LEFT, so merged rows read their name
   from the wrong column and vanished while the row count stayed above the floor. */
check('ODS: covered (merged) cells hold their grid position — the name column does not shift', (() => {
  const xml = '<table:table-row><table:table-cell><text:p>Nr</text:p></table:table-cell>'
    + '<table:table-cell><text:p>Naam</text:p></table:table-cell></table:table-row>'
    + '<table:table-row><table:table-covered-cell/><table:table-cell><text:p>De Vries Jan</text:p></table:table-cell></table:table-row>'
    + '<table:table-row><table:covered-table-cell/><table:table-cell><text:p>Bakker Ali</text:p></table:table-cell></table:table-row>';
  const names = wm.parseOdsContent(xml);
  return names.includes('Bakker Ali');
})());
check('ODS: content with no header row yields 0 names', wm.parseOdsContent('<table:table-row><table:table-cell><text:p>x</text:p></table:table-cell></table:table-row>').length === 0);
check('ODS: tag stripping removes inline spans and unterminated tags (CodeQL)',
  JSON.stringify(wm.parseOdsContent('<table:table-row><table:table-cell><text:p>Name</text:p></table:table-cell></table:table-row>'
    + '<table:table-row><table:table-cell><text:p>Acme <text:span>Ltd</text:span> <script</text:p></table:table-cell></table:table-row>'))
  === '["Acme Ltd"]');
check('ODS: no "<" survives the fixpoint strip — "<scr<x>ipt>" cannot rebuild a tag (CodeQL)',
  wm.parseOdsContent('<table:table-row><table:table-cell><text:p>Name</text:p></table:table-cell></table:table-row>'
    + '<table:table-row><table:table-cell><text:p>Acme<scr<x>ipt>Ltd</text:p></table:table-cell></table:table-row>')
    .every(n => !n.includes('<')));
check('ODS: entity unescaping is single-pass — a literal &amp;lt; never becomes < (CodeQL)',
  JSON.stringify(wm.parseOdsContent('<table:table-row><table:table-cell><text:p>Name</text:p></table:table-cell></table:table-row>'
    + '<table:table-row><table:table-cell><text:p>Smith &amp;amp; Jones &amp;amp;lt;Ltd&amp;amp;gt;</text:p></table:table-cell></table:table-row>'
      .replace(/&amp;amp;/g, '&amp;')))
  === '["Smith & Jones &lt;Ltd&gt;"]');
const fbi = await import('./../scripts/fbi-check.mjs');
check('FBI: search URL encodes the subject against the public endpoint',
  fbi.fbiSearchUrl('Ali Al-Test') === 'https://api.fbi.gov/wanted/v1/list?pageSize=20&title=Ali%20Al-Test');
const _fbiHit = fbi.scoreFbi('John Dillinger', { items: [
  { title: 'JOHN HERBERT DILLINGER', poster_classification: 'default', url: 'https://www.fbi.gov/x' },
  { title: 'John Dillinger', poster_classification: 'missing' }] });
check('FBI: a wanted poster matching all subject tokens is a high-band hit',
  _fbiHit.hit && _fbiHit.band === 'high' && _fbiHit.score === 85 && _fbiHit.match.title === 'JOHN HERBERT DILLINGER');
check('FBI: missing-person posters never count as adverse (excluded, tallied)',
  _fbiHit.excluded === 1
  && fbi.scoreFbi('Jane Doe', { items: [{ title: 'JANE DOE', poster_classification: 'missing' }] }).hit === false);
check('FBI: alias matches count; unrelated namesakes do not',
  fbi.scoreFbi('Rico Vasquez', { items: [{ title: 'ENRIQUE GARCIA', aliases: ['Rico Vasquez'], poster_classification: 'default' }] }).hit === true
  && fbi.scoreFbi('Rico Vasquez', { items: [{ title: 'RICO ALVAREZ', poster_classification: 'default' }] }).hit === false);
check('FBI: an unrecognized poster class is excluded until reviewed, never promoted',
  fbi.scoreFbi('A B Test', { items: [{ title: 'A B TEST', poster_classification: 'brand-new-class' }] }).hit === false);
check('FBI: victim/accomplice rows never screen as wanted subjects',
  fbi.scoreFbi('Vic Timson', { items: [{ title: 'VIC TIMSON', poster_classification: 'default', person_classification: 'Victim' }] }).hit === false);
check('FBI: a captured poster is history, not a live hit',
  fbi.scoreFbi('Cap Turedman', { items: [{ title: 'CAP TUREDMAN', poster_classification: 'default', status: 'captured' }] }).hit === false);
check('CSL: SDN-source rows are dropped (already screened via the OFAC feeds)',
  wm.parseCslCsv('source,name,alt_names\n"Specially Designated Nationals (SDN) - Treasury Department",DUPE PERSON,\n"Entity List (EL) - Bureau of Industry and Security",REAL ENTITY,\n')
    .join('|') === 'REAL ENTITY');

/* ── worldwide PEP list (Wikidata harvest — pure functions) ── */
const pep = await import('./../scripts/pep-worldwide.mjs');
check('PEP harvest: positions query is a bare DISTINCT P279* walk — no label service, no OPTIONALs (the 2026-08-06 9MB truncation at the WDQS 60s kill)',
  pep.positionsQuery('Q48352').includes('wdt:P279* wd:Q48352')
  && pep.positionsQuery('Q48352').includes('SELECT DISTINCT ?pos')
  && !pep.positionsQuery('Q48352').includes('wikibase:label')
  && !/OPTIONAL/i.test(pep.positionsQuery('Q48352')));
const _hq = pep.holdersQuery(['Q11696', 'Q14212'], '2024-08-05T00:00:00Z');
check('PEP harvest: holders query batches positions via VALUES at BestRank with the recency filter',
  _hq.includes('VALUES ?pos { wd:Q11696 wd:Q14212 }') && _hq.includes('wikibase:BestRank')
  && _hq.includes('pq:P582') && _hq.includes('"2024-08-05T00:00:00Z"^^xsd:dateTime')
  && !/OFFSET/i.test(_hq));
check('PEP harvest: SPARQL bindings parse to plain rows with QIDs reduced',
  JSON.stringify(pep.parseSparqlBindings({ results: { bindings: [
    { person: { type: 'uri', value: 'http://www.wikidata.org/entity/Q7747' }, end: { type: 'literal', value: '2024-05-07' } }] } }))
  === '[{"person":"Q7747","end":"2024-05-07"}]');
check('PEP harvest: an unrecognised SPARQL shape parses to [] (zero-guards take over)',
  pep.parseSparqlBindings({ oops: true }).length === 0);
const _ent = pep.namesFromEntity({
  labels: { en: { value: 'Test Person' }, ar: { value: 'شخص اختبار' }, ru: { value: 'Тест Персон' } },
  aliases: { en: [{ value: 'T. Person' }], ar: [{ value: 'اختبار' }] } });
check('PEP harvest: every-language labels and aliases fold into the alias set, original scripts kept',
  _ent.name === 'Test Person' && _ent.aliases.includes('شخص اختبار')
  && _ent.aliases.includes('Тест Персон') && _ent.aliases.includes('T. Person')
  && !_ent.aliases.includes('Test Person'));
const _fallbackEnt = pep.namesFromEntity({
  labels: {}, aliases: {},
  sitelinks: { enwiki: { title: 'Jane Doe (politician)' }, frwiki: { title: 'Jane Doe' } }
});
check('PEP harvest: unresolved entities can recover a screenable name from Wikipedia sitelinks',
  _fallbackEnt.name === 'Jane Doe' && _fallbackEnt.aliases.includes('Jane Doe (politician)'));
check('PEP harvest: targeted fallback URL follows merged QIDs and requests sitelinks plus claims only on the unresolved tail',
  pep.fallbackLabelsUrl(['Q10']).includes('props=labels%7Caliases%7Csitelinks%7Cclaims')
  && pep.fallbackLabelsUrl(['Q10']).includes('redirects=yes')
  && pep.fallbackLabelsUrl(['Q10']).endsWith('Q10'));
check('pep fallback URL: maxlag hint can be dropped for the unresolved tail, redirects and fields kept',
  pep.fallbackLabelsUrl(['Q10']).includes('maxlag=5')
  && !pep.fallbackLabelsUrl(['Q10'], { maxlag: false }).includes('maxlag')
  && pep.fallbackLabelsUrl(['Q10', 'Q11'], { maxlag: false }).includes('redirects=yes')
  && pep.fallbackLabelsUrl(['Q10', 'Q11'], { maxlag: false }).endsWith('Q10%7CQ11'));
const _claimNameEnt = pep.namesFromEntity({
  labels: {}, aliases: {}, sitelinks: {},
  claims: {
    P1559: [{ mainsnak: { datavalue: { value: { text: 'اسم اختبار', language: 'ar' } } } }],
    P1477: [{ mainsnak: { datavalue: { value: { text: 'Test Birth Name', language: 'en' } } } }],
  },
});
check('PEP harvest: a valid nameless item can recover identity from structured native-name/birth-name claims',
  _claimNameEnt.name === 'اسم اختبار'
  && _claimNameEnt.aliases.includes('Test Birth Name'));
const _redirectedNames = new Map();
pep.bankLabelNames(_redirectedNames, {
  redirects: [{ from: 'Q10', to: 'Q20' }],
  entities: { Q20: { labels: { en: { value: 'Redirected Person' } }, aliases: {} } }
}, ['Q10']);
check('PEP harvest: a merged-QID label is banked back onto the holder QID that WDQS returned',
  _redirectedNames.get('Q10')?.name === 'Redirected Person'
  && _redirectedNames.get('Q20')?.name === 'Redirected Person');
const _missing = pep.confirmedMissingQids({
  entities: {
    Q10: { id: 'Q10', missing: '' },
    Q11: { id: 'Q11', invalid: '' },
    Q12: { id: 'Q12', labels: {}, aliases: {} },
    Q14: { id: 'Q14', labels: {}, aliases: {} },
  },
  redirects: [{ from: 'Q13', to: 'Q14' }],
}, ['Q10', 'Q11', 'Q12', 'Q13']);
check('PEP harvest: only explicit missing/invalid Wikidata entities become source tombstones',
  _missing.join(',') === 'Q10,Q11');
const _unscreenable = pep.confirmedUnscreenableQids({
  entities: {
    Q20: { id: 'Q20', labels: {}, aliases: {}, sitelinks: {}, claims: { P31: [] } },
    Q21: { id: 'Q21', labels: { en: { value: 'Named Person' } }, aliases: {}, sitelinks: {}, claims: {} },
    Q22: { id: 'Q22', missing: '' },
  },
}, ['Q20', 'Q21', 'Q22', 'Q23']);
check('PEP harvest: only successfully observed live entities with no supported identity become source-quality exceptions',
  _unscreenable.join(',') === 'Q20');
const _ds = pep.buildPepDataset({
  harvestedAt: '2026-08-05T00:00:00Z',
  holderRows: [
    { person: 'Q1x', pos: 'P1', end: '', classKey: 'legislator' },
    { person: 'Q1x', pos: 'P2', end: '', classKey: 'head-of-state' },
    { person: 'Q2x', pos: 'P1', end: '2025-01-01', classKey: 'legislator' },
    { person: 'Q3x', pos: 'P9', end: '', classKey: 'minister' }],
  positions: new Map([['P1', { label: 'MP of Testland', country: 'Testland' }], ['P2', { label: 'President of Testland', country: 'Testland' }]]),
  names: new Map([['Q1x', { name: 'Alpha Leader', aliases: ['A. Leader'] }], ['Q2x', { name: 'Beta Member', aliases: [] }]]),
});
check('PEP harvest: dedupe keeps the most senior class; unlabeled persons drop; counts per class',
  _ds.count === 2 && _ds.classes['head-of-state'] === 1 && _ds.classes.legislator === 1
  && _ds.entries.find(e => e.qid === 'Q1x').position === 'President of Testland'
  && _ds.entries.find(e => e.qid === 'Q2x').current === false
  && !_ds.entries.find(e => e.qid === 'Q3x'));
check('PEP harvest: floor gate refuses a hollow harvest and a >40% shrink, passes a healthy one',
  pep.datasetFloorOk({ count: 10 }, null, { floor: 5000 }).ok === false
  && pep.datasetFloorOk({ count: 6000 }, { count: 12000 }, { floor: 5000, shrinkPct: 0.6 }).ok === false
  && pep.datasetFloorOk({ count: 11000 }, { count: 12000 }, { floor: 5000, shrinkPct: 0.6 }).ok === true);
const _plist = pep.pepListFromDataset(_ds);
check('PEP list: dataset flattens to a matcher list + per-name office context map',
  _plist.list.name === pep.PEP_LIST_NAME && _plist.list.names.includes('Alpha Leader')
  && _plist.list.names.includes('A. Leader')
  && _plist.meta.get('A. Leader').position === 'President of Testland'
  && _plist.count === 2);
check('PEP list: the list name rides the non-whitelistable PEP prefix',
  pep.PEP_LIST_NAME.startsWith('PEP ('));
check('PEP harvest: final artifact fails closed on any missed WDQS holder batch',
  pep.PEP_MAX_BATCH_FAIL_PCT === 0
  && pep.batchFailureOk(1, 100).ok === false
  && pep.batchFailureOk(5, 100).ok === false
  && pep.batchFailureOk(0, 100).ok === true
  && pep.batchFailureOk(0, 0).ok === true
  && pep.batchFailureOk(1, 0).ok === false);
check('PEP harvest: holder batch size stays well under the WDQS 60s kill (≤ 100)',
  pep.HOLDER_BATCH <= 100);
check('PEP classes: the core FATF categories stay REQUIRED, expansions are optional', (() => {
  const byKey = new Map(pep.PEP_ROOT_CLASSES.map(c => [c.key, c]));
  const core = ['head-of-state', 'head-of-government', 'minister', 'legislator', 'governor'];
  const coreRequired = core.every(k => byKey.has(k) && !byKey.get(k).optional);
  // Senior-official expansion present and OPTIONAL (a wrong/empty QID degrades
  // loudly to zero-holders, never fails the harvest).
  const expansions = ['ombudsman', 'prosecutor-general', 'auditor-general'];
  const optionalAdds = expansions.every(k => byKey.has(k) && byKey.get(k).optional === true);
  // ombudsman carries the cross-verified QID.
  return coreRequired && optionalAdds && byKey.get('ombudsman').qid === 'Q169180'
    && pep.PEP_ROOT_CLASSES.every(c => /^Q\d+$/.test(c.qid));
})());

/* ── PEP harvest resumability (time-budget checkpoint — the monolithic 1-3h
   run kept dying to abnormal runner terminations with zero salvage) ── */
check('PEP checkpoint: path derives from the outfile, beside it',
  pep.checkpointPath('data/pep-worldwide.json') === 'data/pep-worldwide-checkpoint.json');
const _cpOk = { v: 1, sinceIso: '2026-08-01T00:00:00Z', harvestedAt: new Date(Date.now() - 3600000).toISOString(), phase: 'holders', resumeCount: 2 };
check('PEP checkpoint: a fresh checkpoint resumes; an unrecognized shape starts fresh (never fatal)',
  pep.checkpointUsable(_cpOk).ok === true
  && pep.checkpointUsable(null).ok === false && pep.checkpointUsable(null).fatal === false
  && pep.checkpointUsable({ v: 99 }).ok === false && pep.checkpointUsable({ v: 99 }).fatal === false);
check('PEP checkpoint: a stale checkpoint (previous weekly cycle) is discarded, not resumed', (() => {
  const u = pep.checkpointUsable({ ..._cpOk, harvestedAt: new Date(Date.now() - 8 * 86400000).toISOString() });
  return u.ok === false && u.fatal === false;
})());
check('PEP checkpoint: resume-count past the cap is FATAL — a non-converging harvest fails loudly, never loops', (() => {
  const u = pep.checkpointUsable({ ..._cpOk, resumeCount: pep.PEP_MAX_RESUMES });
  return u.ok === false && u.fatal === true;
})());
{
  const max = pep.PEP_MAX_RESUMES;
  const at = (o) => pep.checkpointUsable({ ..._cpOk, phase: 'labels', resumeCount: max,
    names: [['Q1', { name: 'A' }], ['Q2', { name: 'B' }]], positions: [['Q9', { label: 'Mayor', country: '' }]], ...o });
  check('PEP checkpoint: past the cap, a labels link that banked a name or an office may continue',
    at({ progressAtStart: 2 }).ok && at({ progressAtStart: 1 }).ok);
  check('PEP checkpoint: past the cap, a link that banked nothing is refused',
    at({ progressAtStart: 3 }).fatal === true && at({ progressAtStart: null }).fatal === true);
  check('PEP checkpoint: past the cap, a holders checkpoint is refused whatever it recorded',
    at({ phase: 'holders', progressAtStart: 0 }).fatal === true);
  check('PEP checkpoint: an older checkpoint with no recorded progress gets another link',
    at({}).ok === true);
  check('PEP checkpoint: twice the cap is a hard stop even with progress',
    at({ resumeCount: max * 2 - 1, progressAtStart: 0 }).ok === true
    && at({ resumeCount: max * 2, progressAtStart: 0 }).fatal === true
    && at({ resumeCount: max * 2 }).fatal === true);
}
/* The checkpoint is GZIPPED: the first live harvest banked 60MB of holder rows
   (~809k) before the labels phase even began, and GitHub REFUSES a push with a
   file over 100MB — an uncompressed checkpoint would kill the chain exactly when
   it held the most work. Reads must still accept a plain-JSON checkpoint written
   before the change, or hours of banked WDQS work are discarded as "unrecognized". */
{
  const { writeFileSync: _wf, readFileSync: _rf, unlinkSync: _ul } = await import('node:fs');
  const { gzipSync } = await import('node:zlib');
  const tmp = (await import('node:os')).tmpdir() + '/pep-cp-test.json';
  const obj = { v: 1, phase: 'holders', holderRows: [{ person: 'Q1', pos: 'Q2', end: '', classKey: 'minister' }] };
  pep.writeCheckpoint(tmp, obj);
  const raw = _rf(tmp);
  check('PEP checkpoint is written GZIPPED (a >100MB plain file cannot be pushed at all)',
    raw[0] === 0x1f && raw[1] === 0x8b && raw.length < JSON.stringify(obj).length + 64);
  check('PEP checkpoint round-trips through gzip', pep.readCheckpoint(tmp).holderRows[0].person === 'Q1');
  _wf(tmp, JSON.stringify(obj), 'utf8');           // legacy plain-JSON checkpoint
  check('PEP checkpoint still READS a pre-gzip checkpoint (banked work is never discarded on a format change)',
    pep.readCheckpoint(tmp).phase === 'holders');
  _wf(tmp, gzipSync(Buffer.from(JSON.stringify(obj))));
  check('PEP checkpoint reads a gzip buffer written externally', pep.readCheckpoint(tmp).v === 1);
  try { _ul(tmp); } catch { /* best-effort cleanup */ }
}

/* The ARTIFACT hits the same 100MB wall as the checkpoint: measured on the first
   live harvest (20,550 persons banked, 259 bytes of multilingual names each) the
   finished dataset projects to ~135MB for the 422,231 people found holding
   office. Compressing it is what keeps every alias — the alternative is cutting
   aliases, which would lower recall. */
{
  const { writeFileSync: _wf, readFileSync: _rf, unlinkSync: _ul } = await import('node:fs');
  const tmp = (await import('node:os')).tmpdir() + '/pep-artifact-test.json';
  const ds = { v: 1, count: 1, harvested: '2026-08-06T00:00:00Z', classes: { minister: 1 },
    entries: [{ qid: 'Q1', name: 'A Name', aliases: ['Алиас', '別名'], position: 'Minister', country: 'AE', current: true }] };
  pep.writeJsonGz(tmp, ds);
  const raw = _rf(tmp);
  check('PEP artifact is written GZIPPED (a ~135MB plain artifact cannot be pushed at all)',
    raw[0] === 0x1f && raw[1] === 0x8b);
  check('PEP artifact round-trips through gzip with non-Latin aliases intact',
    pep.readJsonMaybeGz(tmp).entries[0].aliases.join('|') === 'Алиас|別名');
  _wf(tmp, JSON.stringify(ds), 'utf8');            // artifact written before this change
  check('PEP artifact reader still accepts a plain-JSON artifact (a harvest already on the state branch keeps screening)',
    pep.readJsonMaybeGz(tmp).count === 1);
  check('PEP artifact reader feeds pepListFromDataset unchanged (the screen consumes either format)',
    pep.pepListFromDataset(pep.readJsonMaybeGz(tmp)).list.names.length >= 3);
  try { _ul(tmp); } catch { /* best-effort cleanup */ }
}

/* Label fetching is CONCURRENT or the harvest never finishes: 422,231 persons
   at 50 per request is 8,445 round-trips, and a measured chain link banked 411
   of them in its 40-min budget — ~13 more links against a 12-resume cap. The
   window must be a whole multiple of the chunk so a pause mid-phase resumes on a
   chunk boundary and re-fetches at most one window. */
check('PEP labels: the fetch window is LABEL_CONCURRENCY whole chunks (resume lands on a chunk boundary)',
  pep.LABEL_CONCURRENCY >= 2 && pep.LABEL_WINDOW === pep.LABEL_CHUNK * pep.LABEL_CONCURRENCY);
check('PEP labels: wbgetentities requests still carry maxlag (the Wikimedia politeness contract that throttles US when the cluster is loaded)',
  pep.labelsUrl(['Q1', 'Q2']).includes('maxlag=') && pep.labelsUrl(['Q1', 'Q2']).includes('props=labels%7Caliases'));
check('PEP checkpoint: per-class batch failures ride the checkpoint (the zero-holders guard gates on ITS OWN class, not the global counter)', (() => {
  const st = pep.restoreCheckpoint({ v: 1, sinceIso: '2026-08-01T00:00:00Z', harvestedAt: '2026-08-02T00:00:00Z',
    resumeCount: 0, phase: 'holders', positions: [], posByClass: [], holderRows: [],
    classHolders: { minister: 5 }, classBatchFailed: { minister: '2' }, batchTotal: 9, batchFailed: 2,
    next: { classIdx: 1, posIdx: 0 } });
  return st.classBatchFailed.minister === 2 && st.batchFailed === 2;
})());
check('PEP checkpoint: a positions-phase pause restores as phase positions — resume re-enumerates, never sweeps a partial class list', (() => {
  const st = pep.restoreCheckpoint({ v: 1, sinceIso: '2026-08-01T00:00:00Z', harvestedAt: '2026-08-02T00:00:00Z', resumeCount: 0, phase: 'positions', positions: [], posByClass: [], holderRows: [], classHolders: {}, batchTotal: 0, batchFailed: 0, next: { classIdx: 0, posIdx: 0 } });
  return st.phase === 'positions' && st.posByClass.size === 0;
})());
/* The budget used to be asserted under 60 min to duck runs dying at ~63 min.
   That was never runner fragility: the egress block was denying GitHub's
   hosted-compute watchdog and the runner was being RECLAIMED on a fixed timer.
   With *.githubapp.com allowed the ceiling is gone, so the invariant that
   matters is the one that was always the real point — the budget must leave the
   pause enough runway to write its checkpoint before the JOB TIMEOUT kills the
   run, or a pause that fires is still lost work. Asserted against the workflow's
   own timeout so the two can never drift apart silently. */
check('PEP checkpoint: the time budget leaves the pause runway before the job timeout; resumes are bounded', (() => {
  const wf = readFileSync(join(ROOT, '.github/workflows/pep-worldwide.yml'), 'utf8');
  const timeout = Number((wf.match(/^\s*timeout-minutes:\s*(\d+)/m) || [])[1]);
  return Number.isFinite(timeout)
    && pep.PEP_TIME_BUDGET_MIN + 30 <= timeout       // ≥30 min of runway for the pause
    && pep.PEP_MAX_RESUMES >= 4 && pep.RESUME_EXIT_CODE === 75;
})());
/* Sharding beats a per-client rate limit by using more clients — but only if the
   partition is exact. A shard that skipped people, or two shards that both
   claimed one, would publish a list quietly short of those PEPs, and a PEP
   absent from the list screens CLEAN. These check the property directly. */
{
  const qids = Array.from({ length: 1000 }, (_, i) => 'Q' + i);
  const slices = [0, 1, 2, 3, 4, 5, 6, 7].map(i => pep.shardOf(qids, i, 8));
  const union = slices.flat();
  check('PEP shard: every person lands in exactly one shard — nothing lost, nothing duplicated',
    union.length === qids.length && new Set(union).size === qids.length
    && [...new Set(union)].sort().join() === [...qids].sort().join());
  check('PEP shard: the slices are evenly sized (no runner carries the whole backlog)',
    slices.every(s => Math.abs(s.length - qids.length / 8) <= 1));
  check('PEP shard: COUNT=1 is exactly the unsharded list (the weekly harvest is unchanged)',
    pep.shardOf(qids, 0, 1).length === qids.length);
  const merged = pep.mergeShardNames([
    [['Q1', { name: 'A', aliases: [] }]],
    [['Q2', { name: 'B', aliases: [] }]],
    [['Q1', { name: 'A', aliases: [] }], ['Q3', { name: 'C', aliases: [] }]],
  ]);
  check('PEP shard: merging slices unions them and tolerates an overlapping re-run',
    merged.size === 3 && merged.get('Q2').name === 'B' && merged.get('Q3').name === 'C');
  check('PEP shard: a nameless entry never enters the merged map (unlabelled is not screenable)',
    pep.mergeShardNames([[['Q9', { name: '', aliases: [] }]]]).size === 0);

  /* RECALL. The labels phase is driven by who is still unlabelled, never by a
     saved position — a chunk whose retries all 429'd returns null and leaves
     its 50 people unnamed, and a resume that marched past a saved index would
     never ask for them again. They would drop out of the PEP list for good and
     screen CLEAN forever after. Measured, not hypothetical: the 07:16 link met
     a hard throttle and all ~7,700 people it requested came back null. */
  {
    const all = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'];
    const named = new Map([['Q2', { name: 'B', aliases: [] }], ['Q5', { name: 'E', aliases: [] }]]);
    check('PEP labels: a resume asks for exactly the people still unlabelled',
      pep.pendingLabels(all, named, { count: 1 }).join() === 'Q1,Q3,Q4,Q6');
    check('PEP labels: people a throttled window left unnamed are asked for AGAIN, not skipped',
      pep.pendingLabels(all, new Map(), { count: 1 }).join() === all.join());
    check('PEP labels: a complete pass leaves nothing pending (the loop terminates)',
      pep.pendingLabels(all, new Map(all.map(q => [q, { name: q, aliases: [] }])), { count: 1 }).length === 0);
    /* Shards partition the FULL list before filtering, so the partition does
       not depend on what each shard had already banked — otherwise the union
       of the slices would stop being the input list and people would vanish
       between shards. */
    const sharded = [0, 1].map(i => pep.pendingLabels(all, named, { count: 2, index: i }));
    check('PEP labels: sharded pending sets still union to every unlabelled person, no overlap',
      sharded.flat().sort().join() === ['Q1', 'Q3', 'Q4', 'Q6'].sort().join()
      && new Set(sharded.flat()).size === 4);
  }

  /* OFFICE CONTEXT. A PEP hit is a REVIEW-tier signal — the MLRO's job is to
     verify the person's office — so an entry reading "Q15686806, country blank"
     cannot be triaged without a manual lookup per hit. The live artifact had
     68.6% raw-QID offices and no country at all: the label pass was gated on
     `phase !== 'labels'` so the first budget pause switched it off permanently,
     and the country pass never existed (wbgetentities is asked for
     labels|aliases and returns no claims, so the comment promising "country
     rides the label pass" was never true). */
  {
    const q = pep.officeContextQuery(['Q1', 'Q2']);
    check('PEP offices: country is asked for over a VALUES list, never bolted onto the P279* walk',
      q.includes('VALUES ?pos { wd:Q1 wd:Q2 }') && !q.includes('P279')
      && q.includes('wdt:P17') && q.includes('wdt:P1001'));
    /* Separate variables, not a UNION: an office carrying both (a US state
       senator — country USA, jurisdiction California) would otherwise take
       whichever row SPARQL emitted first, since union order is undefined, and
       land a subdivision in a field the MLRO reads as a country. */
    check('PEP offices: country and jurisdiction come back separately so P17 can be PREFERRED',
      q.includes('?country ?jurisdiction') && !q.includes('UNION')
      && /OPTIONAL \{ \?pos wdt:P17 \?country \}/.test(q)
      && /OPTIONAL \{ \?pos wdt:P1001 \?jurisdiction \}/.test(q));
    check('PEP offices: P1001 is only a fallback, never preferred over P17',
      /r\.country \|\| r\.jurisdiction/.test(readFileSync(join(ROOT, 'scripts/pep-worldwide.mjs'), 'utf8')));
    const positions = new Map([
      ['Q1', { label: '', country: '', classKey: 'minister' }],
      ['Q2', { label: 'Mayor', country: '', classKey: 'minister' }],
      ['Q3', { label: 'Envoy', country: 'Q30', classKey: 'minister' }],
      ['Q4', { label: '', country: '', classKey: 'minister' }],   // enumerated, no holder
    ]);
    const rows = [{ pos: 'Q1' }, { pos: 'Q2' }, { pos: 'Q3' }];
    check('PEP offices: only offices that actually have a holder are asked about',
      !pep.pendingOffices(positions, rows, 'label').includes('Q4')
      && !pep.pendingOffices(positions, rows, 'country').includes('Q4'));
    check('PEP offices: the pass resumes on what is still missing, per field',
      pep.pendingOffices(positions, rows, 'label').join() === 'Q1'
      && pep.pendingOffices(positions, rows, 'country').sort().join() === 'Q1,Q2');
    positions.get('Q1').label = 'Minister'; positions.get('Q1').country = 'Q878';
    positions.get('Q2').country = 'Q878';
    check('PEP offices: a completed pass leaves nothing pending (it converges instead of looping)',
      pep.pendingOffices(positions, rows, 'label').length === 0
      && pep.pendingOffices(positions, rows, 'country').length === 0);
    const src = readFileSync(join(ROOT, 'scripts/pep-worldwide.mjs'), 'utf8');
    /* Read the office block itself rather than a fixed character window after
       the guard — a distance-based match silently goes red the moment the block
       grows, which tells you nothing about the invariant. */
    const officeBlock = src.slice(src.indexOf('const enrichOffices = async () => {'), src.indexOf('/* Labels phase'));
    check('PEP offices: the pass is NOT gated on the phase (that is what switched it off for good)',
      !/if \(!st \|\| st\.phase !== 'labels'\) \{[\s\S]{0,200}offices/.test(src)
      && officeBlock.includes('pendingOffices'));
    /* Every office loop banks on the same timer the person-labels loop uses.
       Without it the whole pass lived only in memory until the budget pause, and
       this pass can occupy an entire link on its own — the first live run spent
       all 100 minutes on it and banked no person names at all, so an interrupted
       link would have thrown away every office it had named. */
    check('PEP offices: every office loop banks on the timer, not just at the pause',
      (officeBlock.match(/officeTick\(\);/g) || []).length
        === (officeBlock.match(/if \(overBudget\(\)\) officePause\(\);/g) || []).length
      && (officeBlock.match(/officeTick\(\);/g) || []).length === 3
      && src.indexOf('const BANK_EVERY_MS') < src.indexOf('const enrichOffices = async () => {'));
    /* P17/P1001 answer with an ENTITY. Left as-is the artifact would carry
       "Q30" where a country belongs, which on an MLRO's screen is barely better
       than the blank it replaced. */
    check('PEP offices: country QIDs are resolved to names before they reach the artifact',
      /countryQids[\s\S]{0,600}fetchLabelWindow\(countryQids[\s\S]{0,400}cnames\.has\(p\.country\)/.test(src));
    /* And again at the point of ASSEMBLY. Resolution used to exist only at the
       tail of the office pass, behind ~1,000 serial WDQS queries that can pause
       at the time budget — which is what happened on two consecutive live
       links, leaving 49,109 offices carrying "Q159" where "Russia" belongs. A
       step that cheap must not be reachable only by finishing an expensive one. */
    const mergeFn = src.slice(src.indexOf('export async function mergeShards'));
    check('PEP merge: resolves QID countries itself, so a paused office pass cannot strand them',
      /qidCountries[\s\S]{0,400}fetchLabelWindow\(qidCountries/.test(mergeFn)
      && /cnames\.has\(p\.country\)/.test(mergeFn));
    const shardYml = readFileSync(join(ROOT, '.github/workflows/pep-shard-harvest.yml'), 'utf8');
    check('PEP merge: the merge job is allowed the one host that resolution needs',
      /www\.wikidata\.org:443/.test(shardYml.slice(shardYml.indexOf('  merge:'))));
    /* ~1,000 SERIAL WDQS queries, where a rejected query returns null after six
       retries with backoff — one batch at a time, indistinguishable from an
       office that genuinely has no country. Unguarded, a malformed query would
       spend the whole time budget failing quietly and the link would bank
       nothing at all. */
    check('PEP offices: the country pass gives up LOUDLY if its opening batches answer nothing',
      /const PROBE = \d+;/.test(src)
      && /win \+ 1 === PROBE && answered === 0/.test(src)
      && /ABANDONED/.test(src));
  }

  /* Concurrency is a cliff, not a slope. 5 and 10 each banked ~50,000 names per
     link; 20 collapsed to 773 HTTP 429s, Retry-After pinned at 59-60s and ZERO
     names in 53 minutes. The shipped default must stay inside the measured band
     and no repo variable may raise it past the ceiling — the failure mode above
     it is a client that gets no answers at all. */
  check('PEP labels: the shipped concurrency stays inside the measured-safe band',
    pep.LABEL_CONCURRENCY >= 1 && pep.LABEL_CONCURRENCY <= pep.LABEL_CONCURRENCY_MAX
    && pep.LABEL_CONCURRENCY_MAX <= 10
    && pep.LABEL_WINDOW === pep.LABEL_CHUNK * pep.LABEL_CONCURRENCY);
  {
    const src = readFileSync(join(ROOT, 'scripts/pep-worldwide.mjs'), 'utf8');
    check('PEP labels: PEP_LABEL_CONCURRENCY is CLAMPED, so a repo variable can only dial it down',
      /Math\.min\(\s*LABEL_CONCURRENCY_MAX,\s*Number\(process\.env\.PEP_LABEL_CONCURRENCY\)/.test(src));
    /* A cancelled Actions job kills the step's SHELL; node keeps running as an
       orphan until job cleanup, after the persist step has already committed.
       So banking cannot depend on a signal arriving — a 53-minute link was
       cancelled and its checkpoint came back byte-identical to the one it had
       started from. Banking on a timer bounds the loss to one interval. */
    check('PEP labels: progress is banked on a timer, not only at the pause or from a signal',
      /BANK_EVERY_MS\s*=\s*\d+\s*\*\s*60\s*\*\s*1000/.test(src)
      && /Date\.now\(\) - lastBank >= BANK_EVERY_MS/.test(src));
  }

  /* The shard workflow's checkpoint filename is DERIVED, not written down: the
     script names the checkpoint after the outfile. Staging it under any other
     name means every shard finds nothing, restarts the whole graph sweep from
     scratch, overruns its budget and publishes nothing — eight runners for an
     hour, no artifact. That shipped once. These read the workflow and assert
     the three numbers that have to agree still do. */
  const shardWf = readFileSync(join(ROOT, '.github/workflows/pep-shard-harvest.yml'), 'utf8');
  const outfile = (shardWf.match(/pep-worldwide\.mjs harvest (\S+)/) || [])[1];
  const staged = (shardWf.match(/^\s*cp \S+ (\S+)$/m) || [])[1];
  check('PEP shard: the workflow stages the checkpoint under the name the outfile derives',
    Boolean(outfile) && staged === pep.checkpointPath(outfile));
  const matrix = (shardWf.match(/index:\s*\[([^\]]+)\]/) || [])[1] || '';
  const declared = Number((shardWf.match(/PEP_SHARD_COUNT:\s*'(\d+)'/) || [])[1]);
  const collected = (shardWf.match(/for i in ([\d ]+); do/) || [])[1] || '';
  check('PEP shard: matrix size, PEP_SHARD_COUNT and the merge collect loop all agree',
    matrix.split(',').length === declared
    && collected.trim().split(/\s+/).length === declared
    && declared > 1);
  check('PEP shard: each slice is stamped with the run that produced it',
    /PEP_SHARD_RUN:\s*\$\{\{\s*github\.run_id/.test(shardWf));

  /* The overlay's `git checkout FETCH_HEAD -- <checkpoint>` STAGES the shared
     checkpoint, so a shard commit built with `git add -- <slice>` alone carried
     it too. One such branch was merged into main, and its spent checkpoint (at
     the 12-resume cap) rode every harvest checkout: the weekly chain refused
     to resume and never ran again. Pin all three layers of the fix. */
  {
    const publish = shardWf.slice(shardWf.indexOf("Publish this shard's slice"), shardWf.indexOf('  merge:'));
    check('PEP shard: a slice commit unstages the overlaid checkpoint and verifies it carries only the slice',
      /git reset -q\s*\n\s*git add -A -- data\/pep-shard\.json/.test(publish)
      && /git diff --cached --name-only/.test(publish)
      && /"\$staged" != "data\/pep-shard\.json"/.test(publish));
    const pepWf = readFileSync(join(ROOT, '.github/workflows/pep-worldwide.yml'), 'utf8');
    const overlay = pepWf.slice(pepWf.indexOf('Overlay the previous artifact + any checkpoint'), pepWf.indexOf('Harvest the worldwide PEP list'));
    check('PEP checkpoint: the harvest discards any checkpoint from the main checkout before overlaying the state branch',
      overlay.indexOf('rm -f data/pep-worldwide-checkpoint.json') !== -1
      && overlay.indexOf('rm -f data/pep-worldwide-checkpoint.json') < overlay.indexOf('git fetch origin pep-worldwide-state'));
    const { existsSync: inTree } = await import('node:fs');
    check('PEP checkpoint: main carries no harvest state (checkpoint and shard slices live only on data branches)',
      ['data/pep-worldwide-checkpoint.json', 'data/pep-shard.json', 'data/pep-shard-checkpoint.json']
        .every(f => !inTree(join(ROOT, f))));
    /* A push that edits the harvester re-runs this workflow. With the harvest
       already complete there is no checkpoint, and every shard used to fail red
       on that. The plan job must turn it into a clean no-op, and still fail
       loudly when there is neither a checkpoint nor a complete artifact. */
    const plan = shardWf.slice(shardWf.indexOf('  plan:'), shardWf.indexOf('  shard:'));
    check('PEP shard: no checkpoint + complete artifact is a no-op; anything else without a checkpoint fails loudly',
      /backlog=1/.test(plan) && /backlog=0/.test(plan)
      && /!d\.partial/.test(plan) && /::error::no checkpoint/.test(plan)
      && /needs: plan\s*\n\s*if: needs\.plan\.outputs\.backlog == '1'/.test(shardWf));
    check('PEP shard: only a labels-phase checkpoint is sharded; a sweep in progress is a no-op and an unreadable one fails',
      /labels\)\s*\n\s*echo "backlog=1"/.test(plan)
      && /holders\|positions\)\s*\n\s*echo "backlog=0"/.test(plan)
      && /\*\)\s*\n\s*echo "::error::the checkpoint[^\n]*\n\s*exit 1/.test(plan)
      && (plan.match(/backlog=1/g) || []).length === 1);
    /* The merge job holds contents: write only, so a dispatch from it 403s,
       turns the successful merge red and suppresses the watchdog refresh. */
    const mergeJob = shardWf.slice(shardWf.indexOf('  merge:'))
      .split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
    check('PEP shard: the contents-only merge job does not attempt a workflow dispatch it has no permission for',
      !/\/dispatches/.test(mergeJob) && !/actions:\s*write/.test(mergeJob));
  }

  /* Slices live on long-lived pep-shard-<i> branches, so a shard that fails
     leaves the PREVIOUS run's slice in place for the merge to pick up. Merging
     a stale, half-labelled slice publishes a list quietly short of real PEPs —
     and a PEP absent from the list screens CLEAN. The merge must refuse. */
  const { unlinkSync: _ul, existsSync: _ex } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const T = tmpdir() + '/pep-merge-';
  const out = T + 'out.json', cpFile = T + 'cp.json';
  /* Above the real 5000 floor, so the positive case exercises the SAME gate
     production does rather than a relaxed one. */
  const N = 6000;
  const people = Array.from({ length: N }, (_, i) => 'Q' + (1000 + i));
  const writeCp = () => pep.writeCheckpoint(cpFile, {
    v: 1, harvestedAt: '2026-01-01T00:00:00Z', sinceIso: '2020-01-01T00:00:00Z', phase: 'labels',
    positions: [['Q100', { label: 'Minister', country: 'AE', classKey: 'minister' }]], posByClass: [],
    holderRows: people.map(p => ({ person: p, pos: 'Q100', end: '', classKey: 'minister' })),
    classHolders: {}, classBatchFailed: {}, batchTotal: 1, batchFailed: 0,
    labelQids: people, names: [], next: { labelIdx: 0 },
  });
  const sliceFor = (file, i, of, run) => {
    pep.writeJsonGz(file, {
      v: 1, shard: i, of, run,
      names: pep.shardOf(people, i, 2).map(q => [q, { name: 'Person ' + q, aliases: [] }]),
    });
    return file;
  };
  writeCp();
  const s0 = sliceFor(T + 's0.json', 0, 2, 'R1');
  const stale = sliceFor(T + 's1-stale.json', 1, 2, 'R0');
  check('PEP merge: REFUSES a slice left behind by an earlier run (stale branch, short list)',
    await pep.mergeShards(out, cpFile, [s0, stale]) === 1 && !_ex(out));
  const wrongSplit = sliceFor(T + 's1-split.json', 1, 4, 'R1');
  check('PEP merge: REFUSES a slice cut for a different shard count (it covers different people)',
    await pep.mergeShards(out, cpFile, [s0, wrongSplit]) === 1 && !_ex(out));
  const dup = sliceFor(T + 's0-dup.json', 0, 2, 'R1');
  check('PEP merge: REFUSES two slices claiming the same index (the other index is then unmerged)',
    await pep.mergeShards(out, cpFile, [s0, dup]) === 1 && !_ex(out));
  const s1 = sliceFor(T + 's1.json', 1, 2, 'R1');
  const okCode = await pep.mergeShards(out, cpFile, [s0, s1]);
  check('PEP merge: a matching, same-run set merges every person and clears the spent checkpoint',
    okCode === 0 && _ex(out) && pep.readJsonMaybeGz(out).count === N
    && !pep.readJsonMaybeGz(out).partial && !_ex(cpFile));

  /* The DENOMINATOR. `expected` came from labelQids alone, but a checkpoint
     paused in the HOLDERS phase carries none — so expected was 0, partial
     computed as false, and the merge published a list as COMPLETE however much
     of the world was missing from it. The screen then prints no
     partial-coverage warning and every unharvested PEP screens clean with
     nothing saying so. Observed: "merged 4020 of 0 persons (complete)". */
  const cp2 = T + 'cp-holders.json';
  const holdersOnly = (extra) => pep.writeCheckpoint(cp2, {
    v: 1, harvestedAt: '2026-01-01T00:00:00Z', sinceIso: '2020-01-01T00:00:00Z', phase: 'holders',
    positions: [['Q100', { label: 'Minister', country: 'AE', classKey: 'minister' }]], posByClass: [],
    classHolders: {}, classBatchFailed: {}, batchTotal: 1, batchFailed: 0,
    names: [], next: { labelIdx: 0 }, ...extra,
  });
  /* Sized so the SHORT list still clears the 5000 floor — the point here is the
     partial flag, not the floor gate, and a fixture under the floor would be
     refused for the wrong reason. */
  const M = 12000;
  const many = Array.from({ length: M }, (_, i) => 'Q' + (1000 + i));
  holdersOnly({ holderRows: many.map(p => ({ person: p, pos: 'Q100', end: '', classKey: 'minister' })) });
  const half = T + 'half.json';
  pep.writeJsonGz(half, { v: 1, shard: 0, of: 1, run: 'R2', names: many.slice(0, M / 2).map(q => [q, { name: 'P ' + q, aliases: [] }]) });
  const outH = T + 'outh.json';
  const codeH = await pep.mergeShards(outH, cp2, [half]);
  check('PEP merge: with no labelQids the denominator falls back to holder rows, and a measured shortfall is refused instead of published PARTIAL',
    codeH === 1 && !_ex(outH));

  // Eventual-consistency edge: WDQS can retain a holder QID after Wikibase has
  // deleted that person item. A shard may reduce the denominator only when it
  // carries an explicit missing/invalid marker captured from wbgetentities.
  holdersOnly({ holderRows: many.map(p => ({ person: p, pos: 'Q100', end: '', classKey: 'minister' })) });
  const staleQid = many[M - 1];
  const tombSlice = T + 'tomb.json';
  pep.writeJsonGz(tombSlice, {
    v: 1, shard: 0, of: 1, run: 'R-tomb',
    names: many.slice(0, M - 1).map(q => [q, { name: 'P ' + q, aliases: [] }]),
    missingQids: [staleQid],
  });
  const outT = T + 'out-tomb.json';
  const codeT = await pep.mergeShards(outT, cp2, [tombSlice]);
  const dT = _ex(outT) ? pep.readJsonMaybeGz(outT) : null;
  check('PEP merge: a positively confirmed stale WDQS holder is excluded without hiding a live unresolved person',
    codeT === 0 && dT && dT.count === M - 1
    && !dT.partial && dT.sourceTombstones?.includes(staleQid));

  holdersOnly({ holderRows: [] });
  const outE = T + 'oute.json';
  check('PEP merge: REFUSES outright when the shortfall cannot be measured at all',
    await pep.mergeShards(outE, cp2, [half]) === 1 && !_ex(outE));

  /* RECALL-MONOTONE. Two sharded runs over the same backlog published 419,223
     then 381,223 people — 38,000 real PEPs dropped out of a live screening list
     because their label chunks 429'd the second time, and the shrink gate waved
     it through since 9.1% sat inside its tolerance. A percentage gate bounds how
     much recall can vanish; it does not stop recall vanishing. A name once
     published must survive a transient fetch failure. */
  const mono = T + 'mono.json', cpM = T + 'cpm.json';
  const writeCpM = () => pep.writeCheckpoint(cpM, {
    v: 1, harvestedAt: '2026-01-01T00:00:00Z', sinceIso: '2020-01-01T00:00:00Z', phase: 'labels',
    positions: [['Q100', { label: 'Minister', country: 'Ruritania', classKey: 'minister' }]], posByClass: [],
    holderRows: many.map(p => ({ person: p, pos: 'Q100', end: '', classKey: 'minister' })),
    classHolders: {}, classBatchFailed: {}, batchTotal: 1, batchFailed: 0,
    labelQids: many, names: [], next: { labelIdx: 0 },
  });
  const sliceOf = (file, subset, run) => {
    pep.writeJsonGz(file, { v: 1, shard: 0, of: 1, run, names: subset.map(q => [q, { name: 'P ' + q, aliases: [] }]) });
    return file;
  };
  writeCpM();
  await pep.mergeShards(mono, cpM, [sliceOf(T + 'm1.json', many, 'R1')]);
  const firstCount = pep.readJsonMaybeGz(mono).count;
  writeCpM();                                          // a complete merge clears it
  const lossy = many.slice(0, M - 4000);               // the second run loses 4,000 to 429s
  await pep.mergeShards(mono, cpM, [sliceOf(T + 'm2.json', lossy, 'R2')]);
  const secondCount = pep.readJsonMaybeGz(mono).count;
  check('PEP merge: a run that loses names to throttling never publishes FEWER people than the last',
    firstCount === M && lossy.length === M - 4000 && secondCount === M);

  /* The ORDINARY harvest needs the same guarantee, and it is the path the
     WEEKLY schedule uses. datasetFloorOk alone tolerates a drop to
     PEP_SHRINK_PCT (0.6) of the last list — so a throttled scheduled run could
     publish 40% fewer people entirely unattended and be waved through. Every
     artifact write must therefore be able to restore names a lost chunk
     dropped, which means every writeArtifact call has to hand it the rebuild. */
  {
    const src = readFileSync(join(ROOT, 'scripts/pep-worldwide.mjs'), 'utf8');
    check('PEP harvest: the shrink gate alone is not the recall floor — 0.6 would allow losing 40%',
      pep.PEP_SHRINK_PCT <= 0.9 && /const writeArtifact = \(dataset, rebuildWithCarried\)/.test(src));
    const calls = src.match(/writeArtifact\([^)]*\)/g) || [];
    check('PEP harvest: EVERY artifact write can restore names a lost chunk dropped',
      calls.length >= 2 && calls.every(c => /writeArtifact\(\s*\w+\s*,/.test(c)));
    check('PEP harvest: carried names are folded in only when the list would otherwise shrink',
      /\(dataset\.count \|\| 0\) < \(prev\.count \|\| 0\)/.test(src)
      /* never into the working map, or pendingLabels would stop fetching */
      && /names: mergeShardNames\(\[\[\.\.\.names\], carried\]\)/.test(src));

    /* 1 Dec 2026: every person was named except five nameless source items,
       recorded as exceptions, yet each pause of the office-title pass
       republished "423634 of 423639, PARTIAL" and the screen reported the PEP
       layer degraded all day. WHO is on the list is final before that pass. */
    const row = (i) => ({ person: 'Q' + i, pos: 'P1', classKey: pep.PEP_ROOT_CLASSES[0].key });
    const rows = [1, 2, 3, 4, 5].map(row);
    const named = new Map([1, 2, 3, 4].map(i => ['Q' + i, { name: 'Person ' + i, aliases: [] }]));
    const preException = pep.buildPepDataset({ harvestedAt: 'T', holderRows: rows, positions: new Map(), names: named, expected: 5 });
    const withException = pep.buildPepDataset({ harvestedAt: 'T', holderRows: rows.filter(r => r.person !== 'Q5'),
      positions: new Map(), names: named, expected: 4 });
    check('PEP harvest: a nameless source item keeps the pre-exception build partial, and the exception build is complete',
      preException.partial === true && preException.expected === 5 && preException.count === 4
      && withException.partial === undefined && withException.count === 4);
    const idxFinalParams = src.indexOf('const buildPersonComplete = (nameMap) =>');
    const idxShip = src.indexOf('shipPartial = () => buildPersonComplete(names);');
    const idxOffices = src.indexOf('await enrichOffices();');
    check('PEP harvest: the person-complete list is published BEFORE the office-title pass, with the final totals',
      idxFinalParams > 0 && idxShip > idxFinalParams && idxOffices > idxShip
      && /shipPartialWith = \(carried\) => buildPersonComplete\(mergeShardNames\(\[\[\.\.\.names\], carried\]\)\);\s*shipPartialNow\(\);\s*await enrichOffices\(\);/.test(src)
      && /expected: finalExpected/.test(src.slice(idxFinalParams, idxShip))
      && /d\.sourceUnscreenable = /.test(src.slice(idxFinalParams, idxShip)));
    check('PEP harvest: the interim build and the final write are the same builder (no second set of totals)',
      /const dataset = buildPersonComplete\(names\);\s*const gate = writeArtifact\(dataset, \(carried\) => buildPersonComplete\(/.test(src));
    check('PEP harvest: only unresolved people stop the harvest before that point (exceptions are excluded first)',
      src.indexOf('person labels remain unresolved; keeping checkpoint') < idxFinalParams
      && /\.filter\(qid => !confirmedMissing\.has\(qid\) && !confirmedUnscreenable\.has\(qid\)\)/.test(src));
    /* 22 Dec 2026: a new cycle replaced a complete 424,010-person list with the
       same people flagged partial, so the next screens would have reported the
       PEP layer degraded until the cycle finished. */
    {
      const now = Date.parse('2026-12-22T20:00:00Z');
      const done = { count: 424010, harvested: '2026-12-22T15:03:04.809Z' };
      const interim = { count: 424010, expected: 424022, partial: true, harvested: '2026-12-22T18:38:45.579Z' };
      const keep = (prev, next, at = now) => pep.keepPublishedComplete(prev, next, at) !== '';
      check('PEP harvest: a later link of the same cycle cannot republish the complete list as partial',
        keep(done, { ...interim, harvested: done.harvested }));
      check('PEP harvest: a NEW cycle\'s partial does not replace a complete, fresh list',
        keep(done, interim));
      check('PEP harvest: a complete new list always replaces the old one',
        !keep(done, { count: 424022, harvested: interim.harvested }));
      check('PEP harvest: an old, undated, future-dated, empty, missing or partial list never blocks a partial',
        !keep(done, interim, now + pep.PEP_COMPLETE_KEEP_HOURS * 3600000)
        && !keep({ count: 5 }, interim) && !keep({ ...done, harvested: '2027-01-01T00:00:00Z' }, interim)
        && !keep({ ...done, count: 0 }, interim) && !keep(null, interim) && !keep({ ...done, partial: true }, interim));
      const { DEFAULT_PEP_MAX_AGE_HOURS } = await import('../scripts/screening-assurance.mjs');
      check('PEP harvest: a kept list is never older than the age assurance accepts',
        pep.PEP_COMPLETE_KEEP_HOURS === DEFAULT_PEP_MAX_AGE_HOURS);
      check('PEP harvest: every artifact write asks that question before the floor gate',
        /const keep = keepPublishedComplete\(prev, dataset\);\s*if \(keep\) return \{ ok: false, hadPrev: true, reason: keep \};\s*const gate = datasetFloorOk\(dataset, prev\);/.test(src));
      check('PEP harvest: the log counts the list as written, carried names included',
        /const d = g\.dataset \|\| built;/.test(src));
    }
    check('PEP harvest: the log no longer calls a complete interim list PARTIAL',
      /person-complete artifact published/.test(src) && /: d\.partial\s*\?/.test(src));
  }
  for (const f of [mono, cpM, T + 'm1.json', T + 'm2.json']) { try { _ul(f); } catch { /* best-effort */ } }
  for (const f of [out, s0, s1, stale, wrongSplit, dup, cpFile, cp2, half, outH, outE]) { try { _ul(f); } catch { /* best-effort */ } }
}

/* Partial delivery. The harvest takes several links, and shipping nothing until
   the last one left the screen with no PEP layer at all for hours. A mid-harvest
   dataset is now published, flagged partial + expected, so consumers can say out
   loud that a not-yet-harvested PEP produces NO hit. A COMPLETE dataset must
   carry no flag at all, or every consumer would warn forever. */
{
  const rows = Array.from({ length: 5 }, (_, i) => ({ person: 'Q' + i, pos: 'P1', end: '', classKey: 'minister' }));
  const pos = new Map([['P1', { label: 'Minister', country: 'AE', classKey: 'minister' }]]);
  const nm = new Map(rows.map(r => [r.person, { name: 'Name ' + r.person, aliases: [] }]));
  const part = pep.buildPepDataset({ harvestedAt: 'T', holderRows: rows, positions: pos, names: nm, expected: 20 });
  const full = pep.buildPepDataset({ harvestedAt: 'T', holderRows: rows, positions: pos, names: nm, expected: 5 });
  check('PEP partial: a mid-harvest dataset is flagged partial and carries the expected total',
    part.partial === true && part.expected === 20 && part.count === 5);
  check('PEP partial: a COMPLETE dataset carries no partial flag (consumers must not warn forever)',
    full.partial === undefined && full.expected === undefined);
  check('PEP partial: the flag reaches the screen through pepListFromDataset (so it can degrade loudly)',
    pep.pepListFromDataset(part).partial === true && pep.pepListFromDataset(part).expected === 20
    && pep.pepListFromDataset(full).partial === false);
  check('PEP partial: the shrink gate still refuses a thin partial over a fuller artifact (a fresh cycle cannot wipe last week)',
    pep.datasetFloorOk(part, { count: 400 }).ok === false);
}

/* A cancelled Actions job SIGTERMs the harvest step. Until the signal handler
   existed that threw away everything the link had gathered — two cancelled links
   lost 83 and 34 minutes of WDQS work. Both halves have to hold: the script must
   trap the signal and bank a checkpoint, AND the workflow's persist step must
   still run when the job is cancelled, or the banked checkpoint never gets
   committed. Guarded on success||cancelled, never always(): a hollow-harvest
   refusal must not push. */
check('PEP interrupt: the harvest traps SIGTERM/SIGINT and banks a checkpoint before exiting', (() => {
  const src = readFileSync(join(ROOT, 'scripts/pep-worldwide.mjs'), 'utf8');
  return /process\.on\('SIGTERM'/.test(src) && /process\.on\('SIGINT'/.test(src)
    && /bankProgress\s*=\s*\(\)\s*=>\s*writeCp\('labels'/.test(src)
    && /bankProgress\s*=\s*\(\)\s*=>\s*writeCp\('holders'/.test(src);
})());
check('PEP interrupt: the persist step still commits when the job is CANCELLED (else the banked checkpoint is lost)', (() => {
  const wf = readFileSync(join(ROOT, '.github/workflows/pep-worldwide.yml'), 'utf8');
  const persist = wf.slice(wf.indexOf('Persist the artifact + checkpoint'));
  const gate = (persist.match(/^\s*if:\s*(.+)$/m) || [])[1] || '';
  return /cancelled\(\)/.test(gate) && !/always\(\)/.test(gate);
})());
check('PEP checkpoint: an old complete artifact cannot erase a newly banked resume checkpoint', (() => {
  const wf = readFileSync(join(ROOT, '.github/workflows/pep-worldwide.yml'), 'utf8');
  const overlay = wf.slice(wf.indexOf('Overlay the previous artifact + any checkpoint'), wf.indexOf('Harvest the worldwide PEP list'));
  const persist = wf.slice(wf.indexOf('Persist the artifact + checkpoint'), wf.indexOf('Re-dispatch to resume'));
  /* What the step DOES is run for real in test/runtime-priority.test.mjs. */
  return /PEP_BASELINE_ARTIFACT_SHA=/.test(overlay)
    && /git show FETCH_HEAD:data\/pep-worldwide\.json/.test(persist)
    && /PEP_BASELINE_ARTIFACT_SHA/.test(persist)
    && /published a NEW complete artifact during this link/.test(persist)
    && /resume == '1' && steps\.persist\.outputs\.superseded != '1'/.test(wf);
})());
check('PEP checkpoint: restore revalidates every URL-bound value — a poisoned checkpoint cannot steer queries', (() => {
  const st = pep.restoreCheckpoint({
    v: 1, sinceIso: '2026-08-01T00:00:00Z', harvestedAt: '2026-08-02T00:00:00Z',
    resumeCount: 1, phase: 'holders',
    positions: [['Q5', { label: 'x', country: '', classKey: 'minister' }], ['evil} SERVICE <http://x>', { label: 'x' }]],
    posByClass: [['minister', ['Q5', 'Q00042', 'evil} UNION {', null]]],
    holderRows: [{ person: 'Q7', pos: 'Q5', end: '', classKey: 'minister' }, { person: 'Q7 UNION ?x ?y', pos: 'Q5' }],
    classHolders: { minister: '3' }, batchTotal: '4', batchFailed: '0',
    next: { classIdx: '1', posIdx: '60' }, labelQids: ['Q7', 'Q|8'], names: [['Q7', { name: 'A', aliases: [] }]],
  });
  return st.posByClass.get('minister').join(',') === 'Q5,Q42'   // QIDs re-derive numerically, injections drop
    && st.holderRows.length === 1 && st.labelQids.join(',') === 'Q7'
    && !st.positions.has('evil} SERVICE <http://x>')
    && st.sinceIso === '2026-08-01T00:00:00Z' && st.resumeCount === 2
    && st.next.classIdx === 1 && st.batchTotal === 4 && st.names.get('Q7').name === 'A';
})());

/* Redundant-source coverage: a primary national endpoint may fail while a
   configured mirror for the SAME register is healthy. That is not missing
   coverage and must not turn the whole sanctions domain degraded. */
check('Qatar NCTC declares its OpenSanctions mirror as an explicit coverage fallback', (() => {
  const extra = JSON.parse(readFileSync(join(ROOT, 'data/sanctions-extra.json'), 'utf8'));
  const q = (extra.sources || []).find(s => s.id === 'qa-nctc');
  return q && q.fallbackSourceId === 'qa-nctc-opensanctions';
})());
check('sanctions loader resolves declared fallback coverage before setting degraded', (() => {
  const src = readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8');
  return /fallbackSourceId/.test(src)
    && /fullyLoaded\.has\(fallback\)/.test(src)
    && /coverage preserved/.test(src)
    && /unresolved\.length > 0/.test(src);
})());

check('EU FSF declares the French DGT register (all EU freezes, no sign-in) as its coverage fallback', (() => {
  const core = JSON.parse(readFileSync(join(ROOT, 'data/sanctions-sources.json'), 'utf8'));
  const extra = JSON.parse(readFileSync(join(ROOT, 'data/sanctions-extra.json'), 'utf8'));
  const contract = JSON.parse(readFileSync(join(ROOT, 'data/worldwide-screening-sources.json'), 'utf8'));
  const eu = (core.sources || []).find(s => s.id === 'eu-fsf');
  const fr = (extra.sources || []).find(s => s.id === 'fr-dgt');
  const req = (contract.domains.sanctions.sources || []).find(s => s.id === 'eu-fsf');
  return eu && fr && req && eu.fallbackSourceId === 'fr-dgt' && req.fallbackSourceId === 'fr-dgt'
    && fr.enabled !== false && Number(fr.minNames) >= 9000;
})());
{
  /* Behavioural: a selective load (sourceIds, as the runtime assurance does)
     reaches a fallback that lives in the extra file, and a failed primary
     with a complete fallback is "coverage preserved", not degraded; with the
     fallback absent the same failure stays degraded. */
  const { mkdtempSync, writeFileSync: wf } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'eu-fb-'));
  const fbFile = join(dir, 'fr.json');
  wf(fbFile, JSON.stringify({ entries: ['Alpha Trading Holdings', 'Bravo Shipping Company', 'Charlie Metals Group'] }));
  const sourcesFile = join(dir, 'sources.json');
  wf(sourcesFile, JSON.stringify({ sources: [
    { id: 'eu-fsf', name: 'EU test', url: 'https://example.invalid/eu', file: join(dir, 'absent.csv'), parser: 'eu', fallbackSourceId: 'fr-dgt' },
    { id: 'uk-ofsi', name: 'UK test', url: 'https://example.invalid/uk', file: join(dir, 'absent-uk.csv') },
  ] }));
  const extraFile = join(dir, 'extra.json');
  wf(extraFile, JSON.stringify({ sources: [
    { id: 'fr-dgt', name: 'DGT test', file: fbFile, parser: 'curated', minNames: 2 },
    { id: 'zz-other', name: 'Not selected', file: fbFile, parser: 'curated' },
  ] }));
  const quiet = [console.log, console.warn, console.error];
  console.log = console.warn = console.error = () => {};
  let sel, bare;
  try {
    sel = await loadSanctionsLists({ sourcesFile, extraFile, sourceIds: ['eu-fsf', 'fr-dgt'], listTimeoutMs: 1000 });
    bare = await loadSanctionsLists({ sourcesFile, extraFile, sourceIds: ['eu-fsf'], listTimeoutMs: 1000 });
  } finally { [console.log, console.warn, console.error] = quiet; }
  check('selective load includes the requested extra-file fallback and nothing unrequested',
    sel.lists.map(l => l.id).join() === 'fr-dgt' && sel.total === 2);
  check('failed EU primary with a complete DGT fallback: coverage preserved, run not degraded, substitution named',
    sel.degraded === false && sel.notes.some(n => /EU test/.test(n) && /fallback fr-dgt/.test(n) && /coverage preserved/.test(n)));
  check('failed EU primary without its fallback loaded stays degraded (never silent)',
    bare.degraded === true && bare.unresolvedSources.includes('eu-fsf') && bare.notes.some(n => /coverage degraded/.test(n)));
}
{
  /* A register that serves its list only to POST (Brazil TCU): postJson sends
     exactly that constant body; a source without it must stay a plain GET. */
  const { createServer } = await import('node:http');
  const { mkdtempSync, writeFileSync: wf } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const seen = [];
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      seen.push(req.method + ' ' + req.url + ' ' + (req.headers['content-type'] || '-') + ' ' + body);
      res.statusCode = req.method === 'POST' ? 200 : 405;
      res.end(JSON.stringify([{ nome: 'ALFATEC SERVICOS LTDA', municipio: 'SANTA INES', uf: 'MA', numeroRegistro: '30.139.983/0001-02' }]));
    });
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const dir = mkdtempSync(join(tmpdir(), 'post-src-'));
  wf(join(dir, 's.json'), JSON.stringify({ sources: [] }));
  wf(join(dir, 'e.json'), JSON.stringify({ sources: [
    { id: 'p', name: 'POST list', url: base + '/post', type: 'json', parser: 'json', postJson: {}, minNames: 1 },
    { id: 'g', name: 'GET list', url: base + '/get', type: 'json', parser: 'json', minNames: 1 },
  ] }));
  const quiet = [console.log, console.warn, console.error];
  console.log = console.warn = console.error = () => {};
  let out;
  try {
    out = await loadSanctionsLists({ sourcesFile: join(dir, 's.json'), extraFile: join(dir, 'e.json'), listTimeoutMs: 5000 });
  } finally { [console.log, console.warn, console.error] = quiet; srv.close(); }
  check('postJson source is fetched by POST with its constant JSON body and screens names only',
    seen.includes('POST /post application/json {}')
      && out.lists.length === 1 && out.lists[0].id === 'p' && out.lists[0].names.join() === 'ALFATEC SERVICOS LTDA');
  check('source without postJson stays a plain GET, and its refusal degrades the run',
    seen.some(s => s.startsWith('GET /get - ')) && !seen.some(s => s.startsWith('POST /get')) && out.degraded === true);
}

check('SECO direct source declares its already-enabled SECO mirror as coverage fallback', (() => {
  const extra = JSON.parse(readFileSync(join(ROOT, 'data/sanctions-extra.json'), 'utf8'));
  const direct = (extra.sources || []).find(s => s.id === 'ch-seco');
  const fallback = (extra.sources || []).find(s => s.id === 'ch-seco-opensanctions');
  return direct && fallback && fallback.enabled !== false
    && direct.fallbackSourceId === 'ch-seco-opensanctions';
})());

check('Poland MSWiA dynamic attachment fetch is browser-shaped and transient-retry hardened', (() => {
  const extra = JSON.parse(readFileSync(join(ROOT, 'data/sanctions-extra.json'), 'utf8'));
  const poland = (extra.sources || []).find(s => s.id === 'pl-mswia-sanctions');
  const src = readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8');
  return poland && poland.browserHeaders === true
    && Number(poland.fetchAttempts) >= 3
    && Number(poland.timeoutMs) >= 60000
    && /async function fetchSourceResponse/.test(src)
    && /transport failure/.test(src)
    && /isRetryable\(r\.status\)/.test(src);
})());

/* ── paginated JSON list reader (ADB debarment register: 10 rows/page, its own
   next-link points at an unreachable internal host, so we page by size/offset) ── */
check('getByPath walks a dotted path and tolerates a missing branch',
  getByPath({ meta: { totalItems: 1533 } }, 'meta.totalItems') === 1533
  && getByPath({ data: [1, 2] }, 'data').length === 2
  && getByPath({}, 'a.b.c') === undefined);
{
  const realFetch = globalThis.fetch;
  // Server caps the page at 10 rows regardless of the requested size (the ADB
  // shape): the reader must still collect the full list by stepping offset by
  // the ACTUAL rows returned, not the size hint.
  const TOTAL = 23;
  globalThis.fetch = async (u) => {
    const off = Number(new URL(u).searchParams.get('offset'));
    const rows = [];
    for (let i = off; i < Math.min(off + 10, TOTAL); i++) rows.push({ id: String(i), attributes: { name: 'FIRM ' + i } });
    return { ok: true, text: async () => JSON.stringify({ meta: { totalItems: TOTAL }, data: rows }) };
  };
  const pg = { sizeParam: 'size', offsetParam: 'offset', size: 250, totalPath: 'meta.totalItems', dataPath: 'data', maxPages: 30 };
  const body = await fetchPaginatedJson('https://apim.example/x?a=1', {}, pg, undefined, 'adb-test');
  const merged = JSON.parse(body);
  check('fetchPaginatedJson collects EVERY page (offset steps by real page length, not the size hint)',
    merged.data.length === TOTAL && merged.data[0].attributes.name === 'FIRM 0' && merged.data[22].attributes.name === 'FIRM 22');
  // maxPages cap: a server that never reports exhaustion (NO total) is bounded.
  let calls = 0;
  globalThis.fetch = async (u) => {
    calls++;
    const off = Number(new URL(u).searchParams.get('offset'));
    return { ok: true, text: async () => JSON.stringify({ data: [{ attributes: { name: 'X' + off } }] }) };
  };
  const capped = JSON.parse(await fetchPaginatedJson('https://apim.example/y', {}, { maxPages: 5, dataPath: 'data', totalPath: 'meta.totalItems' }, undefined, 'cap-test'));
  check('fetchPaginatedJson bounds a feed that reports no total (never an infinite crawl)', capped.data.length === 5 && calls === 5);
  // No truncation by configuration: a server-reported total AUTO-EXTENDS the
  // crawl past maxPages — a register that grows never silently thins.
  const GROWN = 60;
  let calls2 = 0;
  globalThis.fetch = async (u) => {
    calls2++;
    const off = Number(new URL(u).searchParams.get('offset'));
    const rows = [];
    for (let i = off; i < Math.min(off + 10, GROWN); i++) rows.push({ attributes: { name: 'G' + i } });
    return { ok: true, text: async () => JSON.stringify({ meta: { totalItems: GROWN }, data: rows }) };
  };
  const grown = JSON.parse(await fetchPaginatedJson('https://apim.example/z', {}, { maxPages: 3, dataPath: 'data', totalPath: 'meta.totalItems', size: 10 }, undefined, 'grow-test'));
  check('fetchPaginatedJson auto-extends past maxPages to the server-reported total (unlimited coverage)',
    grown.data.length === GROWN && calls2 === 6);
  // ...but a hostile/buggy total is still bounded by the absolute hard cap.
  let calls3 = 0;
  globalThis.fetch = async (u) => {
    calls3++;
    return { ok: true, text: async () => JSON.stringify({ meta: { totalItems: 1e9 }, data: [{ attributes: { name: 'H' + calls3 } }] }) };
  };
  let hostileThrew = '';
  try { await fetchPaginatedJson('https://apim.example/h', {}, { maxPages: 5, dataPath: 'data', totalPath: 'meta.totalItems' }, undefined, 'hostile-test'); }
  catch (e) { hostileThrew = String(e && e.message || e); }
  check('fetchPaginatedJson hard-caps a hostile reported total and THROWS (never a silent partial)',
    calls3 === PAGINATE_HARD_CAP && /page cap/.test(hostileThrew) && /partial list refused/.test(hostileThrew));

  /* A mid-crawl empty page short of the server's own total is a gateway blip:
     retried, not believed. The ADB register served 500+ of 1,533 rows this way
     and passed as a clean load because the partial still cleared minNames. */
  let blipServed = false;
  globalThis.fetch = async (u) => {
    const off = Number(new URL(u).searchParams.get('offset'));
    if (off === 20 && !blipServed) { blipServed = true; return { ok: true, text: async () => JSON.stringify({ meta: { totalItems: 30 }, data: [] }) }; }
    const rows = [];
    for (let i = off; i < Math.min(off + 10, 30); i++) rows.push({ attributes: { name: 'B' + i } });
    return { ok: true, text: async () => JSON.stringify({ meta: { totalItems: 30 }, data: rows }) };
  };
  const blip = JSON.parse(await fetchPaginatedJson('https://apim.example/b', {}, { maxPages: 30, dataPath: 'data', totalPath: 'meta.totalItems', size: 10 }, undefined, 'blip-test'));
  check('fetchPaginatedJson retries a mid-crawl empty page instead of truncating the register',
    blip.data.length === 30 && blipServed === true);

  /* ...and when the blip never clears, the crawl REFUSES rather than returning
     a partial that the count floor might wave through. */
  globalThis.fetch = async (u) => {
    const off = Number(new URL(u).searchParams.get('offset'));
    if (off >= 20) return { ok: true, text: async () => JSON.stringify({ meta: { totalItems: 300 }, data: [] }) };
    const rows = [];
    for (let i = off; i < off + 10; i++) rows.push({ attributes: { name: 'P' + i } });
    return { ok: true, text: async () => JSON.stringify({ meta: { totalItems: 300 }, data: rows }) };
  };
  let partialThrew = '';
  try { await fetchPaginatedJson('https://apim.example/p', {}, { maxPages: 30, dataPath: 'data', totalPath: 'meta.totalItems', size: 10 }, undefined, 'partial-test'); }
  catch (e) { partialThrew = String(e && e.message || e); }
  check('fetchPaginatedJson THROWS on a persistent short crawl — degrades loudly, never a clean-looking partial',
    /stopped at 20 of 300 rows/.test(partialThrew) && /empty page/.test(partialThrew));
  globalThis.fetch = realFetch;
}
/* The ADB source is ENABLED and read via the size/offset paginator; it carries a
   coverage floor so a partial (size hint ignored, cap hit short of the register)
   reports DEGRADED rather than a silent short list. */
const _adb = extraReg.find(s => s.id === 'adb-debarment');
check('adb-debarment is enabled with a size/offset pagination config + coverage floor',
  !!_adb && _adb.enabled === true && _adb.paginate && _adb.paginate.dataPath === 'data'
  && _adb.paginate.totalPath === 'meta.totalItems' && Number(_adb.paginate.maxPages) > 0
  && Number(_adb.minNames) >= 500);

/* ── IDB sanctioned firms/individuals CSV (probe-proven 2026-08-06: CKAN file
   endpoint serves the entity table with Title + Other Name columns) ── */
check('IDB CSV: Title + Other Name index, header skipped, BOM and quoted commas survive', (() => {
  const csv = '﻿Title,Entity,Nationality,Country,From,To,Prohibited Practice,Source,Tipo de sancion del BID,IDB Sanction Source,Other Name\n'
    + 'Juan Domingo Tablares Aliaga,Individual,Bolivia," Bolivia",2009-07-10T00:00,Ongoing," Fraud, Extortion",IDB,Debarment,SCOM,\n'
    + 'Consultora Tecnodinámica S.R.L.,Firm,Paraguay," Paraguay",2009-02-09T00:00,Ongoing," Fraud",IDB,Debarment,SCOM,Tecnodinámica SRL\n';
  const names = parseIdbCsv(csv);
  return names.includes('Juan Domingo Tablares Aliaga')
    && names.includes('Consultora Tecnodinámica S.R.L.') && names.includes('Tecnodinámica SRL')
    && !names.some(n => /^Title$/i.test(n)) && names.length === 3;
})());
check('IDB CSV: a body without the Title column parses to [] (coverage floor takes over)',
  parseIdbCsv('name,alias\nX,Y\n').length === 0 && parseIdbCsv('').length === 0);
const _idb = extraReg.find(s => s.id === 'idb-debarment');
check('idb-debarment is enabled on the probe-proven file endpoint with the idbcsv parser + floor',
  !!_idb && _idb.enabled === true && _idb.parser === 'idbcsv'
  // Repointed 2026-09-19: IADB migrated the CKAN path from singular /file/download/
  // to plural /files/download/ (same resource UUID). Old path confirmed 404 live;
  // new path confirmed HTTP 200 with the correct CSV schema before this test changed.
  && /data\.iadb\.org\/files\/download\//.test(_idb.url) && Number(_idb.minNames) >= 200);

/* ── source probe (diagnostic instrument — pure functions) ── */
const sp = await import('./../scripts/source-probe.mjs');
const _spReg = [
  { id: 'a', url: 'https://x.example/a', enabled: false },
  { id: 'b', url: 'https://x.example/b', enabled: true },
  { id: 'c', enabled: false },                       // no URL — never probeable
  { id: 'd', url: 'ftp://x.example/d', enabled: false }]; // non-http — never probeable
check('probe: all-disabled selects only disabled sources with http(s) URLs',
  JSON.stringify(sp.probeTargets(_spReg, 'all-disabled').map(s => s.id)) === '["a"]');
check('probe: by-id selects exactly that source, URL required',
  sp.probeTargets(_spReg, 'b').length === 1 && sp.probeTargets(_spReg, 'c').length === 0
  && sp.probeTargets(_spReg, 'nope').length === 0);
check('probe: the real registry loads and the live disabled set is probeable',
  sp.loadRegistry().length >= 40
  && sp.probeTargets(sp.loadRegistry(), 'all-disabled').every(s => /^https?:/.test(s.url)));
check('probe: body sample hex-escapes control bytes so WAF garbage cannot mangle the report',
  sp.sampleBody(Buffer.from('ok' + String.fromCharCode(1) + 'x')) === 'ok\\x01x');
check('probe: JSON reconnaissance yields the key paths a field mapping needs',
  JSON.stringify(sp.jsonKeyPaths('{"value":[{"NomeDaPessoa":"X","Cpf":"1"}]}'))
  === '["value[].NomeDaPessoa = X","value[].Cpf = 1"]'
  && sp.jsonKeyPaths('not json') === null);
const _spMd = sp.renderReport([{ id: 'a', name: 'A', url: 'https://x.example/a', outcome: 'fetched', status: 200, contentType: 'application/json', bytes: 12, jsonPaths: ['k = v'], links: ['https://x.example/list.xml'] }]);
check('probe: report renders outcome, key paths, discovered links, and the diagnostic-only footer',
  _spMd.includes('## a — A') && _spMd.includes('http 200') && _spMd.includes('k = v')
  && _spMd.includes('Data-file links discovered') && _spMd.includes('https://x.example/list.xml')
  && _spMd.includes('Diagnostic only'));
{
  const ps = await sp.parseSummary({ id: 'md-x', parser: 'htmltable', minNames: 2 },
    Buffer.from('<table><tr><th>Persoană Fizică / Entitate</th></tr><tr><td>ALPHA ONE</td></tr><tr><td>BETA TWO</td></tr></table>'));
  check('probe: parseSummary runs the registry parser and reports the minNames verdict',
    ps[0] === 'parser htmltable: 2 names (minNames 2, met)' && ps.includes('  e.g. ALPHA ONE'));
  const ps2 = await sp.parseSummary({ id: 'cz-x', parser: 'czmfa', minNames: 5 }, Buffer.from('a,b\n1,2\n'));
  check('probe: parseSummary flags an unmet floor', /0 names \(minNames 5, NOT met\)/.test(ps2[0]));
  const md = sp.renderReport([{ id: 'z', name: 'Z', url: 'https://h.example/f.csv', discovered: 'https://h.example/page',
    finalUrl: 'https://cdn.example/f.csv', outcome: 'fetched', status: 200, parsed: ['parser x: 3 names'] }]);
  check('probe: report shows discovery source, post-redirect host and the parse result',
    md.includes('discovered via https://h.example/page') && md.includes('final url (after redirects): https://cdn.example/f.csv')
    && md.includes('Parsed by the registry parser') && md.includes('parser x: 3 names'));
}
check('probe: link discovery pulls data-file hrefs off an HTML landing page, absolutized', (() => {
  const html = '<a href="/Content/TFSList.xml">XML</a> <a href="download.ashx?fileType=xlsx">XLSX</a> '
    + '<a href="/about">About us</a> <img src="/logo.png">';
  const links = sp.extractDataLinks(html, 'https://tfs.example.gov/Pages/TFSListDownload');
  return links.includes('https://tfs.example.gov/Content/TFSList.xml')
    && links.includes('https://tfs.example.gov/Pages/download.ashx?fileType=xlsx')
    && !links.some(l => l.includes('/about') || l.includes('logo.png'));
})());
check('probe: link discovery surfaces CKAN resource URLs from raw JSON (escaped slashes too)', (() => {
  const jsonBody = '{"result":{"results":[{"resources":[{"format":"CSV","url":"https:\\/\\/mydata.example.org\\/dataset\\/x\\/resource\\/abc\\/download\\/sanctioned.csv"}]}]}}';
  const links = sp.extractDataLinks(jsonBody, 'https://mydata.example.org/api/3/action/package_search');
  return links.includes('https://mydata.example.org/dataset/x/resource/abc/download/sanctioned.csv');
})());
check('probe: link discovery is bounded (never an unbounded report)',
  sp.extractDataLinks(Array.from({ length: 200 }, (_, i) => '<a href="/f' + i + '.csv">x</a>').join(''), 'https://x.example/', { max: 40 }).length === 40);

/* ── enrichment fairness: daily rotation of the processing order — a budget-
   tripped run must never starve the SAME tail subjects forever ── */
check('rotateByDay: rotates by the day offset, preserves every element, and varies day to day', (() => {
  const arr = ['a', 'b', 'c', 'd', 'e'];
  const d0 = rotateByDay(arr, 0), d2 = rotateByDay(arr, 2), d7 = rotateByDay(arr, 7);
  return d0.join('') === 'abcde'                       // day 0 = identity
    && d2.join('') === 'cdeab'                          // shifted start
    && d7.join('') === d2.join('')                      // modular (7 % 5 = 2)
    && [...d2].sort().join('') === 'abcde'              // nothing lost or duplicated
    && rotateByDay([], 3).length === 0
    && rotateByDay(arr, -1).join('') === 'eabcd';       // negative-safe
})());

/* ── Match classification C / P / F / N ──────────────────────────────────────
   Structured adverse-media practice classifies every RESULT, not just the
   subject. The load-bearing rule: automated screening can NEVER assign C.
   "Confirmed" means verified to relate to THIS subject, and a name match is not
   an identity match — Federal Decree-Law No. 10 of 2025 Art. 16/18 and FATF
   R.26 put that on the MLRO under four-eyes. The machine suggests P or N; C
   arrives only from a human. */
{
  const hit = { list: 'OFAC SDN', hitName: 'SOME NAME', score: 98 };
  check('classify: no result is N',            pep_classify(null) === 'N');
  check('classify: a live hit is P — automated screening NEVER self-certifies a Confirmed Match',
    pep_classify(hit) === 'P'
    && pep_classify({ ...hit, score: 100 }) === 'P');
  check('classify: only a HUMAN escalate disposition yields C',
    pep_classify(hit, { disposition: 'escalate' }) === 'C');
  check('classify: a human false-positive, or a cited prior clearance, yields F',
    pep_classify(hit, { disposition: 'false-positive' }) === 'F'
    && pep_classify({ ...hit, whitelisted: true }) === 'F');
  /* Highest severity wins, so one confirmed hit cannot be averaged away by a
     page of false matches. */
  check('classify: the overall decision is the HIGHEST severity present, not a tally',
    scr.overallClassification([{ ...hit, whitelisted: true }, hit, { ...hit, whitelisted: true }]) === 'P'
    && scr.overallClassification([hit, hit], { disposition: 'escalate' }) === 'C'
    && scr.overallClassification([{ ...hit, whitelisted: true }]) === 'F'
    && scr.overallClassification([]) === 'N');
  check('classify: every class carries a recommended action for the reviewer',
    ['C', 'P', 'F', 'N'].every(c => scr.MATCH_CLASSES[c].label && scr.MATCH_CLASSES[c].action));
  /* An override with no reason is not a decision — it is an unexplained change
     to a screening outcome, so it is refused and the suggestion stands. */
  const ok = scr.parseClassificationOverride('[x] confirmed match\nrationale: DOB and passport match the SDN entry');
  check('classify: an override is accepted only WITH a written rationale, which is captured',
    ok && ok.code === 'C' && ok.accepted === true && /DOB and passport/.test(ok.rationale));
  const bad = scr.parseClassificationOverride('[x] false match');
  check('classify: an override with NO rationale is refused, not silently applied',
    bad && bad.code === 'F' && bad.accepted === false && /no written rationale/.test(bad.reason));
  check('classify: the untouched tick template parses as no override',
    scr.parseClassificationOverride('[ ] confirmed match\n[ ] partial match\n[ ] false match') === null);
  check('classify: an accepted override wins over the derived class',
    pep_classify(hit, { override: 'F' }) === 'F' && pep_classify(null, { override: 'C' }) === 'C');
}

/* ── Asana pagination: a short read of the Customer Database is a FALSE
   NEGATIVE, not a small inconvenience. Every unread customer screens as "no
   match" because it was never screened. The page cap is a runaway guard, so
   hitting it must fail the run (the caller turns a throw into an unscreened-run
   bail) — never return a partial project as if it were the whole one. The one
   exception is the dedup scan, where losing an alert is worse than a duplicate.
   Driven through a stubbed fetch, so the real loop is what is under test. */
{
  const realFetch = globalThis.fetch;
  const page = (n, more) => ({
    ok: true, status: 200,
    headers: { get: () => null },
    json: async () => ({
      data: Array.from({ length: n }, (_, i) => ({ gid: String(i), name: 'Customer ' + i, completed: false })),
      next_page: more ? { offset: 'o' + Math.random() } : null
    })
  });
  const stub = (pages) => { let i = 0; globalThis.fetch = async () => page(2, ++i < pages); };

  stub(3);
  const walked = await scr.asanaPaged('1', '/tasks', 'name', 't', 'test project');
  check('asana paging: every page is read to the end (no next_page left behind)',
    walked.length === 6);

  // A valid 200 is not enough: malformed JSON or cursors cannot certify an
  // enumerated customer book. All fixtures are synthetic, no account data.
  const malformedCases = [
    { label: 'missing data array', body: { next_page: null } },
    { label: 'missing next_page field', body: { data: [{ gid: '1', name: 'A' }] } },
    { label: 'empty continuation token', body: { data: [{ gid: '1', name: 'A' }], next_page: { offset: '' } } },
    { label: 'malformed continuation', body: { data: [{ gid: '1', name: 'A' }], next_page: 'missing' } },
  ];
  for (const { label, body } of malformedCases) {
    globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body });
    let err = null;
    try { await scr.asanaPaged('1', '/tasks', 'name', 't', 'Customer Database'); }
    catch (e) { err = String(e?.message || e); }
    check('asana paging: ' + label + ' fails closed', !!err && /malformed|cursor/.test(err));
  }

  let repeatedCursorCalls = 0;
  globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null },
    json: async () => ({ data: [{ gid: String(repeatedCursorCalls++), name: 'A' }],
      next_page: { offset: 'identical-token' } }) });
  let repeatedCursorError = null;
  try { await scr.asanaPaged('1', '/tasks', 'name', 't', 'Customer Database'); }
  catch (e) { repeatedCursorError = String(e?.message || e); }
  check('asana paging: repeated continuation token aborts without looping',
    !!repeatedCursorError && /repeated/.test(repeatedCursorError) && repeatedCursorCalls === 2);

  /* More pages than the cap, and the API still says there is more. */
  let threw = null;
  globalThis.fetch = async () => page(2, true);
  try { await scr.asanaPaged('1', '/tasks', 'name', 't', 'Customer Database'); }
  catch (e) { threw = String(e && e.message || e); }
  check('asana paging: exhausting the page cap THROWS — a partial customer list never screens as complete',
    threw !== null && /INCOMPLETE/.test(threw) && /Customer Database/.test(threw));
  check('asana paging: the failure names the knob that fixes it',
    threw !== null && /ASANA_PAGE_CAP/.test(threw));

  let soft = null, warned = '';
  const realErr = console.error;
  console.error = (m) => { warned += String(m); };
  globalThis.fetch = async () => page(2, true);
  try { soft = await scr.asanaPaged('1', '/tasks', 'name', 't', 'dedup scan', { soft: true }); }
  finally { console.error = realErr; globalThis.fetch = realFetch; }
  check('asana paging: the dedup scan degrades LOUDLY instead of throwing (a duplicate card beats no card)',
    Array.isArray(soft) && soft.length === scr.ASANA_PAGE_CAP * 2 && /page cap/.test(warned) && /PARTIAL|partial/.test(warned));

  const src = readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8');
  check('asana paging: the section lookup paginates — an unpaged read creates a DUPLICATE column nobody watches',
    /const sections = await asanaPaged\(projectGid, '\/sections'/.test(src));
  check('asana paging: soft mode is used ONLY by the dedup scan',
    (src.match(/soft: true/g) || []).length === 1 && /dedup scan[^\n]*\{ soft: true \}/.test(src));
}

/* Approved project inventories are checked before deduplication and screening.
   Distinct source tasks must never vanish into a successful aggregate count. */
{
  const valid = [
    { gid: 'synthetic-1', name: 'Example Trader A' },
    { gid: 'synthetic-2', name: 'Example Trader B' },
  ];
  check('source inventory: distinct named tasks are accepted',
    scr.requireCompleteSourceTaskInventory(valid).length === 2);
  const rejected = [
    ['missing GID', [{ name: 'A' }]],
    ['missing subject name', [{ gid: '1', name: '' }]],
    ['duplicate task GID', [{ gid: '1', name: 'Alpha' }, { gid: '1', name: 'Beta' }]],
    ['duplicate normalized entity identity', [{ gid: '1', name: 'A B Ltd' }, { gid: '2', name: 'A-B LTD' }]],
    ['empty source', []],
  ];
  for (const [label, tasks] of rejected) {
    let error = null;
    try { scr.requireCompleteSourceTaskInventory(tasks); }
    catch (e) { error = String(e?.message || e); }
    check('source inventory: ' + label + ' fails closed', !!error);
  }
  const twins = [{ gid: '1', name: 'A B Ltd' }, { gid: '2', name: 'A-B LTD' }];
  check('source inventory: same-name customer records pass only with the explicit customer option',
    scr.requireCompleteSourceTaskInventory(twins, 'x', { allowSharedNames: true }).length === 2);
  let repeated = false;
  try { scr.requireCompleteSourceTaskInventory([twins[0], twins[0]], 'x', { allowSharedNames: true }); } catch { repeated = true; }
  check('source inventory: a repeated GID fails closed even with the customer option', repeated);
  check('source inventory: only the customer fetch opts in; employees stay strict',
    (readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8').match(/allowSharedNames: true/g) || []).length === 1
    && !/parseEmployeeSubjects\(requireCompleteSourceTaskInventory\([\s\S]{0,200}allowSharedNames/.test(readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8')));
  check('source fetches enforce complete inventories before both subject parsers',
    /const all = requireCompleteSourceTaskInventory\(/.test(readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8'))
    && /parseEmployeeSubjects\(requireCompleteSourceTaskInventory\(/.test(readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8')));
}

/* Dated-file link discovery (Czechia MFA publishes each edition under a new
   filename). Link shape copied from the live open-data page 2026-09-28. */
{
  const page = 'https://mzv.gov.cz/jnp/cz/o_ministerstvu/otevrena_data/index_5.html';
  const html = '<a href="/file/6100000/Vnitrostatni_sankcni_seznam_2026_03_01.csv">old</a>'
    + '<a href="https://mzv.gov.cz/file/6248997/Vnitrostatni_sankcni_seznam_2026_07_23.csv">csv</a>'
    + '<a href="https://evil.example/file/1/Vnitrostatni_sankcni_seznam_2099_01_01.csv">x</a>'
    + '<a href="http://mzv.gov.cz/file/2/Vnitrostatni_sankcni_seznam_2098_01_01.csv">x</a>';
  check('discoverDatedLink picks the latest dated edition on the page host',
    scr.discoverDatedLink(html, page, 'Vnitrostatni_sankcni_seznam_') === 'https://mzv.gov.cz/file/6248997/Vnitrostatni_sankcni_seznam_2026_07_23.csv');
  check('discoverDatedLink returns null when nothing matches (caller fails loudly)',
    scr.discoverDatedLink('<a href="/x.csv">x</a>', page, 'Vnitrostatni_sankcni_seznam_') === null);
  check('discoverDatedLink refuses an empty stem', scr.discoverDatedLink(html, page, '') === null);
  /* gov.pl MSWiA page (markup copied 2026-09-28): one decision PDF per
     designee under /attachment/<uuid>, and the single spreadsheet whose
     anchor says "Format: xlsx". */
  const pl = 'https://www.gov.pl/web/mswia/lista-osob-i-podmiotow-objetych-sankcjami';
  const plHtml = '<td><a href="https://www.gov.pl/attachment/ff7b1a9a-17fe-42eb-859a-76d665ad4d90">OOO Koshelek.ru</a></td>'
    + '<td><a href="https://www.gov.pl/attachment/09caa539-81a6-4d5e-b25b-3a28216c0ca8">MASHENSKY Alexandr</a></td>'
    + '<h3>Materiały</h3><a class="file-download" href="https://www.gov.pl/attachment/efe8ad28-0dd8-454b-b0ab-ea58033aa902" download="" '
    + 'aria-label=" Pobierz plik Lista sankcyjna - tabela 26.05.2026r Rozmiar: 0.19MB Format: xlsx"> Lista sankcyjna - tabela 26.05.2026r</a>';
  check('discoverDatedLink with linkMatch picks the one labelled spreadsheet, not the lexically-last attachment',
    scr.discoverDatedLink(plHtml, pl, '/attachment/', 'Format: xlsx') === 'https://www.gov.pl/attachment/efe8ad28-0dd8-454b-b0ab-ea58033aa902'
    && scr.discoverDatedLink(plHtml, pl, '/attachment/') === 'https://www.gov.pl/attachment/ff7b1a9a-17fe-42eb-859a-76d665ad4d90');
  check('discoverDatedLink with linkMatch fails loudly (null) when two anchors qualify or none do',
    scr.discoverDatedLink(plHtml + plHtml.replace('efe8ad28', 'aaaa0000'), pl, '/attachment/', 'Format: xlsx') === null
    && scr.discoverDatedLink(plHtml, pl, '/attachment/', 'Format: ods') === null);
}


/* PRIVACY: the repository and its run logs are PUBLIC. Customer, principal and
   employee identifiers must be registered with ::add-mask:: the moment they are
   read from Asana, and no log line may print a subject name directly. */
{
  const subj = [
    { name: 'Example Gold Trading LLC', key: 'example gold trading llc', gid: '111', entityType: 'organisation' },
    { name: 'Jane Q Example', key: 'jane q example', gid: '222', entityType: 'individual',
      parent: 'Example Gold Trading LLC', passport: 'P1234567' },
    { name: 'Al', key: 'al', gid: '333', entityType: 'individual' },
  ];
  const lines = [];
  const n = scr.maskSubjectNames(subj, l => lines.push(l));
  const masked = lines.map(l => l.replace('::add-mask::', ''));
  check('mask: every emitted line is an ::add-mask:: workflow command', lines.length > 0 && lines.every(l => l.startsWith('::add-mask::')));
  check('mask: count returned equals lines emitted', n === lines.length);
  check('mask: subject name masked as written, upper- and lower-case',
    masked.includes('Jane Q Example') && masked.includes('JANE Q EXAMPLE') && masked.includes('jane q example'));
  check('mask: organisation name, parent and passport masked',
    masked.includes('Example Gold Trading LLC') && masked.includes('P1234567'));
  check('mask: values are de-duplicated across subjects (parent == another subject)',
    new Set(masked).size === masked.length);
  check('mask: values shorter than MASK_MIN_LEN are not masked (would blank unrelated log text)',
    !masked.includes('Al') && !masked.includes('al') && masked.every(v => v.length >= scr.MASK_MIN_LEN));
  check('mask: an empty/absent population emits nothing', scr.maskSubjectNames([], () => { throw new Error('emitted'); }) === 0);
  check('subjectLogRef identifies a subject by gid, never by name',
    scr.subjectLogRef(subj[1]) === 'subject gid 222' && !scr.subjectLogRef(subj[1]).includes('Jane'));

  const src = readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8');
  check('engine masks the customer population right after it is read from Asana',
    /fetchAsanaSubjects\(CUSTOMER_PROJECT_GID[\s\S]{0,400}maskSubjectNames\(subjects\)/.test(src));
  check('engine masks the employee population right after it is read from Asana',
    /fetchAsanaEmployeeSubjects\(EMPLOYEE_PROJECT_GID[\s\S]{0,700}maskSubjectNames\(employees\)/.test(src));
  /* Held subjects are no longer in Asana's population, so the masks above miss them. */
  const heldLine = scr.heldSubjectsLogLine([{ name: 'Jane Q Example', key: 'jane q example' }, { name: '', key: 'example gold trading llc' }]);
  check('held-subject log line states the count and HELD, never a name or key',
    /: 2 standing match/.test(heldLine) && /HELD/.test(heldLine) && !/jane|example|gold/i.test(heldLine));
  check('engine logs held subjects only through the name-free line',
    /console\.log\(heldSubjectsLogLine\(notScreened\)\)/.test(src)
    && !/console\.(?:log|warn|error)\([^;]*notScreened\.map/.test(src));
  check('engine masks every subject carried in the previous state',
    /const prevState = loadState\(\);[\s\S]{0,300}maskSubjectNames\(Object\.entries\(/.test(src));
  check('no SHADOW/PHONETIC log line prints a subject name',
    !/SHADOW-CHALLENGER "' \+ sbRow\.name/.test(src) && !/PHONETIC-SHADOW "' \+ s\.name/.test(src)
    && !/PHONETIC-SHADOW[^;]*hitName/.test(src));
  check('the name-bearing report is not echoed to the run log on GitHub Actions',
    /GITHUB_ACTIONS === 'true'\) console\.log\('sanctions-screen: report written to/.test(src)
    && /else console\.log\(report\);/.test(src));
}


/* Format-drift guard (Canada SEMA, 1 Oct 2026): a source whose parse yields
   mostly non-names is treated as drifted, never screened as "loaded". */
{
  const d1 = scr.screenableNames(['44102', '1, Part 1', 'Part 2', '45394', 'Ivan Petrov']);
  check('drift guard: a feed of mostly dates/serials/schedule refs is DRIFTED', d1.drifted && d1.dropped === 4);
  const d2 = scr.screenableNames(['Ivan Petrov', 'Rostec', 'ООО Ромашка', '王伟', '12345']);
  check('drift guard: a healthy feed keeps every real name and drops the stray number',
    !d2.drifted && d2.dropped === 1 && d2.kept.length === 4 && d2.kept.includes('王伟'));
  check('drift guard: an empty parse is not "drifted" (the 0-names path reports it)', !scr.screenableNames([]).drifted);
  const src = readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8');
  check('drift guard: the list loader applies it to every source before floors and indexing',
    /const junk = screenableNames\(parsed\);[\s\S]{0,600}FORMAT DRIFT[\s\S]{0,400}const names = junk\.kept;/.test(src));
}

// describeFetchError: a network failure must say WHY, not just "fetch failed"
// (EU consolidated list, 1 Oct 2026: the cause was hidden on error.cause).
{
  const d = scr.describeFetchError;
  const tls = new TypeError('fetch failed', { cause: Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) });
  check('fetch error: the TLS cause code and message are surfaced',
    d(tls) === 'fetch failed <- UNABLE_TO_VERIFY_LEAF_SIGNATURE: unable to verify the first certificate');
  const reset = new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
  check('fetch error: a connection reset is surfaced', /ECONNRESET/.test(d(reset)));
  const nested = new TypeError('fetch failed', { cause: new Error('connect failed', { cause: Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), { code: 'ETIMEDOUT' }) }) });
  check('fetch error: a nested cause chain is followed', /connect failed/.test(d(nested)) && /ETIMEDOUT/.test(d(nested)));
  check('fetch error: a plain error is unchanged', d(new Error('HTTP 503')) === 'HTTP 503');
  check('fetch error: null / string inputs never throw', d(null) === 'unknown error' && d('boom') === 'boom');
  check('fetch error: bounded length', d(new Error('x'.repeat(1000))).length <= 300);
  const src = readFileSync(fileURLToPath(new URL('../scripts/sanctions-screen.mjs', import.meta.url)), 'utf8');
  check('fetch error: every source-load failure reports the cause chain',
    /could not be loaded \(' \+ describeFetchError\(e\)/.test(src) && /transport failure — retry in ' \+ delay \+ 'ms: ' \+ describeFetchError\(e\)/.test(src));
}

// fetchFollowingCookies: a cookie-gated redirect (the EU list's loop) must
// resolve when the cookie is carried, and a true loop must fail bounded,
// naming its chain. Offline: a scripted fetch stands in for the server.
{
  const resp = (status, { location, cookies = [], body = '' } = {}) => ({
    status, ok: status >= 200 && status < 300,
    headers: { get: k => (k === 'location' ? (location || null) : null), getSetCookie: () => cookies },
    text: async () => body,
  });
  const seen = [];
  const gate = async (url, opts) => {
    seen.push({ url, cookie: (opts.headers || {}).cookie || '', redirect: opts.redirect });
    if (!/gate=ok/.test((opts.headers || {}).cookie || '')) return resp(302, { location: url, cookies: ['gate=ok; Path=/; Secure'] });
    return resp(200, { body: 'Entity_LogicalId;NameAlias_WholeName' });
  };
  const r = await scr.fetchFollowingCookies('https://list.example/files/content?token=t', { headers: { 'user-agent': 'x' } }, { fetchImpl: gate });
  check('redirect: a cookie-gated redirect resolves once the cookie is carried', r.status === 200 && (await r.text()).startsWith('Entity_LogicalId'));
  check('redirect: the cookie is sent on the next hop and redirects are followed manually',
    seen.length === 2 && seen[1].cookie === 'gate=ok' && seen.every(x => x.redirect === 'manual'));
  check('redirect: the hop chain is recorded without the query string',
    r.redirectChain.length === 2 && /^302 list\.example\/files\/content \(\+1 cookie\)$/.test(r.redirectChain[0]) && !/token/.test(r.redirectChain.join(' ')));
  let calls = 0;
  const loop = async (url) => { calls++; return resp(302, { location: url }); };
  let err = null;
  try { await scr.fetchFollowingCookies('https://list.example/a', {}, { fetchImpl: loop, maxHops: 4 }); } catch (e) { err = e; }
  check('redirect: a true loop fails loudly, bounded, and names its chain',
    err && /redirect loop not resolved/.test(err.message) && /302 list\.example\/a/.test(err.message) && calls === 5);
  const rel = async (url) => (url.endsWith('/b') ? resp(200, { body: 'ok' }) : resp(301, { location: '/b' }));
  const r2 = await scr.fetchFollowingCookies('https://list.example/a', {}, { fetchImpl: rel });
  check('redirect: a relative Location is resolved against the current URL', r2.status === 200 && r2.redirectChain.length === 2);
  let e2 = null;
  try { await scr.fetchFollowingCookies('https://list.example/a', {}, { fetchImpl: async () => resp(302, { location: 'file:///etc/passwd' }) }); } catch (e) { e2 = e; }
  check('redirect: never follows a redirect to a non-http(s) scheme', e2 && /unsupported scheme/.test(e2.message));
  const plain = await scr.fetchFollowingCookies('https://list.example/a', {}, { fetchImpl: async () => resp(404) });
  check('redirect: a non-redirect error status is returned as-is for the caller to judge', plain.status === 404);
  const src = readFileSync(fileURLToPath(new URL('../scripts/sanctions-screen.mjs', import.meta.url)), 'utf8');
  check('redirect: the source fetch falls back to it only on "redirect count exceeded"',
    /\/redirect count exceeded\/i\.test\(describeFetchError\(e\)\)[\s\S]{0,300}fetchFollowingCookies\(url/.test(src));
}

// EU Login gate (2 Oct 2026 live chain): a redirect that lands on a sign-in
// page is a loud, named failure — never a 200 "list" — and a personal
// download token, when configured, replaces only the request's token.
{
  const resp = (status, { location, cookies = [] } = {}) => ({
    status, ok: status >= 200 && status < 300,
    headers: { get: k => (k === 'location' ? (location || null) : null), getSetCookie: () => cookies },
    text: async () => '<html>EU Login</html>',
  });
  const hops = {
    'https://webgate.example/fsd/content?token=t': resp(307, { location: 'https://webgate.example/fsd/content?token=t&s=1', cookies: ['a=1'] }),
    'https://webgate.example/fsd/content?token=t&s=1': resp(303, { location: 'https://ecas.example/cas/login?loginRequestId=x' }),
    'https://ecas.example/cas/login?loginRequestId=x': resp(200),
  };
  let err = null;
  try { await scr.fetchFollowingCookies('https://webgate.example/fsd/content?token=t', {}, { fetchImpl: async u => hops[u] }); } catch (e) { err = e; }
  check('login gate: landing on a sign-in page fails loudly and says so',
    err && /requires a sign-in/.test(err.message) && /ecas\.example\/cas\/login/.test(err.message) && !/loginRequestId/.test(err.message));
  const t = scr.applySourceToken;
  const pub = 'https://webgate.ec.europa.eu/fsd/fsf/public/files/csvFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw';
  check('token: unset secret keeps the configured URL', t(pub, 'EU_FSF_TOKEN', {}).href === pub && !t(pub, 'EU_FSF_TOKEN', {}).personal);
  const pers = t(pub, 'EU_FSF_TOKEN', { EU_FSF_TOKEN: ' abc-123_XYZ ' });
  check('token: a set secret replaces only the token parameter', pers.personal && new URL(pers.href).searchParams.get('token') === 'abc-123_XYZ'
    && new URL(pers.href).pathname === new URL(pub).pathname && new URL(pers.href).host === 'webgate.ec.europa.eu');
  check('token: a malformed secret (injection attempt) is ignored', t(pub, 'EU_FSF_TOKEN', { EU_FSF_TOKEN: 'x&url=https://evil' }).href === pub);
  check('token: no tokenEnv on a source = no change', t(pub, undefined, { EU_FSF_TOKEN: 'abc' }).href === pub);
  const cfg = JSON.parse(readFileSync(fileURLToPath(new URL('../data/sanctions-sources.json', import.meta.url)), 'utf8'));
  const eu = (cfg.sources || []).find(x => x.id === 'eu-fsf');
  check('token: the EU source opts in via EU_FSF_TOKEN and keeps the public URL in config', eu && eu.tokenEnv === 'EU_FSF_TOKEN' && /token=dG9rZW4tMjAxNw$/.test(eu.url));
  for (const wf of ['sanctions-screen.yml', 'sanctions-runtime-assurance.yml']) {
    const y = readFileSync(fileURLToPath(new URL('../.github/workflows/' + wf, import.meta.url)), 'utf8');
    check('token: ' + wf + ' passes the secret to the list loader', /EU_FSF_TOKEN: \$\{\{ secrets\.EU_FSF_TOKEN \}\}/.test(y));
  }
}

// Adverse-media second pass (2 Oct 2026: 11 zero-coverage subjects left after
// the in-sweep retry). Re-check only those, after a cool-down, bounded.
{
  const run = scr.runAmSecondPass;
  let t = 1000;
  const clock = () => t;
  const slept = [];
  const sleep = async ms => { slept.push(ms); t += ms; };
  const item = ok => ({ retry: async () => { t += 10; if (ok === 'throw') throw new Error('x'); return ok; } });
  const r1 = await run([item(true), item(false), item(true)], { deadlineMs: 1e9, delayMs: 60000, now: clock, sleep });
  check('second pass: re-checks every queued subject after a cool-down and counts recoveries',
    r1.attempted === 3 && r1.recovered === 2 && slept[0] === 60000 && r1.skipped === '');
  const r2 = await run([item(true)], { deadlineMs: t + 30000, delayMs: 60000, now: clock, sleep });
  check('second pass: skipped (and said so) when the cool-down would cross the enrichment deadline',
    r2.attempted === 0 && /budget/.test(r2.skipped));
  const primaryEnd = t + 30000; // 30s left in the PRIMARY enrichment budget
  const rLate = await run([item(true)], {
    deadlineMs: primaryEnd + scr.AM_SECOND_PASS_GRACE_MS,
    delayMs: 60000, now: clock, sleep,
  });
  check('second pass: bounded post-primary recovery allows a late zero-coverage subject to be rechecked',
    scr.AM_SECOND_PASS_GRACE_MS === 120000 &&
    rLate.attempted === 1 && rLate.recovered === 1);
  const many = Array.from({ length: scr.AM_SECOND_PASS_MAX + 1 }, () => item(true));
  const r3 = await run(many, { deadlineMs: 1e12, delayMs: 0, now: clock, sleep });
  check('second pass: a mass failure (providers down globally) is not re-queried', r3.attempted === 0 && /cap/.test(r3.skipped));
  /* Required-news retry (1 Dec 2026: 237 queued, cap 100, re-asked 0). */
  const big = n => Array.from({ length: n }, () => item(true));
  const r3a = await run(big(237), { deadlineMs: 1e12, delayMs: 0, now: clock, sleep,
    max: Infinity, stopAfterUnanswered: scr.REQUIRED_NEWS_RETRY_STOP_AFTER });
  check('required news retry: a recovered provider answers the whole queue, however long',
    r3a.attempted === 237 && r3a.recovered === 237 && r3a.skipped === '');
  const r3b = await run(Array.from({ length: 237 }, () => item(false)), { deadlineMs: 1e12, delayMs: 0,
    now: clock, sleep, max: Infinity, concurrency: 1, stopAfterUnanswered: 5 });
  check('required news retry: a provider still refusing is re-asked only until the streak stop, and says so',
    r3b.attempted === 5 && r3b.recovered === 0 && /stopped after 5 re-asks in a row/.test(r3b.skipped)
    && /232 subject\(s\) not re-asked/.test(r3b.skipped));
  const mixed = [false, false, true, false, false, false, false, true].map(item);
  const r3c = await run(mixed, { deadlineMs: 1e12, delayMs: 0, now: clock, sleep,
    max: Infinity, concurrency: 1, stopAfterUnanswered: 3 });
  check('required news retry: an answer resets the streak; the stop needs consecutive refusals',
    r3c.attempted === 6 && r3c.recovered === 1);
  const r3d = await run(big(300), { deadlineMs: t + 55, delayMs: 0, now: clock, sleep,
    max: Infinity, concurrency: 1, stopAfterUnanswered: 5 });
  check('required news retry: the enrichment deadline still bounds an uncapped pass',
    r3d.attempted < 300 && r3d.attempted > 0 && /deadline/.test(r3d.skipped));
  const r3e = await run(Array.from({ length: 9 }, () => item(false)), { deadlineMs: 1e12, delayMs: 0, now: clock, sleep });
  check('second pass: without a streak stop every queued subject is still re-checked (default unchanged)',
    r3e.attempted === 9 && r3e.recovered === 0 && r3e.skipped === '');
  const r4 = await run([item('throw'), item(true)], { deadlineMs: 1e12, delayMs: 0, now: clock, sleep });
  check('second pass: a retry that throws stays unrecovered, never aborts the pass', r4.attempted === 2 && r4.recovered === 1);
  const r5 = await run([], { deadlineMs: 0 });
  check('second pass: an empty queue is a no-op', r5.attempted === 0 && r5.recovered === 0 && r5.skipped === '');
  const src = readFileSync(fileURLToPath(new URL('../scripts/sanctions-screen.mjs', import.meta.url)), 'utf8');
  check('second pass: only ERRORED (zero-coverage) subjects are queued, and a recovery un-counts the error',
    /if \(am\.errored\) \{\s*amErrors\+\+; amIncomplete = true;\s*amSecondPassQueue\.push/.test(src)
    && /if \(again\.errored\) return false;\s*amErrors--; amIncomplete = false;/.test(src));
  check('second pass: a recovered subject is rebuilt through the same finalize() path',
    /applyAm\(again\);\s*const rebuilt = finalize\(\);/.test(src) && /heartbeat\(\);\s*return finalize\(\);/.test(src));
  check('second pass: bounded post-primary grace is restricted to zero-coverage recovery',
    src.indexOf('runAmSecondPass(amSecondPassQueue') < src.indexOf('Restore the input order') &&
    /deadlineMs: enrichDeadline \+ AM_SECOND_PASS_GRACE_MS/.test(src) &&
    /const enrich = Date\.now\(\) < enrichDeadline;/.test(src));
  check('second pass: provider failure evidence decrements only on verified backbone recovery',
    /!am\.backbones\?\.\[id\] && again\.backbones\?\.\[id\]/.test(src) &&
    /amBackboneFailures\[id\]--/.test(src));
}

/* ── licence-free mode (OPENSANCTIONS_DATA=0) ── */
{
  const srcs = [
    { id: 'ch-seco', url: 'https://www.sesam.search.admin.ch/x.xml' },
    { id: 'ch-seco-opensanctions', url: 'https://data.opensanctions.org/datasets/latest/ch_seco_sanctions/targets.simple.csv' },
    { id: 'internal', file: 'data/internal.json' },
  ];
  const on = scr.licenceFreeFilter(srcs, {});
  check('licence-free filter: unset OPENSANCTIONS_DATA keeps every source', on.kept.length === 3 && on.skipped.length === 0);
  check('licence-free filter: "1" keeps every source', scr.licenceFreeFilter(srcs, { OPENSANCTIONS_DATA: '1' }).skipped.length === 0);
  const off = scr.licenceFreeFilter(srcs, { OPENSANCTIONS_DATA: '0' });
  check('licence-free filter: "0" skips only OpenSanctions-hosted sources (official + file sources kept)',
    off.skipped.map(x => x.id).join() === 'ch-seco-opensanctions' && off.kept.map(x => x.id).join() === 'ch-seco,internal');
  const lookalike = scr.licenceFreeFilter([{ id: 'x', url: 'https://evilopensanctions.org/a.csv' }], { OPENSANCTIONS_DATA: '0' });
  check('licence-free filter: matches the opensanctions.org host exactly, not a look-alike suffix',
    lookalike.skipped.length === 0 && lookalike.kept.length === 1);
  const loaderSrc = readFileSync(fileURLToPath(new URL('../scripts/sanctions-screen.mjs', import.meta.url)), 'utf8');
  check('licence-free filter: the loader applies it and names the skipped sources in the run notes',
    /const licence = licenceFreeFilter\(sources\);/.test(loaderSrc) && /not screened - ' \+ licence\.skipped\.map/.test(loaderSrc));
  const wf = readFileSync(join(ROOT, '.github/workflows/sanctions-screen.yml'), 'utf8');
  check('licence-free filter: Sanctions Screen passes the repository variable with no default',
    /OPENSANCTIONS_DATA: \$\{\{ vars\.OPENSANCTIONS_DATA \}\}\n/.test(wf));
}

/* ── customer eligibility: completed description AND a risk assessment ── */
{
  check('description: blank is not completed', !scr.hasCompletedDescription('') && !scr.hasCompletedDescription('   \n') && !scr.hasCompletedDescription(null));
  check('description: N/A variants are not completed',
    ['N/A', 'n/a', ' N / A ', 'NA', 'N/A.'].every(v => !scr.hasCompletedDescription(v)));
  check('description: real text is completed', scr.hasCompletedDescription('Gold jewellery trader, Dubai') && scr.hasCompletedDescription('Banking, N/A for UBO'));
  const p = scr.parseRiskAssessmentTaskName('FG-YU-308 \u00b7 EXAMPLE TRADING LLC');
  check('risk assessment name: code and customer name are parsed', p && p.code === 'FG-YU-308' && p.name === 'EXAMPLE TRADING LLC');
  check('risk assessment name: a task without a code is ignored', scr.parseRiskAssessmentTaskName('Template') === null);
  const ra = [
    { name: 'FG-AA-001 \u00b7 Alpha Trading LLC' },
    { name: 'NP-BB-002 \u00b7 Beta Gold DMCC' },
    { name: 'MD-CC-003 \u00b7 Gamma Bullion FZE' },
    { name: 'FGB-DD-004 \u00b7 Delta Metals LLC' },
  ];
  const cf = v => [{ gid: 'f1', text_value: v }];
  const tasks = [
    { gid: '1', name: 'Alpha Trading LLC', notes: 'Trader', custom_fields: cf('FG-AA-001') },
    { gid: '2', name: 'Beta Gold DMCC', notes: 'Trader', custom_fields: [{ gid: 'x', text_value: null }, { gid: 'f2', text_value: 'np-bb-002' }] },
    { gid: '3', name: 'Shared Customer', notes: 'Trader', custom_fields: [{ text_value: 'MD-CC-003' }, { text_value: 'FGB-DD-004' }] },
    { gid: '4', name: 'Some Bank', notes: 'N/A', custom_fields: cf('FG-ZZ-999') },
    { gid: '5', name: 'No Assessment Co', notes: 'Trader', custom_fields: cf('FG-ZZ-999') },
    { gid: '6', name: 'Blank Notes Co', notes: '', custom_fields: cf('FG-AA-001') },
    { gid: '7', name: 'Delta Metals LLC', notes: 'Refiner', custom_fields: [] },
  ];
  const r = scr.selectEligibleCustomerTasks(tasks, ra);
  check('eligibility: customers with description and an assessment are kept, each once',
    r.eligible.map(t => t.gid).join() === '1,2,3,7');
  check('eligibility: a customer shared by two assessment projects counts once', r.eligible.filter(t => t.gid === '3').length === 1);
  check('eligibility: N/A and blank descriptions are skipped, no-assessment customers are skipped',
    r.stats.noDescription === 2 && r.stats.noRiskAssessment === 1 && r.stats.eligible === 4 && r.stats.total === 7);
  const src = readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8');
  check('eligibility: an unreadable or empty risk assessment project fails closed, never guesses',
    /no readable risk assessment task; refusing to decide customer eligibility/.test(src)
    && /no customer has both a completed description and a risk assessment/.test(src));
  const gids = ['1216104524606792', '1216105681208077', '1216104445386019', '1215653768729951'];
  check('eligibility: the four approved risk assessment projects are the default', gids.every(g => scr.RISK_ASSESSMENT_PROJECT_GIDS.includes(g)) && scr.RISK_ASSESSMENT_PROJECT_GIDS.length === 4);
  for (const f of ['sanctions-screen.yml', 'sanctions-runtime-assurance.yml']) {
    const w = readFileSync(join(ROOT, '.github/workflows', f), 'utf8');
    check('eligibility: ' + f + ' passes the same risk assessment projects', gids.every(g => w.includes(g)) && /ASANA_RISK_ASSESSMENT_PROJECT_GIDS:/.test(w));
  }
}

/* ── Google News is a required source: a subject answered by another source but not by Google News is re-asked once ── */
{
  const src = readFileSync(join(ROOT, 'scripts/sanctions-screen.mjs'), 'utf8');
  check('google news retry: subjects without an en-US Google News answer are queued for one slow re-ask',
    /gnewsRetryQueue\.push\(\{ key: s\.key/.test(src) && /!am\.backbones\?\.googleNews \|\| !am\.backbones\?\.bing\)/.test(src));
  check('google news retry: only a real answer clears the failure, and a retry hit is added, never dropped',
    /missingRequired\.some\(id => again\.backbones\?\.\[id\]\)\) return false/.test(src)
    && /if \(again\.hit && !am\.hit\) applyAm\(again\)/.test(src));
  check('required news retry: Bing News is retried like Google News, and only a source that answers clears its failure',
    /\['googleNews', 'bing'\]\.filter\(id => !am\.backbones\?\.\[id\]\)/.test(src)
    && /amBackboneFailures\[id\]--/.test(src));
  check('required news retry: a subject still unanswered gets one further attempt after the cool-down',
    /for \(let attempt = 0; attempt < 2; attempt\+\+\)/.test(src) && /setTimeout\(r, coolDownMs\)/.test(src));
  check('required news retry: uncapped only together with the streak stop; the zero-coverage pass keeps its cap',
    /runAmSecondPass\(gnewsRetryQueue, \{[\s\S]{0,700}max: Infinity,\s*stopAfterUnanswered: REQUIRED_NEWS_RETRY_STOP_AFTER/.test(src)
    && !/runAmSecondPass\(amSecondPassQueue, \{[^}]*max:/.test(src)
    && scr.REQUIRED_NEWS_RETRY_STOP_AFTER >= 1 && scr.AM_SECOND_PASS_MAX === 100);
  check('google news retry: runs through the bounded second-pass runner with the same deadline and cool-down',
    /runAmSecondPass\(gnewsRetryQueue, \{[\s\S]{0,200}AM_SECOND_PASS_GRACE_MS/.test(src));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
