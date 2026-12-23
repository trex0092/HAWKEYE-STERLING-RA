import { decideUniqueDispatch, dispatchOnce } from '../scripts/github-workflow-dispatch-guard.mjs';
/* Workflow-hardening ratchet — the 2026-08-05 full-estate audit found every
   deviation documented in-file; this guard FREEZES that state so a future
   workflow (or edit) cannot regress it silently. Line-based checks (no YAML
   dep — zero-dependency doctrine) over every .github/workflows/*.yml:

     1. every `uses:` is pinned to a full 40-hex commit SHA
     2. `egress-policy: audit` requires a same-line justification comment or a
        "Stays audit" rationale in the file (the estate's own convention)
     3. every job carries `timeout-minutes`
     4. every job runs step-security/harden-runner — or appears in the
        DOCUMENTED_EXCEPTIONS table below with the in-file rationale
     5. a top-level `permissions:` block exists and `write-all` appears nowhere
     6. every actions/checkout sets `persist-credentials: false` — or the
        file::job is listed in DOCUMENTED_EXCEPTIONS
     7. every workflow enforcing a core-list floor can reach that list's host
     8. no egress block pins a hosted-compute shard, and every job that can
        outlive the runner-reclaim timer can answer the hosted-compute watchdog

   Adding an exception here is a reviewed act: quote the workflow's own
   comment as the reason, the same way the screening benchmark allowlists a
   residual. An empty reason fails the guard.
   Usage: node test/workflow-hardening.test.mjs */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.error('  FAIL ' + name); }
}

/* file::job → reason (quoted from the workflow itself). Kept deliberately
   TINY: the estate's convention is to document exceptions in the workflow,
   and this table only mirrors ones the checks below cannot read in place. */
const DOCUMENTED_EXCEPTIONS = new Map([
]);

const dir = '.github/workflows';
const files = readdirSync(dir).filter(f => f.endsWith('.yml') || f.endsWith('.yaml')).sort();
check('the estate is present (50+ workflows)', files.length >= 50);

const SHA_PIN = /@[0-9a-f]{40}(\s|#|$)/;

for (const f of files) {
  const text = readFileSync(join(dir, f), 'utf8');
  const lines = text.split('\n');

  /* 1. SHA pinning — every uses: line (comments stripped) */
  const unpinned = [];
  for (const raw of lines) {
    const line = raw.split('#')[0];
    const m = line.match(/^\s*(?:-\s+)?uses:\s*(\S+)/);
    if (m && !SHA_PIN.test(m[1] + ' ') && !m[1].startsWith('./')) unpinned.push(m[1]);
  }
  check(`${f}: every action is SHA-pinned`, unpinned.length === 0 || `unpinned: ${unpinned}` === '');

  /* 5. permissions posture */
  check(`${f}: top-level permissions block exists`, /^permissions:/m.test(text));
  check(`${f}: no write-all anywhere`, !/write-all/.test(text));

  /* Job blocks: keys at 2-space indent under jobs: */
  const jobsIdx = lines.findIndex(l => /^jobs:\s*$/.test(l));
  const jobs = [];
  if (jobsIdx >= 0) {
    for (let i = jobsIdx + 1; i < lines.length; i++) {
      const m = lines[i].match(/^  ([A-Za-z0-9_-]+):\s*(#.*)?$/);
      if (m) jobs.push({ name: m[1], start: i });
      else if (/^[A-Za-z]/.test(lines[i])) break;
    }
  }
  for (let j = 0; j < jobs.length; j++) {
    const body = lines.slice(jobs[j].start, j + 1 < jobs.length ? jobs[j + 1].start : lines.length).join('\n');
    const id = `${f}::${jobs[j].name}`;
    const exception = DOCUMENTED_EXCEPTIONS.get(id);

    /* 3. timeout on every job */
    check(`${id}: timeout-minutes set`, /timeout-minutes:/.test(body) || Boolean(exception));

    /* 4. harden-runner on every job */
    check(`${id}: harden-runner present`,
      /step-security\/harden-runner@/.test(body) || Boolean(exception));

    /* 6. checkout keeps credentials off disk */
    if (/uses:\s*actions\/checkout@/.test(body)) {
      check(`${id}: checkout persist-credentials: false`,
        /persist-credentials:\s*false/.test(body) || Boolean(exception));
    }
  }

  /* 2. egress audit demands a written rationale */
  for (let i = 0; i < lines.length; i++) {
    if (/egress-policy:\s*audit/.test(lines[i])) {
      const sameLine = /egress-policy:\s*audit\s*#\s*\S/.test(lines[i]);
      const staysAudit = /Stays audit/i.test(text);
      check(`${f}: 'egress-policy: audit' carries its rationale (line ${i + 1})`,
        sameLine || staysAudit);
    }
  }
}

/* A historical gitleaks alert may involve documented, publicly shareable
 * Asana object IDs rather than authentication tokens. Only those two exact
 * historical IDs and one clearly instructional key placeholder are exempted.
 * A whole-file exemption would allow later REAL secrets to go undetected. */
{
  const gitleaks = readFileSync('.gitleaks.toml', 'utf8');
  const exactIds = ['1218785568483509', '1218452114962158'];
  check('historical Asana IDs are exempted by exact value only, not by source file',
    exactIds.every(id => gitleaks.includes("'''" + id + "'''")) &&
    !gitleaks.includes("'''screen\\.py'''") &&
    !gitleaks.includes("'''\\.github/workflows/"));
  check('instructional Composio placeholder has narrow, non-secret wording exemption',
    gitleaks.includes("'''<?project API key>?'''") &&
    !gitleaks.includes("'''COMPOSIO_API_KEY'''") &&
    !gitleaks.includes("'''docs/composio-integration"));
}

/* The exceptions table itself must stay honest: no empty reasons. */
for (const [id, reason] of DOCUMENTED_EXCEPTIONS) {
  check(`exception ${id} carries a quoted reason`, typeof reason === 'string' && reason.trim().length > 10);
}

/* ── 7. A core designation list may never be blocked by our own egress policy ──
   Australia DFAT and Switzerland SECO were added as CORE-FLOORED lists on
   2026-07-29; daily-sanctions-screen.yml's allowed-endpoints was not extended,
   so harden-runner blocked their host on every run. Both lists loaded 0 names,
   sat below their 500 floors, and the coverage-floor gate turned the job red
   after delivering a DEGRADED screen — daily, for weeks. The screen was honest
   about it (that part worked); nothing connected "this list has a floor" to
   "this runner is allowed to reach it".

   So derive it rather than list it: read the floored list names from the
   screening runner, read the engine's own download(URL, "Label") calls to learn
   each one's host, and require every workflow that ENFORCES those floors (it
   sets FLOOR_GATE) to allow those hosts. A new core list with a new host is
   covered the day it is added, without anyone remembering this rule. */
{
  const runner = readFileSync('scripts/daily-screen-run.py', 'utf8');
  const engine = readFileSync('screen.py', 'utf8');

  const floorBlock = /_floors\s*=\s*\{([\s\S]*?)\}/.exec(runner);
  check('core-list floors are readable from the screening runner', Boolean(floorBlock));
  const floored = new Set([...(floorBlock ? floorBlock[1] : '').matchAll(/"([^"]+)"\s*:/g)].map(m => m[1]));
  check(`parsed the core-floored list names (${floored.size})`, floored.size >= 5);

  /* download("https://host/path", "List Name") — the second argument is the
     same label the floor table keys on. A list with no download call is a
     locally maintained file (UAE EOCN) and needs no egress. */
  const hostFor = new Map();
  for (const m of engine.matchAll(/download\(\s*"https:\/\/([^/"]+)[^"]*"\s*,\s*"([^"]+)"/g)) {
    if (floored.has(m[2])) hostFor.set(m[2], m[1]);
  }
  check(`resolved a source host for the floored lists that fetch one (${hostFor.size})`, hostFor.size >= 2);

  /* The folded block runs from the `allowed-endpoints: >` line until the first
     line indented no deeper than the key itself. Matching on a blank line
     instead would swallow the steps that follow. */
  const endpointBlock = (text) => {
    const ls = text.split('\n');
    const i = ls.findIndex(l => /^\s*allowed-endpoints:\s*>/.test(l));
    if (i < 0) return null;
    const indent = ls[i].match(/^\s*/)[0].length;
    const out = [];
    for (let j = i + 1; j < ls.length; j++) {
      if (ls[j].trim() === '') break;
      if (ls[j].match(/^\s*/)[0].length <= indent) break;
      out.push(ls[j]);
    }
    return out.join('\n');
  };

  for (const f of files) {
    const text = readFileSync(join(dir, f), 'utf8');
    if (!text.includes('FLOOR_GATE')) continue;          // does not enforce core floors
    const allowed = endpointBlock(text);
    if (allowed === null) continue;                       // audit mode — nothing to block
    for (const [list, host] of hostFor) {
      check(`${f}: enforces the ${list} floor, so its host ${host} must be reachable`,
        allowed.includes(host + ':443'));
    }
  }

  /* A floored list with no loader is a permanent red run AND a permanent gap.
     Australia DFAT and Switzerland SECO were added to _floors on 2026-07-29
     and nothing in this pipeline ever fetched or parsed them: the floor
     demanded 500 names, the loader could only ever supply 0, so every run
     reported an outage and screened without two lists that carry freeze
     duties. The gate was honest; nothing checked that the thing it gated on
     could exist. Every floored list must name a source file, and every source
     file under /tmp must be written by the workflow that enforces the floor. */
  const srcBlock = /_srcfile\s*=\s*\{([\s\S]*?)\}/.exec(runner);
  check('the source-file map is readable from the screening runner', Boolean(srcBlock));
  const srcFor = new Map(
    [...(srcBlock ? srcBlock[1] : '').matchAll(/"([^"]+)"\s*:\s*"([^"]+)"/g)].map(m => [m[1], m[2]]));
  for (const list of floored) {
    check(`floored list "${list}" names a source file (a floor with no loader is a permanent outage)`,
      srcFor.has(list));
  }
  for (const f of files) {
    const text = readFileSync(join(dir, f), 'utf8');
    if (!text.includes('FLOOR_GATE')) continue;
    for (const list of floored) {
      const path = srcFor.get(list);
      if (!path || !path.startsWith('/tmp/')) continue;   // in-repo file, nothing to download
      check(`${f}: enforces the ${list} floor, so it must produce ${path}`, text.includes(path));
    }
  }

  /* An allowed-endpoints block is a YAML FOLDED scalar: every line is joined
     into one whitespace-separated string and harden-runner reads each WORD as a
     domain. A `#` comment inside it is not a comment — the action registers
     every word of the prose as an endpoint, fails to resolve them, and REVERTS
     its own enforcement, silently turning the egress block off. Observed live
     on run 31364821216, where "Australia." and "SECO." appear in the parsed
     endpoint map and the agent logs "Reverted changes". Comments go ABOVE the
     key. Every entry must look like host:port and nothing else. */
  for (const f of files) {
    const text = readFileSync(join(dir, f), 'utf8');
    const allowed = endpointBlock(text);
    if (allowed === null) continue;
    const bad = allowed.split(/\s+/).filter(Boolean)
      .filter(tok => !/^(\*\.)?[a-z0-9][a-z0-9.-]*\.[a-z]{2,}:\d{2,5}$/i.test(tok));
    check(`${f}: every allowed-endpoints entry is a bare host:port — a comment in a folded block disables the egress guard${bad.length ? ' (offending: ' + bad.slice(0, 4).join(' ') + ')' : ''}`,
      bad.length === 0);
  }
}

/* ── 8. A long job must be able to answer the hosted-compute watchdog ──
   A GitHub-hosted runner heartbeats to
   hosted-compute-watchdog-prod-<shard>.githubapp.com. A runner that cannot
   answer is RECLAIMED on a fixed timer: the job dies mid-step with no
   conclusion, no post-step (not even `if: always()`) and no uploaded logs, so
   every post-mortem hits a 404 on the very logs that would explain it.

   The daily screening sweep lost this way repeatedly in Aug 2026 because its
   egress block pinned the shard LITERALLY — `...-prod-iad-01` — so the sweep
   survived only on the days GitHub happened to place it on iad-01. Three
   consecutive failures died 64m00s, 64m01s and 64m02s after job start: a fixed
   reclaim timer, not a workload ceiling. The same signature had already been
   diagnosed and fixed once on pep-worldwide; nothing stopped one job from
   keeping the broken form, and a mandatory AML control went red for days.

   Two invariants, because the shard suffix is GitHub's to rotate and never
   ours to pin:
     a. NO egress block anywhere may name a hosted-compute host literally.
     b. Any job that can run past the reclaim window must allow the wildcard.
   Short jobs are exempt from (b) — they finish long before the timer — but
   never from (a), which is a latent bug at any duration. */
{
  /* Per-job line scan, matching this suite's zero-dependency style: a job
     header is the two-space-indented key under `jobs:`; an allowed-endpoints
     folded block belongs to the job whose header last opened. */
  const jobsOf = (text) => {
    const out = [];
    let cur = null, blk = null, blkIndent = 0, inJobs = false;
    const closeBlock = () => { if (blk && cur) cur.allowed.push(blk.join(' ')); blk = null; };
    for (const l of text.split('\n')) {
      if (/^jobs:\s*$/.test(l)) { inJobs = true; continue; }
      if (inJobs && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l)) {
        closeBlock();
        cur = { name: l.trim().slice(0, -1), timeout: null, allowed: [] };
        out.push(cur);
        continue;
      }
      if (blk !== null) {
        if (l.trim() === '' || l.match(/^\s*/)[0].length <= blkIndent) closeBlock();
        else { blk.push(l.trim()); continue; }
      }
      const t = l.match(/^\s*timeout-minutes:\s*(\d+)/);
      if (t && cur) cur.timeout = Number(t[1]);
      if (/^\s*allowed-endpoints:\s*>/.test(l)) { blkIndent = l.match(/^\s*/)[0].length; blk = []; }
    }
    closeBlock();
    return out;
  };

  /* The observed reclaim window was 58-64 min across five losses. 60 is the
     threshold rather than 64 so a job cannot sit just under the fastest
     observed kill and call itself safe. */
  const RECLAIM_MIN = 60;
  const WILDCARD = '*.githubapp.com:443';
  const pinnedAll = [];
  let guarded = 0;

  for (const f of files) {
    for (const job of jobsOf(readFileSync(join(dir, f), 'utf8'))) {
      const eps = job.allowed.join(' ').split(/\s+/).filter(Boolean);
      for (const e of eps) {
        if (/^hosted-compute-[^\s]*\.githubapp\.com:\d+$/.test(e)) pinnedAll.push(`${f}::${job.name} ${e}`);
      }
      if (!eps.length) continue;                       // no egress block — nothing to reach past
      if (!(job.timeout > RECLAIM_MIN)) continue;      // finishes before the timer can fire
      guarded++;
      check(`${f}::${job.name}: may run ${job.timeout}m, so it must allow ${WILDCARD} or be reclaimed mid-sweep`,
        eps.includes(WILDCARD));
    }
  }

  check(`checked every job that can outlive the reclaim window (${guarded})`, guarded >= 1);
  check(`no egress block pins a hosted-compute shard — the suffix rotates, so a pin is a reclaim bug${pinnedAll.length ? ' (offending: ' + pinnedAll.slice(0, 4).join(', ') + ')' : ''}`,
    pinnedAll.length === 0);
}


const dedupeNow = Date.parse('2026-10-12T12:00:00Z');
const dedupeRun = (patch={}) => ({
  id: 100, head_branch: 'main', event: 'workflow_dispatch',
  status: 'completed', conclusion: 'success', created_at: '2026-10-12T11:56:00Z', ...patch
});
check('duplicate dispatch gate prevents any active workflow being re-triggered',
  decideUniqueDispatch([dedupeRun({status:'in_progress'})],
    {nowMs:dedupeNow}).action === 'skip');
check('a prior-day long-running active AML sweep blocks a duplicate dispatch',
  decideUniqueDispatch([dedupeRun({
    status: 'in_progress', conclusion: null,
    created_at: '2026-10-11T22:00:00Z'
  })], { nowMs: dedupeNow, sinceMs: Date.parse('2026-10-12T00:00:00Z') }).action === 'skip');
check('older completed runs remain eligible while old active runs remain blocked',
  decideUniqueDispatch([dedupeRun({
    status: 'completed', created_at: '2026-10-11T22:00:00Z'
  })], { nowMs: dedupeNow }).action === 'dispatch');
check('recent completed or failed dispatches still have a quiet period',
  decideUniqueDispatch([dedupeRun({conclusion:'failure'})],
    {nowMs:dedupeNow}).action === 'skip');
check('older completed runs can be retried after the quiet period',
  decideUniqueDispatch([dedupeRun({created_at:'2026-10-12T10:00:00Z'})],
    {nowMs:dedupeNow}).action === 'dispatch');
check('future and unreadable run timestamps fail closed',
  decideUniqueDispatch([dedupeRun({created_at:'invalid'})],
    {nowMs:dedupeNow}).action === 'unknown' &&
  decideUniqueDispatch([dedupeRun({created_at:'2026-10-15T00:00:00Z'})],
    {nowMs:dedupeNow}).action === 'unknown');
let dedupeCalls = [];
const fakeApi = async (path,options) => {
  dedupeCalls.push(options?.method || 'GET');
  if (!options) return { data: { workflow_runs: [dedupeRun()] } };
  return null;
};
const double = await dispatchOnce(fakeApi, '/actions/workflows/sanctions-screen.yml',
  {nowMs:dedupeNow});
check('just-in-time run listing suppresses duplicate POSTs',
  double.action === 'skip' && dedupeCalls.join('|') === 'GET');
dedupeCalls = [];
const emptyApi = async (path,options) => {
  dedupeCalls.push(options?.method || 'GET');
  return options ? null : { data: { workflow_runs: [] } };
};
const dispatchedOnce = await dispatchOnce(emptyApi, '/actions/workflows/sanctions-screen.yml',
  {nowMs:dedupeNow});
check('genuinely missing run is dispatched once after a current history read',
  dispatchedOnce.action === 'dispatched' && dedupeCalls.join('|') === 'GET|POST');
dedupeCalls = [];
const uncertainApi = async (path,options) => {
  dedupeCalls.push(options?.method || 'GET');
  if (!options) return { data: {} };
  throw Error('should not call');
};
check('unavailable or malformed run listings block blind dispatches',
  (await dispatchOnce(uncertainApi, '/actions/workflows/sanctions-screen.yml',
    {nowMs:dedupeNow})).action === 'unknown' && dedupeCalls.join('|') === 'GET');
let posts = 0;
const ambiguous = await dispatchOnce(async (_path,opt) => {
  if (!opt) return {data:{workflow_runs:[]}};
  posts++; throw Error('POST outcome unknown');
}, '/actions/workflows/sanctions-screen.yml', {nowMs:dedupeNow});
check('ambiguous POST outcomes never cause an automatic replay',
  ambiguous.action === 'unknown' && posts === 1);
/* GitHub Packages starter templates must not silently publish a private
   compliance repository, create release-triggered jobs, or grant write token. */
const readiness = readFileSync(join(dir, 'npm-package-readiness.yml'), 'utf8');
check('package readiness is manual-only and cannot publish on tag or release',
  /workflow_dispatch:/.test(readiness) &&
  !/^\s{2}(?:push|release|schedule|pull_request_target):/m.test(readiness) &&
  !/\bnpm\s+publish\b|\bpackages:\s*write|\bid-token:\s*write/.test(readiness));
check('private package readiness has exact action pins, no shared cache and no credentials',
  /step-security\/harden-runner@[a-f0-9]{40}/.test(readiness) &&
  /actions\/checkout@[a-f0-9]{40}/.test(readiness) &&
  /actions\/setup-node@[a-f0-9]{40}/.test(readiness) &&
  /persist-credentials:\s*false/.test(readiness) &&
  /package-manager-cache:\s*false/.test(readiness) &&
  /^permissions:\s*\n\s+contents:\s*read\s*$/m.test(readiness));
check('manual package audit only makes local dry-run and preserves private invariant',
  /p\.private !== true/.test(readiness) &&
  /npm pack --dry-run --ignore-scripts/.test(readiness) &&
  /egress-policy:\s*block/.test(readiness));

/* A manual user-supplied label is not executable shell code.
   Keep diagnostics read-only, manually triggered and without log spoofing. */
const manual = readFileSync(join(dir, 'manual.yml'), 'utf8');
check('manual diagnostic cannot run on push, release, PR or schedule',
  /workflow_dispatch:/.test(manual) &&
  !/^\s{2}(?:push|pull_request|pull_request_target|release|schedule):/m.test(manual));
check('manual diagnostic owns only read permission and restricted egress',
  /^permissions:\s*\n\s+contents:\s*read\s*$/m.test(manual) &&
  /step-security\/harden-runner@[a-f0-9]{40}/.test(manual) &&
  /egress-policy:\s*block/.test(manual) &&
  /disable-sudo:\s*true/.test(manual));
check('manual diagnostic passes user input through env, never shell expression interpolation',
  /GREETING_NAME:\s*\$\{\{ inputs\.name \}\}/.test(manual) &&
  /printf 'Hello %s\\n' "\$GREETING_NAME"/.test(manual) &&
  !/run:[^\n]*\$\{\{\s*inputs\./.test(manual));
check('manual diagnostic rejects log-control or shell-metacharacter inputs before printf',
  /\^\[a-zA-Z0-9_-\]\{1,64\}\$/.test(manual) &&
  /exit 1/.test(manual));

/* Starter-workflows adaptation: prove these additional jobs can only lint and
   collect dependency evidence, never publish artifacts to a package registry,
   deploy services, or acquire write-capable repository credentials. */
const dockerLint = readFileSync(join(dir, 'dockerfile-security-lint.yml'), 'utf8');
const sbom = readFileSync(join(dir, 'source-sbom.yml'), 'utf8');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
check('Dockerfile lint action pinned to exact upstream starter SHA',
  /hadolint\/hadolint-action@[a-f0-9]{40}/.test(dockerLint));
check('Dockerfile lint is blocking, not a no-fail badge',
  /failure-threshold:\s*warning/.test(dockerLint) &&
  /no-fail:\s*false/.test(dockerLint));
/* The pin is checked by shape, not by one literal SHA: a literal turned every
   Dependabot bump of this action into a red main (#1233). The `# vX.Y.Z`
   comment is what Dependabot reads to keep the SHA current, and v0.24 is the
   first line that runs on Node.js 24 with the modern artifact uploader. */
const sbomPin = /anchore\/sbom-action@[a-f0-9]{40} # v(\d+)\.(\d+)\.\d+\s*$/m.exec(sbom);
check('source SBOM uses a SHA-pinned Node24-compatible Anchore action (>= v0.24)',
  !!sbomPin && (Number(sbomPin[1]) > 0 || Number(sbomPin[2]) >= 24) &&
  !/anchore\/sbom-action@(?![a-f0-9]{40} # v\d+\.\d+\.\d+\s*$)/m.test(sbom));
check('source SBOM uses supported modern artifact upload and 14-day retention',
  /format:\s*spdx-json/.test(sbom) &&
  /artifact-name:\s*hawkeye-source-sbom\s*$/m.test(sbom) &&
  /dependency-snapshot:\s*false/.test(sbom) &&
  /upload-artifact:\s*true/.test(sbom) &&
  /upload-artifact-retention:\s*14/.test(sbom) &&
  /upload-release-assets:\s*false/.test(sbom));
for (const [name, body] of [['Dockerfile lint', dockerLint], ['SBOM', sbom]]) {
  check(name + ' uses read-only token and has no pull_request_target trigger',
    /^permissions:\s*\n\s+contents:\s*read\s*$/m.test(body) &&
    !/^  pull_request_target:/m.test(body) &&
    !/packages:\s*write|contents:\s*write|id-token:\s*write/.test(body));
  check(name + ' has no deploy, publish or credentialed checkout',
    !/^\s+(?:docker push|npm publish|npx semantic-release|gh release create)\b/m.test(body) &&
    /persist-credentials:\s*false/.test(body));
}
check('SBOM cannot silently submit dependencies or publish assets with a write-capable token',
  /dependency-snapshot:\s*false/.test(sbom) &&
  /upload-release-assets:\s*false/.test(sbom) &&
  !/^\s*github-token:/m.test(sbom) &&
  !/\brelease:\s*\n|\bpackages:\s*write/.test(sbom));
check('scheduled source SBOM is correctly classified for independent control freshness',
  /'source-sbom.yml':\s*'read-only weekly source dependency inventory/.test(
    readFileSync(join(dir, '..', '..', 'scripts', 'freshness-check.mjs'), 'utf8')));
if (pkg.private === true) {
  const directPublish = files.filter(file => {
    const lines = readFileSync(join(dir, file), 'utf8')
      .split(/\r?\n/).filter(line => !/^\s*#/.test(line));
    return lines.some(line =>
      /^\s*(?:-\s*)?(?:run:\s*)?(?:npm|pnpm|yarn)\s+publish(?:\s|$)/.test(line));
  });
  check('a private NPM package is never published by GitHub Actions',
    directPublish.length === 0);
}

/* Actionlint's pinned Go tool download is a different failure class from
   actionlint itself finding malformed workflows. On 26 Oct a runner blocked
   proxy.golang.org despite the existing exact egress allowlist. A bounded
   installer retry must not convert a real lint finding into a pass. */
{
  const lintWorkflow = readFileSync(join(dir, 'workflow-lint.yml'), 'utf8');
  check('workflow lint retries the pinned actionlint INSTALL at most three times',
    lintWorkflow.includes('for attempt in 1 2 3; do') &&
    lintWorkflow.includes('if go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.12; then'));
  check('proxy refusal permits only one direct pinned actionlint install with checksum validation',
    lintWorkflow.includes('if GOPROXY=direct GOSUMDB=sum.golang.org go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.12; then') &&
    lintWorkflow.includes('Go module proxy unavailable') &&
    !/GOSUMDB=(?:off|sumdb\.off)/.test(lintWorkflow) &&
    !/GOINSECURE=/.test(lintWorkflow));
  const primary = lintWorkflow.indexOf('for attempt in 1 2 3; do');
  const direct = lintWorkflow.indexOf('if GOPROXY=direct GOSUMDB=sum.golang.org');
  const failed = lintWorkflow.indexOf('workflow lint did NOT run.');
  const actualLint = lintWorkflow.indexOf('bin/actionlint" -color');
  check('direct fallback occurs after the three proxy attempts and before mandatory lint',
    primary >= 0 && direct > primary && failed > direct && actualLint > failed);
  check('official actionlint fallback is SHA-256 pinned before extraction',
    lintWorkflow.includes('actionlint_1.7.12_linux_amd64.tar.gz') &&
    lintWorkflow.includes('8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8') &&
    lintWorkflow.includes('sha256sum --check --status') &&
    lintWorkflow.includes('release-assets.githubusercontent.com:443') &&
    lintWorkflow.includes('install -m 0755') &&
    lintWorkflow.indexOf('sha256sum --check --status') <
      lintWorkflow.indexOf('tar -xzf "$archive"') &&
    lintWorkflow.indexOf('tar -xzf "$archive"') <
      lintWorkflow.indexOf('install -m 0755'));
  check('release mismatch and transport exhaustion never pretend lint succeeded',
    lintWorkflow.includes('SHA-256 mismatch; refusing execution') &&
    lintWorkflow.includes('workflow lint did NOT run.') &&
    !lintWorkflow.includes('actionlint" -color || true'));
  check('actionlint cannot pass on exhausted installation retries',
    lintWorkflow.includes('if [ "$installed" != true ]; then') &&
    lintWorkflow.includes('workflow lint did NOT run.') &&
    lintWorkflow.includes('exit 1'));
  check('actual actionlint validation remains blocking after successful installation',
    lintWorkflow.includes('"$(go env GOPATH)/bin/actionlint" -color') &&
    !lintWorkflow.includes('actionlint" -color || true') &&
    /go install[\s\S]+?exit 1[\s\S]+?actionlint" -color/.test(lintWorkflow));
}

/* OSV dependency scanning must fail closed on both independent inputs.
   A transient GitHub network failure may get one additional checkout, but
   no absent sources, scanner findings, or tee pipe can yield green assurance. */
{
  const osv = readFileSync(join(dir, 'osv-scanner.yml'), 'utf8');
  check('OSV push path filter includes every CI lockfile and suppression policy',
    osv.includes("branches: [main]") &&
    osv.includes("'ci/**'") &&
    osv.includes("'package-lock.json'") &&
    osv.includes("'scripts/gen-sbom.mjs'") &&
    osv.includes('workflow_dispatch:') &&
    osv.includes("- cron: '17 6 * * 1'"));
  check('OSV retries GitHub checkout once with the same pinned read-only action',
    (osv.match(/uses: actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1/g) || []).length === 2 &&
    (osv.match(/persist-credentials: false/g) || []).length === 2 &&
    osv.includes('continue-on-error: true') &&
    osv.includes("if: steps.checkout_primary.outcome == 'failure'") &&
    osv.includes('id: checkout_retry'));
  check('OSV refuses an absent checkout even if the first checkout was allowed to retry',
    osv.includes('PRIMARY_OUTCOME: ${{ steps.checkout_primary.outcome }}') &&
    osv.includes('RETRY_OUTCOME: ${{ steps.checkout_retry.outcome }}') &&
    osv.includes('Both GitHub checkouts failed; OSV scan was not run.') &&
    osv.includes('test -s scripts/gen-sbom.mjs') &&
    osv.includes('test -s package-lock.json') &&
    osv.includes('exit 1'));
  check('OSV source tree and SBOM scans are both blocking despite tee',
    osv.includes('set -uo pipefail') &&
    osv.includes('set +e') && osv.includes('set -e') &&
    osv.indexOf('set +e') < osv.indexOf('sbom_status=$?') &&
    osv.indexOf('tree_status=$?') < osv.indexOf('set -e') &&
    osv.includes('sbom_status=$?') &&
    osv.includes('tree_status=$?') &&
    osv.includes('if [ "$sbom_status" -ne 0 ] || [ "$tree_status" -ne 0 ]; then') &&
    osv.includes('exit 1') &&
    !osv.includes('|| true') &&
    osv.includes('"$SCANNER" --recursive . | tee -a "$GITHUB_STEP_SUMMARY"') &&
    osv.includes('--sbom=sbom.cdx.json'));
  check('OSV invokes the documented v1.9.2 recursive CLI, not the newer scan subcommand',
    osv.includes('go install github.com/google/osv-scanner/cmd/osv-scanner@v1.9.2') &&
    osv.includes('"$SCANNER" --recursive . | tee -a "$GITHUB_STEP_SUMMARY"') &&
    !osv.includes('"$SCANNER" scan --recursive .'));
  check('OSV keeps harden-runner egress blocking and pinned scanner version',
    osv.includes('egress-policy: block') &&
    osv.includes('api.osv.dev:443') &&
    osv.includes('github.com:443') &&
    osv.includes('go install github.com/google/osv-scanner/cmd/osv-scanner@v1.9.2'));
}

/* Former OSV ignores are obsolete after upstream dependency upgrades.
   New vulnerabilities remain unsuppressed, so scans cannot return false green. */
{
  const lock = readFileSync('ci/semgrep-requirements.txt', 'utf8');
  const policy = readFileSync('ci/osv-scanner.toml', 'utf8');
  const version = name => {
    const entry = lock.split('\n').find(line => line.startsWith(name + '==')) || '';
    const found = /==([0-9]+)\.([0-9]+)(?:\.([0-9]+))?/.exec(entry);
    return found ? found.slice(1).map(part => Number(part || 0)) : null;
  };
  const atLeast = (v, min) => Array.isArray(v) && (
    v[0] > min[0] ||
    v[0] === min[0] && (v[1] > min[1] || v[1] === min[1] && v[2] >= min[2])
  );
  check('old Click and MCP exceptions are retired only after patched versions',
    atLeast(version('click'), [8, 3, 3]) &&
    atLeast(version('mcp'), [1, 30, 0]) &&
    atLeast(version('opentelemetry-api'), [1, 45, 1]));
  check('wcmatch keeps its patched pin and the bracex release it needs',
    atLeast(version('wcmatch'), [13, 0, 0]) &&
    atLeast(version('bracex'), [3, 2, 3]));
  check('OSV does not silently ignore CI toolchain findings',
    !/^\s*\[\[IgnoredVulns\]\]/m.test(policy) &&
    !/^\s*id\s*=/m.test(policy) &&
    policy.includes('GHSA-84m7-p3x7-pcfv') &&
    policy.includes('GHSA-xcq7-p3pf-p88h'));
  check('Semgrep lock is installed without re-resolving so the patched pins hold',
    /--require-hashes --no-deps -r ci\/semgrep-requirements\.txt/.test(readFileSync('.github/workflows/semgrep.yml', 'utf8')));
}

/* The Scorecard result can be computed and signed successfully while
   actions/upload-artifact fails to CreateArtifact with ECONNREFUSED. An
   unconditional "continue-on-error" would erase audit retention evidence.
   Require an independent receipt from either a primary or one bounded retry,
   and continue to upload the same SARIF to code scanning. */
{
  const scorecard = readFileSync(join(dir, 'scorecard.yml'), 'utf8');
  check('Scorecard retains mandatory signed analysis and code scanning upload',
    scorecard.includes('publish_results: true') &&
    scorecard.includes('name: Upload SARIF to code scanning') &&
    scorecard.includes('sarif_file: results.sarif'));
  check('Scorecard artifact retry is bounded, conditional, and reuses pinned action',
    (scorecard.match(/uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9/g) || []).length === 2 &&
    scorecard.includes("if: steps.artifact_primary.outcome == 'failure'") &&
    scorecard.includes("id: artifact_retry") &&
    scorecard.includes("name: SARIF file retry"));
  check('Scorecard refuses missing input SARIF rather than warning and succeeding',
    (scorecard.match(/if-no-files-found: error/g) || []).length === 2);
  check('Scorecard final gate is a hard failure unless one artifact upload passed',
    scorecard.includes('if: always()') &&
    scorecard.includes('"$PRIMARY_UPLOAD_OUTCOME" != "success"') &&
    scorecard.includes('"$RETRY_UPLOAD_OUTCOME" != "success"') &&
    scorecard.includes('exit 1'));
}

/* 2026-10-26: after checkout failed through an intermittent blocked GitHub
   connection, Screening Assurance's if: failure() step ran a non-existent
   scripts/asana-alert.mjs and lost the incident. The fallback must not need
   checkout, must confirm remote issue writes, and must never turn red evidence
   into a passing screening result. */
{
  const assurance = readFileSync(join(dir, 'screening-assurance.yml'), 'utf8');
  const fetch = assurance.split('      - uses: actions/checkout@')[1]
    ?.split('      - uses: actions/setup-node@')[0] || '';
  const asana = assurance.split('      - name: Alert in Asana when worldwide screening assurance fails')[1]
    ?.split('      - name: Record checkout infrastructure failure')[0] || '';
  const fallback = assurance.split('      - name: Record checkout infrastructure failure')[1] || '';
  check('screening assurance checkout outcome is observable for fail-closed routing',
    fetch.includes('id: checkout') && fetch.includes('persist-credentials: false'));
  check('screening assurance Asana alert is only attempted after a successful source checkout',
    asana.includes("if: failure() && steps.checkout.outcome == 'success'") &&
    asana.includes('node scripts/asana-alert.mjs'));
  check('missing checkout uses pinned standalone GitHub incident routing',
    fallback.includes("if: failure() && steps.checkout.outcome == 'failure'") &&
    /uses: actions\/github-script@[a-f0-9]{40}/.test(fallback) &&
    !fallback.includes('node scripts/asana-alert.mjs'));
  check('checkout incident deduplicates open issues and run-attempt evidence',
    fallback.includes('github.paginate(github.rest.issues.listForRepo') &&
    fallback.includes('state: \'open\'') &&
    fallback.includes('github.paginate(github.rest.issues.listComments') &&
    fallback.includes("'/attempts/' + attempt") &&
    fallback.includes('existing.title === title') === false &&
    fallback.includes('issue.title === title'));
  check('checkout incident only claims delivery after confirmed GitHub receipts',
    fallback.includes('receipt?.data?.number') &&
    fallback.includes('receipt?.data?.id') &&
    fallback.includes('throw new Error(') &&
    !fallback.includes('continue-on-error'));
  check('checkout failure routing receives minimally scoped issues write capability',
    /  verify:\s*\n[\s\S]{0,220}?\n      issues: write\b/.test(assurance) &&
    /^permissions:\s*\n  contents: read\s*$/m.test(assurance) &&
    !/^permissions:\s*\n  issues: write/m.test(assurance));
  check('screening assurance still requires genuine source quality on the current commit',
    assurance.includes('node scripts/screening-assurance.mjs --check') &&
    assurance.includes('SCREENING_ASSURANCE_EXPECTED_COMMIT: ${{ github.sha }}') &&
    /sourceQuality\?\.assured !== true/.test(
      readFileSync('scripts/screening-assurance.mjs', 'utf8')));
}

/* 2026-12-23: Google News refused one screen for all 562 subjects. Assurance went
   red, and nothing retried because Control Retry's schedule rarely fires. */
{
  const assurance = readFileSync(join(dir, 'screening-assurance.yml'), 'utf8');
  const [verify, recover = ''] = assurance.split('\n  recover:\n');
  check('failed screening evidence starts the bounded recovery, not a screen of its own',
    recover.includes('/actions/workflows/control-retry.yml/dispatches') && !recover.includes('sanctions-screen.yml/dispatches'));
  check('recovery starts only from main and only on a failed evidence verdict',
    recover.includes("if: failure() && needs.verify.outputs.evidence == 'failure' && github.ref == 'refs/heads/main'") &&
    verify.includes('evidence: ${{ steps.evidence.outcome }}') &&
    /- name: Require fresh operational evidence\n        id: evidence\n/.test(verify));
  check('the recovery job can only start workflows, and the verifying job cannot',
    /^    permissions:\n      actions: write\n    runs-on:/m.test(recover) && !verify.includes('actions: write'));
  check('a recovery that could not be started is a failure',
    recover.includes('"$code" != "204"') && recover.includes('exit 1') && !/continue-on-error|\|\| true/.test(recover));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
