/* Unit tests for the freshness-check pure logic (offline; no network).
   Usage: node test/freshness-check.test.mjs */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { staleControls, unknownControls, isStale, daysBetween, utcDay, buildReport, summariseTodayRuns, latestSuccessDay, eocnReviewWarning, startupFailureWarnings, activeControls, switchedOffNote, EOCN_REVIEW_MAX_AGE_DAYS, CONTROLS, EXEMPT } from '../scripts/freshness-check.mjs';

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}

console.log('\n— freshness-check unit tests —\n');

// utcDay / daysBetween
check('latestSuccessDay uses actual successful completed runs, not query ordering',
  latestSuccessDay([
    { status: 'completed', conclusion: 'failure', created_at: '2026-09-28T12:00:00Z' },
    { status: 'completed', conclusion: 'success', created_at: '2026-09-28T09:38:00Z' },
    { status: 'completed', conclusion: 'success', created_at: '2026-09-27T09:38:00Z' },
  ]) === '2026-09-28');
check('utcDay extracts UTC date', utcDay('2026-06-25T05:01:33Z') === '2026-06-25');
check('utcDay null on empty', utcDay(null) === null);
check('utcDay null on garbage', utcDay('not-a-date') === null);
check('daysBetween counts whole days', daysBetween('2026-06-20', '2026-06-25') === 5);
check('daysBetween is 0 for the same day', daysBetween('2026-06-25', '2026-06-25') === 0);
check('daysBetween null on missing input', daysBetween(null, '2026-06-25') === null);

const today = '2026-06-25';

// isStale per cadence window
check('daily: success today is fresh', isStale(today, today, 0) === false);
check('daily: success yesterday is stale', isStale('2026-06-24', today, 0) === true);
check('weekly: success 6 days ago is fresh', isStale('2026-06-19', today, 8) === false);
check('weekly: success 9 days ago is stale', isStale('2026-06-16', today, 8) === true);
check('quarterly: success 92 days ago is fresh', isStale('2026-03-25', today, 96) === false);
check('quarterly: success 100 days ago is stale', isStale('2026-03-17', today, 96) === true);
check('never-succeeded is stale at any cadence', isStale(null, today, 96) === true);

// all fresh -> nothing stale
const allFresh = CONTROLS.map(c => ({ ...c, lastSuccessDay: today }));
check('no stale when all ran today', staleControls(allFresh, today).length === 0);

// one never ran
const oneNull = allFresh.map((s, i) => i === 0 ? { ...s, lastSuccessDay: null } : s);
let r = staleControls(oneNull, today);
check('flags a control that never succeeded', r.length === 1 && r[0].id === CONTROLS[0].id);
check('reports null lastSuccessDay as null', r[0].lastSuccessDay === null);

// one daily control stale (yesterday)
const oneStale = allFresh.map((s, i) => i === 1 ? { ...s, lastSuccessDay: '2026-06-24' } : s);
r = staleControls(oneStale, today);
check('flags a daily control whose last success was an earlier day', r.length === 1 && r[0].name === CONTROLS[1].name);

// weekly/quarterly controls inside their window are NOT stale even without a run today.
// This is the regression case for the original gap: the weekly guardrail eval and the
// quarterly bias eval sat entirely outside the old daily-only alarm.
const weekly = CONTROLS.find(c => c.cadence === 'weekly');
const quarterly = CONTROLS.find(c => c.cadence === 'quarterly');
check('a switched-off Advisor leaves its two checks out of the count and names them; nothing else leaves',
  activeControls(true).length === CONTROLS.length - 2 && activeControls(false).length === CONTROLS.length &&
  CONTROLS.filter(c => !activeControls(true).includes(c)).every(c => c.id.startsWith('advisor-')) &&
  switchedOffNote(true).includes('tested nothing') && switchedOffNote(false) === '');
check('the control set includes a weekly eval control', !!weekly && weekly.id === 'advisor-eval.yml');
check('the control set includes the quarterly bias eval',
  !!quarterly && CONTROLS.some(c => c.id === 'advisor-bias-eval.yml'));
const cadenceMix = CONTROLS.map(c => ({
  ...c,
  lastSuccessDay: c.cadence === 'weekly' ? '2026-06-20'      // 5 days ago: fresh
    : c.cadence === 'quarterly' ? '2026-04-01'               // 85 days ago: fresh
    : today,
}));
check('in-window weekly/quarterly controls are not flagged', staleControls(cadenceMix, today).length === 0);
const evalDead = CONTROLS.map(c => ({
  ...c,
  lastSuccessDay: c.id === 'advisor-bias-eval.yml' ? '2026-01-02' : today,  // 174 days: dormant
}));
r = staleControls(evalDead, today);
check('a dormant quarterly eval IS flagged', r.length === 1 && r[0].id === 'advisor-bias-eval.yml');

// a control that is mid-run today (no in-window success yet, but it fired) is NOT stale —
// the long daily screen must not trip a false "did not run" alarm while running.
const onePending = allFresh.map((s, i) => i === 1 ? { ...s, lastSuccessDay: '2026-06-24', pendingToday: true } : s);
check('an in-progress-today control is not flagged stale', staleControls(onePending, today).length === 0);
// but a control that never succeeded AND is not running today is still stale.
const pendingElsewhere = allFresh.map((s, i) => i === 1 ? { ...s, lastSuccessDay: null, pendingToday: false } : s);
check('a control neither successful nor running today is still stale', staleControls(pendingElsewhere, today).length === 1);

/* THE MID-RUN PASS IS CONDITIONAL. Regression cover for a silent-clear hole:
   pendingToday was read from the single most recent run, so a control that had
   already failed several times today read as merely "mid-run" and was dropped
   from the alarm entirely. With the daily screen firing 3x/day at ~64 min a
   run is very often in flight at both 09:09 and 12:09, so a control could fail
   all day behind a green freshness check. Once ANY run has finished
   unsuccessfully today, an in-flight retry no longer buys silence. */
const pendingAfterFailure = allFresh.map((s, i) => i === 1
  ? { ...s, lastSuccessDay: '2026-06-24', pendingToday: true, failedToday: true } : s);
r = staleControls(pendingAfterFailure, today);
check('a control that already FAILED today is flagged even with a retry in flight',
  r.length === 1 && r[0].id === CONTROLS[1].id);
check('and the flagged row records both that it failed and that it is retrying',
  r[0].failedToday === true && r[0].pendingToday === true);
const failedNotRetrying = allFresh.map((s, i) => i === 1
  ? { ...s, lastSuccessDay: '2026-06-24', pendingToday: false, failedToday: true } : s);
check('a control that failed today with nothing in flight is still flagged',
  staleControls(failedNotRetrying, today).length === 1);
// A control with a success IN WINDOW is never dragged in by an unrelated
// failed run today (a re-run, a manual dispatch) — success in window wins.
const freshDespiteFailure = allFresh.map((s, i) => i === 1
  ? { ...s, lastSuccessDay: today, pendingToday: true, failedToday: true } : s);
check('a control that already succeeded in-window today is not flagged',
  staleControls(freshDespiteFailure, today).length === 0);

/* ── summariseTodayRuns, against REAL recorded API payloads ─────────────────
   These are the actual Actions-API run objects for the Daily Screening
   workflow on 2026-08-11, the day this hole was found: two runs dead from
   lost runners and a third mid-sweep. Replaying them is the closest thing to
   an integration test that stays offline, and it pins the exact production
   shape the old per_page=1 read got wrong. */
const REAL_0811 = [
  { id: 31468597213, status: 'in_progress', conclusion: null,      run_started_at: '2026-08-11T07:21:08Z', created_at: '2026-08-11T07:21:08Z' },
  { id: 31458943581, status: 'completed',   conclusion: 'failure', run_started_at: '2026-08-11T04:35:16Z', created_at: '2026-08-11T04:35:16Z' },
  { id: 31452192472, status: 'completed',   conclusion: 'failure', run_started_at: '2026-08-11T02:22:53Z', created_at: '2026-08-11T02:22:53Z' },
  { id: 31372580943, status: 'completed',   conclusion: 'success', run_started_at: '2026-08-10T09:00:13Z', created_at: '2026-08-10T09:00:13Z' },
  { id: 31368009913, status: 'completed',   conclusion: 'cancelled', run_started_at: '2026-08-10T07:57:56Z', created_at: '2026-08-10T07:57:56Z' },
];
const real = summariseTodayRuns(REAL_0811, '2026-08-11');
check('real 2026-08-11 payload: a run is seen in flight', real.pending === true);
check('real 2026-08-11 payload: the two dead runs ARE seen as failures today',
  real.failed === true);
// The whole point: this combination must NOT be suppressed.
const realStatus = CONTROLS.map(c => c.id === 'weekly-adverse-media.yml'
  ? { ...c, lastSuccessDay: '2026-08-10', pendingToday: real.pending, failedToday: real.failed }
  : { ...c, lastSuccessDay: '2026-08-11' });
check('real 2026-08-11 payload: the screening control is FLAGGED, not silenced',
  staleControls(realStatus, '2026-08-11').some(s => s.id === 'weekly-adverse-media.yml'));
// Yesterday's runs must not leak into today's verdict.
const yday = summariseTodayRuns(REAL_0811, '2026-08-10');
check('a prior day\'s cancelled run counts as that day\'s failure, not today\'s',
  yday.failed === true && yday.pending === false);
check('a day with no runs at all reports neither pending nor failed',
  (d => d.pending === false && d.failed === false)(summariseTodayRuns(REAL_0811, '2026-06-01')));
check('summariseTodayRuns tolerates a missing/empty run list',
  (d => d.pending === false && d.failed === false)(summariseTodayRuns(undefined, today)));
// skipped is not a failure: a no-op make-up firing did not fail to screen.
check('a skipped run today is not counted as a failure',
  summariseTodayRuns([{ status: 'completed', conclusion: 'skipped', created_at: today + 'T01:00:00Z' }], today).failed === false);
check('a timed_out run today IS counted as a failure',
  summariseTodayRuns([{ status: 'completed', conclusion: 'timed_out', created_at: today + 'T01:00:00Z' }], today).failed === true);
check('a queued run today counts as pending',
  summariseTodayRuns([{ status: 'queued', conclusion: null, created_at: today + 'T01:00:00Z' }], today).pending === true);

// The report must say WHICH of the three shapes each stale control is.
const shapeReport = buildReport(staleControls(pendingAfterFailure, today), today, CONTROLS.length);
check('the alarm report distinguishes "failed, retry in flight" from "did not run"',
  /FAILED — retry in flight/.test(shapeReport));
check('the alarm report marks a never-fired control as "no run"',
  /no run/.test(buildReport(staleControls(pendingElsewhere, today), today, CONTROLS.length)));

// a failed API query is UNKNOWN, never "stale/never ran" - the old behavior
// (caught error, lastSuccessDay left null) reported a transient GitHub API
// error as a control with no successful run on record, a false claim.
const oneErrored = allFresh.map((s, i) => i === 0
  ? { ...s, lastSuccessDay: null, queryError: 'GitHub API 500 for ' + s.id } : s);
check('a query error is not reported stale', staleControls(oneErrored, today).length === 0);
const unk = unknownControls(oneErrored);
check('a query error is reported unknown, carrying its error',
  unk.length === 1 && unk[0].id === CONTROLS[0].id && /500/.test(unk[0].error));
check('no unknowns when every query succeeded', unknownControls(allFresh).length === 0);

// report content
check('green report mentions all controls fresh', /successful run inside their cadence window/.test(buildReport([], today, CONTROLS.length)));
const alarmReport = buildReport([{ id: 'sanctions-watch.yml', name: 'Sanctions Watch', cadence: 'daily', maxAgeDays: 0, lastSuccessDay: null }], today, CONTROLS.length);
check('alarm report lists the stale control', /Sanctions Watch/.test(alarmReport));
check('alarm report shows the cadence window', /daily/.test(alarmReport) && /today/.test(alarmReport));
const unknownReport = buildReport([], today, CONTROLS.length, unk);
check('unknown report says UNKNOWN and never claims "never ran"',
  /could not be verified/.test(unknownReport) && /UNKNOWN/.test(unknownReport)
  && !/never ran/.test(unknownReport) && !/\| never \|/.test(unknownReport));
check('unknown report is not the green all-fresh report',
  !/cadence window\. ✅/.test(unknownReport));
check('a run with both stale and unknown reports both sections',
  (r => /NO successful run/.test(r) && /could not be verified/.test(r))(
    buildReport(staleControls(oneStale, today), today, CONTROLS.length, unk)));

/* ── Coverage meta-test ─────────────────────────────────────────────────────
   Every workflow with a `schedule:` cron must be either a monitored control
   (CONTROLS) or explicitly exempted (EXEMPT, exported beside CONTROLS so the
   whole classification reads in one place). This is the guard that would have
   caught the original gap: advisor-eval.yml / advisor-bias-eval.yml were
   scheduled compliance controls monitored by nothing. A new scheduled
   workflow now forces a deliberate classification. */
check('EXEMPT is a justified map (every entry carries a reason)',
  Object.keys(EXEMPT).length > 0
  && Object.values(EXEMPT).every(v => typeof v === 'string' && v.length > 10));

/* A workflow is "scheduled" if it declares a schedule trigger in any YAML
   spelling: block style (schedule: alone on its line, optionally with a
   trailing comment), a flow-style value (schedule: [...] / {...}), or a
   flow-style on: mapping (on: { schedule: [...] }). The previous regex
   required the colon to END the line, so a trailing comment or flow style
   would have silently dropped a scheduled workflow out of this
   classification. */
const isScheduled = (text) =>
  /^\s*schedule:\s*(#.*)?$/m.test(text)
  || /^\s*schedule:\s*[\[{]/m.test(text)
  || /^\s*on:\s*\{[^}]*\bschedule\b/m.test(text);
check('detects block-style schedule', isScheduled('on:\n  schedule:\n    - cron: "0 1 * * *"'));
check('detects schedule with a trailing comment', isScheduled('on:\n  schedule:  # daily\n    - cron: "0 1 * * *"'));
check('detects a flow-style schedule value', isScheduled('on:\n  schedule: [{cron: "0 1 * * *"}]'));
check('detects a flow-style on: mapping', isScheduled('on: { schedule: [ { cron: "0 1 * * *" } ] }'));
check('ignores an unscheduled workflow', !isScheduled('on:\n  workflow_dispatch:\n'));
check('ignores a commented-out schedule', !isScheduled('on:\n  workflow_dispatch:\n  # schedule:\n'));

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wfDir = join(ROOT, '.github', 'workflows');
const scheduled = readdirSync(wfDir)
  .filter(f => /\.ya?ml$/.test(f))
  .filter(f => isScheduled(readFileSync(join(wfDir, f), 'utf8')));
check('found scheduled workflows to classify', scheduled.length > 0);
const controlIds = new Set(CONTROLS.map(c => c.id));
for (const f of scheduled) {
  check(`scheduled workflow ${f} is a monitored control or justified-exempt`,
    controlIds.has(f) || typeof EXEMPT[f] === 'string');
}
// and every monitored control must actually exist and be scheduled
for (const c of CONTROLS) {
  check(`monitored control ${c.id} exists and is scheduled`, scheduled.includes(c.id));
}
// no workflow may be BOTH monitored and exempt (one classification each)
for (const f of Object.keys(EXEMPT)) {
  check(`exempt workflow ${f} is not also a monitored control`, !controlIds.has(f));
}

/* ── Cadence pinning ────────────────────────────────────────────────────────
   The maxAgeDays windows in CONTROLS assume each workflow's cron cadence.
   Pin the exact cron lines so a cadence change (a daily control quietly
   becoming monthly, say) fails here and forces a deliberate review of the
   control's window, instead of the alarm silently tolerating stale runs. */
const EXPECTED_CRONS = {
  'sanctions-watch.yml':      ['7 5 * * *'],
  // 03:07 and 06:07 are self-healing retry firings (preflight no-ops them
  // whenever the day already has a successful run) — the control is still
  // daily and its maxAgeDays window is unchanged; the retries can only ADD a
  // run on days an earlier firing died (as on 24-25 Jul, runner-VM
  // shutdowns). 06:07 exists because the first two slots sit 3h apart, so a
  // single 3-4h outage window could still cost the whole day.
  'weekly-adverse-media.yml': ['7 0 * * *', '7 3 * * *', '7 6 * * *'],
  'regulatory-watch.yml':     ['19 6 * * *'],
  'sanctions-screen.yml':     ['17 0 * * *'],
  'screening-assurance.yml':  ['17 */6 * * *'],
  'fatf-watchdog.yml':        ['7 6 * * *'],
  'onboarding-screen.yml':    ['11 */6 * * *'],
  'advisor-eval.yml':         ['9 8 * * 1'],
  'advisor-bias-eval.yml':    ['9 9 1 */3 *'],
  'quarterly-review.yml':     ['9 6 1 1,4,7,10 *'],
  'pep-worldwide.yml':        ['17 2 * * 0'],
};
check('every monitored control has a pinned cron', CONTROLS.every(c => EXPECTED_CRONS[c.id]));
for (const c of CONTROLS) {
  const body = readFileSync(join(wfDir, c.id), 'utf8');
  const crons = [...body.matchAll(/^\s*-\s*cron:\s*['"]([^'"]+)['"]/gm)].map(m => m[1]);
  check(`control ${c.id} runs on its pinned cadence (${crons.join(' | ') || 'none'})`,
    JSON.stringify(crons) === JSON.stringify(EXPECTED_CRONS[c.id]));
}

const freshnessWf = readFileSync(join(wfDir, 'freshness-check.yml'), 'utf8');
const ciWorkflow = readFileSync(join(wfDir, 'ci.yml'), 'utf8');
check('freshness status is never falsely green from a push-only unit-test run',
  !/^  push:/m.test(freshnessWf)
  && /^  schedule:/m.test(freshnessWf)
  && /^  workflow_dispatch:/m.test(freshnessWf)
  && !/name: Validate freshness-check code on push/.test(freshnessWf)
  && !/github\.event_name != 'push'/.test(freshnessWf));
check('freshness unit tests still run in required CI independently of operational status',
  ciWorkflow.includes('node test/freshness-check.test.mjs')
  && /name: Verify mandatory controls ran inside their cadence window/.test(freshnessWf));

/* Early warning: the December 2026 lapse, replayed on its real dates. */
check('EOCN warning uses the same limit as the screening gate',
  new RegExp('"EOCN_REVIEW_MAX_AGE_DAYS", "' + EOCN_REVIEW_MAX_AGE_DAYS + '"').test(readFileSync(join(wfDir, '..', '..', 'screen.py'), 'utf8')));
check('EOCN review: silent while more than 3 days remain', eocnReviewWarning('2026-11-30', '2026-12-03') === null);
check('EOCN review: warns 3 days ahead and names the last good day',
  /valid through 2026-12-07/.test(eocnReviewWarning('2026-11-30', '2026-12-04')));
check('EOCN review: the last allowed day is still "due", not overdue', /valid through/.test(eocnReviewWarning('2026-11-30', '2026-12-07')));
check('EOCN review: overdue from day 8, as in the incident', /overdue \(8 days old/.test(eocnReviewWarning('2026-11-30', '2026-12-08')));
check('EOCN review: a missing or unreadable date warns, never passes silently',
  [undefined, '', 'soon'].every(d => /no readable review date/.test(eocnReviewWarning(d, '2026-12-08'))));
{
  const wf = n => '.github/workflows/' + n;
  const runs = [{ path: wf('a.yml'), name: 'A', conclusion: 'startup_failure' }, { path: wf('a.yml'), conclusion: 'success' },
    { path: wf('b.yml'), conclusion: 'success' }, { path: wf('b.yml'), conclusion: 'startup_failure' }, undefined,
    { path: wf('deleted.yml'), name: 'x\ninjected=1', conclusion: 'startup_failure' }];
  const out = startupFailureWarnings(runs, ['a.yml', 'b.yml', 'c.yml']);
  check('startup refusal: reported only while it is the newest run, and only for a workflow file in this repository',
    out.length === 1 && out[0].startsWith('a.yml did not start') && startupFailureWarnings(undefined, undefined).length === 0);
}
check('early warning can write issues only from its own job, and never edits the review date',
  /early-warning:[\s\S]*issues: write/.test(freshnessWf) && !/issues: write/.test(freshnessWf.split('early-warning:')[0])
  && !/contents: write/.test(freshnessWf));

const assuranceWf = readFileSync(join(wfDir, 'screening-assurance.yml'), 'utf8');
const pepWf = readFileSync(join(wfDir, 'pep-worldwide.yml'), 'utf8');
const pepShardWf = readFileSync(join(wfDir, 'pep-shard-harvest.yml'), 'utf8');
const sanctionsScreenWf = readFileSync(join(wfDir, 'sanctions-screen.yml'), 'utf8');
const sanctionsWatchWf = readFileSync(join(wfDir, 'sanctions-watch.yml'), 'utf8');

check('screening assurance avoids the dangerous workflow_run trigger',
  !/workflow_run:/.test(assuranceWf));
check('complete PEP harvest rebuilds runtime evidence through Sanctions Screen',
  /Refresh screening runtime evidence after complete PEP harvest/.test(pepWf)
  && /steps\.harvest\.outputs\.resume != '1'/.test(pepWf)
  && /sanctions-screen\.yml\/dispatches/.test(pepWf)
  && !/screening-assurance\.yml\/dispatches/.test(pepWf));
check('Sanctions Watch runtime changes self-validate with a real protected-main execution',
  /push:\s*\n\s*branches:\s*\[main\]/.test(sanctionsWatchWf)
  && /paths:\s*\n\s*- ['"]\.github\/workflows\/sanctions-watch\.yml['"]\s*\n\s*- ['"]scripts\/sanctions-watch\.mjs['"]/.test(sanctionsWatchWf));
check('Sanctions Screen writes runtime assurance before persisting state',
  /screening-assurance\.mjs --write/.test(sanctionsScreenWf)
  && /Persist screening \+ case state/.test(sanctionsScreenWf));
check('Sanctions Screen verifies freshly persisted assurance through the checker workflow',
  /screening-assurance\.yml\/dispatches/.test(sanctionsScreenWf));
check('ordinary PEP harvest refreshes the published artifact after reviewed harvester changes on main',
  /push:\s*\n\s*branches:\s*\[main\]/.test(pepWf)
  && /paths:\s*\n\s*- ['"]\.github\/workflows\/pep-worldwide\.yml['"]\s*\n\s*- ['"]scripts\/pep-worldwide\.mjs['"]/.test(pepWf));
check('PEP shard accelerator auto-runs only for reviewed harvester implementation/workflow changes on main',
  /push:\s*\n\s*branches:\s*\[main\]/.test(pepShardWf)
  && /paths:\s*\n\s*- ['"]\.github\/workflows\/pep-shard-harvest\.yml['"]\s*\n\s*- ['"]scripts\/pep-worldwide\.mjs['"]/.test(pepShardWf));

const pepWatchdogWf = readFileSync(join(wfDir, 'pep-chain-watchdog.yml'), 'utf8');
check('PEP watchdog observes ordinary and sharded harvests without checking out repository code',
  /PEP Worldwide Harvest/.test(pepWatchdogWf)
  && /PEP Shard Harvest/.test(pepWatchdogWf)
  && !/actions\/checkout/.test(pepWatchdogWf));
check('ordinary PEP failures alone use the bounded resume recovery job',
  /github\.event\.workflow_run\.name == 'PEP Worldwide Harvest'\s*&&\s*github\.event\.workflow_run\.conclusion == 'failure'/.test(pepWatchdogWf));
check('successful sharded PEP completion dispatches Sanctions Screen to rebuild assurance',
  /refresh-after-sharded-completion:/.test(pepWatchdogWf)
  && /github\.event\.workflow_run\.name == 'PEP Shard Harvest'\s*&&\s*github\.event\.workflow_run\.conclusion == 'success'/.test(pepWatchdogWf)
  && /sanctions-screen\.yml\/dispatches/.test(pepWatchdogWf));
check('sharded refresh dispatches only when the merge job actually published (no-op runs do not re-screen)',
  /SHARD_RUN_ID:\s*\$\{\{\s*github\.event\.workflow_run\.id\s*\}\}/.test(pepWatchdogWf)
  && /x\.name === "merge" && x\.conclusion === "success"/.test(pepWatchdogWf));

/* A missing screening receipt must not hide an INDEPENDENT, read-only
   Netlify parity check. Before the 26 Oct repair, evidence-aware recovery
   blocked Site Currency until full screening source-quality assurance was
   green, even while the live site was known to drift from main. */
{
  const recovery = readFileSync('scripts/evidence-aware-recovery.mjs', 'utf8');
  const router = readFileSync('scripts/workflow-recovery.mjs', 'utf8');
  const siteWorkflow = readFileSync('.github/workflows/site-currency.yml', 'utf8');
  check('site parity recovery no longer requires an independent screening pass first',
    !recovery.includes("if (control.id === 'site-currency.yml')") &&
    !recovery.includes('production parity deferred until independent screening recovery'));
  check('site parity is not invalidated by an unrelated screening state ref change',
    recovery.includes('if (control.id === PRODUCER)') &&
    !recovery.includes("[PRODUCER, 'site-currency.yml'].includes(control.id)"));
  check('site parity retains the preflight wait for an ACTIVE current-main deploy',
    recovery.includes('activePrerequisite(control, activeRuns, { branch: \'main\', currentSha })') &&
    router.includes("control?.id !== 'site-currency.yml'") &&
    router.includes(".github/workflows/netlify-production-deploy.yml"));
  check('site parity remains an independent READ-ONLY byte-exact verifier',
    siteWorkflow.includes('node scripts/site-currency.mjs') &&
    siteWorkflow.includes('EXPECTED_DEPLOY_SHA: ${{ github.sha }}') &&
    siteWorkflow.includes('workflow_dispatch:') &&
    !/curl\s+-X\s+POST|npm\s+publish|netlify\s+deploy/m.test(siteWorkflow));
  check('screening assurance still controls the overall recovery status and cannot be bypassed',
    recovery.includes("if (outcome !== 'verified' && outcome !== 'recovering') process.exitCode = 1;") &&
    recovery.includes("if (evidence?.state === 'degraded' && producerPending === true) return 'recovering';") &&
    recovery.includes("return !current.some(r => r.status === 'completed' && time(r) >= midnight(nowMs));") &&
    recovery.includes("screeningDecision(runs, evidence,") &&
    recovery.includes("throw new Error('screening evidence changed; re-evaluation required')"));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed\n');
if (failed) process.exitCode = 1;
