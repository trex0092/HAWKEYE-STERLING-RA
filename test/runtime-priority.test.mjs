/* Synthetic, offline integration checks. No screening-provider traffic. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
process.env.GDELT_MIN_INTERVAL_MS = '1';
process.env.GNEWS_MIN_INTERVAL_MS = '1';
process.env.BING_MIN_INTERVAL_MS = '1';
process.env.ADVERSE_RATE_LIMIT_BACKOFF_MS = '1000';
process.env.BING_NEWS = '1';
process.env.YAHOO_NEWS = '0';
process.env.GDELT_REQUIRED = '1'; // this suite asserts GDELT-refusal partial accounting
process.env.YAHOO_MIN_INTERVAL_MS = '1';
const am = await import('../scripts/adverse-media.mjs');
const pep = await import('../scripts/pep-worldwide.mjs');
let checks = 0;
const check = (message, value) => { assert.ok(value, message); checks++; console.log('ok - ' + message); };
const reply = (status, text) => ({ ok: status === 200, status,
  headers: { get: () => null }, text: async () => text });
const rss = '<rss><channel></channel></rss>';
const options = { locales: [am.LOCALES.find(l => l.id === 'en-US')], timeoutMs: 2000 };
const realFetch = globalThis.fetch;
try {
  am.resetAdverseMediaRateGates(); am.resetGdeltBreaker(); am.resetGnewsBreaker();
  const seen = new Set();
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async url => {
    const host = new URL(url).hostname; seen.add(host);
    return host === 'api.gdeltproject.org' ? blocked : reply(200, rss);
  };
  const pending = am.checkAdverseMedia('Synthetic Parallel Example', options);
  let independent;
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    independent = seen.has('news.google.com') && seen.has('www.bing.com');
  } finally { release(reply(200, '{"articles":[]}')); }
  const complete = await pending;
  check('Google and Bing start before a stalled GDELT request resolves', independent);
  check('all validated providers retain complete coverage', !complete.errored && !complete.partial && complete.backbones.gdelt);
  am.resetAdverseMediaRateGates(); am.resetGdeltBreaker(); am.resetGnewsBreaker();
  const starts = [];
  globalThis.fetch = async url => {
    const host = new URL(url).hostname;
    if (host === 'api.gdeltproject.org') { starts.push(Date.now()); return reply(429, 'Rate limited'); }
    return reply(200, rss);
  };
  const limited = await am.checkAdverseMedia('Synthetic Rate Limit One', options);
  check('HTTP 429 does not trigger a second shorter GDELT query', starts.length === 1);
  check('a provider refusal stays partial while independent validated coverage survives',
    limited.partial && !limited.errored && !limited.backbones.gdelt && limited.backbones.bing && limited.backbones.googleNewsEnUs);
  await am.checkAdverseMedia('Synthetic Rate Limit Two', options);
  check('429 without Retry-After postpones the shared provider queue',
    starts.length === 2 && starts[1] - starts[0] >= am.ADVERSE_RATE_LIMIT_BACKOFF_MS - 10);

  // A regional edition can return perfectly valid RSS while the global
  // en-US Google backbone is unreachable. Operational fallback must retain
  // the regional story, but full-source assurance must still fail loudly.
  const localePair = ['en-US', 'ar-AE'].map(id => am.LOCALES.find(l => l.id === id));
  assert.ok(localePair.every(Boolean), 'expected supported Google News locales');
  let failingLocale = 'en-US';
  am.resetAdverseMediaRateGates(); am.resetGdeltBreaker(); am.resetGnewsBreaker();
  globalThis.fetch = async url => {
    const u = new URL(url);
    if (u.hostname === 'api.gdeltproject.org') return reply(200, '{"articles":[]}');
    if (u.hostname === 'www.bing.com') return reply(200, rss);
    if (u.hostname === 'news.google.com') {
      const failedEdition = localePair.find(loc => loc.id === failingLocale);
      if (u.searchParams.get('hl') === failedEdition.hl && u.searchParams.get('gl') === failedEdition.gl)
        throw new Error('synthetic connection failure');
      return reply(200, rss);
    }
    throw new Error('unexpected test provider');
  };
  const regionalOnly = await am.checkAdverseMedia('Synthetic Regional Only', {
    ...options, locales: localePair,
  });
  check('regional Google News success cannot certify a failed en-US global backbone',
    regionalOnly.partial && !regionalOnly.errored
    && regionalOnly.backbones.googleNewsAnyLocale === true
    && regionalOnly.backbones.googleNewsEnUs === false
    && regionalOnly.backbones.googleNews === false
    && regionalOnly.sourcesFailed === 1);
  failingLocale = 'ar-AE';
  am.resetAdverseMediaRateGates(); am.resetGdeltBreaker(); am.resetGnewsBreaker();
  const globalOnly = await am.checkAdverseMedia('Synthetic Global Only', {
    ...options, locales: localePair,
  });
  check('validated en-US globally evidences Google while a regional failure remains partial',
    globalOnly.partial && !globalOnly.errored
    && globalOnly.backbones.googleNewsAnyLocale === true
    && globalOnly.backbones.googleNewsEnUs === true
    && globalOnly.backbones.googleNews === true
    && globalOnly.sourcesFailed === 1);

  am.resetAdverseMediaRateGates(); am.resetGdeltBreaker(); am.resetGnewsBreaker();
  const googleOrder = [];
  globalThis.fetch = async url => {
    const u = new URL(url);
    if (u.hostname === 'news.google.com') {
      googleOrder.push(u.searchParams.get('hl'));
      return reply(200, rss);
    }
    if (u.hostname === 'api.gdeltproject.org') return reply(200, '{"articles":[]}');
    return reply(200, rss);
  };
  const reversed = await am.checkAdverseMedia('Synthetic Priority', {
    ...options, locales: [...localePair].reverse(), concurrency: 2,
  });
  check('en-US global Google backbone is requested before optional regional feeds',
    googleOrder.join(',') === 'en-US,ar' && reversed.backbones.googleNewsEnUs
    && !reversed.partial);

  am.resetAdverseMediaRateGates(); am.resetGdeltBreaker(); am.resetGnewsBreaker();
  const gdeltUrls = [];
  globalThis.fetch = async url => {
    const u = new URL(url);
    if (u.hostname === 'api.gdeltproject.org') {
      gdeltUrls.push(String(url));
      if (gdeltUrls.length === 1) throw new Error('synthetic reset');
      return reply(200, '{"articles":[]}');
    }
    return reply(200, rss);
  };
  const recovered = await am.checkAdverseMedia('Synthetic GDELT Connection Recovery', options);
  check('one bounded original-GDELT transport retry can restore validated coverage',
    gdeltUrls.length === 2 && gdeltUrls[0] === gdeltUrls[1]
    && recovered.backbones.gdelt && !recovered.partial);

  am.resetAdverseMediaRateGates(); am.resetGdeltBreaker(); am.resetGnewsBreaker();
  let unavailableRequests = 0;
  globalThis.fetch = async url => {
    if (new URL(url).hostname === 'api.gdeltproject.org') {
      unavailableRequests++;
      return reply(503, 'temporarily unavailable');
    }
    return reply(200, rss);
  };
  const unavailable = await am.checkAdverseMedia('Synthetic GDELT 503', options);
  check('GDELT HTTP 503 is not hammered or accepted as a valid source',
    unavailableRequests === 1 && unavailable.partial
    && !unavailable.backbones.gdelt && unavailable.backbones.googleNewsEnUs);
} finally {
  globalThis.fetch = realFetch;
  am.resetAdverseMediaRateGates(); am.resetGdeltBreaker(); am.resetGnewsBreaker();
}
const stamp = new Date().toISOString();
const qids = ['Q1', 'Q2', 'Q3'];
const before = { name: 'Current One', aliases: [] };
const artifact = { harvested: stamp, expected: 3, count: 3, entries: [
  { qid: 'Q1', name: 'Published One', aliases: [] },
  { qid: 'Q2', name: ' Published Two ', aliases: [' Two ', null, 42] },
  { qid: 'Q3', name: ' ', aliases: [] },
] };
const names = new Map([['Q1', before]]);
check('same-harvest publication fills only usable missing names', pep.seedResumeNames(qids, names, artifact, stamp) === 1);
check('existing banked names are not overwritten', names.get('Q1') === before);
check('reused names and aliases are validated and trimmed', names.get('Q2').name === 'Published Two' && names.get('Q2').aliases.join(',') === 'Two');
check('an unnamed published entry remains pending', pep.pendingLabels(qids, names, { count: 1, index: 0 }).join(',') === 'Q3');
check('an old harvest cannot count as new label progress', pep.seedResumeNames(qids, new Map(), { ...artifact, harvested: '2020-01-01' }, stamp) === 0);
check('a different holder universe cannot seed progress', pep.seedResumeNames(qids, new Map(), { ...artifact, expected: 2 }, stamp) === 0);
check('inconsistent artifact counts are rejected', pep.seedResumeNames(qids, new Map(), { ...artifact, count: 2 }, stamp) === 0);
const foreign = { ...artifact, count: 1, entries: [{ qid: 'Q999', name: 'Other Person' }] };
check('persons outside the current holder universe cannot enter the name bank', pep.seedResumeNames(qids, new Map(), foreign, stamp) === 0);
const dir = mkdtempSync(join(tmpdir(), 'pep-priority-'));
try {
  const outfile = join(dir, 'pep.json');
  const cpfile = pep.checkpointPath(outfile);
  const positions = pep.PEP_ROOT_CLASSES.map((c, i) => ['Q' + (100 + i), { label: '', country: '', classKey: c.key }]);
  const rows = pep.PEP_ROOT_CLASSES.map((c, i) => ({ person: i ? 'Q1' : 'Q2', pos: 'Q' + (100 + i), classKey: c.key }));
  pep.writeCheckpoint(cpfile, { v: 1, phase: 'labels', sinceIso: stamp, harvestedAt: stamp, resumeCount: 0,
    positions, posByClass: pep.PEP_ROOT_CLASSES.map((c, i) => [c.key, ['Q' + (100 + i)]]),
    holderRows: rows, classHolders: Object.fromEntries(pep.PEP_ROOT_CLASSES.map(c => [c.key, 1])),
    classBatchFailed: {}, batchTotal: rows.length, batchFailed: 0,
    labelQids: ['Q1', 'Q2'], names: [], next: { labelIdx: 0 } });
  pep.writeJsonGz(outfile, { harvested: stamp, expected: 2, count: 1, partial: true,
    entries: [{ qid: 'Q1', name: 'Synthetic Published One', aliases: [] }] });
  const preload = join(dir, 'stub.mjs');
  writeFileSync(preload, "globalThis.fetch = async (url) => { const u = new URL(url); console.log('FETCH_IDS=' + u.searchParams.get('ids')); if (u.hostname !== 'www.wikidata.org' || u.searchParams.get('ids') !== 'Q2') throw new Error('Optional office work or already-published name fetched before unresolved person'); return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ entities: {} }) }; };\n");
  const run = spawnSync(process.execPath,
    ['--import', pathToFileURL(preload).href, 'scripts/pep-worldwide.mjs', 'harvest', outfile],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 15000,
      env: { ...process.env, PEP_FLOOR: '1', PEP_SHARD_COUNT: '1', PEP_SHARD_INDEX: '0', PEP_TIME_BUDGET_MIN: '100', PEP_MAX_RESUMES: '12' } });
  assert.ifError(run.error);
  check('real CLI reaches missing persons before optional office enrichment', run.status === pep.RESUME_EXIT_CODE && run.stdout.includes('FETCH_IDS=Q2'));
  check('same-harvest names are reused by the real resume path', run.stdout.includes('reused 1 published names'));
  check('only the missing person is fetched, first normally then once through the targeted fallback',
    (run.stdout.match(/FETCH_IDS=Q2/g) || []).length === 2
    && !run.stdout.includes('FETCH_IDS=Q1'));
  const published = pep.readJsonMaybeGz(outfile);
  check('unresolved source records do not become a false complete artifact', published.partial && published.expected === 2 && published.count === 1);
  const saved = pep.readCheckpoint(cpfile);
  check('the checkpoint records the progress this link started from', saved.progressAtStart === 0);
  // The same checkpoint past the cap: refused by the real CLI once a link has
  // banked nothing, before any request is made.
  pep.writeCheckpoint(cpfile, { ...saved, resumeCount: 12, progressAtStart: pep.labelProgress(saved.names, saved.positions) });
  const stuck = spawnSync(process.execPath,
    ['--import', pathToFileURL(preload).href, 'scripts/pep-worldwide.mjs', 'harvest', outfile],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 15000, env: { ...process.env, PEP_FLOOR: '1', PEP_MAX_RESUMES: '12' } });
  check('the real CLI refuses a stuck harvest past the cap without fetching',
    stuck.status === 1 && stuck.stderr.includes('REFUSING to resume') && !stuck.stdout.includes('FETCH_IDS'));
  // An older checkpoint at the cap, with no recorded progress, continues.
  const legacy = { ...saved, resumeCount: 12 };
  delete legacy.progressAtStart;
  pep.writeCheckpoint(cpfile, legacy);
  check('current person-name progress is preserved in the checkpoint', new Map(saved.names).get('Q1').name === 'Synthetic Published One');
  // Complete the same checkpoint. Office work must still run after names.
  writeFileSync(preload, 'globalThis.fetch = ' + (async function (url) {
    const u = new URL(url);
    if (u.hostname === 'www.wikidata.org') {
      const ids = u.searchParams.get('ids').split('|');
      console.log('LABEL_IDS=' + ids.join(','));
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ entities: Object.fromEntries(ids.map(id =>
          [id, { id, labels: { en: { value: id === 'Q2' ? 'Synthetic Person Two' : 'Synthetic Office' } } }])) }) };
    }
    if (u.hostname === 'query.wikidata.org') return {
      ok: true, status: 200, headers: { get: () => null },
      json: async () => ({ results: { bindings: [] } }),
    };
    throw new Error('Unexpected network');
  }).toString() + ';');
  const done = spawnSync(process.execPath,
    ['--import', pathToFileURL(preload).href, 'scripts/pep-worldwide.mjs', 'harvest', outfile],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 15000,
      env: { ...process.env, PEP_FLOOR: '1', PEP_SHARD_COUNT: '1', PEP_SHARD_INDEX: '0', PEP_TIME_BUDGET_MIN: '100', PEP_MAX_RESUMES: '12' } });
  assert.ifError(done.error);
  if (done.status !== 0) console.error(done.stdout + done.stderr);
  check('a checkpoint left at the cap by the old rule finishes', done.status === 0 && done.stdout.includes('resume 13/12'));
  check('completed person-name pass still runs optional office enrichment',
    done.status === 0 && done.stdout.includes('LABEL_IDS=Q100'));
  check('missing person is fetched before office labels on a successful resume',
    done.stdout.indexOf('LABEL_IDS=Q2') >= 0
    && done.stdout.indexOf('LABEL_IDS=Q2') < done.stdout.indexOf('LABEL_IDS=Q100'));
  const complete = pep.readJsonMaybeGz(outfile);
  check('office enrichment retains every newly completed person name',
    complete.count === 2 && !complete.partial
    && complete.entries.some(e => e.qid === 'Q2' && e.name === 'Synthetic Person Two'));
} finally { rmSync(dir, { recursive: true, force: true }); }
// A holder batch Wikidata refused must be asked for again on the next run. The
// checkpoint used to keep only the count, so every resume failed for ever.
{
  const next = { classIdx: 2, posIdx: 2 };
  const posByClass = new Map([['head-of-state', ['Q100', 'Q101']], ['head-of-government', ['Q102']], ['minister', ['Q103', 'Q104', 'Q105']]]);
  const holderRows = [{ person: 'Q1', pos: 'Q100', end: '', classKey: 'head-of-state' }];
  const owed = o => pep.owedHolderBatches({ batchFailed: 1, classBatchFailed: { minister: 1 }, phase: 'holders', next, posByClass, holderRows, ...o });
  check('an old checkpoint rebuilds the owed batch from swept offices with no rows, not unswept ones',
    JSON.stringify(owed({})) === JSON.stringify([{ classKey: 'minister', qids: ['Q103', 'Q104'] }]));
  check('a clean checkpoint owes nothing', owed({ batchFailed: 0, classBatchFailed: {} }).length === 0);
  check('a new checkpoint names its own owed batches',
    owed({ failedBatches: [{ classKey: 'minister', qids: ['Q104'] }] })[0].qids.join() === 'Q104');
  check('failures that cannot be accounted for are never treated as settled',
    owed({ batchFailed: 2 }) === null
    && owed({ classBatchFailed: { minister: 5 }, batchFailed: 5 }) === null
    && owed({ classBatchFailed: { unknown: 1 } }) === null
    && owed({ phase: 'labels' }) === null
    && owed({ batchFailed: 2, failedBatches: [{ classKey: 'minister', qids: ['Q104'] }] }) === null
    && owed({ failedBatches: [{ classKey: 'minister', qids: ['Q999'] }] }) === null);

  const dir2 = mkdtempSync(join(tmpdir(), 'pep-owed-'));
  try {
    const outfile = join(dir2, 'pep.json'), cpfile = pep.checkpointPath(outfile), preload = join(dir2, 'stub.mjs');
    const pos = pep.PEP_ROOT_CLASSES.map((c, i) => 'Q' + (100 + i));
    const bank = () => pep.writeCheckpoint(cpfile, { v: 1, phase: 'holders', sinceIso: stamp, harvestedAt: stamp, resumeCount: 4,
      positions: pep.PEP_ROOT_CLASSES.map((c, i) => [pos[i], { label: 'Office', country: 'X', classKey: c.key }]),
      posByClass: pep.PEP_ROOT_CLASSES.map((c, i) => [c.key, [pos[i]]]),
      holderRows: pep.PEP_ROOT_CLASSES.flatMap((c, i) => c.key === 'minister' ? [] : [{ person: 'Q1', pos: pos[i], end: '', classKey: c.key }]),
      classHolders: Object.fromEntries(pep.PEP_ROOT_CLASSES.filter(c => c.key !== 'minister').map(c => [c.key, 1])),
      classBatchFailed: { minister: 1 }, batchTotal: pos.length, batchFailed: 1,
      next: { classIdx: pep.PEP_ROOT_CLASSES.length - 1, posIdx: 1 } });
    const minister = pos[pep.PEP_ROOT_CLASSES.findIndex(c => c.key === 'minister')];
    const harvest = answer => {
      writeFileSync(preload, `const real = setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, ms > 60000 ? ms : 0, ...a);
globalThis.fetch = async url => { const u = new URL(url); const json = body => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body });
  if (u.hostname === 'www.wikidata.org') return json({ entities: Object.fromEntries(u.searchParams.get('ids').split('|').map(id => [id, { id, labels: { en: { value: 'Synthetic ' + id } } }])) });
  const q = u.searchParams.get('query'); if (!q.includes('wd:${minister}')) return json({ results: { bindings: [] } });
  console.log('OWED_QUERY'); return ${answer}; };\n`);
      const r = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, 'scripts/pep-worldwide.mjs', 'harvest', outfile],
        { cwd: process.cwd(), encoding: 'utf8', timeout: 15000,
          env: { ...process.env, PEP_FLOOR: '1', PEP_SHARD_COUNT: '1', PEP_SHARD_INDEX: '0', PEP_TIME_BUDGET_MIN: '100', PEP_MAX_RESUMES: '12' } });
      assert.ifError(r.error);
      return r;
    };
    bank();
    const refused = harvest("{ ok: false, status: 403, headers: { get: () => null } }");
    check('a batch Wikidata still refuses keeps the harvest red and writes no list',
      refused.status === 1 && /REFUSING to write/.test(refused.stderr) && !existsSync(outfile));
    check('the refused run leaves the checkpoint for the next one', pep.readCheckpoint(cpfile).batchFailed === 1);
    const hollow = harvest("json({ results: { bindings: [] } })");
    check('a required class that is still empty after the retry is refused as hollow',
      hollow.status === 1 && /minister yielded ZERO holders after every batch was answered/.test(hollow.stderr));
    const row = `{ person: { type: 'uri', value: 'http://www.wikidata.org/entity/Q2' }, pos: { type: 'uri', value: 'http://www.wikidata.org/entity/${minister}' } }`;
    const healed = harvest(`json({ results: { bindings: [${row}] } })`);
    if (healed.status !== 0) console.error(healed.stdout + healed.stderr);
    check('the owed batch is asked for again and its people reach the published list',
      healed.status === 0 && healed.stdout.includes('1/1 owed holder batch(es) recovered')
      && pep.readJsonMaybeGz(outfile).entries.some(e => e.qid === 'Q2') && !pep.readJsonMaybeGz(outfile).partial);
  } finally { rmSync(dir2, { recursive: true, force: true }); }
}
// Retry the real fetch boundary without network traffic or wall-clock sleeps.
{
  const original = globalThis.fetch;
  const delays = [];
  const wait = async ms => { delays.push(ms); };
  const success = { entities: { Q2: { id: 'Q2', labels: { en: { value: 'Synthetic Person' } } } } };
  const response = (body, retryAfter = null, status = 200) => ({
    ok: status === 200, status, headers: { get: () => retryAfter }, json: async () => body,
  });
  let requests = 0;
  try {
    globalThis.fetch = async () => { requests++; return requests === 1
      ? response({ error: { code: 'maxlag', lag: 9.8 } }, '9') : response(success); };
    const recovered = await pep.fetchJson('https://www.wikidata.org/w/api.php', { tries: 2, wait });
    check('HTTP 200 maxlag retries the same batch and returns recovered entities', requests === 2 && recovered === success);
    check('maxlag honors Retry-After and does not sleep after recovery', delays.length === 1 && delays[0] === 9000);
    requests = 0; delays.length = 0;
    globalThis.fetch = async () => { requests++; return response({ error: { code: 'maxlag' } }); };
    await assert.rejects(pep.fetchJson('https://www.wikidata.org/w/api.php', { tries: 3, wait }), /maxlag/);
    check('persistent maxlag terminates at the retry budget without a false empty batch', requests === 3);
    check('headerless maxlag backs off at least five seconds and has no final sleep', delays.join(',') === '5000,10000');
    requests = 0; delays.length = 0;
    globalThis.fetch = async () => { requests++; return requests === 1
      ? response({ errors: [{ code: 'ratelimited' }], entities: success.entities }, '7') : response(success); };
    const modern = await pep.fetchJson('https://www.wikidata.org/w/api.php', { tries: 2, wait });
    check('modern API errors are retried even when the payload also contains entities', requests === 2 && modern === success && delays[0] === 7000);
    requests = 0; delays.length = 0;
    globalThis.fetch = async () => { requests++; return response({ error: { code: 'badvalue' } }); };
    await assert.rejects(pep.fetchJson('https://www.wikidata.org/w/api.php', { tries: 1, wait }), /badvalue/);
    check('other API errors are never returned as successful data', requests === 1 && delays.length === 0);
    requests = 0; delays.length = 0;
    globalThis.fetch = async () => { requests++; return requests === 1
      ? response(null, '8', 429) : response(success); };
    const throttled = await pep.fetchJson('https://www.wikidata.org/w/api.php', { tries: 2, wait });
    check('HTTP throttling still recovers with bounded Retry-After', requests === 2 && throttled === success && delays[0] === 8000);
    requests = 0; delays.length = 0;
    globalThis.fetch = async () => { requests++; return response({ error: { code: 'maxlag' } }, '99999999'); };
    await assert.rejects(pep.fetchJson('https://www.wikidata.org/w/api.php', { tries: 2, wait }), /maxlag/);
    check('a hostile retry header cannot schedule an unbounded wait', delays.length === 1 && delays[0] === 900000);
  } finally { globalThis.fetch = original; }
}
// Exercise the exact publication loop in a disposable, offline Git index.
{
  const workflow = readFileSync(new URL('../.github/workflows/sanctions-screen.yml', import.meta.url), 'utf8');
  const persist = workflow.split('      - name: Persist screening + case state (screen-state branch)')[1]
    .split('      - name: Refresh runtime assurance watchdog')[0];
  check('unfinished screens cannot publish over existing runtime evidence',
    persist.includes("if: always() && steps.screen.outcome == 'success' && steps.screen.outputs.screen_error != 'true'"));
  check('a failed case-delivery step does not prevent preserving completed screening state',
    !persist.includes('steps.cases.outcome'));
  check('the state publisher cannot force-push over a concurrent update', !/git push\s+--force\b/.test(persist));
  const loop = persist.match(/            for f in "\$\{files\[@\]\}"; do\n[\s\S]*?            done/);
  check('the production file-publication loop is present', !!loop);
  const work = mkdtempSync(join(tmpdir(), 'screen-retain-'));
  const run = (command, args, options = {}) => {
    const result = spawnSync(command, args, { cwd: work, encoding: 'utf8', timeout: 10000, ...options });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout.trim();
  };
  try {
    run('git', ['init', '--quiet']);
    writeFileSync(join(work, 'report.json'), '{"operational":false,"generatedAt":"2026-09-29T11:21:16.658Z"}');
    writeFileSync(join(work, 'badge.svg'), '<svg>degraded</svg>');
    run('git', ['add', 'report.json', 'badge.svg']);
    const initial = run('git', ['write-tree']);
    const env = { ...process.env, GIT_INDEX_FILE: join(work, '.git', 'publication-index') };
    run('git', ['read-tree', initial], { env });
    rmSync(join(work, 'report.json')); rmSync(join(work, 'badge.svg'));
    run('bash', ['-e', '-c', 'files=(report.json badge.svg)\n' + loop[0]], { env });
    check('absent report and badge outputs preserve the complete prior tree',
      run('git', ['write-tree'], { env }) === initial);
    writeFileSync(join(work, 'report.json'), '{"operational":false,"generatedAt":"2026-09-29T13:30:00.000Z"}');
    run('bash', ['-e', '-c', 'files=(report.json badge.svg)\n' + loop[0]], { env });
    check('a replacement report does not erase an absent badge',
      run('git', ['show', ':badge.svg'], { env }) === '<svg>degraded</svg>');
    const replacement = JSON.parse(run('git', ['show', ':report.json'], { env }));
    check('new evidence replaces only its own output and keeps its actual verdict',
      replacement.generatedAt === '2026-09-29T13:30:00.000Z' && replacement.operational === false);
  } finally { rmSync(work, { recursive: true, force: true }); }
}
/* The PEP persist step, run for real against a throwaway remote. On 22 Dec 2026
   a planned pause published its own person-complete list, the step read that as
   "somebody finished the harvest" and deleted the checkpoint, and the resume run
   began again from zero. */
{
  const wfText = readFileSync(process.env.PEP_WORKFLOW_UNDER_TEST
    || new URL('../.github/workflows/pep-worldwide.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const script = (wfText.split('      - name: Persist the artifact + checkpoint')[1] || '')
    .split('\n        run: |\n')[1].split('\n\n      - name:')[0].replace(/^ {10}/gm, '');
  const list = (tag, partial = false) => JSON.stringify({ count: 3, partial, tag });
  const ART = 'data/pep-worldwide.json', CP = 'data/pep-worldwide-checkpoint.json';
  const pausedLink = ({ ours, theirs }) => {
    const box = mkdtempSync(join(tmpdir(), 'pep-persist-'));
    const sh = (cwd, cmd, env = {}) => spawnSync('bash', ['-e', '-c', cmd], { cwd, encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: join(box, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...env } });
    const remote = join(box, 'remote.git'), work = join(box, 'work'), out = join(box, 'out');
    writeFileSync(join(box, 'gitconfig'), '[user]\n\tname = t\n\temail = t@example.com\n[url "' + remote
      + '"]\n\tinsteadOf = https://x-access-token:t@github.com/o/r.git\n');
    writeFileSync(out, '');
    const setup = sh(box, 'git init -q --bare remote.git; git init -q -b main work; cd work; git remote add origin "$REMOTE"; '
      + 'mkdir data; printf %s "$OLD" > ' + ART + '; git add .; git commit -qm start; '
      + 'git push -q origin main main:refs/heads/pep-worldwide-state; '
      + 'if [ -n "$THEIRS" ]; then printf %s "$THEIRS" > ' + ART + '; git commit -qam other; git push -q origin HEAD:refs/heads/pep-worldwide-state; git reset -q --hard main~1; fi; '
      + 'printf %s "$OURS" > ' + ART + '; printf paused > ' + CP,
    { REMOTE: remote, OLD: list('old'), OURS: ours, THEIRS: theirs || '' });
    const sha = sh(work, 'printf %s "$OLD" | sha256sum | cut -d" " -f1', { OLD: list('old') }).stdout.trim();
    const run = sh(work, script, { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out, PEP_BASELINE_ARTIFACT_SHA: sha });
    const show = (f) => { const r = sh(work, 'git --git-dir="$REMOTE" show pep-worldwide-state:' + f, { REMOTE: remote }); return r.status === 0 ? r.stdout : null; };
    const res = { ok: setup.status === 0 && run.status === 0, art: show(ART), cp: show(CP), superseded: /superseded=1/.test(readFileSync(out, 'utf8')) };
    if (!res.ok) console.log(setup.stderr + run.stdout + run.stderr);
    rmSync(box, { recursive: true, force: true });
    return res;
  };
  const own = pausedLink({ ours: list('ours') });
  check('PEP persist: a pause after publishing our own complete list KEEPS the checkpoint',
    own.ok && own.cp === 'paused' && own.art === list('ours') && !own.superseded);
  const idle = pausedLink({ ours: list('old') });
  check('PEP persist: a pause with the list unchanged keeps the checkpoint',
    idle.ok && idle.cp === 'paused' && idle.art === list('old') && !idle.superseded);
  const beaten = pausedLink({ ours: list('ours', true), theirs: list('theirs') });
  check('PEP persist: a list another writer finished meanwhile is kept and our checkpoint is dropped',
    beaten.ok && beaten.cp === null && beaten.art === list('theirs') && beaten.superseded);
  const partial = pausedLink({ ours: list('ours'), theirs: list('theirs', true) });
  check('PEP persist: a PARTIAL list from another writer never costs us the checkpoint',
    partial.ok && partial.cp === 'paused' && !partial.superseded);
}

console.log('runtime-priority: ' + checks + ' checks passed');
