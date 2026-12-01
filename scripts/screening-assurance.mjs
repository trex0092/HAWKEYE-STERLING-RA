/* Runtime screening assurance.
 *
 * This file turns the ACTUAL daily screening result into a fail-loud assurance
 * record. It does not infer coverage from configuration alone.
 *
 * Inputs:
 *   sanctions-screen-results.json  written by scripts/sanctions-screen.mjs
 *   data/pep-worldwide.json         overlaid from pep-worldwide-state
 *   data/worldwide-screening-sources.json
 *
 * Outputs:
 *   data/screening-assurance.json
 *   data/badges/*-operational.svg
 *
 * --write  writes the evidence and exits 1 when any required domain is not
 *          operational.
 * --check  validates an existing evidence file and its freshness.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readJsonMaybeGz, PEP_FLOOR } from './pep-worldwide.mjs';
import { LOCALES } from './adverse-media.mjs';

export const ASSURANCE_FILE = 'data/screening-assurance.json';
export const RESULTS_FILE = 'sanctions-screen-results.json';
export const PEP_FILE = process.env.PEP_WORLDWIDE_FILE || 'data/pep-worldwide.json';
export const DEFAULT_PEP_MAX_AGE_HOURS = Number(process.env.PEP_ASSURANCE_MAX_AGE_HOURS) || 240;
export const DEFAULT_ASSURANCE_MAX_AGE_HOURS = Number(process.env.SCREENING_ASSURANCE_MAX_AGE_HOURS) || 36;

export const BADGE_FILES = {
  sanctions: 'data/badges/sanctions-operational.svg',
  adverseMedia: 'data/badges/adverse-media-operational.svg',
  pep: 'data/badges/pep-operational.svg',
};

const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const arr = v => Array.isArray(v) ? v : [];

/**
 * Authoritative receipt for the sanctions-only runtime probe. A positive
 * number of screened rows is not enough: HR employees must be present as an
 * independently identified source, with no mismatched or missing subjects.
 * Does not emit identities or other confidential record content.
 * Returns an error string, or null for a verified receipt.
 */
export function approvedSourcePopulationIssue(population, screenedSubjects) {
  const expected = {
    customer: '1214107620220121',
    employee: '1216239131596624',
  };
  if (!population || typeof population !== 'object') {
    return 'both approved Asana screening source receipts are required';
  }
  let total = 0;
  for (const [key, projectGid] of Object.entries(expected)) {
    const receipt = population[key];
    if (!receipt || String(receipt.projectGid || '') !== projectGid) {
      return 'screening source receipt missing or redirected: ' + key;
    }
    const count = receipt.screenedSubjects;
    if (!Number.isSafeInteger(count) || count <= 0) {
      return 'screening source receipt empty or invalid: ' + key;
    }
    total += count;
  }
  if (!Number.isSafeInteger(screenedSubjects) || screenedSubjects <= 0 ||
      total !== screenedSubjects) {
    return 'screening source receipt count mismatch: two populations must equal screened subjects';
  }
  return null;
}

function ageHours(iso, nowMs) {
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) ? Math.max(0, (nowMs - t) / 3600000) : Infinity;
}

function domain(ok, reasons, evidence, warnings = []) {
  return { operational: !!ok, reasons: reasons.filter(Boolean), warnings: warnings.filter(Boolean), evidence };
}

/* Largest number of nameless live PEP source items tolerated as a disclosed
   warning: 0.1% of the source population, never fewer than 25. */
export function pepUnscreenableLimit(sourceTotal) {
  return Math.max(25, Math.floor(num(sourceTotal) * 0.001));
}

export function assessRuntime({
  results,
  pepDataset,
  contract,
  nowMs = Date.now(),
  pepMaxAgeHours = DEFAULT_PEP_MAX_AGE_HOURS,
  expectedAdverseMatrix = LOCALES.length,
} = {}) {
  const requiredEntries = arr(contract?.domains?.sanctions?.sources)
    .filter(s => s && s.required !== false && String(s.id || ''));
  const requiredSanctions = requiredEntries.map(s => String(s.id));
  const fallbackOf = new Map(requiredEntries.map(s => [String(s.id), String(s.fallbackSourceId || '')]));
  const loaded = arr(results?.lists);
  const loadedById = new Map(loaded.map(x => [String(x?.id || ''), x]));
  const requiredById = new Map(requiredEntries.map(s => [String(s.id), s]));
  const sourceFloor = (id, fallback = false) => {
    const spec = requiredById.get(id);
    const raw = fallback ? spec?.fallbackMinNames : spec?.minNames;
    return Number.isSafeInteger(raw) && raw > 0 ? raw : 1;
  };
  // Source counts must meet the reviewed contract floor, not merely be nonzero.
  // A truncated OFAC/UN/UK/EU payload must never be certified as complete.
  const complete = (id, minNames = 1) => {
    const x = loadedById.get(id);
    return !!x && x.partial !== true && num(x.count) >= minNames;
  };
  const primaryComplete = id => complete(id, sourceFloor(id));
  const servedByFallback = requiredSanctions
    .filter(id => !primaryComplete(id) && fallbackOf.get(id) &&
      complete(fallbackOf.get(id), sourceFloor(id, true)))
    .map(id => ({
      id,
      fallback: fallbackOf.get(id),
      fallbackCount: num(loadedById.get(fallbackOf.get(id))?.count),
      fallbackMinNames: sourceFloor(id, true),
    }));
  const covered = new Set(servedByFallback.map(x => x.id));
  const unresolvedRequired = requiredSanctions.filter(id => !primaryComplete(id) && !covered.has(id));
  const missingRequired = unresolvedRequired.filter(id => !loadedById.has(id));
  const partialRequired = unresolvedRequired.filter(id => loadedById.get(id)?.partial === true);
  const emptyRequired = unresolvedRequired.filter(id =>
    loadedById.has(id) && num(loadedById.get(id)?.count) <= 0);
  const underFloorRequired = unresolvedRequired.filter(id =>
    loadedById.has(id) && loadedById.get(id)?.partial !== true &&
    num(loadedById.get(id)?.count) > 0 &&
    num(loadedById.get(id)?.count) < sourceFloor(id));
  const invalidRequiredFloors = requiredEntries.filter(x =>
    !Number.isSafeInteger(x.minNames) || x.minNames <= 0).map(x => String(x.id));
  const sanctionsReasons = [];
  const sourcePopulationIssue = approvedSourcePopulationIssue(results?.sourcePopulation, results?.screened);
  if (sourcePopulationIssue) sanctionsReasons.push('approved screening population: ' + sourcePopulationIssue);
  const sanctionsWarnings = servedByFallback.map(x => 'required sanctions source ' + x.id
    + ' did not meet its full-source floor - screened via declared fallback ' + x.fallback
    + ' (' + x.fallbackCount + '/' + x.fallbackMinNames + ' minimum names)');
  if (num(results?.screened) <= 0) sanctionsReasons.push('no subjects were screened');
  if (invalidRequiredFloors.length) sanctionsReasons.push('sanctions floor missing or invalid in reviewed contract: ' + invalidRequiredFloors.join(', '));
  if (missingRequired.length) sanctionsReasons.push('required sanctions sources missing: ' + missingRequired.join(', '));
  if (partialRequired.length) sanctionsReasons.push('required sanctions sources partial: ' + partialRequired.join(', '));
  if (emptyRequired.length) sanctionsReasons.push('required sanctions sources empty: ' + emptyRequired.join(', '));
  for (const id of underFloorRequired) {
    sanctionsReasons.push('required sanctions source below contracted floor: ' + id + ' '
      + num(loadedById.get(id)?.count) + '/' + sourceFloor(id));
  }
  /* MLRO decision of December 01, 2026 (Switzerland): a followed supplement
     may name one accepted copy of the same list in the contract
     (followedSupplements[].acceptedCopy: id + its registry floor). When the
     official download is missing, partial or below its floor and that copy
     loaded complete against its own floor, the list counts as covered for
     source-quality assurance and the substitution is written as a warning
     and in the evidence. With no acceptedCopy declared nothing changes. */
  const followedSupplements = arr(contract?.domains?.sanctions?.followedSupplements)
    .filter(s => s && String(s.id || ''));
  const followedFloor = s => Number.isSafeInteger(s.minNames) && s.minNames > 0 ? s.minNames : 0;
  const followedComplete = s => followedFloor(s) > 0 && complete(String(s.id), followedFloor(s));
  const followedCopy = s => {
    const id = String(s?.acceptedCopy?.id || ''), floor = s?.acceptedCopy?.minNames;
    return id && id !== String(s.id) && Number.isSafeInteger(floor) && floor > 0 ? { id, floor } : null;
  };
  const followedViaCopy = s => {
    const c = followedCopy(s);
    return !followedComplete(s) && followedFloor(s) > 0 && !!c && complete(c.id, c.floor);
  };
  for (const s of followedSupplements.filter(followedViaCopy)) {
    const c = followedCopy(s);
    sanctionsWarnings.push('MLRO-followed sanctions source ' + String(s.id)
      + ' did not load complete from its official download - covered by the accepted copy ' + c.id
      + ' (' + num(loadedById.get(c.id)?.count) + '/' + c.floor + ' minimum names)');
  }
  // A fallback is a documented continuity measure, not proof that the
  // primary source was available for full source-quality assurance.
  if (results?.degraded === true && sanctionsReasons.length === 0) {
    sanctionsWarnings.push('one or more supplementary sanctions sources were unavailable or partial');
  }
    const sanctions = domain(sanctionsReasons.length === 0, sanctionsReasons, {
    screenedSubjects: num(results?.screened),
    loadedSources: loaded.map(x => ({ id: x?.id || '', name: x?.name || '', count: num(x?.count), partial: !!x?.partial })),
    requiredSourceIds: requiredSanctions,
    sourcePopulation: results?.sourcePopulation || null,
    servedByFallback,
    notes: arr(results?.failures),
  }, sanctionsWarnings);

  const e = results?.enrichment || {};
  const backbones = new Set(arr(e.amBackbones).map(String));
  const backboneFailures = e.amBackboneFailures || {};
  /* Backbones switched off for the run (GDELT_NEWS=0 / YAHOO_NEWS=0). They are
     disclosed as disabled in the evidence and never counted as coverage. */
  const disabledBackbones = new Set(arr(e.amBackbonesDisabled).map(String));
  const adverseReasons = [];
  const adverseWarnings = [];
  if (num(results?.screened) <= 0) adverseReasons.push('no subjects were screened');
  if (num(e.skipped) > 0) adverseReasons.push(num(e.skipped) + ' subjects skipped enrichment');
  /* amErrors means a subject had ZERO working global backbone after the
     last-resort retry. That is a real coverage failure and remains fatal. */
  if (num(e.amErrors) > 0) adverseReasons.push(num(e.amErrors) + ' subjects had zero adverse-media backbone coverage');
  if (num(e.amLocalesPerSubject) <= 0) adverseReasons.push('Google News locale sweep did not run');
  if (num(e.amMatrixTotal) !== num(expectedAdverseMatrix)) {
    adverseReasons.push('adverse-media matrix mismatch: run ' + num(e.amMatrixTotal) + ', configured ' + num(expectedAdverseMatrix));
  }

  /* Redundancy loss is not the same as no screening coverage. A subject covered
     by Bing while Google/GDELT are rate-limited was still screened; mark that
     as a warning, preserve carry-forward semantics, and keep the domain green
     when EVERY subject had at least one global backbone. */
  if (num(e.amPartial) > 0) adverseWarnings.push(num(e.amPartial) + ' subjects had reduced adverse-media source redundancy');
  if (!backbones.has('Google News RSS') || num(backboneFailures.googleNews) > 0) {
    adverseWarnings.push('Google News unavailable for ' + num(backboneFailures.googleNews) + ' subject(s)');
  }
  if (disabledBackbones.has('GDELT global index')) {
    adverseWarnings.push('GDELT switched off for this run (GDELT_NEWS=0)');
  } else if (!backbones.has('GDELT global index') || num(backboneFailures.gdelt) > 0) {
    adverseWarnings.push('GDELT unavailable for ' + num(backboneFailures.gdelt) + ' subject(s)');
  }
  if (!backbones.has('Bing News') || num(backboneFailures.bing) > 0) {
    adverseWarnings.push('Bing News unavailable for ' + num(backboneFailures.bing) + ' subject(s)');
  }
  if (disabledBackbones.has('Yahoo News')) {
    adverseWarnings.push('Yahoo News switched off for this run (YAHOO_NEWS=0)');
  } else if (!backbones.has('Yahoo News') || num(backboneFailures.yahoo) > 0) {
    adverseWarnings.push('Yahoo News unavailable for ' + num(backboneFailures.yahoo) + ' subject(s)');
  }
  if (num(e.amRetryAttempted) > 0) {
    adverseWarnings.push('last-resort backbone retry attempted for ' + num(e.amRetryAttempted)
      + ' subject(s), recovered ' + num(e.amRetryRecovered));
  }
  if (num(e.amSecondPassAttempted) > 0) {
    adverseWarnings.push('post-sweep second pass re-checked ' + num(e.amSecondPassAttempted)
      + ' zero-coverage subject(s), recovered ' + num(e.amSecondPassRecovered));
  }

  const adverseMedia = domain(adverseReasons.length === 0, adverseReasons, {
    screenedSubjects: num(results?.screened),
    googleNewsLocalesPerSubject: num(e.amLocalesPerSubject),
    matrixTotal: num(e.amMatrixTotal),
    rotationCycleDays: num(e.amRotationCycleDays),
    globalBackbones: [...backbones],
    disabledBackbones: [...disabledBackbones],
    backboneFailures: {
      googleNews: num(backboneFailures.googleNews),
      gdelt: num(backboneFailures.gdelt),
      bing: num(backboneFailures.bing),
      yahoo: num(backboneFailures.yahoo),
    },
    errors: num(e.amErrors),
    partialSubjects: num(e.amPartial),
    retryAttempted: num(e.amRetryAttempted),
    retryRecovered: num(e.amRetryRecovered),
    secondPassAttempted: num(e.amSecondPassAttempted),
    secondPassRecovered: num(e.amSecondPassRecovered),
    skippedSubjects: num(e.skipped),
  }, adverseWarnings);

  const pepReasons = [];
  const pepWarnings = [];
  const pepRun = e.pepWorldwide || {};
  const pepCount = num(pepDataset?.count);
  const pepExpected = num(pepDataset?.expected);
  const pepSourceExpected = num(pepDataset?.sourceExpected);
  const pepSourceUnscreenable = arr(pepDataset?.sourceUnscreenable);
  const pepAge = ageHours(pepDataset?.harvested, nowMs);
  if (!pepDataset || typeof pepDataset !== 'object') pepReasons.push('worldwide PEP artifact is missing');
  if (pepRun.active !== true) pepReasons.push('daily screen did not load the worldwide PEP artifact');
  if (num(pepRun.count) !== pepCount) pepReasons.push('daily screen PEP count does not match the harvested artifact');
  if (pepRun.harvested && pepDataset?.harvested && pepRun.harvested !== pepDataset.harvested) {
    pepReasons.push('daily screen consumed a different PEP harvest than the assurance artifact');
  }
  if (pepRun.partial === true) pepReasons.push('daily screen reports the worldwide PEP layer as partial');
  if (pepCount < PEP_FLOOR) pepReasons.push('worldwide PEP artifact below floor: ' + pepCount + ' < ' + PEP_FLOOR);
  if (pepDataset?.partial === true) pepReasons.push('worldwide PEP artifact is partial' + (pepExpected ? ': ' + pepCount + '/' + pepExpected : ''));
  if (!Number.isFinite(pepAge)) pepReasons.push('worldwide PEP artifact has no valid harvest timestamp');
  else if (pepAge > pepMaxAgeHours) pepReasons.push('worldwide PEP artifact is stale: ' + Math.round(pepAge) + 'h > ' + pepMaxAgeHours + 'h');

  /* The complete worldwide artifact is the operative PEP screening layer: it
     is loaded locally and matched against every subject before network
     enrichment. checkPep() is an additional live Wikidata lookup and the case
     digest itself labels enrichment "best-effort". A transient live lookup
     failure or enrichment time-budget skip must therefore remain visible, but
     cannot invalidate a fresh, complete local PEP screen. */
  if (pepSourceUnscreenable.length) {
    pepWarnings.push(pepSourceUnscreenable.length + ' current PEP source item(s) expose no screenable identity after all supported name fields; retained as explicit source-quality exceptions');
  }
  if (e.pepLookupEnabled !== true) pepWarnings.push('supplementary live per-name PEP lookup is disabled');
  if (num(e.pepErrors) > 0) pepWarnings.push(num(e.pepErrors) + ' supplementary live PEP lookup(s) errored');
  if (num(e.skipped) > 0) pepWarnings.push(num(e.skipped) + ' subject(s) skipped supplementary PEP enrichment');

  const pep = domain(pepReasons.length === 0, pepReasons, {
    persons: pepCount,
    expected: pepExpected || pepCount,
    sourceExpected: pepSourceExpected || pepExpected || pepCount,
    sourceUnscreenable: pepSourceUnscreenable,
    partial: !!pepDataset?.partial,
    harvestedAt: pepDataset?.harvested || '',
    ageHours: Number.isFinite(pepAge) ? Math.round(pepAge * 10) / 10 : null,
    floor: PEP_FLOOR,
    dailyScreenActive: pepRun.active === true,
    dailyScreenCount: num(pepRun.count),
    dailyScreenHarvestedAt: pepRun.harvested || '',
    liveLookupEnabled: e.pepLookupEnabled === true,
    liveLookupErrors: num(e.pepErrors),
    skippedSubjects: num(e.skipped),
  }, pepWarnings);

  // Independent source-quality assurance is stricter than operational continuity.
  // A fallback keeps screening running, but reduced global backbones, truncated
  // primary sanctions lists and unidentifiable PEP records cannot count as 100%.
  const sourceQualityReasons = [];
  if (sourcePopulationIssue) sourceQualityReasons.push('approved population not reconciled: ' + sourcePopulationIssue);
  for (const [label, d] of [['sanctions', sanctions], ['adverse media', adverseMedia], ['PEP', pep]]) {
    if (!d.operational) sourceQualityReasons.push(label + ' runtime is degraded');
  }
  for (const id of requiredSanctions) {
    if (!primaryComplete(id)) {
      sourceQualityReasons.push('primary sanctions source not complete against its floor: ' + id);
    }
  }
  /* MLRO decision of December 01, 2026: assurance rests on the required
     consolidated sources above plus the supplements the MLRO follows
     (contract.domains.sanctions.followedSupplements: Canada, Switzerland,
     Australia, UAE), each complete against its registry floor. Any other
     supplementary source that is unavailable or partial stays disclosed as a
     sanctions warning and in the evidence notes, but no longer blocks
     assurance. With no followed supplements declared in the contract the
     earlier strict rule applies, so an older contract can never pass more. */
  if (followedSupplements.length === 0) {
    if (results?.degraded === true) sourceQualityReasons.push('supplementary sanctions coverage degraded');
  } else {
    for (const s of followedSupplements) {
      if (!followedComplete(s) && !followedViaCopy(s)) {
        sourceQualityReasons.push('MLRO-followed sanctions source not complete against its floor: ' + String(s.id));
      }
    }
  }
  for (const [label, present] of [
    ['Google News RSS', backbones.has('Google News RSS')],
    ['Bing News', backbones.has('Bing News')],
    ...(process.env.YAHOO_REQUIRED === '1' ? [['Yahoo News', backbones.has('Yahoo News')]] : []),
  ]) {
    if (!present) sourceQualityReasons.push('adverse-media backbone not evidenced: ' + label);
  }
  /* GDELT is best effort: it returned zero valid answers to GitHub runners in
     every one of the eight daily runs before 2026-11-06, so it cannot be a
     required evidence source. Its failures stay visible as a warning above and
     in the evidence block; GDELT_REQUIRED=1 restores it as a hard requirement. */
  /* Yahoo is best effort on the same footing (see YAHOO_REQUIRED in
     adverse-media.mjs): Google News and Bing remain required with zero failures. */
  const requiredFailureNames = Object.keys(backboneFailures).filter(name =>
    (name !== 'gdelt' || process.env.GDELT_REQUIRED === '1')
    && (name !== 'yahoo' || process.env.YAHOO_REQUIRED === '1'));
  for (const name of requiredFailureNames) {
    const failed = backboneFailures[name];
    if (num(failed) > 0) sourceQualityReasons.push('adverse-media backbone failures: ' + name + '=' + num(failed));
  }
  if (num(e.amPartial) > 0) sourceQualityReasons.push('adverse-media subjects with reduced source redundancy: ' + num(e.amPartial));
  /* A Wikidata item that exists but carries no label, alias, sitelink or name
     claim has no identity a screening can match against, and it is already
     excluded from the denominator, so no screenable person is missed. A handful
     of them stays a disclosed warning (see pepWarnings). Only an unusually
     large share, which would point at a harvest fault, blocks assurance. */
  if (pepSourceUnscreenable.length > pepUnscreenableLimit(pepSourceExpected || pepExpected || pepCount)) {
    sourceQualityReasons.push('PEP source records without screenable identity: ' + pepSourceUnscreenable.length);
  }
  const sourceQuality = {
    assured: sourceQualityReasons.length === 0,
    reasons: sourceQualityReasons,
    evidence: {
      sanctionsFloors: requiredEntries.map(entry => ({
        id: String(entry.id),
        observed: num(loadedById.get(entry.id)?.count),
        minimum: sourceFloor(String(entry.id)),
        primaryComplete: primaryComplete(String(entry.id)),
      })),
      followedSupplements: followedSupplements.map(s => ({
        id: String(s.id),
        observed: num(loadedById.get(String(s.id))?.count),
        minimum: followedFloor(s),
        complete: followedComplete(s),
        coveredByAcceptedCopy: followedViaCopy(s) ? followedCopy(s).id : '',
        ...(followedCopy(s) ? {
          acceptedCopy: followedCopy(s).id,
          acceptedCopyObserved: num(loadedById.get(followedCopy(s).id)?.count),
          acceptedCopyMinimum: followedCopy(s).floor,
        } : {}),
      })),
      fallbackSourcesUsed: servedByFallback.map(x => x.id),
      adverseMediaPartialSubjects: num(e.amPartial),
      adverseMediaBackboneFailures: Object.fromEntries(
        Object.entries(backboneFailures).map(([name, count]) => [name, num(count)])),
      pepUnscreenableSourceRecords: pepSourceUnscreenable.length,
    },
  };

  return {
    version: 1,
    generatedAt: new Date(nowMs).toISOString(),
    run: {
      date: results?.date || '',
      githubRunId: process.env.GITHUB_RUN_ID || '',
      commit: process.env.GITHUB_SHA || '',
      screenedSubjects: num(results?.screened),
    },
    countryUniverse: Number(contract?.countryUniverse) || 195,
    operational: sanctions.operational && adverseMedia.operational && pep.operational,
    sourceQuality,
    domains: { sanctions, adverseMedia, pep },
  };
}

function esc(s) {
  return String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}

export function badgeSvg(label, d) {
  const ok = !!d?.operational;
  const message = ok ? 'operational' : 'degraded';
  const color = ok ? '#4c1' : '#e05d44';
  const lw = Math.max(110, label.length * 7 + 18), vw = 78, total = lw + vw;
  const warningText = arr(d?.warnings).length ? ' — warnings: ' + arr(d?.warnings).join('; ') : '';
  const title = label + ': ' + message + (ok ? warningText : ' — ' + arr(d?.reasons).join('; ') + warningText);
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + total + '" height="20" role="img" aria-label="' + esc(title) + '">'
    + '<title>' + esc(title) + '</title>'
    + '<clipPath id="r"><rect width="' + total + '" height="20" rx="3"/></clipPath>'
    + '<g clip-path="url(#r)"><rect width="' + lw + '" height="20" fill="#555"/><rect x="' + lw + '" width="' + vw + '" height="20" fill="' + color + '"/></g>'
    + '<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">'
    + '<text x="' + (lw/2) + '" y="14">' + esc(label) + '</text><text x="' + (lw+vw/2) + '" y="14">' + message + '</text></g></svg>\n';
}

export function writeAssurance(assurance) {
  mkdirSync('data/badges', { recursive: true });
  writeFileSync(ASSURANCE_FILE, JSON.stringify(assurance, null, 2) + '\n');
  writeFileSync(BADGE_FILES.sanctions, badgeSvg('sanctions runtime', assurance.domains.sanctions));
  writeFileSync(BADGE_FILES.adverseMedia, badgeSvg('adverse media runtime', assurance.domains.adverseMedia));
  writeFileSync(BADGE_FILES.pep, badgeSvg('PEP runtime', assurance.domains.pep));
}

/* Paths that cannot change what a Sanctions Screen run executes or reads.
   The run executes scripts/** and reads data/** under
   .github/workflows/sanctions-screen.yml; nothing here is loaded by it.
   This is a DENY-list on purpose: a path that matches no pattern counts as a
   screening-engine change, so a new file fails closed (red), never open. */
export const NON_ENGINE_PATHS = Object.freeze([
  /^docs\//,
  /^test\//,
  /^\.claude\//,
  /^\.semgrep\//,
  /\.md$/,
  /^LICENSE$/,
  /^CITATION\.cff$/,
  // The npm manifest and lock describe the dev/CI toolchain only: the screen
  // workflow installs no packages and its scripts import nothing from npm
  // (guarded in test/employee-screening-wiring.test.mjs).
  /^package(?:-lock)?\.json$/,
  /^\.github\/dependabot\.yml$/,
  /^\.github\/ISSUE_TEMPLATE\//,
  // Every workflow except the one that produces the evidence and the one that
  // judges it. Another workflow cannot alter what those two ran.
  /^\.github\/workflows\/(?!sanctions-screen\.yml$|screening-assurance\.yml$)[A-Za-z0-9._-]+\.ya?ml$/,
  // Lint / SAST tool locks. ci/requirements.* (the Python engine) is NOT here.
  /^ci\/(?:semgrep|bandit|ruff|zizmor|schema|arabic-bench)-requirements\.(?:in|txt)$/,
  /^ci\/osv-scanner\.toml$/,
]);

export function isNonEnginePath(p) {
  return typeof p === 'string' && p.length > 0 && !p.includes('\0') &&
    !p.split('/').includes('..') && NON_ENGINE_PATHS.some(re => re.test(p));
}

/* `changeProof` lets evidence from an OLDER commit stand when git proves that
   nothing the screen executes or reads changed since: { evidenceCommit,
   headCommit, changedPaths }, produced by the workflow from
   `git diff --name-only` after an ancestry check. It is bound to both commits,
   so a proof for another pair is ignored. Without it the comparison is exact,
   as before: before this, every merge (a Dependabot lockfile bump included)
   turned the control red until the next ~95-minute screen finished. */
export function checkStored(assurance, {
  nowMs = Date.now(), maxAgeHours = DEFAULT_ASSURANCE_MAX_AGE_HOURS, expectedCommit = '', changeProof = null,
} = {}) {
  const reasons = [];
  if (!assurance || assurance.version !== 1) reasons.push('assurance artifact missing or invalid');
  const age = ageHours(assurance?.generatedAt, nowMs);
  if (!Number.isFinite(age)) reasons.push('assurance timestamp missing or invalid');
  else if (age > maxAgeHours) reasons.push('assurance evidence is stale: ' + Math.round(age) + 'h > ' + maxAgeHours + 'h');
  for (const key of ['sanctions','adverseMedia','pep']) {
    if (assurance?.domains?.[key]?.operational !== true) reasons.push(key + ' is not operational');
  }
  if (assurance?.sourceQuality?.assured !== true) {
    reasons.push('full screening source quality is not independently assured');
  }
  // A clean prior run is not assurance for a newly deployed screening engine.
  // The workflow provides the commit it is evaluating; avoid green stale badges.
  let provenance = expectedCommit ? 'exact-commit' : 'not-checked';
  if (expectedCommit) {
    const screenedCommit = String(assurance?.run?.commit || '').trim();
    if (!screenedCommit) {
      reasons.push('runtime evidence was produced by a different screening commit');
    } else if (screenedCommit !== expectedCommit) {
      const bound = changeProof && typeof changeProof === 'object' &&
        changeProof.evidenceCommit === screenedCommit &&
        changeProof.headCommit === expectedCommit &&
        Array.isArray(changeProof.changedPaths);
      const enginePaths = bound ? changeProof.changedPaths.filter(p => !isNonEnginePath(p)) : null;
      if (!bound) {
        reasons.push('runtime evidence was produced by a different screening commit');
      } else if (enginePaths.length) {
        reasons.push('runtime evidence was produced by a different screening commit: ' +
          enginePaths.length + ' screening-engine path(s) changed since (first: ' +
          String(enginePaths[0]).slice(0, 120) + ')');
      } else {
        provenance = 'engine-unchanged';
      }
    }
  }
  return { ok: reasons.length === 0, reasons, ageHours: Number.isFinite(age) ? age : null, provenance };
}

/* Read the workflow's change proof. Any defect returns null, which leaves the
   exact-commit comparison in force. */
export function loadChangeProof(env = process.env, read = readFileSync) {
  const file = env.SCREENING_ASSURANCE_CHANGED_PATHS_FILE;
  const evidenceCommit = env.SCREENING_ASSURANCE_EVIDENCE_COMMIT || '';
  const headCommit = env.SCREENING_ASSURANCE_EXPECTED_COMMIT || '';
  const sha = /^[0-9a-f]{40}$/;
  if (!file || !sha.test(evidenceCommit) || !sha.test(headCommit)) return null;
  let raw;
  try { raw = read(file, 'utf8'); } catch { return null; }
  return { evidenceCommit, headCommit, changedPaths: raw.split('\0').filter(Boolean) };
}

function loadJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function main() {
  const mode = process.argv[2] || '--write';
  if (mode === '--check') {
    let stored = null;
    try { stored = loadJson(ASSURANCE_FILE); } catch {}
    const checked = checkStored(stored, {
      expectedCommit: process.env.SCREENING_ASSURANCE_EXPECTED_COMMIT || '',
      changeProof: loadChangeProof(),
    });
    if (!checked.ok) {
      console.error('screening-assurance: FAILED');
      for (const r of checked.reasons) console.error('- ' + r);
      process.exit(1);
    }
    console.log('screening-assurance: PASSED — runtime evidence is fresh and all three domains are operational');
    if (checked.provenance === 'engine-unchanged') {
      console.log('screening-assurance: evidence commit ' + stored.run.commit +
        ' differs from the evaluated commit, but git shows no screening-engine path changed since');
    }
    return;
  }

  const results = loadJson(RESULTS_FILE);
  const contract = loadJson('data/worldwide-screening-sources.json');
  let pepDataset = null;
  try { pepDataset = readJsonMaybeGz(PEP_FILE); } catch {}
  const assurance = assessRuntime({ results, pepDataset, contract });
  writeAssurance(assurance);

  console.log('WORLDWIDE SCREENING RUNTIME ASSURANCE');
  console.log('------------------------------------');
  for (const [key, d] of Object.entries(assurance.domains)) {
    console.log(key + ': ' + (d.operational ? 'OPERATIONAL' : 'DEGRADED'));
    for (const reason of d.reasons) console.log('  - ' + reason);
  }
  if (!assurance.operational) {
    console.error('screening-assurance: FAIL — at least one required worldwide screening domain is not operational');
    process.exit(1);
  }
  console.log('screening-assurance: PASS — sanctions, adverse media and PEP are operational on current run evidence');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
