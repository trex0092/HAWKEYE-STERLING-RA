#!/usr/bin/env node
// Source quality is independent of operational continuity. Offline, synthetic
// fixtures deliberately include a truncated core source and lost redundancy.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessRuntime, checkStored } from '../scripts/screening-assurance.mjs';
import { LOCALES } from '../scripts/adverse-media.mjs';
import { PEP_FLOOR } from '../scripts/pep-worldwide.mjs';
import * as pep from '../scripts/pep-worldwide.mjs';

const contract = JSON.parse(readFileSync('data/worldwide-screening-sources.json', 'utf8'));
const nowMs = Date.parse('2026-10-20T12:00:00Z');
const harvested = new Date(nowMs - 3600000).toISOString();
const pepCount = PEP_FLOOR + 1000;
const makeResults = () => ({
  screened: 359,
  sourcePopulation: {
    customer: { projectGid: '1214107620220121', screenedSubjects: 339 },
    employee: { projectGid: '1216239131596624', screenedSubjects: 20 },
  },
  degraded: false,
  lists: [...contract.domains.sanctions.sources, ...contract.domains.sanctions.followedSupplements].map(source => ({
    id: source.id, name: source.name, count: source.minNames + 500, partial: false,
  })),
  enrichment: {
    skipped: 0, amErrors: 0, amPartial: 0,
    amLocalesPerSubject: 8, amMatrixTotal: LOCALES.length,
    amBackbones: ['Google News RSS', 'GDELT global index', 'Bing News', 'Yahoo News'],
    amBackboneFailures: { googleNews: 0, gdelt: 0, bing: 0, yahoo: 0 },
    pepWorldwide: { active: true, count: pepCount, harvested, partial: false },
    pepLookupEnabled: true, pepErrors: 0,
  },
});
const makePep = () => ({
  count: pepCount, expected: pepCount, sourceExpected: pepCount,
  harvested, partial: false, sourceUnscreenable: [],
});
const assess = (results = makeResults(), pepDataset = makePep()) =>
  assessRuntime({ results, pepDataset, contract, nowMs });
let checked = assess();
assert.equal(checked.operational, true, 'baseline must be operational');
assert.equal(checked.sourceQuality.assured, true, 'all sources at floor and all backbones healthy');
assert.equal(checkStored(checked, { nowMs }).ok, true, 'fresh, complete quality can pass');

// The source receipt must identify BOTH approved Asana populations.
const missingPopulation = makeResults();
delete missingPopulation.sourcePopulation;
checked = assess(missingPopulation);
assert.equal(checked.operational, false);
assert.equal(checked.sourceQuality.assured, false);
assert(checked.domains.sanctions.reasons.some(x => x.includes('approved screening population')));

const truncatedPopulation = makeResults();
truncatedPopulation.sourcePopulation.employee.screenedSubjects = 19;
checked = assess(truncatedPopulation);
assert.equal(checked.operational, false, 'an omitted employee blocks assurance');

const redirectedPopulation = makeResults();
redirectedPopulation.sourcePopulation.employee.projectGid = 'wrong-project';
checked = assess(redirectedPopulation);
assert.equal(checked.operational, false, 'unapproved HR source blocks assurance');

const truncated = makeResults();
truncated.lists.find(x => x.id === 'ofac-sdn').count = 1;
checked = assess(truncated);
assert.equal(checked.operational, false, 'single-name OFAC SDN must never pass');
assert.equal(checked.sourceQuality.assured, false);
assert(checked.domains.sanctions.reasons.some(x => x.includes('ofac-sdn') && x.includes('/9000')));

const fallback = makeResults();
fallback.lists.find(x => x.id === 'eu-fsf').count = 1;
fallback.lists.push({ id: 'fr-dgt', count: 9800, partial: false });
checked = assess(fallback);
assert.equal(checked.operational, true, 'contracted French fallback preserves continuity');
assert.equal(checked.sourceQuality.assured, false, 'fallback is not complete primary-source assurance');
assert(checked.sourceQuality.reasons.some(x => x.includes('eu-fsf')));
assert.equal(checkStored(checked, { nowMs }).ok, false, 'quality warning must not appear fully assured');

fallback.lists.find(x => x.id === 'fr-dgt').count = 2;
checked = assess(fallback);
assert.equal(checked.operational, false, 'an under-floor fallback must be rejected');

const partialNews = makeResults();
partialNews.enrichment.amPartial = 1;
partialNews.enrichment.amBackboneFailures.yahoo = 1;
checked = assess(partialNews);
assert.equal(checked.operational, true, 'fallback news backbone can keep basic screening operational');
assert.equal(checked.sourceQuality.assured, false, 'lost redundancy is not 100% news-source quality');

// GDELT is best effort (no valid response reached GitHub runners in eight straight runs):
// its failure is disclosed as a warning but does not by itself block source-quality assurance.
const gdeltOnly = makeResults();
gdeltOnly.enrichment.amBackboneFailures.gdelt = 991;
gdeltOnly.enrichment.amBackbones = ['Google News RSS', 'Bing News', 'Yahoo News'];
checked = assess(gdeltOnly);
assert.equal(checked.sourceQuality.assured, true, 'a GDELT-only failure no longer blocks assurance');
assert(checked.domains.adverseMedia.warnings.some(x => x.includes('GDELT unavailable')), 'GDELT failure stays disclosed');

// Google News and Bing remain mandatory: either missing from the evidence blocks assurance.
for (const [label, keep] of [['Google News RSS', ['GDELT global index', 'Bing News', 'Yahoo News']],
  ['Bing News', ['Google News RSS', 'GDELT global index', 'Yahoo News']]]) {
  const noOne = makeResults();
  noOne.enrichment.amBackbones = keep;
  checked = assess(noOne);
  assert.equal(checked.sourceQuality.assured, false, label + ' must be evidenced');
  assert(checked.sourceQuality.reasons.some(x => x.includes(label)));
}

// Yahoo is best effort (its news feed returned a web page for all 549 subjects on 2026-11-21):
// its failure no longer blocks assurance but stays disclosed. YAHOO_REQUIRED=1 restores the hard requirement.
const noYahoo = makeResults();
noYahoo.enrichment.amBackbones = ['Google News RSS', 'GDELT global index', 'Bing News'];
noYahoo.enrichment.amBackboneFailures = { googleNews: 0, gdelt: 0, bing: 0, yahoo: noYahoo.screened };
checked = assess(noYahoo);
assert.equal(checked.sourceQuality.assured, true, 'a Yahoo-only failure no longer blocks assurance');
assert(checked.domains.adverseMedia.warnings.some(x => x.includes('Yahoo News unavailable')), 'Yahoo failure stays disclosed');
process.env.YAHOO_REQUIRED = '1';
checked = assess(noYahoo);
assert.equal(checked.sourceQuality.assured, false, 'YAHOO_REQUIRED=1 restores Yahoo News as required');
assert(checked.sourceQuality.reasons.some(x => x.includes('Yahoo News')));
delete process.env.YAHOO_REQUIRED;

// MLRO decision of December 01, 2026. The supplements the MLRO follows (Canada, Switzerland,
// Australia, UAE) are part of assurance; any other supplementary source that is down or cut
// short stays disclosed as a warning but no longer blocks assurance.
assert.deepEqual(contract.domains.sanctions.followedSupplements.map(s => s.id),
  ['ca-sema', 'ch-seco', 'au-dfat', 'uae-eocn-local-terrorist'], 'the four followed supplements are declared');
const otherSupplementDown = makeResults();
otherSupplementDown.degraded = true;
otherSupplementDown.failures = ['Monaco list parsed 54 name(s), below its 500 coverage floor - coverage degraded'];
checked = assess(otherSupplementDown);
assert.equal(checked.operational, true);
assert.equal(checked.sourceQuality.assured, true, 'an unfollowed supplement outage no longer blocks assurance');
assert(checked.domains.sanctions.warnings.some(x => x.includes('supplementary sanctions sources')), 'the outage stays disclosed as a warning');
assert(checked.domains.sanctions.evidence.notes.some(x => x.includes('Monaco')), 'the outage stays in the evidence notes');
assert.equal(checked.sourceQuality.evidence.followedSupplements.every(x => x.complete), true);
for (const followed of contract.domains.sanctions.followedSupplements) {
  const missing = makeResults();
  missing.degraded = true;
  missing.lists = missing.lists.filter(x => x.id !== followed.id);
  checked = assess(missing);
  assert.equal(checked.sourceQuality.assured, false, followed.id + ' missing must block assurance');
  assert(checked.sourceQuality.reasons.some(x => x.includes('MLRO-followed') && x.includes(followed.id)));
  const cutShort = makeResults();
  cutShort.lists.find(x => x.id === followed.id).count = followed.minNames - 1;
  assert.equal(assess(cutShort).sourceQuality.assured, false, followed.id + ' below its floor must block assurance');
  const partial = makeResults();
  partial.lists.find(x => x.id === followed.id).partial = true;
  assert.equal(assess(partial).sourceQuality.assured, false, followed.id + ' partial must block assurance');
}
// MLRO decision of December 01, 2026 (Switzerland): when the official SECO download fails, the
// accepted copy named in the contract counts as coverage, disclosed as a warning. Only for the
// supplement that declares a copy, and only when the copy is complete against its own floor.
const seco = contract.domains.sanctions.followedSupplements.find(s => s.id === 'ch-seco');
assert.deepEqual(seco.acceptedCopy, { id: 'ch-seco-opensanctions', minNames: 3000 }, 'Switzerland declares its accepted copy');
assert.equal(contract.domains.sanctions.followedSupplements.filter(s => s.acceptedCopy).length, 1, 'only Switzerland declares an accepted copy');
const secoDown = () => { const r = makeResults(); r.degraded = true; r.lists = r.lists.filter(x => x.id !== 'ch-seco'); return r; };
const viaCopy = secoDown();
viaCopy.lists.push({ id: 'ch-seco-opensanctions', name: 'Switzerland SECO (OpenSanctions)', count: 21628, partial: false });
checked = assess(viaCopy);
assert.equal(checked.sourceQuality.assured, true, 'official SECO download down + accepted copy complete = covered');
assert(checked.domains.sanctions.warnings.some(x => x.includes('ch-seco') && x.includes('accepted copy ch-seco-opensanctions')), 'the substitution is disclosed as a warning');
const secoEvidence = checked.sourceQuality.evidence.followedSupplements.find(x => x.id === 'ch-seco');
assert.equal(secoEvidence.complete, false, 'the official download is still recorded as not complete');
assert.equal(secoEvidence.coveredByAcceptedCopy, 'ch-seco-opensanctions');
assert.equal(secoEvidence.acceptedCopyObserved, 21628);
const emptyOfficial = makeResults();
emptyOfficial.lists.find(x => x.id === 'ch-seco').count = 0;
emptyOfficial.lists.push({ id: 'ch-seco-opensanctions', name: 'copy', count: 21628, partial: false });
assert.equal(assess(emptyOfficial).sourceQuality.assured, true, 'official download empty + accepted copy complete = covered');
const copyShort = secoDown();
copyShort.lists.push({ id: 'ch-seco-opensanctions', name: 'copy', count: 2999, partial: false });
assert.equal(assess(copyShort).sourceQuality.assured, false, 'a copy below its own floor does not cover');
const copyPartial = secoDown();
copyPartial.lists.push({ id: 'ch-seco-opensanctions', name: 'copy', count: 21628, partial: true });
assert.equal(assess(copyPartial).sourceQuality.assured, false, 'a partial copy does not cover');
assert.equal(assess(secoDown()).sourceQuality.assured, false, 'no copy loaded: Switzerland still blocks');
const otherDownWithCopy = makeResults();
otherDownWithCopy.lists = otherDownWithCopy.lists.filter(x => x.id !== 'au-dfat');
otherDownWithCopy.lists.push({ id: 'au-dfat-opensanctions', name: 'copy', count: 11365, partial: false });
assert.equal(assess(otherDownWithCopy).sourceQuality.assured, false, 'a supplement without a declared accepted copy is never covered by one');
const noCopyContract = JSON.parse(JSON.stringify(contract));
delete noCopyContract.domains.sanctions.followedSupplements.find(s => s.id === 'ch-seco').acceptedCopy;
assert.equal(assessRuntime({ results: viaCopy, pepDataset: makePep(), contract: noCopyContract, nowMs }).sourceQuality.assured, false, 'without acceptedCopy in the contract the earlier rule applies');
assert.equal(checked.sourceQuality.evidence.followedSupplements.filter(x => x.id !== 'ch-seco').every(x => x.coveredByAcceptedCopy === ''), true);
// A contract with no followed supplements keeps the earlier strict rule.
const strictContract = JSON.parse(JSON.stringify(contract));
delete strictContract.domains.sanctions.followedSupplements;
checked = assessRuntime({ results: otherSupplementDown, pepDataset: makePep(), contract: strictContract, nowMs });
assert.equal(checked.sourceQuality.assured, false, 'without declared followed supplements any degraded supplement still blocks');
assert(checked.sourceQuality.reasons.includes('supplementary sanctions coverage degraded'));

// A news backbone switched off for the run is disclosed as disabled: never a failure, never coverage.
const switchedOff = makeResults();
switchedOff.enrichment.amBackbones = ['Google News RSS', 'Bing News'];
switchedOff.enrichment.amBackbonesDisabled = ['GDELT global index', 'Yahoo News'];
checked = assess(switchedOff);
assert.equal(checked.sourceQuality.assured, true, 'Google News and Bing complete is assured with GDELT and Yahoo switched off');
assert.deepEqual(checked.domains.adverseMedia.evidence.disabledBackbones, ['GDELT global index', 'Yahoo News']);
assert.deepEqual(checked.domains.adverseMedia.evidence.globalBackbones, ['Google News RSS', 'Bing News'], 'a switched-off backbone is not listed as coverage');
assert(checked.domains.adverseMedia.warnings.some(x => x.includes('GDELT switched off')), 'the switch-off stays disclosed');
assert(checked.domains.adverseMedia.warnings.some(x => x.includes('Yahoo News switched off')));
assert(!checked.domains.adverseMedia.warnings.some(x => x.includes('unavailable')), 'a switched-off backbone is not reported as an outage');
switchedOff.enrichment.amBackboneFailures.bing = 1;
assert.equal(assess(switchedOff).sourceQuality.assured, false, 'a Bing failure still blocks with the others switched off');

// A single Google News failure blocks assurance (it is a required source).
const gnewsOne = makeResults();
gnewsOne.enrichment.amBackboneFailures = { googleNews: 1, gdelt: 0, bing: 0, yahoo: 0 };
checked = assess(gnewsOne);
assert.equal(checked.sourceQuality.assured, false, 'one Google News failure must block assurance');

const incompletePep = makePep();
incompletePep.sourceUnscreenable = ['synthetic-unlabelled-QID'];
checked = assess(makeResults(), incompletePep);
assert.equal(checked.operational, true, 'PEP identity exception is tracked separately');
assert.equal(checked.sourceQuality.assured, true, 'a handful of nameless public-office records is a disclosed warning, not a blocker');
assert(checked.domains.pep.warnings.some(x => x.includes('source item')), 'the nameless records stay disclosed');

const manyUnscreenable = makePep();
manyUnscreenable.sourceUnscreenable = Array.from({ length: 5000 }, (_, i) => 'Q' + i);
checked = assess(makeResults(), manyUnscreenable);
assert.equal(checked.sourceQuality.assured, false, 'an unusually large nameless share still blocks assurance');
assert(checked.sourceQuality.reasons.some(x => x.includes('PEP source records')));

const oldEvidence = assess();
delete oldEvidence.sourceQuality;
assert.equal(checkStored(oldEvidence, { nowMs }).ok, false,
  'prior-schema artifacts cannot silently claim the new quality assurance');
assert.equal(checkStored(assess(), { nowMs, expectedCommit: 'different-commit' }).ok, false,
  'a different screening commit remains a hard provenance error');

// Alias-only PEP recovery: retain source identities, never waive exceptions.
{
  let aliasChecks = 0;
  const check = (message, value) => { assert.ok(value, message); aliasChecks++; };
  const aliasOnly = { id: 'Q1', labels: {}, aliases: {
    ar: [{ value: ' \u0646\u0627\u062f\u0631 \u0645\u062b\u0627\u0644 ' }],
    en: [{ value: 'Synthetic Alias Person' }, { value: 'Synthetic Alias Person' }],
  } };
  const named = pep.namesFromEntity(aliasOnly);
  check('alias-only record gets a source-provided primary name', pep.hasScreenableName(named));
  check('all multilingual alias forms survive without duplication',
    new Set([named.name, ...named.aliases]).size === 2 && named.aliases.length === 1);
  check('name is trimmed and is one of the actual source aliases',
    ['\u0646\u0627\u062f\u0631 \u0645\u062b\u0627\u0644', 'Synthetic Alias Person'].includes(named.name));
  const data = { entities: { Q1: aliasOnly } };
  check('valid aliases are not source-quality exceptions', pep.confirmedUnscreenableQids(data, ['Q1']).length === 0);
  const bank = new Map();
  pep.bankLabelNames(bank, data, ['Q1']);
  check('alias-only holder is banked', pep.hasScreenableName(bank.get('Q1')));
  check('alias-only holder leaves the missing-name queue', pep.pendingLabels(['Q1'], bank, { count: 1, index: 0 }).length === 0);
  const set = pep.buildPepDataset({ harvestedAt: '2026-10-21T00:00:00Z',
    holderRows: [{ person: 'Q1', pos: 'Q100', classKey: 'minister' }],
    positions: new Map([['Q100', { label: 'Synthetic Office', country: 'Synthetic Country' }]]), names: bank, expected: 1 });
  check('alias-only holder reaches the screening dataset', set.count === 1 && !set.partial);
  check('screening list retains both scripts', pep.pepListFromDataset(set).list.names.length === 2);
  const redirects = { redirects: [{ from: 'Q2', to: 'Q1' }], entities: data.entities };
  const redirected = new Map();
  pep.bankLabelNames(redirected, redirects, ['Q2']);
  check('redirected alias-only holder preserves original identity key', pep.hasScreenableName(redirected.get('Q2')));
  check('redirected alias-only holder is not an unscreenable exception', pep.confirmedUnscreenableQids(redirects, ['Q2']).length === 0);
  const label = pep.namesFromEntity({ ...aliasOnly, labels: { en: { value: 'Synthetic Primary' } } });
  check('existing label priority is unchanged', label.name === 'Synthetic Primary' && label.aliases.length === 2);
  const claimed = pep.namesFromEntity({ ...aliasOnly, claims: { P1559: [{ mainsnak: { datavalue: { value: { text: 'Synthetic Native Name' } } } }] } });
  check('existing literal-claim priority is unchanged', claimed.name === 'Synthetic Native Name');
  const linked = pep.namesFromEntity({ ...aliasOnly, sitelinks: { enwiki: { title: 'Synthetic Officeholder (politician)' } } });
  check('existing sitelink priority is unchanged', linked.name === 'Synthetic Officeholder');
  for (const marker of ['missing', 'invalid']) {
    check(marker + ' record cannot recover through aliases', !pep.hasScreenableName(pep.namesFromEntity({ ...aliasOnly, [marker]: '' })));
  }
  const blank = { labels: {}, aliases: { en: [{ value: ' ' }, { value: 7 }, null], fr: { value: 'not an alias array' } }, descriptions: { en: { value: 'Unrelated narrative must not supply a name' } } };
  check('blank and malformed aliases do not invent identity', !pep.hasScreenableName(pep.namesFromEntity(blank)));
  check('a genuinely unnamed live source remains an explicit exception', pep.confirmedUnscreenableQids({ entities: { Q3: blank } }, ['Q3']).join() === 'Q3');
  check('provider API error cannot become a recovered record', pep.bankLabelNames(new Map(), { ...data, error: { code: 'maxlag' } }, ['Q1']) === 0);
  check('API error cannot certify an unscreenable exception', pep.confirmedUnscreenableQids({ ...data, error: { code: 'maxlag' } }, ['Q1']).length === 0);
  console.log('PASS: ' + aliasChecks + ' PEP alias recovery checks');
}
// Historical label recovery is QID-specific and requires an item-bound source
// reference, not a matching office, location, gender, or old revision alone.
{
  const refs = pep.CORROBORATED_PEP_HISTORICAL_NAMES;
  let checks = 0;
  const ok = (description, expr) => { assert.ok(expr, description); checks++; };
  const supported = Object.keys(refs);
  ok('exactly three reviewed exceptions, never an entire class', supported.length === 3);
  const person = qid => ({ id: qid, labels: {}, aliases: {},
    claims: { P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
      P39: [{ mainsnak: { datavalue: { value: { id: 'Q83307' } } },
        references: [{ snaks: { P854: [{ datavalue: { value: refs[qid].itemReferenceUrl } }] } }] }] } });
  for (const qid of supported) {
    const d = { entities: { [qid]: person(qid) } };
    const names = new Map();
    ok(qid + ' accepts supported item-specific source evidence',
      pep.bankCorroboratedPepNames(names, d, [qid]) === 1);
    ok(qid + ' preserves the exact source name and Wikidata revision',
      names.get(qid)?.name === refs[qid].name
      && names.get(qid)?.identityEvidence?.wikidataRevision === refs[qid].historicalRevision);
    ok(qid + ' supplies a screenable identity, never a synthetic office name',
      pep.hasScreenableName(names.get(qid)));
    ok(qid + ' loses recovery on an unrelated citation',
      pep.bankCorroboratedPepNames(new Map(), { entities: { [qid]: { ...person(qid),
        claims: { ...person(qid).claims, P39: [{ ...person(qid).claims.P39[0],
          references: [{ snaks: { P854: [{ datavalue: { value: 'https://example.org/unrelated' } }] } }] }] } } } }, [qid]) === 0);
    ok(qid + ' loses recovery on a mismatched entity ID',
      pep.bankCorroboratedPepNames(new Map(), { entities: { [qid]: { ...person(qid), id: 'Q123' } } }, [qid]) === 0);
    ok(qid + ' does not replace a fresh label',
      pep.bankCorroboratedPepNames(new Map([[qid, { name: 'Fresh Name' }]]), d, [qid]) === 0);
    const bank = new Map();
    pep.bankCorroboratedPepNames(bank, d, [qid]);
    const dataset = pep.buildPepDataset({ harvestedAt: '2026-10-21T00:00:00Z',
      holderRows: [{ person: qid, pos: 'Q83307', classKey: 'minister' }],
      positions: new Map([['Q83307', { label: 'Minister' }]]), names: bank, expected: 1 });
    ok(qid + ' keeps evidence in the final dataset', dataset.count === 1
      && dataset.entries[0].identityEvidence?.itemReferenceUrl === refs[qid].itemReferenceUrl);
  }
  const noRef = person(supported[0]);
  delete noRef.claims.P39[0].references;
  ok('missing statement provenance fails closed', pep.bankCorroboratedPepNames(new Map(),
    { entities: { [supported[0]]: noRef } }, [supported[0]]) === 0);
  const withoutClass = person(supported[0]);
  withoutClass.claims.P31 = [];
  ok('missing human class fails closed', pep.bankCorroboratedPepNames(new Map(),
    { entities: { [supported[0]]: withoutClass } }, [supported[0]]) === 0);
  const invalid = { entities: { [supported[0]]: { ...person(supported[0]), missing: '' } } };
  ok('deleted source entity fails closed', pep.bankCorroboratedPepNames(new Map(), invalid, [supported[0]]) === 0);
  ok('API error fails closed', pep.bankCorroboratedPepNames(new Map(),
    { entities: { [supported[0]]: person(supported[0]) }, error: { code: 'maxlag' } }, [supported[0]]) === 0);
  ok('unreviewed five exceptions are still unscreenable',
    ['Q138161351', 'Q58316593', 'Q58316598', 'Q58316599', 'Q58334883'].every(qid =>
      pep.bankCorroboratedPepNames(new Map(), { entities: { [qid]: person(supported[0]) } }, [qid]) === 0));
  console.log('PASS: ' + checks + ' corroborated historical PEP identity checks');
}
console.log('PASS: screening-source quality, floors, fallback, redundancy, PEP and provenance');
