/* Freshness Check — silent-failure alarm for the mandatory scheduled controls.

   A scheduled compliance control that silently stops running is a regulatory
   breach, not just a red check. GitHub does not tell you when a *scheduled*
   workflow simply never fires (a bad cron, a disabled workflow, a runner
   outage) — there is no failure, just nothing. This guard closes that gap: it
   asks the GitHub Actions API when each mandatory control last SUCCEEDED and
   fails loudly (red + the normal Actions email, plus an Asana alert from the
   workflow) if any control has no success inside its cadence window:

     daily     — a successful run dated today (UTC)
     weekly    — a successful run within the last 8 days
     quarterly — a successful run within the last 96 days

   The windows carry one scheduling-slack day (weekly) / four days (quarterly,
   the 1 Jul → 1 Oct gap is 92 days) so an on-schedule control never alarms.

   Why not read `checkedAt` from data/sanctions-state.json? Because the watcher
   only COMMITS that file on a list change, so on a normal no-change day the
   committed `checkedAt` is legitimately stale — it cannot distinguish "nothing
   changed" from "the watcher never ran". Run success is the honest signal.

   The decision logic (staleControls) is pure and offline-tested; only the
   runner block touches the network. Usage: node scripts/freshness-check.mjs */
import { pathToFileURL } from 'node:url';
import { advisorSwitchedOff } from './advisor-switch.mjs';

/* The mandatory scheduled controls to verify. id = workflow file name (the API
   accepts the file name as the workflow identifier); name = human label;
   cadence is documentation, maxAgeDays is the enforced window (0 = a success
   dated today). Every *scheduled* workflow in .github/workflows must appear
   either here or in the justified EXEMPT list below;
   test/freshness-check.test.mjs fails otherwise, so a new scheduled control
   cannot silently sit outside the alarm the way the weekly/quarterly evals
   once did. */
export const CONTROLS = [
  { id: 'sanctions-watch.yml',      name: 'Sanctions Watch',                                       cadence: 'daily',     maxAgeDays: 0, allowPush: true },
  { id: 'weekly-adverse-media.yml', name: 'Daily Screening (Sanctions + Adverse Media + PEP)',     cadence: 'daily',     maxAgeDays: 0 },
  { id: 'regulatory-watch.yml',     name: 'Regulatory Watch',                                      cadence: 'daily',     maxAgeDays: 0 },
  { id: 'sanctions-screen.yml',     name: 'Sanctions Screen (case engine)',                        cadence: 'daily',     maxAgeDays: 0 },
  { id: 'screening-assurance.yml', name: 'Worldwide Screening Runtime Assurance',                   cadence: 'daily',     maxAgeDays: 0 },
  { id: 'fatf-watchdog.yml',        name: 'FATF Watchdog (country lists)',                         cadence: 'daily',     maxAgeDays: 0 },
  { id: 'onboarding-screen.yml',    name: 'Onboarding Screen (6-hourly)',                          cadence: 'daily',     maxAgeDays: 0 },
  { id: 'advisor-eval.yml',         name: 'Advisor Guardrail Eval (weekly)',                       cadence: 'weekly',    maxAgeDays: 8 },
  { id: 'pep-worldwide.yml',        name: 'PEP Worldwide Harvest (weekly)',                        cadence: 'weekly',    maxAgeDays: 8 },
  { id: 'advisor-bias-eval.yml',    name: 'Advisor Bias Eval (quarterly)',                         cadence: 'quarterly', maxAgeDays: 96 },
  { id: 'quarterly-review.yml',     name: 'Quarterly Screening Review',                            cadence: 'quarterly', maxAgeDays: 96 },
];

/* Scheduled workflows deliberately NOT freshness-monitored, with the reason.
   Lives beside CONTROLS so the classification of every scheduled workflow
   reads in one place; test/freshness-check.test.mjs fails whenever a
   scheduled workflow appears in neither set. */
export const EXEMPT = {
  'a11y.yml': 'accessibility scan; quality gate, not an ingestion/eval duty',
  'anomaly-watch.yml': 'meta-monitor over run metrics; opens its own issues on anomaly',
  'attestation-verify.yml': 'supply-chain posture verification of the published image; red badge is the alarm, no ingestion duty',
  'codeql.yml': 'security scanner; also gates every push/PR',
  'compliance-calendar.yml': 'dated reminder feed from data/compliance-calendar.json; occurrences are title-deduped, due-dated Asana tasks filed inside a ≥14-day lead window with a 7-day grace tail — a missed weekly run delays a reminder inside its window and the overdue task surfaces in Asana; no ingestion duty',
  'container-scan.yml': 'security scan of the published image (post-publication CVE watch); red badge is the alarm',
  'control-retry.yml': 'self-healing dispatcher over the daily controls above; the controls themselves are what this alarm monitors, and a dead dispatcher just means a missing control stays missing — which this alarm then catches',
  'dependabot-autorebase.yml': 'repo-hygiene sweep that asks Dependabot to rebase auto-merge-armed PRs stranded behind main; a missed firing only delays a bump until the next sweep or push-to-main, and a stalled bump stays owner-visible on the open-PR list — no ingestion/eval duty',
  'eocn-reconcile.yml': 'prepares the weekly EOCN review branch + files the sign-off task; the review duty itself is enforced by the daily screening review-age gate (exit 3 past 7 days), which is what this alarm monitors',
  'dast-zap.yml': 'security scan of the deployed site',
  'delivery-watchdog.yml': 'daily-report delivery probe (Asana task filed vs expected); self-alerting to Asana on a missing report, red badge is the alarm',
  'freshness-check.yml': 'this alarm itself',
  'github-api-rate-dashboard.yml': 'read-only GitHub API quota observability; no regulatory screening, data ingestion or model evaluation duty, and its own scheduled run reports UNKNOWN on unavailable quota evidence',
  'function-health.yml': 'site operations probe; self-alerting',
  'governance-report.yml': 'reports ON control state; the controls it reads are monitored individually',
  'link-check.yml': 'documentation hygiene',
  'netlify-production-deploy.yml': 'CD trigger for the Netlify build hook (daily-cron fallback added 2026-09-27, PR #609, for the Git-integration break since 27 Jun); no ingestion/eval duty of its own, and its failure symptom (production drifting from main) is already caught by site-currency.yml, which self-alerts to Asana on that drift',
  'osv-scanner.yml': 'security scan',
  'sanctions-runtime-assurance.yml': 'fast evidence refresh for the sanctions domain; sanctions-screen.yml remains the mandatory daily case-engine control and screening-assurance.yml remains the mandatory all-domain runtime control',
  'scorecard.yml': 'security posture scan',
  'source-sbom.yml': 'read-only weekly source dependency inventory and upload; not a mandatory AML ingestion or evaluation control. Failed generation/upload is directly red on its own workflow, and CI runs the same scan on relevant source changes',
  'screening-morning-dispatch.yml': 'timing dispatcher: starts sanctions-screen.yml and weekly-adverse-media.yml at 00:05 UTC so results reach Asana before 08:00 UAE; both screens are monitored controls above and Delivery Watchdog verifies the report, so a missed dispatch surfaces as a late or missing control, never as green; its deadline-guard job re-dispatches a failed screen before 08:00 UAE and self-alerts to Asana when delivery is not evidenced by then',
  'site-currency.yml': 'production-deploy currency probe (live APP_VERSION vs main); self-alerting to Asana on drift, red badge is the alarm',
  'site-health.yml': 'site operations probe; self-alerting',
  'stale-branch-audit.yml': 'repository housekeeping (flags branches fully absorbed into main for review); no ingestion/eval duty, never auto-deletes',
  'stale.yml': 'repository housekeeping',
  'weekly-summary.yml': 'MLRO digest; absence is recipient-noticed each Monday, no ingestion duty',
};

/* While the Advisor is switched off its two checks test nothing, so they can
   be neither fresh nor stale. They leave the count and are named instead. */
export const ADVISOR_CHECKS = ['advisor-eval.yml', 'advisor-bias-eval.yml'];
export function activeControls(advisorOff, controls = CONTROLS) {
  return advisorOff ? controls.filter(c => !ADVISOR_CHECKS.includes(c.id)) : controls;
}
export function switchedOffNote(advisorOff) {
  return advisorOff ? '\n\nAdvisor is switched off on purpose, so its ' + ADVISOR_CHECKS.length +
    ' checks (' + CONTROLS.filter(c => ADVISOR_CHECKS.includes(c.id)).map(c => c.name).join(', ') +
    ') tested nothing and are not counted above.' : '';
}

/* UTC calendar date (YYYY-MM-DD) of an ISO timestamp. */
export function utcDay(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/* Whole days from `fromDay` to `toDay` (YYYY-MM-DD each). null/garbage → null. */
export function daysBetween(fromDay, toDay) {
  if (!fromDay || !toDay) return null;
  const a = Date.parse(fromDay + 'T00:00:00Z');
  const b = Date.parse(toDay + 'T00:00:00Z');
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

/* Pure decision: is a control with this last-success day outside its window? */
export function isStale(lastSuccessDay, today, maxAgeDays) {
  const age = daysBetween(lastSuccessDay, today);
  if (age === null) return true;            // never succeeded (or unparseable)
  return age > (maxAgeDays || 0);
}

/* A workflow run that has not reached a conclusion yet. */
const ACTIVE_STATUSES = ['queued', 'in_progress', 'requested', 'waiting', 'pending'];

/* Pure decision: what has a workflow done TODAY, given its recent runs as the
   Actions API returns them? Lives here, beside the other pure decisions, rather
   than inside the fetch that feeds it — this file's contract is that the
   decision logic is offline-tested and only the runner block touches the
   network, and the two signals below decide whether a mandatory control is
   allowed to stay silent. They are regression-tested against real recorded
   API payloads from the 2026-08-11 incident.
     pending — a run is still executing, so today is an open question.
     failed  — a run has already FINISHED unsuccessfully, so it is not.
   `cancelled` and `timed_out` count as failures: neither produced a screening.
   `skipped` does not — a no-op make-up firing is not a failure. */
export function summariseTodayRuns(runs, today) {
  const todays = (runs || []).filter(r => utcDay(r.run_started_at || r.created_at) === today);
  return {
    pending: todays.some(r => ACTIVE_STATUSES.includes(r.status)),
    failed: todays.some(r => r.status === 'completed'
                             && r.conclusion && r.conclusion !== 'success' && r.conclusion !== 'skipped'),
  };
}

/* Pure decision: given each control's last successful-run day, return the
   controls whose latest success falls outside the control's cadence window
   (never ran, ran but failed, or last succeeded too long ago). A control with
   a run that STARTED today but is still in progress is NOT stale — the alarm
   is for a control that did not FIRE inside its window (bad cron / disabled /
   runner outage), not one that is mid-run (the daily full-coverage screen
   legitimately takes ~45 min). A control whose API query FAILED (queryError
   set) is excluded here: a failed query is not evidence the control missed its
   window - unknownControls() reports those honestly.

   THE MID-RUN PASS IS NOT UNCONDITIONAL. It applies only while today is still
   an open question. Once a run has already FINISHED unsuccessfully today,
   "something is running" stops being evidence of health: the control has
   demonstrably failed, and the thing in flight is a retry that may fail too.
   Suppressing on that read green through a day of failures — the exact
   silent-clear this estate forbids — and the window is wide, because the daily
   screen fires three times a day at ~64 min each, so 09:09 and 12:09 can BOTH
   land while a retry is mid-sweep. A day that heals reports green at the next
   firing; a day that does not is now loud the whole way through.
   statuses: [{ id, name, cadence, maxAgeDays, lastSuccessDay, pendingToday?,
   failedToday?, queryError? }]. */
export function staleControls(statuses, today) {
  return statuses
    .filter(s => !s.queryError && isStale(s.lastSuccessDay, today, s.maxAgeDays)
                 && !(s.pendingToday && !s.failedToday))
    .map(s => ({ id: s.id, name: s.name, cadence: s.cadence || 'daily',
                 maxAgeDays: s.maxAgeDays || 0, lastSuccessDay: s.lastSuccessDay || null,
                 pendingToday: !!s.pendingToday, failedToday: !!s.failedToday }));
}

/* Controls whose status could NOT be verified because the last-success API
   query failed. Kept apart from staleControls: reporting a failed query as
   "never ran / STALE" (the old behavior, since a caught error left
   lastSuccessDay null) put a false claim in a compliance report. Unknown
   still fails the check - fail-closed - but under an honest label. */
export function unknownControls(statuses) {
  return (statuses || [])
    .filter(s => s.queryError)
    .map(s => ({ id: s.id, name: s.name, cadence: s.cadence || 'daily',
                 error: String(s.queryError) }));
}

export function buildReport(stale, today, total, unknown = []) {
  const lines = [`# Freshness Check — ${today}`, ''];
  if (!stale.length && !unknown.length) {
    lines.push(`All ${total} mandatory scheduled controls have a successful run inside their cadence window. ✅`);
  }
  if (stale.length) {
    lines.push(`**${stale.length} of ${total} mandatory scheduled control(s) have NO successful run inside their cadence window.**`, '');
    lines.push('| Control | Cadence | Window | Last successful run | Today |', '| --- | --- | --- | --- | --- |');
    for (const s of stale) {
      const window = (s.maxAgeDays || 0) === 0 ? 'today' : `${s.maxAgeDays} days`;
      // Naming what happened TODAY separates the three ways a control reaches
      // this table — never fired, fired and failed, or failed and is retrying
      // right now. They need different responses, and the old table could not
      // tell them apart.
      const todayCell = s.failedToday
        ? (s.pendingToday ? 'FAILED — retry in flight' : 'FAILED')
        : (s.pendingToday ? 'in flight' : 'no run');
      lines.push(`| ${s.name} | ${s.cadence} | ${window} | ${s.lastSuccessDay || 'never'} | ${todayCell} |`);
    }
    lines.push('', 'A mandatory control outside its cadence window is a potential regulatory breach (e.g. UNSC / EOCN ingestion must run daily without delay; the Advisor evals evidence the AI assurance cadence). Investigate the schedule, the workflow status, and the runner before relying on the affected control.');
  }
  if (unknown.length) {
    lines.push('', `**${unknown.length} of ${total} control(s) could not be verified: the GitHub API query failed. Status UNKNOWN - a failed query is not evidence the control ran, and not evidence it missed its window.**`, '');
    lines.push('| Control | Cadence | Query error |', '| --- | --- | --- |');
    for (const u of unknown) {
      lines.push(`| ${u.name} | ${u.cadence} | ${u.error} |`);
    }
    lines.push('', 'Re-run this check once the API is reachable; until then treat the affected controls as unverified, not as fresh.');
  }
  return lines.join('\n');
}

/* ── Early warning ──────────────────────────────────────────────────────────
   Two causes kept this alarm red for weeks in December 2026 without the alarm
   naming either. (1) Daily Screening exits non-zero once the EOCN list review
   is older than screen.py's EOCN_REVIEW_MAX_AGE_DAYS: the review of 30 Nov
   lapsed and the screen could not pass from 8 to 21 Dec. (2) GitHub blocked a
   trigger platform-wide, and a run refused at STARTUP has no jobs, so it never
   shows among a pull request's checks. Both are announced here, the first
   before it bites. This warns only: it never records a review. */
export const EOCN_REVIEW_MAX_AGE_DAYS = 7;   // pinned to screen.py by the unit tests
export const EOCN_WARN_DAYS = 3;

export function eocnReviewWarning(lastReviewed, today, { maxAge = EOCN_REVIEW_MAX_AGE_DAYS, warnDays = EOCN_WARN_DAYS } = {}) {
  const day = /^\d{4}-\d{2}-\d{2}/.test(String(lastReviewed || '')) ? utcDay(lastReviewed) : null;
  const age = daysBetween(day, today);
  if (age === null) return 'The EOCN list has no readable review date, so Daily Screening cannot pass. Review data/eocn-local-terrorist-list.json against the official EOCN publication and set lastReviewed.';
  if (age > maxAge) return `The EOCN list review of ${day} is overdue (${age} days old, limit ${maxAge}). Daily Screening and Freshness Check stay red until the MLRO reviews the list and lastReviewed is updated.`;
  if (maxAge - age > warnDays) return null;
  const lastOkDay = new Date(Date.parse(day + 'T00:00:00Z') + maxAge * 86400000).toISOString().slice(0, 10);
  return `The EOCN list review of ${day} is valid through ${lastOkDay}. Without a new MLRO review by then, Daily Screening and Freshness Check turn red the next day.`;
}

/* Workflow files of this repository whose NEWEST run was refused at startup.
   `runs` newest first. Only names from `files` (the local checkout) are ever
   returned, so text received from the API cannot reach the issue. */
export function startupFailureWarnings(runs, files) {
  const newest = new Map();
  for (const r of runs || []) if (r && r.path && !newest.has(r.path)) newest.set(r.path, r.conclusion);
  return (files || []).filter(f => newest.get('.github/workflows/' + f) === 'startup_failure')
    .map(f => `${f} did not start: GitHub refused its latest run. Usual causes: a blocked trigger, an invalid workflow file or a disallowed action.`);
}

/* ── Network (runner only; not imported by tests) ── */
export function latestSuccessDay(runs) {
  const successes = (runs || [])
    .filter(r => r && r.status === 'completed' && r.conclusion === 'success')
    .map(r => utcDay(r.run_started_at || r.created_at))
    .filter(Boolean)
    .sort()
    .reverse();
  return successes[0] || null;
}

async function recentRuns(repo, token, workflowId) {
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${workflowId}/runs?branch=main&per_page=50`;
  const res = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'hawkeye-freshness-check',
    },
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${workflowId}`);
  const data = await res.json();
  return data.workflow_runs || [];
}

/* --early-warning: print the warnings and hand them to the issue step. */
async function earlyWarning() {
  const { readFileSync, readdirSync, appendFileSync } = await import('node:fs');
  const repo = process.env.GITHUB_REPOSITORY, token = process.env.GITHUB_TOKEN;
  const now = new Date();
  const list = JSON.parse(readFileSync('data/eocn-local-terrorist-list.json', 'utf8'));
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'hawkeye-freshness-check' };
  const get = async path => {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/${path}`, { headers });
    if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path}`);
    return res.json();
  };
  const since = new Date(now - 7 * 86400000).toISOString().slice(0, 10);
  const refused = (await get(`runs?status=startup_failure&created=%3E%3D${since}&per_page=100`)).workflow_runs || [];
  // Only the newest run of each affected workflow says whether it is STILL refused.
  const newest = await Promise.all([...new Set(refused.map(r => r.workflow_id))]
    .map(async id => ((await get(`workflows/${id}/runs?per_page=1`)).workflow_runs || [])[0]));
  const warnings = [eocnReviewWarning(list.lastReviewed, now.toISOString().slice(0, 10)), ...startupFailureWarnings(newest, readdirSync('.github/workflows'))].filter(Boolean);
  for (const w of warnings) console.log('::warning::' + w);
  if (!warnings.length) console.log('early warning: nothing due and no workflow refused at startup');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'warnings=' + JSON.stringify(warnings) + '\n');
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!repo || !token) {
    console.error('freshness-check: GITHUB_REPOSITORY and GITHUB_TOKEN are required');
    process.exitCode = 1;
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  // The controls are independent: query them concurrently (at most 2 calls
  // each) instead of up to 18 sequential round-trips.
  const advisorOff = advisorSwitchedOff();
  const controls = activeControls(advisorOff);
  const statuses = await Promise.all(controls.map(async c => {
    let day = null, pending = false, failed = false, queryError = null;
    try {
      const runs = await recentRuns(repo, token, c.id);
      day = latestSuccessDay(runs);
      ({ pending, failed } = summariseTodayRuns(runs, today));
    } catch (e) {
      queryError = e.message;
      console.error(`  warn: could not query ${c.id}: ${e.message}`);
    }
    return { ...c, lastSuccessDay: day, pendingToday: pending, failedToday: failed, queryError };
  }));
  const stale = staleControls(statuses, today);
  const unknown = unknownControls(statuses);
  const report = buildReport(stale, today, controls.length, unknown) + switchedOffNote(advisorOff);
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try { (await import('node:fs')).appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n'); } catch { /* best effort */ }
  }
  // Fail-closed on both: a verified-stale control AND an unverifiable one
  // (the run can't attest freshness it never observed).
  if (stale.length || unknown.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  if (process.argv.includes('--early-warning')) await earlyWarning();
  else await main();
}
