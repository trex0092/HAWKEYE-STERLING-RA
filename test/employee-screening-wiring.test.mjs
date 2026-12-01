/* Regression guard for the employee-population wiring gap found and fixed on
   2026-09-19 (PR #549, #550, #552): three separate workflows invoke the
   screening engine (screen.py / sanctions-screen.mjs) without forwarding the
   env var that controls the "HR - Employees" screening population, so the
   engine always fell back to its own hardcoded default GID -- which did not
   exist in Asana -- and its FATAL guard aborted the run before any customer
   OR employee ever got screened that day.

   This is a line-based text check over the workflow YAML (no YAML dep, same
   zero-dependency doctrine as workflow-hardening.test.mjs): it asserts each
   of the three workflows forwards the correct variable name for its engine.
   It does not (and cannot, without a live run) verify the variable's VALUE
   resolves to a real Asana object -- that is what proved the original bug,
   and no offline test can replace a live check. This test only prevents the
   specific regression of the forwarding line being silently dropped again.

   Usage: node test/employee-screening-wiring.test.mjs */
import { readFileSync } from 'node:fs';
import { approvedSourcePopulationIssue, checkStored, isNonEnginePath, loadChangeProof } from '../scripts/screening-assurance.mjs';
import { requireDistinctSourceKeys } from '../scripts/sanctions-screen.mjs';

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.error('  FAIL ' + name); }
}

const WORKFLOWS = [
  { file: '.github/workflows/sanctions-screen.yml', engine: 'JS (sanctions-screen.mjs)', varName: 'ASANA_EMPLOYEE_PROJECT_GID' },
  { file: '.github/workflows/sanctions-runtime-assurance.yml', engine: 'JS (sanctions-runtime-assurance.mjs)', varName: 'ASANA_EMPLOYEE_PROJECT_GID' },
  { file: '.github/workflows/weekly-adverse-media.yml', engine: 'Python (screen.py)', varName: 'ASANA_EMPLOYEE_DB_GID' },
  { file: '.github/workflows/onboarding-screen.yml', engine: 'Python (screen.py, onboarding mode)', varName: 'ASANA_EMPLOYEE_DB_GID' },
];

const FORWARD_RE = (name) => new RegExp(name + ':\\s*\\$\\{\\{\\s*vars\\.' + name + '(?:\\s*\\|\\|\\s*[^}]+)?\\s*\\}\\}');

for (const wf of WORKFLOWS) {
  const text = readFileSync(wf.file, 'utf8');
  const isPython = wf.engine.startsWith('Python');
  const correct = isPython
    ? /ASANA_EMPLOYEE_DB_GID:\s*'1216239131596624'/.test(text) &&
      !/ASANA_EMPLOYEE_DB_GID:\s*\$\{\{/.test(text)
    : FORWARD_RE(wf.varName).test(text);
  check(`${wf.file}: binds the approved HR screening source for the ${wf.engine} job`,
    correct);
}

/* JS workflows retain strict fallback and source-route validation. Python
   workflows PIN the approved project GID, ignoring stale repository variables
   because the Python engine historically allowed an empty HR setting. A
   missing or redirected employee source must never create an all-clear. */
const EMPLOYEE_PROJECT_GID = '1216239131596624';
const source = readFileSync('scripts/sanctions-screen.mjs', 'utf8');
check('JS engine defaults to the same approved HR Employees GID used by all workflows',
  /: EMPLOYEE_PROJECT;/.test(source) &&
  /import \{ CUSTOMER_PROJECT, EMPLOYEE_PROJECT, MONITORING_PROJECT \}/.test(source));
check('JS engine aborts when customer, employee or results project changes',
  /requireApprovedScreeningRoute\(\);/.test(source) &&
  /return bailUnscreened\(/.test(source) &&
  /String\(employee \|\| ''\) !== EMPLOYEE_PROJECT/.test(source));

for (const wf of WORKFLOWS) {
  const text = readFileSync(wf.file, 'utf8');
  const correctSource = wf.engine.startsWith('Python')
    ? new RegExp(wf.varName + ":\\s*'" + EMPLOYEE_PROJECT_GID + "'").test(text)
    : new RegExp(wf.varName + ":\\s*\\$\\{\\{\\s*vars\\." + wf.varName + "\\s*\\|\\|\\s*'" + EMPLOYEE_PROJECT_GID + "'\\s*\\}\\}").test(text);
  check(`${wf.file}: ${wf.varName} cannot silently omit the approved HR project`,
    correctSource);
}

/* A customer-only sanctions probe can look green despite never screening
   the completed employee records. Verify BOTH production source IDs, not
   merely whether employee env keys exist in the workflow text. */
const runtimeWorkflow = readFileSync('.github/workflows/sanctions-runtime-assurance.yml', 'utf8');
check('runtime assurance explicitly defaults to the approved Customer Database',
  /ASANA_CUSTOMER_PROJECT_GID:\s*\$\{\{\s*vars\.ASANA_CUSTOMER_PROJECT_GID\s*\|\|\s*'1214107620220121'\s*\}\}/.test(runtimeWorkflow));
check('runtime assurance explicitly defaults to completed HR Employees population',
  /ASANA_EMPLOYEE_PROJECT_GID:\s*\$\{\{\s*vars\.ASANA_EMPLOYEE_PROJECT_GID\s*\|\|\s*'1216239131596624'\s*\}\}/.test(runtimeWorkflow));

/* The daily production screen must expose BOTH approved source IDs at
   the workflow boundary. Earlier runs printed an empty Customer DB env field
   even though the JS module silently supplied a fallback internally. Avoid
   source ambiguity in audit logs while preserving the in-engine strict route
   check against a stale or redirected repository variable. */
const primaryScreenWorkflow = readFileSync('.github/workflows/sanctions-screen.yml', 'utf8');
/* Runtime screening is intentionally schedule/manual-only: a code merge must
   run CI, but must not create an unscheduled screening cycle. */
check('production screening does not run automatically on code pushes', 
  !/^  push:/m.test(primaryScreenWorkflow) &&
  /group:\s*sanctions-screen-runtime/.test(primaryScreenWorkflow) &&
  /cancel-in-progress:\s*false/.test(primaryScreenWorkflow));
check('daily sanctions workflow explicitly binds approved Customer Database fallback',
  /ASANA_CUSTOMER_PROJECT_GID:\s*\$\{\{\s*vars\.ASANA_CUSTOMER_PROJECT_GID\s*\|\|\s*'1214107620220121'\s*\}\}/.test(primaryScreenWorkflow));
check('daily sanctions workflow binds the exact approved HR Employees population',
  /ASANA_EMPLOYEE_PROJECT_GID:\s*\$\{\{\s*vars\.ASANA_EMPLOYEE_PROJECT_GID\s*\|\|\s*'1216239131596624'\s*\}\}/.test(primaryScreenWorkflow));
check('JS source route refuses a redirected customer, employee, delivery or monitoring project',
  /String\(customer \|\| ''\) !== CUSTOMER_PROJECT/.test(source) &&
  /String\(employee \|\| ''\) !== EMPLOYEE_PROJECT/.test(source) &&
  /String\(results \|\| ''\) !== MONITORING_PROJECT/.test(source) &&
  /String\(monitoring \|\| ''\) !== MONITORING_PROJECT/.test(source));

/* The retired manual workflow still supports dispatch and must never
   screen only customers while claiming complete sanctions coverage. */
const manual = readFileSync('.github/workflows/daily-sanctions-screen.yml', 'utf8');
const legacySource = readFileSync('scripts/daily-screen-fetch.py', 'utf8');
check('manual sanctions workflow binds the Customer Database to its approved source',
  /CUSTOMER_DB_GID:.*1214107620220121/.test(manual));
check('manual sanctions workflow screens completed employees from the approved HR source',
  /EMPLOYEE_DB_GID:.*1216239131596624/.test(manual) &&
  /fetch_source_tasks\(token, employee, "HR Employees"\)/.test(legacySource) &&
  /APPROVED_EMPLOYEE_PROJECT = "1216239131596624"/.test(legacySource));

/* If screen.py's own env-var name for this population ever changes, every one
   of the above should change together -- catch a partial rename early rather
   than as a live 404 in production. */
check('the Python-engine workflows agree on the same employee variable name',
  WORKFLOWS.filter(w => w.engine.startsWith('Python')).every(w => w.varName === 'ASANA_EMPLOYEE_DB_GID'));

/* An old successful run cannot attest a newer deployed screening engine. */
const receiptTime = Date.parse('2026-10-20T12:00:00Z');
const passingArtifact = {
  version: 1,
  generatedAt: '2026-10-20T12:00:00Z',
  run: { commit: 'screening-version-a' },
  sourceQuality: { assured: true, reasons: [] },
  domains: {
    sanctions: { operational: true },
    adverseMedia: { operational: true },
    pep: { operational: true },
  },
};
check('fresh assurance for the exact deployed commit is accepted',
  checkStored(passingArtifact, { nowMs: receiptTime, expectedCommit: 'screening-version-a' }).ok);
check('old green assurance cannot attest a different screening commit',
  !checkStored(passingArtifact, { nowMs: receiptTime, expectedCommit: 'screening-version-b' }).ok);
check('missing run commit never proves a deployed engine',
  !checkStored({ ...passingArtifact, run: {} }, {
    nowMs: receiptTime, expectedCommit: 'screening-version-b',
  }).ok);

/* Evidence from an older commit stands only on a git change proof that is
   bound to both commits and lists no screening-engine path. */
const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
const onA = { ...passingArtifact, run: { commit: A } };
const proof = (changedPaths, over = {}) => ({ evidenceCommit: A, headCommit: B, changedPaths, ...over });
const at = (changeProof) => checkStored(onA, { nowMs: receiptTime, expectedCommit: B, changeProof });
check('a later commit without a change proof is still a provenance error', !at(null).ok);
check('docs, tests, changelog, npm lockfile and unrelated workflows do not invalidate evidence',
  at(proof(['docs/governance/x.md', 'CHANGELOG.md', 'test/a.test.mjs', 'package-lock.json', 'package.json',
    '.github/workflows/semgrep.yml', '.github/workflows/source-sbom.yml',
    'ci/semgrep-requirements.txt', 'ci/osv-scanner.toml'])).ok &&
  at(proof([])).provenance === 'engine-unchanged');
for (const p of ['scripts/sanctions-match.mjs', 'scripts/screening-assurance.mjs', 'data/sanctions-sources.json',
  'data/eocn-local-terrorist-list.json', '.github/workflows/sanctions-screen.yml',
  '.github/workflows/screening-assurance.yml', 'ci/requirements.txt', 'screen.py', 'app.js',
  'netlify.toml', 'brand-new-file.txt', '.github/actions/x/action.yml', 'docs/../scripts/x.mjs', '']) {
  check('engine or unknown path invalidates older evidence: ' + JSON.stringify(p),
    !isNonEnginePath(p) && !at(proof(['docs/a.md', p])).ok);
}
check('a proof for another evidence commit is ignored', !at(proof([], { evidenceCommit: C })).ok);
check('a proof for another evaluated commit is ignored', !at(proof([], { headCommit: C })).ok);
check('a proof without a path list is ignored', !at(proof(null)).ok && !at(proof('docs/a.md')).ok);
check('a non-string path in the proof fails closed', !at(proof([42])).ok);
check('a change proof never rescues stale or degraded evidence',
  !checkStored(onA, { nowMs: receiptTime + 37 * 3600e3, expectedCommit: B, changeProof: proof([]) }).ok &&
  !checkStored({ ...onA, sourceQuality: { assured: false } },
    { nowMs: receiptTime, expectedCommit: B, changeProof: proof([]) }).ok &&
  !checkStored({ ...onA, domains: { ...onA.domains, pep: { operational: false } } },
    { nowMs: receiptTime, expectedCommit: B, changeProof: proof([]) }).ok);
const envProof = { SCREENING_ASSURANCE_CHANGED_PATHS_FILE: 'f', SCREENING_ASSURANCE_EVIDENCE_COMMIT: A,
  SCREENING_ASSURANCE_EXPECTED_COMMIT: B };
check('the workflow proof file is read as a NUL-separated path list',
  JSON.stringify(loadChangeProof(envProof, () => 'docs/a.md\0CHANGELOG.md\0').changedPaths) ===
    '["docs/a.md","CHANGELOG.md"]');
check('a missing proof file, or a non-SHA commit, yields no proof',
  loadChangeProof(envProof, () => { throw new Error('ENOENT'); }) === null &&
  loadChangeProof({ ...envProof, SCREENING_ASSURANCE_EVIDENCE_COMMIT: '' }, () => '') === null &&
  loadChangeProof({ ...envProof, SCREENING_ASSURANCE_EXPECTED_COMMIT: 'main' }, () => '') === null &&
  loadChangeProof({}, () => '') === null);
/* package.json / package-lock.json count as non-engine only while this holds:
   the screen installs nothing from npm and the manifest cannot redirect how
   Node resolves the screening scripts. */
const screenWf = readFileSync('.github/workflows/sanctions-screen.yml', 'utf8');
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
check('the screen workflow installs no npm packages and the manifest cannot redirect module resolution',
  !/\bnpm\s+(?:ci|install|i|exec)\b|\bnpx\b/.test(screenWf) &&
  !('dependencies' in manifest) && !('type' in manifest) && !('imports' in manifest) &&
  !('exports' in manifest) && !('main' in manifest));
const assuranceWf = readFileSync('.github/workflows/screening-assurance.yml', 'utf8');
check('the workflow gathers the proof only after an ancestry check on full history',
  /fetch-depth:\s*0/.test(assuranceWf) &&
  /git merge-base --is-ancestor "\$EVIDENCE" "\$GITHUB_SHA"/.test(assuranceWf) &&
  /git diff --name-only -z --no-renames "\$EVIDENCE" "\$GITHUB_SHA"/.test(assuranceWf) &&
  assuranceWf.indexOf('--is-ancestor') < assuranceWf.indexOf('git diff --name-only'));

check('distinct customer and HR subject keys remain independently screenable',
  requireDistinctSourceKeys([{ key: 'corporate:one', name: 'Synthetic Customer' }],
    [{ key: 'employee:one', name: 'Synthetic Employee' }]) === true);
check('cross-population identity key collision is fatal, not silently deduplicated',
  (() => { try {
    requireDistinctSourceKeys([{ key: 'same-key', name: 'Synthetic Customer' }],
      [{ key: 'same-key', name: 'Synthetic Employee' }]); return false;
  } catch { return true; } })());
check('missing employee identity is fatal even when source count is positive',
  (() => { try {
    requireDistinctSourceKeys([{ key: 'a', name: 'Customer' }], [{ key: '', name: '' }]);
    return false;
  } catch { return true; } })());

console.log(`${passed} passed, ${failed} failed`);

/* A sanctioned-runtime probe must prove the approved customer and HR receipt
   matches the actual rows screened; a valid total alone is not enough. */
const validReceipt = {
  customer: { projectGid: '1214107620220121', screenedSubjects: 3 },
  employee: { projectGid: '1216239131596624', screenedSubjects: 2 },
};
check('approved two-source screening receipt matches all five screened subjects',
  approvedSourcePopulationIssue(validReceipt, 5) === null);
check('a customer-only sanctions probe never passes runtime assurance',
  !!approvedSourcePopulationIssue({ customer: validReceipt.customer }, 3));
check('a redirected employee project never passes runtime assurance',
  !!approvedSourcePopulationIssue({ ...validReceipt, employee: {
    projectGid: 'unapproved', screenedSubjects: 2,
  } }, 5));
check('zero completed HR employees cannot be a complete screening',
  !!approvedSourcePopulationIssue({ ...validReceipt, employee: {
    projectGid: '1216239131596624', screenedSubjects: 0,
  } }, 3));
check('truncated source receipts never pass on positive subject totals',
  !!approvedSourcePopulationIssue(validReceipt, 4));
check('non-integer population counts never pass assurance',
  !!approvedSourcePopulationIssue({ ...validReceipt, employee: {
    projectGid: '1216239131596624', screenedSubjects: 2.5,
  } }, 5));

if (failed) process.exit(1);
