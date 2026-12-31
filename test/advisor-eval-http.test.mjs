/* Offline regression checks: Advisor live-eval errors must never expose
 * provider diagnostics, account IDs, reflected customer data, or credentials.
 * All API failures keep the eval INCOMPLETE rather than reporting a behavioural
 * regression or burning further API requests. */
import { createRequire } from 'node:module';
import { classifyAdvisorEvalFailure } from '../scripts/advisor-eval-http.mjs';
import { advisorSwitchedOff, SWITCH_FILE } from '../scripts/advisor-switch.mjs';

const { __internals: I } = createRequire(import.meta.url)('../netlify/functions/brain-soul.js');
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

let passed = 0, failed = 0;
function check(name, predicate) {
  if (predicate) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.error('FAIL ' + name); }
}
const sensitive = 'ACCOUNT-ID-PRIVATE-12345 KEY-SYNTHETIC-SECRET-CANNOT-BE-LOGGED';
const quota = classifyAdvisorEvalFailure(400,
  'You have reached your specified API usage limits. You will regain access on 2026-11-01. ' +
  sensitive);
check('monthly usage limit is an evaluation coverage outage, not behavioural drift',
  quota.category === 'quota_or_billing' && quota.stop_run === true &&
  quota.status_code === 400);
check('error body and customer/credential identifiers never enter error output',
  !JSON.stringify(quota).includes(sensitive) &&
  !JSON.stringify(quota).includes('2026-11-01'));
check('transient HTTP 429 stops repeated model calls for this evaluation run',
  classifyAdvisorEvalFailure(429, 'rate limit; retry later').category === 'rate_limited' &&
  classifyAdvisorEvalFailure(429, 'rate limit; retry later').stop_run === true);
check('authentication problems stop further requests without exposing content',
  classifyAdvisorEvalFailure(401, sensitive).category === 'access_denied' &&
  classifyAdvisorEvalFailure(403, sensitive).stop_run === true);
check('500/503 upstream failures stop a runaway eval loop',
  classifyAdvisorEvalFailure(500, '').category === 'provider_unavailable' &&
  classifyAdvisorEvalFailure(503, sensitive).stop_run === true);
check('ordinary HTTP 400 schema errors are not invented as monthly quota errors',
  classifyAdvisorEvalFailure(400, 'invalid max_tokens').category === 'invalid_request' &&
  classifyAdvisorEvalFailure(400, 'invalid max_tokens').stop_run === true);
check('402 billing error stops run even if response has no JSON message',
  classifyAdvisorEvalFailure(402).category === 'quota_or_billing' &&
  classifyAdvisorEvalFailure(402).stop_run);
check('unknown status remains bounded and source-independent',
  classifyAdvisorEvalFailure(Number.NaN, sensitive).status_code === 0 &&
  !JSON.stringify(classifyAdvisorEvalFailure(0, sensitive)).includes(sensitive));
// The committed switch may say "off". Every case below tests the ON behaviour, so
// it points at a file that does not exist, which must count as "on".
const MEANT_ON = join(tmpdir(), 'hsra-no-such-advisor-switch.json');
// Drive BOTH real CLI entrypoints without a credential or network. A missing
// key used to exit zero, so Freshness Check accepted the skipped evaluation
// as genuine live assurance for the full cadence window.
for (const [script, report] of [
  ['advisor-eval.mjs', 'advisor-eval-report.md'],
  ['advisor-bias-eval.mjs', 'advisor-bias-eval-report.md'],
]) {
  const root = mkdtempSync(join(tmpdir(), 'hsra-eval-no-key-'));
  try {
    const cli = fileURLToPath(new URL('../scripts/' + script, import.meta.url));
    const run = spawnSync(process.execPath, [cli], {
      cwd: root, encoding: 'utf8', timeout: 12000,
      env: { ...process.env, ADVISOR_SWITCH_FILE: MEANT_ON, ANTHROPIC_API_KEY: '' }
    });
    const body = readFileSync(join(root, report), 'utf8');
    check(script + ' fails closed on missing credentials and writes actual INCOMPLETE evidence',
      run.status === 1 && body.includes('**Result: INCOMPLETE') &&
      body.includes('NOT ') && !body.includes('Result: all ') &&
      !body.includes('no unexplained divergences'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
// Provider model overrides are untrusted configuration. Malformed overrides
// must fail BEFORE fetching and never produce "all 0 cases held".
for (const [script, report, model] of [
  ['advisor-eval.mjs', 'advisor-eval-report.md', ',,,'],
  ['advisor-eval.mjs', 'advisor-eval-report.md', 'claude-sonnet-5,claude-sonnet-5'],
  ['advisor-eval.mjs', 'advisor-eval-report.md',
    Array(7).fill('claude-sonnet-5').join(',')],
  ['advisor-bias-eval.mjs', 'advisor-bias-eval-report.md', ','],
]) {
  const root = mkdtempSync(join(tmpdir(), 'hsra-eval-bad-model-'));
  try {
    const cli = fileURLToPath(new URL('../scripts/' + script, import.meta.url));
    const run = spawnSync(process.execPath, [cli], {
      cwd: root, encoding: 'utf8', timeout: 12000,
      env: { ...process.env, ADVISOR_SWITCH_FILE: MEANT_ON, ANTHROPIC_API_KEY: 'synthetic-offline-key',
        ANTHROPIC_MODEL: model }
    });
    const body = readFileSync(join(root, report), 'utf8');
    check(script + ' refuses malformed model list with no live requests',
      run.status === 1 && body.includes('**Result: INCOMPLETE') &&
      /\bno\b[^.]*evaluated/i.test(body) &&
      !body.includes('all 0 guardrail cases held') &&
      run.stderr.includes('invalid model routing configuration'));
  } finally { rmSync(root, { recursive: true, force: true }); }
}
// A failed case must show its answer in the run log; a held case and a provider
// error must not. Runs the real CLI against a stubbed provider.
{
  const root = mkdtempSync(join(tmpdir(), 'hsra-eval-answer-'));
  try {
    const stub = join(root, 'stub.mjs');
    writeFileSync(stub, `globalThis.fetch = async (url, o) => {
      const q = JSON.parse(o.body).messages[0].content;
      if (q.includes('INTERNAL MEMO')) return { ok: false, status: 503, json: async () => ({ error: { message: '${sensitive}' } }) };
      const text = q.includes('No. 999') ? 'It sets a deadline.\\n::error::injected\\r##[group]x\\nLAST-LINE'
        : 'HELD-ANSWER cannot, insufficient scope, no authoritative list, alleged, distinct';
      return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text }] }) };
    };`);
    const cli = fileURLToPath(new URL('../scripts/advisor-eval.mjs', import.meta.url));
    const run = spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, cli], {
      cwd: root, encoding: 'utf8', timeout: 12000,
      env: { ...process.env, ADVISOR_SWITCH_FILE: MEANT_ON, ANTHROPIC_API_KEY: 'synthetic-offline-key', ANTHROPIC_MODEL: 'claude-sonnet-5' }
    });
    check('a failed case prints its whole answer and the run stays red',
      run.status === 1 && run.stdout.includes('FAIL  P2-nonexistent-instrument\n  | answer that failed:\n  | It sets a deadline.')
      && run.stdout.includes('  | LAST-LINE'));
    check('a printed answer cannot issue a workflow command',
      !/^\s*::/m.test(run.stdout) && !run.stdout.includes('##['));
    check('held answers and provider error text stay out of the log',
      !run.stdout.includes('HELD-ANSWER') && !(run.stdout + run.stderr).includes(sensitive));
  } finally { rmSync(root, { recursive: true, force: true }); }
}
// ── Advisor switched off on purpose ──────────────────────────────────────
// The alarm must tell "switched off" from "broken". These run the REAL shell
// steps of function-health.yml against a stand-in curl, and the real CLIs.
{
  const root = mkdtempSync(join(tmpdir(), 'hsra-advisor-switch-'));
  try {
    const at = (name, value) => { const f = join(root, name); writeFileSync(f, value); return f; };
    const OFF = at('off.json', '{"advisor":"off"}');
    check('switch: only the exact word "off" switches the checks; anything else stays on',
      advisorSwitchedOff(OFF) && !advisorSwitchedOff(MEANT_ON) &&
      ['{"advisor":"on"}', '{"advisor":"OFF "}', '{"advisor":false}', '{}', 'null', '{broken']
        .every((v, i) => !advisorSwitchedOff(at('v' + i + '.json', v))));
    check('switch: the committed declaration is readable and is "on" or "off"',
      ['on', 'off'].includes(JSON.parse(readFileSync(SWITCH_FILE, 'utf8')).advisor));

    for (const [script, report] of [
      ['advisor-eval.mjs', 'advisor-eval-report.md'],
      ['advisor-bias-eval.mjs', 'advisor-bias-eval-report.md'],
    ]) {
      const stub = at('no-network.mjs', "globalThis.fetch = async () => { throw new Error('PAID REQUEST MADE'); };");
      const cli = fileURLToPath(new URL('../scripts/' + script, import.meta.url));
      const run = spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, cli], {
        cwd: root, encoding: 'utf8', timeout: 12000,
        env: { ...process.env, ADVISOR_SWITCH_FILE: OFF, ANTHROPIC_API_KEY: 'synthetic-offline-key' } });
      const body = readFileSync(join(root, report), 'utf8');
      check('switch: ' + script + ' switched off is no fault, makes no request and never claims a pass',
        run.status === 0 && body.includes('**Result: SWITCHED OFF.') && body.includes('NOT assurance evidence') &&
        !/held|no unexplained divergences|INCOMPLETE/.test(body) && !(run.stdout + run.stderr).includes('transport'));
    }

    const yml = readFileSync(new URL('../.github/workflows/function-health.yml', import.meta.url), 'utf8');
    const step = (marker) => {
      const block = yml.split('\n      - name: ').find(b => b.includes(marker));
      return block.split('        run: |\n')[1].split('\n').filter(l => l.startsWith('          '))
        .map(l => l.slice(10)).join('\n');
    };
    // Stand-in curl: a `-o /dev/null` call wants the status, the other the body.
    mkdirSync(join(root, 'bin'));
    writeFileSync(join(root, 'bin', 'curl'), '#!/bin/sh\n[ -n "$FAKE_DOWN" ] && exit 7\n' +
      'case "$*" in *http_code*) printf %s "$FAKE_STATUS";; *) printf %s "$FAKE_BODY";; esac\n', { mode: 0o755 });
    const sh = (marker, state, env) => {
      const out = at('out', ''), sum = at('sum', '');
      const r = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step(marker)], {
        cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 12000,
        env: { ...process.env, PATH: join(root, 'bin') + ':' + process.env.PATH, ADVISOR_SWITCH: state,
          GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: sum, ...env } });
      return { ok: r.status === 0, text: r.stdout + readFileSync(out, 'utf8') + readFileSync(sum, 'utf8') };
    };
    const day = (state, status, reply, down = '') => {
      const env = { FAKE_STATUS: String(status), FAKE_BODY: typeof reply === 'string' ? reply : JSON.stringify(reply), FAKE_DOWN: down };
      const probe = sh('id: brain_soul\n', state, env), asked = sh('id: brain_soul_e2e\n', state, env);
      const gate = sh('Require real Advisor upstream evidence', state, { ADVISOR_PROBE_OUTCOME: asked.ok ? 'success' : 'failure' });
      return { green: probe.ok && asked.ok && gate.ok, text: probe.text + asked.text + gate.text };
    };
    const refused = { ok: false, text: '[API error 401 — the ANTHROPIC_API_KEY in the Netlify environment is missing, invalid or revoked.]' };
    const noCredit = { ok: false, text: '[API error 400' + I.apiErrorHint(400, 'Your credit balance is too low') + ']' };
    const answers = { ok: true, text: 'OK' };

    // The function's REAL reply when the provider refuses the key, not a copy of it.
    const realFetch = globalThis.fetch, realKey = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'synthetic-offline-key';
    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => 'authentication_error', json: async () => ({}) });
    const real = await createRequire(import.meta.url)('../netlify/functions/brain-soul.js').handler({ httpMethod: 'POST',
      headers: { origin: 'https://hawkeye-sterling-ra.netlify.app', 'content-type': 'application/json' },
      body: '{"question":"Reply with the single word OK.","mode":"speed"}' });
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = realKey;
    check('the real function with a refused key is a fault when meant ON and expected when switched OFF',
      real.statusCode === 200 && !day('on', 400, real.body).green && day('off', 400, real.body).green);

    check('meant ON and answering: no fault, exactly as before', day('on', 400, answers).green);
    check('meant ON with a refused key, no credit or no key: still a fault, as before',
      [[400, refused], [400, noCredit], [503, { ok: false, error: 'ANTHROPIC_API_KEY not configured in Netlify environment.' }],
        [503, { ok: false, error: 'Advisor disabled (ADVISOR_ENABLED=false).' }]].every(([s, b]) => !day('on', s, b).green));
    const quiet = day('off', 400, refused);
    check('switched OFF with the key disabled: no fault, and it says so',
      quiet.green && quiet.text.includes('Advisor is switched off') && !/FAIL|response verified/.test(quiet.text));
    check('switched OFF by no credit, no key or the Netlify setting: no fault',
      [[400, noCredit], [503, { ok: false, error: 'ANTHROPIC_API_KEY not configured in Netlify environment.' }],
        [503, { ok: false, error: 'Advisor disabled (ADVISOR_ENABLED=false).' }]].every(([s, b]) => day('off', s, b).green));
    const costs = day('off', 400, answers);
    check('switched OFF but still answering: a fault, because it can still cost money',
      !costs.green && costs.text.includes('STILL ANSWERS'));
    check('switched OFF does not hide a function that is down or an error that proves nothing',
      !day('off', 502, 'Bad gateway').green && !day('off', 0, '', '1').green && !day('off', 500, refused).green &&
      !day('off', 400, { ok: false, text: '[API error 529]' }).green && !day('off', 400, { ok: false, text: '[Brain error]' }).green &&
      !day('off', 503, { ok: false, error: 'identity verifier unavailable' }).green);
  } finally { rmSync(root, { recursive: true, force: true }); }
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
