#!/usr/bin/env node
/* Worldwide PEP list harvester — free, license-clean (Wikidata, CC0), zero deps.

   There is no genuinely free, commercial-use PEP list — the good feeds are
   licensed, and the OpenSanctions PEP set is non-commercial. Wikidata is the
   one worldwide, machine-readable, CC0 source of who holds PEP-grade public
   office. This module harvests it into a screenable LIST (a real recall
   surface, unlike the per-name wbsearchentities signal that stays as a
   second net):

     Phase 1  per PEP root class, enumerate position items (P279* subclass
              walk — cheap, seconds each);
     Phase 2  per batch of position QIDs (VALUES clause), fetch holders via
              p:P39 statements at BestRank, keeping current holders and
              those whose tenure ended within the recency window (P582);
     Phase 3  per chunk of person QIDs, pull labels + aliases in EVERY
              language via wbgetentities — Arabic/Cyrillic/Han names feed
              the matcher's transliteration nets.

   WDQS discipline (the reason for this shape): the query service kills
   queries at 60s, and LIMIT/OFFSET paging is unreliable without ORDER BY
   (which itself blows the budget on large sets). So: no monolithic query,
   no OFFSET — the query space is partitioned (class → position batch) so
   every request returns a complete small result. Serial execution with
   backoff honoring Retry-After; a descriptive User-Agent per Wikimedia
   policy.

   Degrade loudly: a failed batch after retries fails the harvest; a
   non-optional root class with zero holders fails the harvest; a harvest
   that shrinks past the floor/shrink guards refuses to overwrite the
   previous artifact. The daily screen only ever reads the committed
   artifact — a broken harvest can never silently thin the screened list.

   Resumable: GitHub-hosted runners repeatedly died abnormally 1-3h into
   the serial WDQS-polite sweep (job frozen mid-step, logs gone), so the
   harvest is time-budgeted — at PEP_TIME_BUDGET_MIN it writes a checkpoint
   (positions, holder rows, label progress) and exits RESUME_EXIT_CODE; the
   workflow commits the checkpoint to the state branch and re-dispatches
   itself, and the next run resumes exactly where this one paused. Resumes
   are bounded: past PEP_MAX_RESUMES a harvest continues only while each link
   banks new names or offices, and never past twice that number. One that
   cannot converge fails loudly instead of dispatching forever.

   Usage: node scripts/pep-worldwide.mjs harvest <outfile>
   Pure helpers are exported for the unit suite; only harvest() networks. */
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { retryAfterDelayMs, MAX_RETRY_AFTER_MS } from './runtime-recovery.mjs';

export const PEP_LIST_NAME = 'PEP (Worldwide — Wikidata)';
export const SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql';
export const WD_API = 'https://www.wikidata.org/w/api.php';
const UA = 'HawkeyeSterling-PEPHarvest/1.0 (compliance screening; contact via repo)';

/* PEP-grade root position classes. `optional: true` marks classes whose QID
   still needs live verification — zero holders there is reported, never
   fatal, until a first green harvest promotes them. FATF PEP definition
   coverage: heads of state/government, senior politicians (ministers,
   legislators, governors), senior judicial (supreme court), central bank,
   ambassadors. */
export const PEP_ROOT_CLASSES = [
  { key: 'head-of-state', label: 'Head of state', qid: 'Q48352' },
  { key: 'head-of-government', label: 'Head of government', qid: 'Q2285706' },
  { key: 'minister', label: 'Government minister', qid: 'Q83307' },
  { key: 'legislator', label: 'Member of parliament', qid: 'Q486839' },
  { key: 'governor', label: 'Governor', qid: 'Q132050' },
  { key: 'ambassador', label: 'Ambassador', qid: 'Q121998', optional: true },
  { key: 'supreme-court-judge', label: 'Supreme court judge', qid: 'Q589298', optional: true },
  { key: 'central-bank-governor', label: 'Central bank governor', qid: 'Q28598677', optional: true },
  /* FATF senior government & judicial officials — prominent, one/few-per-country
     roles (never flood-prone like a generic "mayor"/"CEO" class would). Added
     optional so the harvest itself is the QID check: a wrong/empty QID logs
     "zero holders — pending live verification" and the run stays green, exactly
     as the trio above was introduced. ombudsman (Q169180) is cross-verified;
     the prosecutor/auditor QIDs are best-effort pending the first live sweep. */
  { key: 'ombudsman', label: 'Ombudsman', qid: 'Q169180', optional: true },
  { key: 'prosecutor-general', label: 'Attorney/Prosecutor general', qid: 'Q1501926', optional: true },
  { key: 'auditor-general', label: 'Auditor general (head of supreme audit institution)', qid: 'Q5785176', optional: true },
];

export const RECENCY_MONTHS = Number(process.env.PEP_RECENCY_MONTHS) || 24;
/* Positions per holders VALUES query. Smaller = each query returns fewer rows
   and stays under the WDQS 60s hard kill (the 150 default timed out a late
   batch and aborted a 62-minute harvest on 2026-08-05). */
export const HOLDER_BATCH = Number(process.env.PEP_HOLDER_BATCH) || 60;
/* Straight failures in the retry pass that mean "refused", not "unlucky". */
export const HOLDER_RETRY_STREAK = 5;
export const LABEL_CHUNK = 50;
/* Label chunks are fetched CONCURRENTLY. The names phase is one wbgetentities
   round-trip per 50 persons — 8,445 of them for the 422,231 people the first
   live harvest found holding office — and a measured chain link banked only
   411 of those chunks inside its 40-min budget. Sequentially that is ~13 more
   links against a 12-resume cap: a harvest that provably never converges, and
   the chain died of it three times. The requests are independent (results land
   in a QID-keyed Map, order irrelevant), so a modest window turns the phase
   from hours into minutes.

   Measured on the first link that completed cleanly: at concurrency 5 a
   250-person window took ~30s (101 min banked 50,750 of 422,231 names).

   That link's log ALSO shows 64 HTTP 429s with backoff — Wikidata rate-limits
   this client, so widening the window inside ONE job fights the limiter rather
   than the latency and has a ceiling.

   The ceiling is a CLIFF, and the value below is where the measurements put it.
   5 and 10 both banked ~50,000 names per link; on that "no gain, no harm"
   reading the window was widened to 20, and 20 collapses. The 07:16 link's log
   is unambiguous: 773 HTTP 429s, Retry-After pinned at 59-60s, every chunk
   exhausting all six attempts, ~7,700 people requested and not one name banked
   in 53 minutes. Twenty simultaneous requests per client is over the line
   Wikimedia's API etiquette draws, and the limiter stops answering rather than
   slowing down. Back to the value with evidence behind it. Raise this only
   against a measured link, never on an absence of harm.

   maxlag=5 rides every request and a 429 lands in fetchJson's retry-after
   backoff, so ordinary throttling degrades into a slower harvest rather than a
   failed one, and PEP_LABEL_CONCURRENCY dials it further back from repo
   variables with no code change. The variable is clamped to the measured-safe
   ceiling: it can only ever make the harvest politer, because the failure mode
   in the other direction is a client that gets no answers at all, and no repo
   setting should be able to reach it without the evidence a code change asks
   for. The lever that actually beats a per-client limit is more CLIENTS — see
   PEP_SHARD_COUNT below. */
export const LABEL_CONCURRENCY_MAX = 10;
export const LABEL_CONCURRENCY = Math.min(
  LABEL_CONCURRENCY_MAX, Number(process.env.PEP_LABEL_CONCURRENCY) || 5);
export const LABEL_WINDOW = LABEL_CHUNK * LABEL_CONCURRENCY;

/* Sharding — the lever that beats a per-client rate limit, because each shard
   runs on its OWN GitHub runner and is therefore its own client with its own
   rate budget. Shard i labels the people whose position in the list is
   congruent to i mod COUNT: a stable, gapless partition needing no coordination
   between shards, so they never contend and none can miss or duplicate a
   person. COUNT=1 (the default) is exactly the single-job behaviour, so nothing
   changes for the ordinary weekly harvest.

   Shards deliberately do NOT push to the state branch — concurrent force-pushes
   to one ref would race and silently drop work. Each writes its slice of names
   to its own pep-shard-<i> branch and a separate merge step assembles the
   dataset from all of them. PEP_SHARD_RUN stamps the slice with the run that
   produced it so the merge can tell a fresh slice from a branch left behind by
   an earlier, failed run. */
export const PEP_SHARD_COUNT = Math.max(1, Number(process.env.PEP_SHARD_COUNT) || 1);
export const PEP_SHARD_INDEX = Math.max(0, Number(process.env.PEP_SHARD_INDEX) || 0);
export const PEP_SHARD_RUN = process.env.PEP_SHARD_RUN || '';

/* The people this shard is responsible for. Every QID lands in exactly one
   shard and every shard sees the same list in the same order, so the union over
   all shards is the input list with nothing lost and nothing counted twice. */
export function shardOf(qids, index = PEP_SHARD_INDEX, count = PEP_SHARD_COUNT) {
  if (count <= 1) return qids;
  return qids.filter((_, i) => i % count === index);
}

/* Offices still missing context, among those that actually have a holder. Same
   drive-from-the-remainder rule as pendingLabels: a pass that was cut short by
   a budget pause resumes on what is still missing rather than being skipped
   wholesale or redone from the top. `want` selects the field — offices needing
   a name, or offices needing a country. */
export function pendingOffices(positions, holderRows, want = 'label') {
  const held = new Set(holderRows.map(r => r.pos));
  const out = [];
  for (const q of held) {
    const p = positions.get(q);
    if (p && !p[want]) out.push(q);
  }
  return out;
}

/* Who this runner still has to label. The labels phase is driven by THIS, never
   by a saved position, and that is a recall guarantee rather than a tidiness
   one: a chunk whose retries all 429'd returns null and leaves its 50 people
   unnamed, so a resume that marched past a saved index would never look at them
   again and they would drop out of the PEP list permanently — screening clean
   forever after. Driving from the remainder retries them for free (anyone
   already named is skipped), which makes the phase monotone: a resume can only
   ever ADD names.

   The shard partition is taken off the FULL list before the filter, so every
   shard computes the same partition regardless of what each has banked. */
export function pendingLabels(allQids, names, { count = PEP_SHARD_COUNT, index = PEP_SHARD_INDEX } = {}) {
  const mine = count > 1 ? shardOf(allQids, index, count) : allQids;
  return mine.filter(q => !hasScreenableName(names.get(q)));
}

/* Merge shard name-slices back into one map. Later shards never overwrite an
   earlier shard's entry for the same QID — by construction they cannot collide,
   and if a re-run ever did produce an overlap the first (already-verified)
   value wins rather than a half-written one. */
export function mergeShardNames(slices) {
  const names = new Map();
  for (const slice of slices) {
    for (const [qid, nm] of slice || []) {
      if (!hasScreenableName(names.get(qid)) && hasScreenableName(nm)) names.set(qid, nm);
    }
  }
  return names;
}
/* A final worldwide PEP artifact is only complete when every holder batch
   answered. Count/shrink gates cannot prove identity-level continuity: newly
   discovered people can numerically offset people lost in a failed batch.
   Therefore the final harvest fails closed on ANY holder-batch failure.
   This constant remains exported for compatibility and evidence, but is pinned
   to zero by design rather than being operator-relaxable. */
export const PEP_MAX_BATCH_FAIL_PCT = 0;
/* Refuse-to-overwrite guards: an absolute floor plus a relative-shrink gate
   vs the previous artifact (a half-empty harvest is an outage upstream, not
   a mass global de-listing). */
export const PEP_FLOOR = Number(process.env.PEP_FLOOR) || 5000;
export const PEP_SHRINK_PCT = Number(process.env.PEP_SHRINK_PCT) || 0.6;
/* Time-budget resumability. The 40-min budget existed to duck an "abnormal
   runner death" at ~62 min — which turned out not to be runner fragility at
   all: harden-runner's egress block was denying GitHub's own hosted-compute
   watchdog (hosted-compute-watchdog-prod-<region>.githubapp.com), and a runner
   that cannot answer its watchdog gets reclaimed on a fixed timer. Three links
   died at 62m49s / 63m43s / ~63m with their step frozen mid-flight and the logs
   never uploaded — the signature of reclamation, not of a crash.

   With the watchdog allowed (every egress-blocked workflow now permits
   *.githubapp.com) that ceiling is gone, so the budget no longer has to hide
   under it. The remaining labels work is ~1,600 concurrent windows — roughly
   40-50 min — so a budget comfortably above that lets ONE link finish instead
   of pausing and handing off. The pause still exists and still works; it is now
   a safety net for a genuinely long harvest rather than the normal path. */
export const PEP_TIME_BUDGET_MIN = Number(process.env.PEP_TIME_BUDGET_MIN) || 100;
export const PEP_MAX_RESUMES = Number(process.env.PEP_MAX_RESUMES) || 12;
export const RESUME_EXIT_CODE = 75;   // EX_TEMPFAIL — planned pause, not a failure

export function checkpointPath(outfile) {
  return outfile.replace(/\.json$/i, '') + '-checkpoint.json';
}

/* The checkpoint is GZIPPED on disk. It holds every holder row and, in the
   labels phase, every banked person's names in EVERY language — the first live
   harvest reached 60MB of holder rows alone (~809k rows) and the names payload
   projects to several hundred MB. GitHub REFUSES a push containing a file over
   100MB, so an uncompressed checkpoint would take the whole chain down at the
   exact moment it had the most work banked. JSON of this shape compresses
   ~10-15x, which keeps the file far under the limit WITHOUT cutting harvest
   scope (no recall is traded for it). zlib is stdlib — no runtime dependency.

   Reads accept BOTH formats (gzip magic 1f 8b, else plain JSON) so a checkpoint
   written before this change still resumes instead of being discarded as
   "unrecognized" — losing hours of banked WDQS work. The path keeps its .json
   name: the workflow's overlay/persist steps address it literally, and git
   handles the binary content fine.

   The ARTIFACT gets the same treatment for the same reason: measured against
   the first live harvest (20,550 persons banked, 259 bytes of names each), the
   finished dataset projects to ~135MB for 422k persons — over the same 100MB
   push limit. Compressing it keeps every alias (recall is never traded for
   file size); readJsonMaybeGz is what every consumer uses to read it. */
export function readJsonMaybeGz(file) {
  const buf = readFileSync(file);
  const text = (buf[0] === 0x1f && buf[1] === 0x8b) ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
  return JSON.parse(text);
}
export function writeJsonGz(file, obj) {
  writeFileSync(file, gzipSync(Buffer.from(JSON.stringify(obj), 'utf8')));
}
export const readCheckpoint = readJsonMaybeGz;
export const writeCheckpoint = writeJsonGz;

/* How much label work a checkpoint holds: names banked plus office labels and
   countries filled in. Stored at the start of a link, so the next link can tell
   a slow harvest from a stuck one. */
export function labelProgress(names, positions) {
  let n = names.length;
  for (const [, p] of positions) n += (p && p.label ? 1 : 0) + (p && p.country ? 1 : 0);
  return n;
}

/* Past the soft cap, did the link that wrote this checkpoint get anywhere? On
   24 Dec 2026 a throttled but healthy harvest was refused with about 29,000 of
   424,002 names left. Only the labels phase qualifies. A checkpoint written
   before progress was recorded gets one more link, which records it. */
function stillConverging(cp) {
  if (cp.phase !== 'labels') return false;
  if (cp.progressAtStart === undefined) return true;
  return Number.isFinite(cp.progressAtStart)
    && labelProgress(Array.isArray(cp.names) ? cp.names : [], Array.isArray(cp.positions) ? cp.positions : []) > cp.progressAtStart;
}

/* Can this checkpoint be resumed? Three outcomes: resume it (ok), silently
   start fresh (not ok, not fatal — unrecognized shape or a stale leftover
   from a previous weekly cycle), or REFUSE loudly (fatal — past the cap and
   the last link banked nothing, or past twice the cap whatever it banked;
   re-dispatching again would loop instead of surfacing the failure). */
export function checkpointUsable(cp, { maxResumes = PEP_MAX_RESUMES, nowMs = Date.now() } = {}) {
  if (!cp || cp.v !== 1 || !Number.isFinite(Date.parse(cp.sinceIso))
    || !Number.isFinite(Date.parse(cp.harvestedAt)) || !cp.phase) {
    return { ok: false, fatal: false, reason: 'unrecognized checkpoint shape — starting fresh' };
  }
  const age = nowMs - Date.parse(cp.harvestedAt);
  if (!(age >= 0) || age > 7 * 86400000) {
    return { ok: false, fatal: false, reason: 'checkpoint is stale (harvest began over 7 days ago) — starting fresh' };
  }
  const resume = (cp.resumeCount || 0) + 1;
  if (resume > maxResumes * 2) {
    return { ok: false, fatal: true, reason: `already resumed ${cp.resumeCount} times without completing (hard limit ${maxResumes * 2}) — investigate before re-dispatching` };
  }
  if (resume > maxResumes && !stillConverging(cp)) {
    return { ok: false, fatal: true, reason: `already resumed ${cp.resumeCount} times without completing (max ${maxResumes}) — the harvest is not converging; investigate before re-dispatching` };
  }
  return { ok: true, fatal: false, reason: '' };
}

/* Which holder batches are still owed, as [{ classKey, qids }].

   A checkpoint used to bank only the NUMBER of failed batches. Once Wikidata
   had refused some (HTTP 403 for hours on 21 Dec 2026), every resume restored
   that number, swept the rest cleanly and was refused by the zero-missed gate
   again, for ever: nothing recorded which offices to ask for a second time.

   New checkpoints carry the batches themselves. For an older one they are
   rebuilt from its own evidence: a failed batch banked no rows, so every office
   it held is among the already-swept offices of that class with no holder row.
   That set also contains offices that genuinely have no recent holder; asking
   for those again returns nothing and cannot duplicate a row.

   Returns null when the recorded failures cannot be accounted for, so the
   caller starts a fresh sweep instead of trusting (or looping on) the gap. */
export function owedHolderBatches({ batchFailed, classBatchFailed, failedBatches, phase, next, posByClass, holderRows }) {
  if (!batchFailed) return [];
  if (phase !== 'holders') return null;
  if (Array.isArray(failedBatches)) {
    const out = [];
    for (const b of failedBatches) {
      const classKey = String(b && b.classKey || '');
      const known = new Set(posByClass.get(classKey) || []);
      const qids = (Array.isArray(b && b.qids) ? b.qids : []).map(cleanQid);
      if (!qids.length || qids.some(q => !q || !known.has(q))) return null;
      out.push({ classKey, qids });
    }
    return out.length === batchFailed ? out : null;
  }
  const counted = Object.values(classBatchFailed).reduce((a, n) => a + n, 0);
  if (counted !== batchFailed) return null;
  const answered = new Set(holderRows.map(r => r.classKey + '|' + r.pos));
  const out = [];
  for (const [classKey, lost] of Object.entries(classBatchFailed)) {
    if (!lost) continue;
    const ci = PEP_ROOT_CLASSES.findIndex(c => c.key === classKey);
    if (ci < 0 || ci > next.classIdx) return null;
    const all = posByClass.get(classKey) || [];
    const swept = ci === next.classIdx ? all.slice(0, next.posIdx) : all;
    const silent = swept.filter(q => !answered.has(classKey + '|' + q));
    const batches = [];
    for (let i = 0; i < silent.length; i += HOLDER_BATCH) batches.push({ classKey, qids: silent.slice(i, i + HOLDER_BATCH) });
    if (batches.length < lost) return null;
    out.push(...batches);
  }
  return out;
}

/* Rebuild harvest state from a checkpoint, REVALIDATING every value that can
   reach a query URL. The checkpoint rides a repo branch, so a poisoned or
   corrupted file must not be able to steer SPARQL/API requests: QIDs are
   re-derived through their numeric part (invalid entries drop), timestamps
   re-derive through Date.parse, counters and indices coerce to numbers.
   (Also the CodeQL js/outbound-network-request-with-dynamic-url guard.) */
const QID_RE = /^Q\d+$/;
const cleanQid = q => (typeof q === 'string' && QID_RE.test(q)) ? 'Q' + String(Number(q.slice(1))) : null;
export function restoreCheckpoint(cp) {
  const positions = new Map();
  for (const [q, p] of Array.isArray(cp.positions) ? cp.positions : []) {
    const qid = cleanQid(q);
    if (qid && p) positions.set(qid, { label: String(p.label || ''), country: String(p.country || ''), classKey: String(p.classKey || '') });
  }
  const posByClass = new Map();
  for (const [k, arr] of Array.isArray(cp.posByClass) ? cp.posByClass : []) {
    posByClass.set(String(k), (Array.isArray(arr) ? arr : []).map(cleanQid).filter(Boolean));
  }
  const holderRows = [];
  for (const r of Array.isArray(cp.holderRows) ? cp.holderRows : []) {
    const person = cleanQid(r && r.person), pos = cleanQid(r && r.pos);
    if (person && pos) holderRows.push({ person, pos, end: String(r && r.end || ''), classKey: String(r && r.classKey || '') });
  }
  const classHolders = {};
  for (const [k, v] of Object.entries(cp.classHolders || {})) classHolders[String(k)] = Number(v) || 0;
  const classBatchFailed = {};
  for (const [k, v] of Object.entries(cp.classBatchFailed || {})) classBatchFailed[String(k)] = Number(v) || 0;
  const phase = cp.phase === 'labels' ? 'labels' : (cp.phase === 'positions' ? 'positions' : 'holders');
  const next = {
    classIdx: Number(cp.next && cp.next.classIdx) || 0,
    posIdx: Number(cp.next && cp.next.posIdx) || 0,
    labelIdx: Number(cp.next && cp.next.labelIdx) || 0,
  };
  const batchFailed = Number(cp.batchFailed) || 0;
  return {
    sinceIso: new Date(Date.parse(cp.sinceIso)).toISOString().slice(0, 19) + 'Z',
    harvestedAt: new Date(Date.parse(cp.harvestedAt)).toISOString(),
    resumeCount: (Number(cp.resumeCount) || 0) + 1,
    phase,
    positions, posByClass, holderRows, classHolders, classBatchFailed,
    batchTotal: Number(cp.batchTotal) || 0,
    batchFailed,
    failedBatches: owedHolderBatches({ batchFailed, classBatchFailed, failedBatches: cp.failedBatches, phase, next, posByClass, holderRows }),
    next,
    labelQids: (Array.isArray(cp.labelQids) ? cp.labelQids : []).map(cleanQid).filter(Boolean),
    names: new Map((Array.isArray(cp.names) ? cp.names : [])
      .filter(e => Array.isArray(e) && cleanQid(e[0])).map(([q, n]) => [cleanQid(q), n])),
  };
}

/* QID-only on purpose: the original query joined the label SERVICE plus two
   OPTIONAL country clauses onto the full P279* walk, and on 2026-08-06 the
   head-of-government enumeration streamed ~9MB before WDQS's 60s kill cut the
   connection mid-body (JSON truncated at position 8964448 on every retry) —
   the same overweight query most plausibly underlies the earlier multi-hour
   stalls. A bare DISTINCT walk is cheap and small; position labels come from
   wbgetentities afterwards (the same hang-proof chunked path person labels
   use), and the country context rides the label pass when available. */
export function positionsQuery(rootQid) {
  return 'SELECT DISTINCT ?pos WHERE {\n'
    + `  ?pos wdt:P279* wd:${rootQid} .\n`
    + '}';
}

/* Country/jurisdiction for offices that HAVE holders. The comment above is why
   this is a separate query rather than OPTIONAL clauses on the P279* walk: bolt
   country onto the unbounded walk and WDQS dies at 60s. Scoped to a VALUES list
   of known QIDs it is the same cheap, bounded shape as holdersQuery — one row
   per office, no walk at all.

   P17 (country) is the direct answer; P1001 (applies to jurisdiction) covers
   offices modelled against a state or subdivision instead, which is most
   legislative and ministerial seats. Either is enough to tell an MLRO which
   officialdom a hit belongs to — without it a PEP hit reads "Q15686806,
   country blank" and has to be looked up by hand before it can be triaged at
   all.

   They come back in SEPARATE variables, not a UNION, because the caller has to
   PREFER P17: an office carrying both (a US state senator: country USA,
   jurisdiction California) would otherwise take whichever row SPARQL happened
   to emit first — union order is not defined — and land a subdivision in a
   field the MLRO reads as a country. OPTIONAL is safe here in a way it was not
   on the P279* walk: the walk was unbounded, this is a fixed VALUES list, the
   same shape holdersQuery already uses without trouble. */
export function officeContextQuery(posQids) {
  return 'SELECT ?pos ?country ?jurisdiction WHERE {\n'
    + '  VALUES ?pos { ' + posQids.map(q => 'wd:' + q).join(' ') + ' }\n'
    + '  OPTIONAL { ?pos wdt:P17 ?country }\n'
    + '  OPTIONAL { ?pos wdt:P1001 ?jurisdiction }\n'
    + '}';
}

export function holdersQuery(posQids, sinceIso) {
  return 'SELECT ?person ?pos ?end WHERE {\n'
    + '  VALUES ?pos { ' + posQids.map(q => 'wd:' + q).join(' ') + ' }\n'
    + '  ?person p:P39 ?st .\n'
    + '  ?st ps:P39 ?pos .\n'
    + '  ?st a wikibase:BestRank .\n'
    + '  OPTIONAL { ?st pq:P582 ?end }\n'
    + `  FILTER( !BOUND(?end) || ?end >= "${sinceIso}"^^xsd:dateTime )\n`
    + '}';
}

export function sparqlUrl(query) {
  return SPARQL_ENDPOINT + '?format=json&query=' + encodeURIComponent(query);
}

export function labelsUrl(qids) {
  return WD_API + '?action=wbgetentities&format=json&props=labels%7Caliases&maxlag=5&ids='
    + qids.join('%7C');
}

/* Targeted fallback for the tiny tail that remains after the normal multilingual
   label pass. Sitelinks are deliberately NOT requested for the full population,
   because doing so for ~424k people would multiply response size and throttling.
   For unresolved QIDs only, redirects plus Wikipedia sitelink titles can recover
   merged/deleted IDs and items whose labels are blank while still preserving a
   human-readable, screenable name. */
export function fallbackLabelsUrl(qids, { maxlag = true } = {}) {
  return WD_API + '?action=wbgetentities&format=json&props=labels%7Caliases%7Csitelinks%7Cclaims&redirects=yes'
    + (maxlag ? '&maxlag=5' : '') + '&ids=' + qids.join('%7C');
}

/* SPARQL JSON results → rows of { var: plainValue } (entity URIs reduced to
   their QID). Best-effort: an unrecognised shape yields [], and the caller's
   zero-guards take over. */
export function parseSparqlBindings(json) {
  const rows = [];
  const bindings = json && json.results && Array.isArray(json.results.bindings)
    ? json.results.bindings : [];
  for (const b of bindings) {
    const row = {};
    for (const [k, v] of Object.entries(b)) {
      if (!v || typeof v.value !== 'string') continue;
      row[k] = v.type === 'uri' ? v.value.replace(/^.*\/entity\//, '') : v.value;
    }
    rows.push(row);
  }
  return rows;
}

/* One wbgetentities entity → { name, aliases[] }: primary = en label, else
   mul, else the first label; every other-language label AND every alias in
   every language becomes an alias (dedup, keep original scripts — the
   matcher's transliteration nets want the Arabic/Cyrillic/Han forms). */
export function hasScreenableName(value) {
  return !!value && typeof value.name === 'string' && value.name.trim().length > 0;
}
export function namesFromEntity(entity) {
  if (!entity || Object.hasOwn(entity, 'missing') || Object.hasOwn(entity, 'invalid')) {
    return { name: '', aliases: [] };
  }
  const labels = entity.labels || {};
  const text = item => typeof item?.value === 'string' ? item.value.trim() : '';
  const labelPrimary = [labels.en, labels.mul, ...Object.values(labels)].map(text).find(Boolean) || '';

  /* Fallback only matters when callers requested sitelinks for an unresolved
     tail item. Prefer an English Wikipedia title, then any language Wikipedia.
     Strip a trailing disambiguator such as "(politician)" for the primary name,
     while retaining the original title as an alias. Non-Wikipedia projects are
     excluded so a Commons category or Wikispecies taxon can never become a PEP
     screening name. */
  const sitelinks = entity.sitelinks || {};
  const wikiTitles = Object.entries(sitelinks)
    .filter(([site, link]) => /wiki$/.test(site)
      && !/^(commons|species|mediawiki|wikidata|foundation)wiki$/.test(site)
      && typeof link?.title === 'string' && link.title.trim())
    .map(([, link]) => link.title.trim().replaceAll('_', ' '));
  const stripQualifier = value => String(value || '').replace(/\s+\([^()]{1,80}\)\s*$/, '').trim();
  const fallbackPrimary = [sitelinks.enwiki?.title, ...wikiTitles]
    .map(v => stripQualifier(String(v || '').replaceAll('_', ' '))).find(Boolean) || '';

  /* Some valid person items have no labels or sitelinks but still carry a
     literal identity in structured claims. Use only properties whose value is
     itself a human name, never descriptions or unrelated free text:
       P1559 = name in native language
       P1477 = birth name
       P2561 = name
     This is a targeted tail fallback only because claims are not requested for
     the 424k-item normal pass. */
  const claimValueText = snak => {
    const v = snak?.datavalue?.value;
    if (typeof v === 'string') return v.trim();
    if (v && typeof v.text === 'string') return v.text.trim();
    return '';
  };
  const claimNames = [];
  for (const prop of ['P1559', 'P1477', 'P2561']) {
    for (const stmt of (Array.isArray(entity.claims?.[prop]) ? entity.claims[prop] : [])) {
      const value = claimValueText(stmt?.mainsnak);
      if (value) claimNames.push(value);
    }
  }
  // A source-provided alias is a usable identity even without a label.
  // Keep existing label/sitelink/claim priority and never infer a name.
  const aliasPrimary = Object.values(entity.aliases || {})
    .filter(Array.isArray).flat().map(text).find(Boolean) || '';
  const primary = labelPrimary || fallbackPrimary || claimNames[0] || aliasPrimary;

  const all = new Set(Object.values(labels).map(text).filter(Boolean));
  for (const value of claimNames) all.add(value);
  for (const arr of Object.values(entity.aliases || {})) {
    if (Array.isArray(arr)) for (const item of arr) {
      const value = text(item);
      if (value) all.add(value);
    }
  }
  for (const title of wikiTitles) {
    all.add(title);
    const stripped = stripQualifier(title);
    if (stripped) all.add(stripped);
  }
  all.delete(primary);
  return { name: primary, aliases: [...all] };
}

/* Exception recovery is explicitly QID-bound, not an officeholder inference.
 * These three public Wikidata items lost their labels in revisions below.
 * Each former label was independently cross-checked against the named
 * 2025-1114 Madagascar official appointment decree on 2026-10-21, AND the live item's own P39 reference
 * has to keep the exact independent source URL recorded here. The latter ties
 * the source item to the identified person instead of merely their office.
 * No unreviewed QID, position, description, municipality or name fragment
 * may become a screenable identity. Review this fixed list as source policy;
 * these are not screening decisions or MLRO clearances.
 *
 * Sources: public Wikidata revision history; Madagascar official appointment
 * decree no. 2025-1114 (cnlegis.gov.mg/uploads/D2025-1114-VF.pdf), which
 * names all three people in their specified ministries. */
export const CORROBORATED_PEP_HISTORICAL_NAMES = Object.freeze({
  Q136689291: {
    name: 'Henri Jacob Razafindrianarivo',
    historicalLabel: 'RAZAFINDRIANARIVO Henri Jacob',
    historicalRevision: 2502842784,
    itemReferenceUrl: 'https://2424.mg/infrastructures-henri-jacob-razafindrianarivo-prone-la-continuite-des-grands-chantiers-publics/',
    governmentUrl: 'https://cnlegis.gov.mg/uploads/D2025-1114-VF.pdf',
  },
  Q136689343: {
    name: 'Carl de Mon Espoir Andriamparany',
    historicalLabel: 'ANDRIAMPARANY Carl',
    historicalRevision: 2502841893,
    itemReferenceUrl: 'https://www.lexpress.mg/2025/10/mines-carl-andriamparany-ouvre-le.html?m=1',
    governmentUrl: 'https://cnlegis.gov.mg/uploads/D2025-1114-VF.pdf',
  },
  Q136689373: {
    name: 'Juste Crescent Raharisone',
    historicalLabel: 'RAHARISONE Juste',
    historicalRevision: 2502841639,
    itemReferenceUrl: 'https://www.meteomadagascar.mg/actualite/visite-du-ministre-des-transports-et-de-la-meteorologie-a-la-direction-generale-de-la-meteorologie-30-octobre-2025/',
    governmentUrl: 'https://cnlegis.gov.mg/uploads/D2025-1114-VF.pdf',
  },
});

/* Offline, fail-closed historical identity recovery. Only the successful
 * richer wbgetentities response for the original requested QID is eligible.
 * The current item must still explicitly be a HUMAN minister and retain its
 * item-specific cited URL, rather than sharing an office with someone else.
 * The published artifact carries both immutable source links and the Wikidata
 * historical revision for independent audit. No outbound requests here. */
export function bankCorroboratedPepNames(names, data, requestedQids = []) {
  if (!data || data.error || data.errors || !data.entities || !Array.isArray(requestedQids)) return 0;
  let added = 0;
  for (const qid of requestedQids) {
    const evidence = Object.hasOwn(CORROBORATED_PEP_HISTORICAL_NAMES, qid)
      ? CORROBORATED_PEP_HISTORICAL_NAMES[qid] : null;
    const entity = data.entities[qid];
    if (!evidence || !entity || entity.id !== qid ||
      Object.hasOwn(entity, 'missing') || Object.hasOwn(entity, 'invalid') ||
      hasScreenableName(names.get(qid)) || hasScreenableName(namesFromEntity(entity))) continue;
    const claims = entity.claims || {};
    const hasClaim = (statements, value) => Array.isArray(statements)
      && statements.some(s => s?.mainsnak?.datavalue?.value?.id === value);
    if (!hasClaim(claims.P31, 'Q5')) continue;
    if (!Array.isArray(claims.P39) || !claims.P39.some(s =>
      s?.mainsnak?.datavalue?.value?.id === 'Q83307'
      && Array.isArray(s.references) && s.references.some(ref =>
        Array.isArray(ref?.snaks?.P854)
        && ref.snaks.P854.some(snak => snak?.datavalue?.value === evidence.itemReferenceUrl)))) continue;
    names.set(qid, {
      name: evidence.name, aliases: [evidence.historicalLabel],
      identityEvidence: {
        type: 'independently-corroborated-historical-wikidata-label',
        wikidataRevision: evidence.historicalRevision,
        itemReferenceUrl: evidence.itemReferenceUrl,
        governmentUrl: evidence.governmentUrl,
        checkedOn: '2026-10-21',
      },
    });
    added++;
  }
  return added;
}

// Failed or empty entities must remain pending, not become banked QIDs.
// When wbgetentities follows a merged-QID redirect, propagate the target's
// recovered name back onto the original requested QID because holderRows still
// reference that source QID from the earlier WDQS snapshot.
export function bankLabelNames(names, data, requestedQids = []) {
  if (!data || data.error || data.errors) return 0;
  const requested = new Set(Array.isArray(requestedQids) ? requestedQids : []);
  const redirectedFrom = new Map();
  for (const r of (Array.isArray(data.redirects) ? data.redirects : [])) {
    if (!r || !/^Q\d+$/.test(String(r.from || '')) || !/^Q\d+$/.test(String(r.to || ''))) continue;
    if (!redirectedFrom.has(r.to)) redirectedFrom.set(r.to, []);
    redirectedFrom.get(r.to).push(r.from);
  }

  let banked = 0;
  for (const [qid, entity] of Object.entries(data.entities || {})) {
    if (!/^Q\d+$/.test(qid)) continue;
    const value = namesFromEntity(entity);
    if (!hasScreenableName(value)) continue;
    names.set(qid, value);
    for (const from of (redirectedFrom.get(qid) || [])) {
      if (!requested.size || requested.has(from)) names.set(from, value);
    }
    banked++;
  }
  return banked;
}

/* A WDQS snapshot can briefly retain holder statements whose person item has
   since been deleted. Only an explicit wbgetentities missing/invalid marker is
   enough to classify that source QID as a tombstone. Blank labels, network
   failures, API errors and redirects are NOT tombstones and remain unresolved
   so the harvest still fails closed. */
export function confirmedMissingQids(data, requestedQids = []) {
  if (!data || data.error || data.errors) return [];
  const requested = (Array.isArray(requestedQids) ? requestedQids : [])
    .map(String).filter(q => /^Q\d+$/.test(q));
  const redirected = new Set((Array.isArray(data.redirects) ? data.redirects : [])
    .map(r => String(r?.from || '')).filter(q => /^Q\d+$/.test(q)));
  const entities = data.entities || {};
  return requested.filter(qid => {
    if (redirected.has(qid)) return false;
    const entity = entities[qid];
    return !!entity && (Object.hasOwn(entity, 'missing') || Object.hasOwn(entity, 'invalid'));
  });
}

/* A live source item can also be intrinsically unmatchable: after labels,
   aliases, Wikipedia sitelinks and explicit name-valued claims have all been
   checked, the current entity still exposes no human name. That is not an
   ingestion outage and infinite retries cannot make it screenable. Classify it
   only from a successful API response, never from a missing response/network
   failure. These QIDs remain explicit source-quality exceptions in the final
   artifact and assurance evidence. */
export function confirmedUnscreenableQids(data, requestedQids = []) {
  if (!data || data.error || data.errors) return [];
  const requested = (Array.isArray(requestedQids) ? requestedQids : [])
    .map(String).filter(q => /^Q\d+$/.test(q));
  const redirects = new Map((Array.isArray(data.redirects) ? data.redirects : [])
    .map(r => [String(r?.from || ''), String(r?.to || '')])
    .filter(([from, to]) => /^Q\d+$/.test(from) && /^Q\d+$/.test(to)));
  const entities = data.entities || {};
  return requested.filter(qid => {
    const target = redirects.get(qid) || qid;
    const entity = entities[target] || entities[qid];
    if (!entity || Object.hasOwn(entity, 'missing') || Object.hasOwn(entity, 'invalid')) return false;
    return !hasScreenableName(namesFromEntity(entity));
  });
}

/* Assemble the artifact. holderRows: [{ person, pos, end?, classKey }];
   positions: Map(posQid → {label, country}); names: Map(personQid →
   {name, aliases}). Dedupe by person, first class in PEP_ROOT_CLASSES order
   wins the headline position (they're declared most-senior-first). */
export function buildPepDataset({ harvestedAt, holderRows, positions, names, expected }) {
  const rank = new Map(PEP_ROOT_CLASSES.map((c, i) => [c.key, i]));
  const byPerson = new Map();
  for (const r of holderRows) {
    const prev = byPerson.get(r.person);
    if (prev && (rank.get(prev.classKey) ?? 99) <= (rank.get(r.classKey) ?? 99)) continue;
    const pos = positions.get(r.pos) || {};
    byPerson.set(r.person, {
      classKey: r.classKey,
      position: pos.label || r.pos,
      country: pos.country || '',
      current: !r.end,
    });
  }
  const entries = [];
  const classes = {};
  for (const [qid, meta] of byPerson) {
    const nm = names.get(qid);
    if (!hasScreenableName(nm)) continue;   // unlabeled entity — nothing screenable
    classes[meta.classKey] = (classes[meta.classKey] || 0) + 1;
    entries.push({
      qid, name: nm.name, aliases: nm.aliases,
      position: meta.position, country: meta.country, current: meta.current,
      ...(nm.identityEvidence ? { identityEvidence: nm.identityEvidence } : {}),
    });
  }
  entries.sort((a, b) => (a.qid < b.qid ? -1 : 1));
  /* `expected` is how many people the harvest KNOWS it has to label. When the
     dataset is written mid-harvest it carries fewer, and the shortfall is
     recorded so every consumer can say so out loud: a PEP who has not been
     harvested yet screens CLEAN, and silence must never be read as "not a PEP".
     A complete harvest omits the flag entirely. */
  expected = Math.max(byPerson.size, Number.isFinite(expected) ? expected : 0);
  const partial = entries.length < expected;
  return {
    v: 1, list: PEP_LIST_NAME, harvested: harvestedAt, count: entries.length, classes, entries,
    ...(partial ? { partial: true, expected } : {}),
  };
}

/* Holder-batch failure gate: final artifacts fail closed on any missed WDQS
   holder batch. A zero-failure requirement is necessary for identity-level
   completeness; aggregate count comparisons cannot detect one-for-one churn. */
export function batchFailureOk(failed, total) {
  const f = Math.max(0, Number(failed) || 0);
  const t = Math.max(0, Number(total) || 0);
  if (!t) return f
    ? { ok: false, reason: f + ' holder batch failure(s) recorded with no valid batch total — not a trustworthy sweep' }
    : { ok: true, reason: '' };
  if (f > 0) {
    const rate = f / t;
    return { ok: false, reason: f + '/' + t + ' holder batches failed (' + Math.round(rate * 100) + '%) — final worldwide PEP artifacts require zero missed batches' };
  }
  return { ok: true, reason: '' };
}

/* Refuse-to-overwrite guard. prev may be null (first harvest). */
export function datasetFloorOk(dataset, prev, { floor = PEP_FLOOR, shrinkPct = PEP_SHRINK_PCT } = {}) {
  const n = dataset && dataset.count || 0;
  if (n < floor) return { ok: false, reason: `harvest holds ${n} persons — below the ${floor} floor` };
  const p = prev && prev.count || 0;
  if (p && n < p * shrinkPct) {
    return { ok: false, reason: `harvest shrank to ${n} from ${p} (${Math.round(n / p * 100)}% — below the ${shrinkPct * 100}% gate)` };
  }
  return { ok: true, reason: '' };
}

/* Should the published list stand instead of this interim build? A harvest
   publishes a partial list at every pause while it collects names, so on 22 Dec
   2026 a new cycle replaced a complete list of 424,010 people with the same
   424,010 flagged partial (12 people discovered but not named yet). Every
   screen would then report the PEP layer degraded until the cycle finished,
   once a week. A complete list keeps its place until the new cycle is complete
   too, or until it is older than the assurance freshness limit. `harvested`
   stays the older date, so the screen always states the true age of the list,
   and an old, undated or partial list never blocks a newer partial one. */
export const PEP_COMPLETE_KEEP_HOURS = Number(process.env.PEP_ASSURANCE_MAX_AGE_HOURS) || 240;
export function keepPublishedComplete(prev, dataset, nowMs = Date.now()) {
  if (!prev || prev.partial === true || !(prev.count > 0) || !dataset || dataset.partial !== true) return '';
  if (!prev.harvested) return '';
  if (prev.harvested === dataset.harvested) return 'the person-complete list of this same harvest is already published';
  const ageHours = (nowMs - Date.parse(prev.harvested)) / 3600000;
  if (!(ageHours >= 0 && ageHours <= PEP_COMPLETE_KEEP_HOURS)) return '';
  return `the complete list harvested ${prev.harvested} (${prev.count} persons) stays published until this harvest is complete`;
}

/* Turn a committed dataset into the shapes the daily screen consumes: a
   list for the matcher index plus a normalized-name → context map so a hit
   can say WHICH office and country. */
export function pepListFromDataset(dataset) {
  const names = [];
  const meta = new Map();
  for (const e of (dataset && dataset.entries) || []) {
    const ctx = { position: e.position || '', country: e.country || '', current: !!e.current, qid: e.qid };
    for (const n of [e.name, ...(e.aliases || [])]) {
      if (!n) continue;
      names.push(n);
      if (!meta.has(n)) meta.set(n, ctx);
    }
  }
  return {
    list: { id: 'pep-worldwide', name: PEP_LIST_NAME, names }, meta,
    count: (dataset && dataset.count) || 0, harvested: (dataset && dataset.harvested) || '',
    /* Carried through so the screen can say it out loud. A partial list means a
       PEP who has not been harvested yet produces NO hit — absence of a match is
       not evidence that a subject is not a PEP, and the run log has to say so. */
    partial: !!(dataset && dataset.partial), expected: (dataset && dataset.expected) || 0,
  };
}

/* ── network part (harvest CLI only) ───────────────────────────────────── */

/* Per-ATTEMPT hard timeout: chain link 1 of the checkpointed harvest died at
   64 min with the budget pause never firing — the budget is only checked
   BETWEEN requests, so a single hung socket (no timeout on fetch) stalls the
   loop straight past the pause point until the runner dies. 90s covers the
   WDQS 60s server-side kill with margin; a hung attempt becomes a retryable
   error instead of an unbounded stall. */
const ATTEMPT_TIMEOUT_MS = 90000;

export async function fetchJson(url, { tries = 6, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    const ctrl = new AbortController();
    const kill = setTimeout(() => ctrl.abort(), ATTEMPT_TIMEOUT_MS);
    try {
      const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': UA, accept: 'application/sparql-results+json, application/json' } });
      if (r.status === 429 || r.status === 500 || r.status === 502 || r.status === 503 || r.status === 504) {
        const delayMs = Math.min(MAX_RETRY_AFTER_MS, Math.max(5000,
          retryAfterDelayMs(r.headers?.get?.('retry-after')), 2 ** i * 5000));
        console.error('  http ' + r.status + ' - retry delay ' + delayMs + 'ms');
        lastErr = new Error('HTTP ' + r.status);
        if (i + 1 < tries) await wait(delayMs);
        continue;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      // MediaWiki returns maxlag with HTTP 200. An API error is not
      // an empty entity batch and must never skip the retry path.
      if (data && (data.error || data.errors)) {
        const errors = Array.isArray(data.errors) ? data.errors : [data.error || data.errors];
        const codes = errors.map(e => String(e?.code || 'unknown')).join(',');
        lastErr = new Error('Wikidata API error: ' + codes);
        if (errors.some(e => e?.code === 'maxlag' || e?.code === 'ratelimited')) {
const delayMs = Math.min(MAX_RETRY_AFTER_MS, Math.max(5000,
  retryAfterDelayMs(r.headers?.get?.('retry-after')), 2 ** i * 5000));
console.error('  Wikidata ' + codes + ' - retry delay ' + delayMs + 'ms');
if (i + 1 < tries) await wait(delayMs);
continue;
        }
        throw lastErr;
      }
      return data;
    } catch (e) {
      lastErr = e;
      if (i + 1 < tries) await wait(Math.min(MAX_RETRY_AFTER_MS, 2 ** i * 2000));
    } finally {
      clearTimeout(kill);
    }
  }
  throw lastErr || new Error('fetch failed');
}

/* Non-throwing variant: returns null after exhausting retries so ONE flaky
   WDQS response cannot abort a multi-thousand-query harvest. The caller counts
   nulls and the batch-failure gate decides whether the sweep is trustworthy. */
async function fetchJsonSafe(url) {
  try { return await fetchJson(url); }
  catch (e) { console.error('  batch failed after retries: ' + String(e && e.message || e).slice(0, 120)); return null; }
}

/* One window of label chunks, in flight together. Returns the parsed responses
   with nulls where a chunk exhausted its retries — the caller drops those
   persons exactly as it did serially (an unlabelled entity is not screenable),
   so concurrency changes the RATE and nothing about what counts as a hit. */
async function fetchLabelWindow(qids, start) {
  const jobs = [];
  for (let off = start; off < Math.min(start + LABEL_WINDOW, qids.length); off += LABEL_CHUNK) {
    jobs.push(fetchJsonSafe(labelsUrl(qids.slice(off, off + LABEL_CHUNK))));
  }
  return Promise.all(jobs);
}

/* Reuse names already published by another link of this exact harvest.
   Older harvests remain fallback evidence only, never fresh label progress.
   Preserve the full holder denominator and never replace a usable banked name. */
export function seedResumeNames(qids, names, artifact, harvestedAt) {
  if (!artifact || !harvestedAt || artifact.harvested !== harvestedAt
    || artifact.expected !== qids.length || !Array.isArray(artifact.entries)
    || artifact.count !== artifact.entries.length) return 0;
  const wanted = new Set(qids);
  let added = 0;
  for (const entry of artifact.entries) {
    if (!entry || !/^Q\d+$/.test(entry.qid) || !wanted.has(entry.qid)
      || !hasScreenableName(entry) || hasScreenableName(names.get(entry.qid))) continue;
    names.set(entry.qid, { name: entry.name.trim(),
      aliases: Array.isArray(entry.aliases)
        ? entry.aliases.filter(a => typeof a === 'string' && a.trim()).map(a => a.trim()) : [],
      ...(entry.identityEvidence ? { identityEvidence: entry.identityEvidence } : {}) });
    added++;
  }
  return added;
}

async function harvest(outfile) {
  const cpFile = checkpointPath(outfile);
  const startedMs = Date.now();
  const overBudget = () => Date.now() - startedMs > PEP_TIME_BUDGET_MIN * 60000;

  /* Read-and-catch, no existence pre-check (CodeQL js/file-system-race):
     an absent or unreadable checkpoint simply means a fresh harvest. */
  let cp = null;
  try { cp = readCheckpoint(cpFile); } catch { cp = null; }
  if (cp) {
    const use = checkpointUsable(cp);
    if (use.fatal) {
      console.error('pep-worldwide: REFUSING to resume — ' + use.reason);
      process.exit(1);
    }
    if (!use.ok) { console.log('pep-worldwide: ' + use.reason); cp = null; }
  }
  let st = cp ? restoreCheckpoint(cp) : null;   // revalidated — cp is not used past here
  if (st && !st.failedBatches) {
    console.log(`pep-worldwide: checkpoint records ${st.batchFailed} failed holder batch(es) but not which offices they covered — starting fresh`);
    st = null;
  }

  /* The recency window and harvest timestamp come from the ORIGINAL run so
     every resume filters the same graph slice. */
  const sinceIso = st ? st.sinceIso : new Date(Date.now() - RECENCY_MONTHS * 30.44 * 86400000).toISOString().slice(0, 19) + 'Z';
  const harvestedAt = st ? st.harvestedAt : new Date().toISOString();
  const resumeCount = st ? st.resumeCount : 0;
  const progressAtStart = st ? labelProgress([...st.names], st.positions) : 0;

  const positions = st ? st.positions : new Map();   // posQid → { label, country, classKey }
  const posByClass = st ? st.posByClass : new Map(); // classKey → [posQid]
  const holderRows = st ? st.holderRows : [];
  const classHolders = st ? st.classHolders : {};    // classKey → holder rows (across resumes)
  const failedBatches = st ? st.failedBatches : [];  // batches still owed: [{ classKey, qids }]
  const lostInClass = key => failedBatches.filter(b => b.classKey === key).length;
  let batchTotal = st ? Math.max(st.batchTotal, failedBatches.length) : 0;

  /* Write the artifact through the SAME floor + shrink gates the final write
     uses. Read-and-catch, no existence pre-check (CodeQL js/file-system-race):
     an absent or unreadable previous artifact simply means first-harvest
     semantics for the shrink gate. */
  const writeArtifact = (dataset, rebuildWithCarried) => {
    let prev = null;
    try { prev = readJsonMaybeGz(outfile); } catch { prev = null; }
    /* RECALL-MONOTONE, same rule the sharded merge follows. The shrink gate
       alone is not enough: it tolerates a drop to PEP_SHRINK_PCT of the last
       list, so a throttled link could publish 40% fewer people and be waved
       through. That is not hypothetical in the other direction — two sharded
       runs went 419,223 → 381,223 on 429s and the 9.1% loss sat inside
       tolerance. A PEP absent from the list screens CLEAN, so a name once
       published must survive a transient fetch failure.

       The previous artifact's names are folded in ONLY when this dataset would
       otherwise come out shorter, and only to build the artifact — never into
       the working names map, which still drives pendingLabels, or the harvest
       would think everyone was labelled and stop fetching. prev is already in
       hand here and freed straight after, so nothing is held for the run. */
    if (prev && rebuildWithCarried && (dataset.count || 0) < (prev.count || 0)
      && Array.isArray(prev.entries)) {
      const carried = prev.entries.filter(e => e && e.qid && e.name)
        .map(e => [e.qid, { name: e.name, aliases: Array.isArray(e.aliases) ? e.aliases : [],
          ...(e.identityEvidence ? { identityEvidence: e.identityEvidence } : {}) }]);
      const merged = rebuildWithCarried(carried);
      if ((merged.count || 0) > (dataset.count || 0)) {
        console.log(`pep-worldwide: carried ${merged.count - dataset.count} already-published names forward — the list never shrinks on a lost chunk`);
        dataset = merged;
      }
    }
    /* Never downgrade within one harvest. Once every person of this cycle is
       named (or recorded as a source exception) the list is published without
       the partial flag while the office-title pass carries on. A later link of
       the SAME cycle rebuilds from its checkpoint before it has re-confirmed
       those exceptions, and would republish the same people flagged partial for
       a few minutes: a screen that started in that window would report the PEP
       layer degraded with nobody missing. A NEW cycle's partial is held back too
       while the published list is complete and fresh: see keepPublishedComplete. */
    const keep = keepPublishedComplete(prev, dataset);
    if (keep) return { ok: false, hadPrev: true, reason: keep };
    const gate = datasetFloorOk(dataset, prev);
    if (!gate.ok) return { ...gate, hadPrev: !!prev };
    writeJsonGz(outfile, dataset);
    /* The dataset as WRITTEN, carried names included, for the caller's log line. */
    return { ok: true, hadPrev: !!prev, dataset };
  };

  /* Ship what we have. The harvest takes several links to label everyone, and
     until now the artifact appeared only at the very end — so a chain that was
     28% done delivered NOTHING to the daily screen. Each pause now also writes
     the dataset built from the names banked so far, flagged partial, so the PEP
     layer goes live early and improves link by link. The floor and shrink gates
     still apply unchanged: a partial that is thinner than 60% of the artifact
     already on the branch is REFUSED, which is exactly what stops a fresh cycle
     from replacing last week's complete list with its first few thousand. Set
     by the labels loop, because that is the only phase with names to write. */
  let shipPartial = null;
  /* Companion to shipPartial: rebuilds the same dataset with extra names folded
     in, so writeArtifact can restore anything a lost chunk dropped. */
  let shipPartialWith = null;

  const writeCp = (phase, extra) => writeCheckpoint(cpFile, ({
    v: 1, sinceIso, harvestedAt, resumeCount, progressAtStart, phase,
    positions: [...positions], posByClass: [...posByClass],
    holderRows, classHolders, batchTotal, batchFailed: failedBatches.length, failedBatches,
    classBatchFailed: Object.fromEntries([...new Set(failedBatches.map(b => b.classKey))].map(k => [k, lostInClass(k)])),
    ...extra,
  }));

  /* Best-effort: a partial that fails the gates (too thin, or thinner than the
     artifact already published) simply is not written — the harvest carries on
     and the previous artifact stands. Never fatal; only the FINAL write is. */
  const shipPartialNow = () => {
    if (!shipPartial) return;
    try {
      const built = shipPartial();
      const g = writeArtifact(built, shipPartialWith);
      const d = g.dataset || built;
      console.log(!g.ok ? `pep-worldwide: partial artifact NOT published — ${g.reason}`
        : d.partial
          ? `pep-worldwide: PARTIAL artifact published — ${d.count} of ${d.expected} persons (${Math.round(100 * d.count / d.expected)}%); the screen will flag it as partial coverage`
          : `pep-worldwide: person-complete artifact published — ${d.count} persons; office titles are still being filled in and do not affect who is on the list`);
    } catch (e) {
      console.error('pep-worldwide: partial artifact write failed: ' + (e && e.message || e));
    }
  };

  const pause = (phase, extra) => {
    writeCp(phase, extra);
    shipPartialNow();
    console.log(`pep-worldwide: time budget (${PEP_TIME_BUDGET_MIN} min) reached — checkpoint written (phase ${phase}, resume ${resumeCount}, ${holderRows.length} holder rows so far); exiting ${RESUME_EXIT_CODE} for the workflow to re-dispatch`);
    process.exit(RESUME_EXIT_CODE);
  };

  /* Bank progress when the RUN is killed, not just when the budget is reached.
     A cancelled Actions job SIGTERMs the step, and until now that threw away
     everything the link had harvested — two cancelled links lost 83 and 34
     minutes of WDQS work that was already in memory. The phase loops keep this
     pointing at a closure that serialises their current position, so an
     interrupt writes exactly the checkpoint a budget pause would have, and the
     workflow's persist step (which runs on cancellation too) commits it.
     Cheap insurance: a signal that arrives before any loop sets it just exits. */
  let bankProgress = null;
  const onSignal = (sig) => {
    if (!bankProgress) { console.log(`pep-worldwide: ${sig} before any harvest progress — nothing to bank`); process.exit(RESUME_EXIT_CODE); }
    try {
      bankProgress();
      shipPartialNow();
      console.log(`pep-worldwide: ${sig} received — checkpoint written (${holderRows.length} holder rows banked); the next run resumes from it`);
    } catch (e) {
      console.error('pep-worldwide: could not bank progress on ' + sig + ': ' + (e && e.message || e));
    }
    process.exit(RESUME_EXIT_CODE);
  };
  process.on('SIGTERM', () => onSignal('SIGTERM'));
  process.on('SIGINT', () => onSignal('SIGINT'));

  if (st) {
    console.log(`pep-worldwide: RESUMING from checkpoint (resume ${resumeCount}/${PEP_MAX_RESUMES}, phase ${st.phase}, ${holderRows.length} holder rows banked, window since ${sinceIso})`);
  } else {
    /* A SHARD with no checkpoint is a misconfiguration, not a fresh harvest.
       Shards exist to split a banked label backlog; starting from zero means
       each of them re-runs the whole positions and holders sweep, overruns its
       budget and publishes nothing — an hour of eight runners spent to produce
       no artifact. That happened once because the checkpoint is named after the
       OUTFILE and the workflow staged it under the harvest's name. Fail in
       seconds with the reason instead of failing silently in an hour. */
    if (PEP_SHARD_COUNT > 1) {
      console.error(`pep-worldwide: REFUSING to shard without a checkpoint — expected ${cpFile} (shards split a banked backlog; they do not sweep the graph from scratch). Stage the harvest checkpoint under that exact name.`);
      process.exit(1);
    }
    console.log(`pep-worldwide: harvesting (recency window ${RECENCY_MONTHS} months → since ${sinceIso})`);
  }

  if (!st || st.phase === 'positions') {
    for (const cls of PEP_ROOT_CLASSES) {
      /* The positions phase is normally seconds per class, but a WDQS brownout
         (retry backoffs stack up to minutes per class) could eat the whole
         budget before the holders loop ever checks it — pause here too. */
      if (overBudget()) pause('positions', { next: { classIdx: 0, posIdx: 0 } });
      /* A required class whose P279* enumeration times out is a transient WDQS
         failure, not "the class is empty" — retry hard, and only fail loudly if
         it STILL yields nothing after retries. Optional classes tolerate zero. */
      const pdata = await fetchJsonSafe(sparqlUrl(positionsQuery(cls.qid)));
      const rows = pdata ? parseSparqlBindings(pdata) : [];
      const qids = [];
      for (const r of rows) {
        if (!r.pos || !/^Q\d+$/.test(r.pos)) continue;
        if (!positions.has(r.pos)) positions.set(r.pos, { label: '', country: '', classKey: cls.key });
        qids.push(r.pos);
      }
      /* A FAILED re-enumeration must never overwrite what a previous link
         already banked: on resume the checkpoint's position list is the better
         evidence, and blanking it would silently zero an already-enumerated
         class (fatal for a required one, silent recall loss for an optional). */
      if (pdata || !(posByClass.get(cls.key) || []).length) {
        posByClass.set(cls.key, [...new Set(qids)]);
      } else {
        console.log(`  ${cls.key}: re-enumeration failed — keeping ${posByClass.get(cls.key).length} banked position items from the checkpoint`);
      }
      console.log(`  ${cls.key}: ${posByClass.get(cls.key).length} position items`);
      if (!posByClass.get(cls.key).length && !cls.optional) {
        console.error(`pep-worldwide: root class ${cls.key} (${cls.qid}) enumerated ZERO position items (query ${pdata ? 'returned empty' : 'failed after retries'}) — refusing a hollow harvest`);
        process.exit(1);
      }
    }
  }

  /* Holders phase. Resume indices address the position ARRAY (posIdx), not
     batch ordinals, so a changed HOLDER_BATCH between runs cannot skew the
     restart point. A labels-phase checkpoint skips this loop entirely. */
  const bankHolders = (cls, data) => {
    for (const r of parseSparqlBindings(data)) {
      if (!r.person || !/^Q\d+$/.test(r.person)) continue;
      holderRows.push({ person: r.person, pos: r.pos, end: r.end || '', classKey: cls.key });
      classHolders[cls.key] = (classHolders[cls.key] || 0) + 1;
    }
  };
  const startClass = st && st.phase === 'holders' ? st.next.classIdx : 0;
  const startPos = st && st.phase === 'holders' ? st.next.posIdx : 0;
  if (!st || st.phase === 'positions' || st.phase === 'holders') {
    for (let ci = startClass; ci < PEP_ROOT_CLASSES.length; ci++) {
      const cls = PEP_ROOT_CLASSES[ci];
      const qids = posByClass.get(cls.key) || [];
      for (let i = ci === startClass ? startPos : 0; i < qids.length; i += HOLDER_BATCH) {
        bankProgress = () => writeCp('holders', { next: { classIdx: ci, posIdx: i } });
        if (overBudget()) pause('holders', { next: { classIdx: ci, posIdx: i } });
        const batch = qids.slice(i, i + HOLDER_BATCH);
        batchTotal++;
        const hdata = await fetchJsonSafe(sparqlUrl(holdersQuery(batch, sinceIso)));
        if (hdata === null) {                              // flaky batch — kept for the retry pass
          failedBatches.push({ classKey: cls.key, qids: batch });
          continue;
        }
        bankHolders(cls, hdata);
        console.log(`  ${cls.key}: batch ${Math.floor(i / HOLDER_BATCH) + 1}/${Math.ceil(qids.length / HOLDER_BATCH)} — ${classHolders[cls.key] || 0} holder rows so far`);
      }
      // A required class that ended with zero holders AND lost batches OF ITS
      // OWN is an outage, not an empty class; the batch-failure gate below
      // catches it. Gating on the GLOBAL counter disarmed this guard entirely —
      // one flaky batch anywhere earlier (or restored from a checkpoint) let a
      // genuinely empty required class pass as screened coverage.
      if (!classHolders[cls.key] && !cls.optional && !lostInClass(cls.key)) {
        console.error(`pep-worldwide: root class ${cls.key} yielded ZERO holders on a clean sweep — refusing a hollow harvest`);
        process.exit(1);
      }
      if (!classHolders[cls.key] && cls.optional) console.log(`  ${cls.key}: zero holders (optional class — QID pending live verification)`);
    }

    /* Ask once more for every batch still owed. The gate below is unchanged: one
       batch still missing after this refuses the artifact. A run of straight
       failures means Wikidata is refusing this client, so stop rather than spend
       the budget (and the resume cap) on it; the banked checkpoint keeps the
       list and the next run tries again. */
    if (failedBatches.length) {
      const owed = failedBatches.length, retried = new Set(failedBatches.map(b => b.classKey));
      console.log(`pep-worldwide: retrying ${owed} holder batch(es) that failed earlier`);
      const at = { next: { classIdx: PEP_ROOT_CLASSES.length, posIdx: 0 } };
      let idx = 0, streak = 0;
      while (idx < failedBatches.length && streak < HOLDER_RETRY_STREAK) {
        bankProgress = () => writeCp('holders', at);
        if (overBudget()) pause('holders', at);
        const b = failedBatches[idx];
        const hdata = await fetchJsonSafe(sparqlUrl(holdersQuery(b.qids, sinceIso)));
        if (hdata === null) { idx++; streak++; continue; }
        streak = 0;
        bankHolders({ key: b.classKey }, hdata);
        failedBatches.splice(idx, 1);
        console.log(`  ${b.classKey}: owed batch recovered — ${failedBatches.length} left, ${classHolders[b.classKey] || 0} holder rows so far`);
      }
      console.log(`pep-worldwide: ${owed - failedBatches.length}/${owed} owed holder batch(es) recovered`);
      for (const cls of PEP_ROOT_CLASSES) {
        if (retried.has(cls.key) && !cls.optional && !classHolders[cls.key] && !lostInClass(cls.key)) {
          console.error(`pep-worldwide: root class ${cls.key} yielded ZERO holders after every batch was answered — refusing a hollow harvest`);
          process.exit(1);
        }
      }
    }
  }
  const bgate = batchFailureOk(failedBatches.length, batchTotal);
  if (!bgate.ok) {
    console.error('pep-worldwide: REFUSING to write — ' + bgate.reason + ' (previous artifact kept)');
    process.exit(1);
  }
  if (failedBatches.length) console.error(`pep-worldwide: invariant violation — ${failedBatches.length}/${batchTotal} failed holder batches passed the fail-closed gate`);

  /* Office context — the name and country of the offices that actually have a
     holder. Both were treated as cosmetic and both were wrong to skip.

     The label pass was guarded on `phase !== 'labels'`, so the first budget
     pause into the person-labels phase turned it off PERMANENTLY: it finished
     22% of 59,204 held offices and no resume ever went back. The country pass
     did not exist at all — the walk-scoped query that once carried it killed
     WDQS, it was dropped to a bare P279* walk, and the comment's promise that
     "country rides the label pass" was never true, because wbgetentities is
     asked for labels|aliases and returns no claims. Result in the live
     artifact: 68.6% of entries name their office as a raw QID and 100% carry
     no country.

     That is not cosmetic where it lands. A PEP hit is a REVIEW-tier signal —
     the MLRO's job is to verify the person's office — and "Q15686806, country
     blank" cannot be triaged without a manual lookup per hit. Name recall
     genuinely does not depend on it, so this stays best-effort: a lost chunk
     leaves those offices thin and the harvest carries on. But it now RUNS on
     every resume, driven by what is still missing, so it converges instead of
     being switched off by the first pause.

     Shards skip it: they exist to split the person-name backlog, every shard
     doing the same office work would be eight times the requests for one
     result, and the merge takes positions from the checkpoint anyway. */
  /* One interval for every phase that banks, so an interruption costs at most
     this much work wherever the link happened to be. */
  const BANK_EVERY_MS = 5 * 60 * 1000;

  // Person-name coverage has priority over optional office context. This
  // function runs only after the non-sharded name pass has no unresolved QIDs.
  const enrichOffices = async () => {
    /* Pausing mid-office hands the run to the labels phase with whatever names
       are already banked — never an empty list. The old pause wrote names: []
       unconditionally, so a pause here would have discarded every person name a
       previous link had harvested. */
    const officeState = () => ({
      labelQids: allQids,
      names: [...names],
      next: { labelIdx: 0 },
    });
    const officePause = () => pause('labels', officeState());
    /* Bank office work on the same timer the person-labels loop uses. Without
       this the whole pass lived only in memory until the budget pause: an
       interrupted link threw away every office it had named, and this pass can
       occupy an entire 100-minute link on its own — the first live run spent
       all of one on it and banked no person names at all. A cancelled Actions
       job never delivers a signal to node either (it kills the step's shell),
       so a handler would not have saved it. Same 5-minute interval, same
       reason: an interruption should cost one interval, not the link. */
    let lastOfficeBank = Date.now();
    const officeTick = () => {
      if (Date.now() - lastOfficeBank < BANK_EVERY_MS) return;
      writeCp('labels', officeState());
      lastOfficeBank = Date.now();
    };
    bankProgress = () => writeCp('labels', officeState());

    const needLabel = pendingOffices(positions, holderRows, 'label');
    if (needLabel.length) {
      console.log(`pep-worldwide: ${needLabel.length} offices with holders still unnamed (of ${new Set(holderRows.map(r => r.pos)).size} held, ${positions.size} enumerated)`);
      for (let i = 0, win = 0; i < needLabel.length; i += LABEL_WINDOW, win++) {
        if (overBudget()) officePause();
        officeTick();
        for (const data of await fetchLabelWindow(needLabel, i)) {
          if (!data) continue;
          for (const [qid, ent] of Object.entries((data && data.entities) || {})) {
            const p = positions.get(qid);
            if (p) p.label = namesFromEntity(ent).name || p.label;
          }
        }
        if (win % 8 === 0) console.log(`  office names: ${Math.min(i + LABEL_WINDOW, needLabel.length)}/${needLabel.length}`);
      }
    }

    const needCountry = pendingOffices(positions, holderRows, 'country');
    if (needCountry.length) {
      console.log(`pep-worldwide: ${needCountry.length} offices with holders still have no country`);
      /* This pass is ~1,000 SERIAL WDQS queries, and a query WDQS rejects comes
         back through fetchJsonSafe as null after six retries with backoff —
         indistinguishable, one batch at a time, from an office that simply has
         no country. A query this module has never run live is exactly where
         that matters: unguarded, a malformed one would spend the entire time
         budget failing quietly and the link would bank nothing. So give up
         early and LOUDLY if the opening batches produce nothing at all, and let
         the person-name phase have the budget instead. A genuine run answers on
         the first batch — heads of state and legislatures nearly all carry
         P17. */
      const PROBE = 5;
      let answered = 0;
      for (let i = 0, win = 0; i < needCountry.length; i += HOLDER_BATCH, win++) {
        if (overBudget()) officePause();
        officeTick();
        const rows = parseSparqlBindings(
          await fetchJsonSafe(sparqlUrl(officeContextQuery(needCountry.slice(i, i + HOLDER_BATCH)))));
        for (const r of rows) {
          const p = positions.get(r.pos);
          /* P17 first, P1001 only as a fallback — a US state senator carries
             both, and "United States" is the honest value for a field the MLRO
             reads as a country. An office with neither simply stays blank. */
          if (p && !p.country && (r.country || r.jurisdiction)) p.country = r.country || r.jurisdiction;
          if (r.country || r.jurisdiction) answered++;
        }
        if (win + 1 === PROBE && answered === 0) {
          console.error(`pep-worldwide: office-country pass ABANDONED — ${PROBE} batches (${PROBE * HOLDER_BATCH} offices) returned no country or jurisdiction at all. Either the query is being rejected or WDQS is not answering; offices keep their names and the artifact ships without country rather than spending the budget on it. Check the query against WDQS before re-running.`);
          break;
        }
        if (win % 8 === 0) console.log(`  office countries: ${Math.min(i + HOLDER_BATCH, needCountry.length)}/${needCountry.length} (${answered} answered)`);
      }
    }

    /* P17/P1001 answer with an ENTITY, so what lands above is "Q30", not
       "United States" — which on an MLRO's screen is barely better than the
       blank it replaces. Resolve them to names. There are only ever a couple of
       hundred distinct countries behind 59,204 offices, so this is a handful of
       chunks on the same hang-proof path, and it runs against the whole
       positions map (not just this link's slice) so countries banked by an
       earlier link get named too. Best-effort: an unresolved QID stays as it is
       rather than being blanked. */
    const countryQids = [...new Set([...positions.values()].map(p => p.country).filter(c => /^Q\d+$/.test(c)))];
    if (countryQids.length) {
      console.log(`pep-worldwide: naming ${countryQids.length} distinct countries`);
      const cnames = new Map();
      for (let i = 0; i < countryQids.length; i += LABEL_WINDOW) {
        if (overBudget()) officePause();
        officeTick();
        for (const data of await fetchLabelWindow(countryQids, i)) {
          if (!data) continue;
          for (const [qid, ent] of Object.entries((data && data.entities) || {})) {
            const nm = namesFromEntity(ent).name;
            if (nm) cnames.set(qid, nm);
          }
        }
      }
      for (const p of positions.values()) if (cnames.has(p.country)) p.country = cnames.get(p.country);
      console.log(`  resolved ${cnames.size}/${countryQids.length} country names`);
    }
  };

  /* Labels phase — resumable per chunk; banked names ride the checkpoint. */
  let allQids, names;
  if (st && st.phase === 'labels') {
    allQids = [...new Set([...st.labelQids, ...holderRows.map(r => r.person)])];
    names = st.names;
  } else {
    allQids = [...new Set(holderRows.map(r => r.person))];
    names = new Map();
    console.log(`pep-worldwide: ${holderRows.length} holder rows → ${allQids.length} distinct persons; fetching multilingual names`);
  }
  /* How many people the harvest OWES, fixed for the whole run: the full person
     list, never a slice or a remainder. Every partial write is measured against
     it, so the shortfall a consumer sees is the real one. */
  const expectedTotal = allQids.length;
  if (st && st.phase === 'labels') {
    let published = null;
    try { published = readJsonMaybeGz(outfile); } catch { /* no reusable artifact */ }
    const reused = seedResumeNames(allQids, names, published, harvestedAt);
    if (reused) console.log('pep-worldwide: reused ' + reused + ' published names from this same harvest');
  }

  /* Never a saved labelIdx — see pendingLabels: a resume that marched past a
     throttled window would drop those people from the list for good. The 07:16
     link met a hard throttle and every one of its ~7,700 people came back null;
     this is what makes the next run retry them instead of forgetting them. */
  const personQids = pendingLabels(allQids, names);
  const labelStart = 0;
  if (PEP_SHARD_COUNT > 1) {
    console.log(`pep-worldwide: SHARD ${PEP_SHARD_INDEX}/${PEP_SHARD_COUNT} — ${personQids.length} unlabelled of ${shardOf(allQids).length} in this slice (${expectedTotal} total); shards never push, the merge step assembles the dataset`);
  } else if (st && st.phase === 'labels') {
    console.log(`pep-worldwide: resuming names — ${personQids.length} still unlabelled of ${expectedTotal} (${names.size} banked)`);
  }
  /* Publish what the checkpoint already carries, at STARTUP rather than waiting
     for this link's pause. A resumed link runs for its whole budget before it
     pauses, so without this the names banked by the PREVIOUS link sit unused for
     another hour and a half. Same gated write, so a partial too thin to publish
     is still refused. */
  shipPartial = () => buildPepDataset({
    harvestedAt, holderRows, positions: new Map([...positions].map(([q, p]) => [q, p])),
    names, expected: expectedTotal,
  });
  shipPartialWith = (carried) => buildPepDataset({
    harvestedAt, holderRows, positions: new Map([...positions].map(([q, p]) => [q, p])),
    names: mergeShardNames([[...names], carried]), expected: expectedTotal,
  });
  if (names.size) shipPartialNow();

  /* The checkpoint is written to DISK here; the workflow's persist step commits
     whatever is on disk when the job ends, including on cancellation. Banking
     only at the budget pause (or from a signal handler) is not enough: a
     cancelled Actions job kills the step's SHELL, and node keeps running as an
     orphan until job cleanup reaps it — after persist has already committed. A
     53-minute link was cancelled and its log ends "Terminate orphan process:
     pid (2681) (node)" with the checkpoint byte-identical to the one it
     started from. Banking on a timer makes a cancellation cost at most one
     interval instead of the whole link, and does not depend on a signal ever
     being delivered. */
  let lastBank = Date.now();

  /* Each iteration takes a WHOLE window, so an interrupt mid-window re-fetches
     at most that window — idempotent, since every result is a Map set keyed by
     QID. `i` indexes this run's remaining people, so it is progress within the
     run, not a position any later run resumes from. */
  for (let i = labelStart, win = 0; i < personQids.length; i += LABEL_WINDOW, win++) {
    const snapshot = () => ({ labelQids: allQids, names: [...names], next: { labelIdx: i } });
    bankProgress = () => writeCp('labels', snapshot());
    shipPartial = () => buildPepDataset({
      harvestedAt, holderRows, positions: new Map([...positions].map(([q, p]) => [q, p])),
      names, expected: expectedTotal,
    });
    shipPartialWith = (carried) => buildPepDataset({
      harvestedAt, holderRows, positions: new Map([...positions].map(([q, p]) => [q, p])),
      names: mergeShardNames([[...names], carried]), expected: expectedTotal,
    });
    if (overBudget()) pause('labels', snapshot());
    for (const data of await fetchLabelWindow(personQids, i)) {   // a lost label chunk leaves those persons unnamed — the next resume retries them
      bankLabelNames(names, data);
    }
    if (win % 4 === 0) console.log(`  names: ${Math.min(i + LABEL_WINDOW, personQids.length)}/${personQids.length} this run (${names.size}/${expectedTotal} banked)`);
    if (Date.now() - lastBank >= BANK_EVERY_MS) {
      writeCp('labels', snapshot());
      shipPartialNow();
      lastBank = Date.now();
    }
  }

  /* The normal label API can legitimately return an entity with no labels or
     a source QID that has since been merged. Retrying that same response forever
     is non-convergence, not coverage. For the small unresolved tail only, make
     one richer wbgetentities pass that follows redirects and exposes Wikipedia
     sitelink titles as a name fallback. Network failures still remain pending. */
  const confirmedMissing = new Set();
  const confirmedUnscreenable = new Set();
  const fallbackClaimKeys = new Map();
  const fallbackPending = pendingLabels(allQids, names);
  if (fallbackPending.length) {
    console.log(`pep-worldwide: attempting redirect/sitelink fallback for ${fallbackPending.length} unresolved person label(s)`);
    for (let i = 0; i < fallbackPending.length; i += LABEL_CHUNK) {
      const batch = fallbackPending.slice(i, i + LABEL_CHUNK);
      let data = await fetchJsonSafe(fallbackLabelsUrl(batch));
      /* maxlag is a politeness hint, not a correctness control: Wikidata
         refuses every request while its replicas lag, however small the
         request. The unresolved tail is a handful of QIDs (never a sweep), so
         when the polite attempt exhausts its retries, ask ONCE more without the
         hint rather than leaving the list short of those people forever. A
         failure here still leaves them pending and the harvest red. */
      if (!data) data = await fetchJsonSafe(fallbackLabelsUrl(batch, { maxlag: false }));
      bankLabelNames(names, data, batch);
      const verifiedHistorical = bankCorroboratedPepNames(names, data, batch);
      if (verifiedHistorical) console.log('pep-worldwide: source-corroborated historical identities recovered: ' + verifiedHistorical);
      for (const qid of confirmedMissingQids(data, batch)) confirmedMissing.add(qid);
      for (const qid of confirmedUnscreenableQids(data, batch)) {
        if (!hasScreenableName(names.get(qid))) confirmedUnscreenable.add(qid);
      }
      const redirects = new Map((Array.isArray(data?.redirects) ? data.redirects : [])
        .map(x => [String(x?.from || ''), String(x?.to || '')]));
      for (const qid of batch) {
        const target = redirects.get(qid) || qid;
        const ent = data?.entities?.[target] || data?.entities?.[qid];
        if (!ent || hasScreenableName(namesFromEntity(ent))) continue;
        fallbackClaimKeys.set(qid, Object.keys(ent.claims || {}).sort());
      }
    }
    const stillPending = pendingLabels(allQids, names);
    console.log(`pep-worldwide: fallback recovered ${fallbackPending.length - stillPending.length}/${fallbackPending.length}; ${stillPending.length} unresolved`);
    if (stillPending.length) {
      console.error('pep-worldwide: unresolved QIDs after redirect/sitelink/claim fallback: '
        + stillPending.slice(0, 50).map(q => {
          const keys = fallbackClaimKeys.get(q) || [];
          return q + (keys.length ? '[claims:' + keys.join('|') + ']' : '[claims:none]');
        }).join(', ')
        + (stillPending.length > 50 ? ' ...' : ''));
    }
  }

  /* A shard's job ends here: it emits the names it holds and writes NOTHING to
     the artifact or the state branch. Assembling the dataset needs every
     shard's slice, and only the merge step has them all — a shard writing its
     own view would publish a list missing everyone else's people, which the
     shrink gate would then hold against the real one. */
  if (PEP_SHARD_COUNT > 1) {
    writeJsonGz(outfile, {
      v: 1, shard: PEP_SHARD_INDEX, of: PEP_SHARD_COUNT, run: PEP_SHARD_RUN,
      harvestedAt, names: [...names], missingQids: [...confirmedMissing],
      unscreenableQids: [...confirmedUnscreenable],
    });
    console.log(`pep-worldwide: shard ${PEP_SHARD_INDEX}/${PEP_SHARD_COUNT} done — ${names.size} names emitted to ${outfile} for the merge step`
      + (confirmedMissing.size ? `; ${confirmedMissing.size} stale WDQS holder QID(s) confirmed missing/invalid` : '')
      + (confirmedUnscreenable.size ? `; ${confirmedUnscreenable.size} live source QID(s) have no screenable identity` : ''));
    return 0;
  }

  const unresolved = pendingLabels(allQids, names, { count: 1, index: 0 })
    .filter(qid => !confirmedMissing.has(qid) && !confirmedUnscreenable.has(qid));
  if (unresolved.length) {
    writeCp('labels', { labelQids: allQids, names: [...names], next: { labelIdx: 0 } });
    shipPartialNow();
    console.error('pep-worldwide: ' + unresolved.length + ' person labels remain unresolved; keeping checkpoint and requesting a bounded resume');
    return RESUME_EXIT_CODE;
  }

  const excludedSourceQids = new Set([...confirmedMissing, ...confirmedUnscreenable]);
  const finalHolderRows = excludedSourceQids.size
    ? holderRows.filter(r => !excludedSourceQids.has(r.person))
    : holderRows;
  const finalExpected = Math.max(0, expectedTotal - excludedSourceQids.size);

  /* Every person is now named or recorded as a source exception, so WHO is on
     the list is final. What remains is enrichOffices(): office titles and
     countries, display fields that no match depends on. On 1 Dec 2026 Wikidata
     refused that pass for hours (maxlag), and every pause republished the list
     with the pre-exception total — "423634 of 423639, PARTIAL" — so the screen
     reported the PEP layer degraded all day although the five outstanding
     records were nameless source items that can never be screened. Build the
     interim artifact with the SAME holder rows, total and exception records the
     final write uses, and publish it before the office pass starts. */
  const buildPersonComplete = (nameMap) => {
    const d = buildPepDataset({
      harvestedAt, holderRows: finalHolderRows,
      positions: new Map([...positions].map(([q, p]) => [q, p])), names: nameMap, expected: finalExpected,
    });
    if (confirmedMissing.size) d.sourceTombstones = [...confirmedMissing].sort();
    if (confirmedUnscreenable.size) d.sourceUnscreenable = [...confirmedUnscreenable].sort();
    if (excludedSourceQids.size) d.sourceExpected = expectedTotal;
    return d;
  };
  shipPartial = () => buildPersonComplete(names);
  shipPartialWith = (carried) => buildPersonComplete(mergeShardNames([[...names], carried]));
  shipPartialNow();

  await enrichOffices();

  if (confirmedMissing.size) {
    console.log(`pep-worldwide: excluding ${confirmedMissing.size} stale WDQS holder QID(s) positively reported missing/invalid by Wikidata: ${[...confirmedMissing].join(', ')}`);
  }
  if (confirmedUnscreenable.size) {
    console.warn(`pep-worldwide: ${confirmedUnscreenable.size} live source QID(s) expose no screenable identity after labels, aliases, sitelinks and name claims; recording as source-quality exceptions: ${[...confirmedUnscreenable].join(', ')}`);
  }
  const dataset = buildPersonComplete(names);
  const gate = writeArtifact(dataset, (carried) => buildPersonComplete(mergeShardNames([[...names], carried])));
  if (!gate.ok) {
    console.error('pep-worldwide: REFUSING to write — ' + gate.reason + (gate.hadPrev ? ' (previous artifact kept)' : ''));
    process.exit(1);
  }
  /* Harvest complete — the checkpoint (if any) is spent; clearing it here
     makes the persist step drop it from the state branch too. */
  try { unlinkSync(cpFile); console.log('pep-worldwide: checkpoint cleared'); } catch { /* none to clear */ }
  console.log(`pep-worldwide: wrote ${dataset.count} persons (${Object.entries(dataset.classes).map(([k, v]) => k + ':' + v).join(', ')}) → ${outfile}`);
  return 0;
}

/* Assemble a sharded harvest: base checkpoint (holder rows, positions, the full
   person list) + every shard's slice of names → the artifact. Runs once, on one
   runner, so there is exactly one writer of the state branch and no race.

   Fails LOUDLY on a missing shard rather than publishing a list with a slice
   silently absent: a dataset quietly short of a shard's people would screen
   those PEPs as clean, which is precisely the silent-degradation this codebase
   refuses. The usual floor and shrink gates still guard the write on top. */
export async function mergeShards(outfile, cpFile, shardFiles) {
  const cp = readJsonMaybeGz(cpFile);
  const st = restoreCheckpoint(cp);
  const slices = [];
  const seen = new Map();
  const confirmedMissing = new Set();
  const confirmedUnscreenable = new Set();
  for (const f of shardFiles) {
    let s = null;
    try { s = readJsonMaybeGz(f); } catch (e) { s = null; }
    if (!s || !Array.isArray(s.names)) {
      console.error(`pep-worldwide: REFUSING to merge — shard file ${f} is missing or unreadable; publishing without it would silently drop those people from the screened list`);
      return 1;
    }
    /* Each slice is collected off a long-lived pep-shard-<i> branch, so a shard
       that failed this time leaves the PREVIOUS run's slice sitting there and
       the merge would happily consume it — a stale, half-labelled slice merges
       to a list quietly short of real PEPs, and a PEP absent from the list
       screens CLEAN. Three cheap identity checks make that impossible:
       every slice must come from THIS run, the set must be exactly 0..N-1 with
       no repeats, and each must have been cut for the same shard count (a
       slice from an 8-way split covers different people than a 16-way one). */
    if (s.of !== shardFiles.length || !(s.shard >= 0 && s.shard < shardFiles.length) || seen.has(s.shard)) {
      console.error(`pep-worldwide: REFUSING to merge — ${f} is shard ${s.shard}/${s.of} in a ${shardFiles.length}-way merge${seen.has(s.shard) ? ' (duplicate index)' : ''}; a slice cut for a different partition covers different people`);
      return 1;
    }
    seen.set(s.shard, s.run || '');
    for (const qid of (Array.isArray(s.missingQids) ? s.missingQids : [])) {
      if (/^Q\d+$/.test(String(qid))) confirmedMissing.add(String(qid));
    }
    for (const qid of (Array.isArray(s.unscreenableQids) ? s.unscreenableQids : [])) {
      if (/^Q\d+$/.test(String(qid))) confirmedUnscreenable.add(String(qid));
    }
    console.log(`  shard ${s.shard}/${s.of}: ${s.names.length} names${s.run ? ` (run ${s.run})` : ''}`
      + (Array.isArray(s.missingQids) && s.missingQids.length ? `; ${s.missingQids.length} confirmed source tombstone(s)` : '')
      + (Array.isArray(s.unscreenableQids) && s.unscreenableQids.length ? `; ${s.unscreenableQids.length} source-quality exception(s)` : ''));
    slices.push(s.names);
  }
  const runs = [...new Set(seen.values())];
  if (runs.length > 1) {
    console.error(`pep-worldwide: REFUSING to merge — slices come from different runs (${runs.join(', ')}); a leftover branch from an earlier run is stale and merging it would publish a list short of the people its shard never finished`);
    return 1;
  }
  /* Resolve any country left as a bare QID, HERE, where the artifact is
     actually assembled. It used to happen only at the tail of the office pass —
     stranded behind roughly a thousand serial WDQS queries that can pause at
     the time budget, which is exactly what happened: two consecutive links
     ended with 49,109 offices carrying "Q159" instead of "Russia". The
     resolution itself is trivial — a couple of hundred distinct countries, a
     few chunks — so it belongs at the point of assembly, where it always runs
     and cannot be starved by the cost of the pass in front of it.

     Best-effort: an unresolved QID stays as it is. A country the MLRO has to
     look up is poor, but it is still more than the blank it replaced, and it
     must never be a reason to fail publishing a finished list. */
  const qidCountries = [...new Set([...st.positions.values()]
    .map(p => p.country).filter(c => /^Q\d+$/.test(c)))];
  if (qidCountries.length) {
    console.log(`pep-worldwide: resolving ${qidCountries.length} country QIDs to names`);
    const cnames = new Map();
    for (let i = 0; i < qidCountries.length; i += LABEL_WINDOW) {
      for (const data of await fetchLabelWindow(qidCountries, i)) {
        if (!data) continue;
        for (const [qid, ent] of Object.entries((data && data.entities) || {})) {
          const nm = namesFromEntity(ent).name;
          if (nm) cnames.set(qid, nm);
        }
      }
    }
    for (const p of st.positions.values()) if (cnames.has(p.country)) p.country = cnames.get(p.country);
    console.log(`  resolved ${cnames.size}/${qidCountries.length}`);
  }

  /* RECALL-MONOTONE. A name that has already been published must never be lost
     because a label chunk 429'd this time round. Two sharded runs over the same
     backlog produced 419,223 then 381,223 people — 38,000 real PEPs dropped out
     of a live screening list, and the shrink gate waved it through because 9.1%
     sat inside its tolerance. A percentage gate bounds how much recall can
     vanish; it does not stop recall vanishing.

     The previous artifact therefore rides along as the LOWEST-priority name
     source. mergeShardNames keeps the first non-empty entry per QID, so fresh
     names always win and a previously-known name only fills a hole this run
     failed to fetch. Everything else — office, country, class, the partial
     flag — still comes from the current sweep, so a person who genuinely left
     office still drops when the holder rows no longer carry them. */
  let prevArtifact = null;
  try { prevArtifact = readJsonMaybeGz(outfile); } catch { prevArtifact = null; }
  const carried = (prevArtifact && Array.isArray(prevArtifact.entries))
    ? prevArtifact.entries.filter(e => e && e.qid && e.name)
      .map(e => [e.qid, { name: e.name, aliases: Array.isArray(e.aliases) ? e.aliases : [],
          ...(e.identityEvidence ? { identityEvidence: e.identityEvidence } : {}) }])
    : [];
  if (carried.length) console.log(`  carrying ${carried.length} already-published names forward as a floor`);
  const names = mergeShardNames([[...st.names], ...slices, carried]);
  /* How many people the list OWES. labelQids is only present once the harvest
     reached the labels phase; a checkpoint paused earlier (in holders) has
     none, and taking the length blindly yields 0 — which makes buildPepDataset
     compute partial = false and publish a list as COMPLETE however much of the
     world is missing from it. The screen then issues no partial-coverage
     warning, and every unharvested PEP screens clean with nothing saying so.
     Fall back to the distinct people the holder rows already name, and refuse
     outright if even that is unknown: a denominator we cannot establish is not
     something to guess at on a screening list. */
  const expected = st.labelQids.length || new Set(st.holderRows.map(r => r.person)).size;
  if (!expected) {
    console.error('pep-worldwide: REFUSING to merge — the checkpoint carries neither a label list nor holder rows, so there is no way to tell how many people the list owes. Publishing would mark an unknown shortfall COMPLETE and the screen would stop warning that a PEP it has never harvested screens clean.');
    return 1;
  }

  /* WDQS is eventually consistent with Wikibase. A holder row can therefore
     survive briefly after its person item is deleted. Those stale QIDs are not
     PEPs we failed to label: Wikidata itself has positively reported that the
     entity no longer exists. Exclude ONLY QIDs whose own shard captured an
     explicit missing/invalid marker. Existing-but-blank entities, redirects,
     and request failures stay in the denominator and keep the merge red. */
  const holderUniverse = new Set(st.holderRows.map(r => r.person));
  const tombstones = new Set([...confirmedMissing]
    .filter(qid => holderUniverse.has(qid) && !hasScreenableName(names.get(qid))));
  const unscreenable = new Set([...confirmedUnscreenable]
    .filter(qid => holderUniverse.has(qid) && !hasScreenableName(names.get(qid))));
  const excludedSourceQids = new Set([...tombstones, ...unscreenable]);
  const effectiveExpected = Math.max(0, expected - excludedSourceQids.size);
  const effectiveHolderRows = excludedSourceQids.size
    ? st.holderRows.filter(r => !excludedSourceQids.has(r.person))
    : st.holderRows;
  if (tombstones.size) {
    console.log(`pep-worldwide: excluding ${tombstones.size} stale WDQS holder QID(s) positively reported missing/invalid by Wikidata: ${[...tombstones].sort().join(', ')}`);
  }
  if (unscreenable.size) {
    console.warn(`pep-worldwide: ${unscreenable.size} live source QID(s) expose no screenable identity after all supported name fields; recording explicit source-quality exceptions: ${[...unscreenable].sort().join(', ')}`);
  }
  const dataset = buildPepDataset({
    harvestedAt: st.harvestedAt, holderRows: effectiveHolderRows, positions: st.positions, names,
    expected: effectiveExpected,
  });
  if (tombstones.size) dataset.sourceTombstones = [...tombstones].sort();
  if (unscreenable.size) dataset.sourceUnscreenable = [...unscreenable].sort();
  if (excludedSourceQids.size) dataset.sourceExpected = expected;
  /* The sharded path exists to FINISH a stuck label backlog. Publishing a
     partial merge as a successful recovery makes its workflow green while the
     PEP runtime correctly stays degraded. Refuse that contradiction: the prior
     state artifact remains in place, and the run identifies the exact remaining
     shortfall instead of claiming recovery. */
  if (dataset.partial) {
    console.error(`pep-worldwide: REFUSING to publish sharded merge — ${dataset.count}/${effectiveExpected} persons are screenable; ${effectiveExpected - dataset.count} remain unresolved after the redirect/sitelink fallback`);
    return 1;
  }
  let prev = null;
  try { prev = readJsonMaybeGz(outfile); } catch { prev = null; }
  const gate = datasetFloorOk(dataset, prev);
  if (!gate.ok) {
    console.error('pep-worldwide: REFUSING to write — ' + gate.reason + (prev ? ' (previous artifact kept)' : ''));
    return 1;
  }
  writeJsonGz(outfile, dataset);
  if (!dataset.partial) {
    try { unlinkSync(cpFile); console.log('pep-worldwide: harvest COMPLETE — checkpoint cleared'); } catch { /* none to clear */ }
  }
  console.log(`pep-worldwide: merged ${slices.length} shards → ${dataset.count} of ${effectiveExpected} persons${dataset.partial ? ' (PARTIAL)' : ' (complete)'} → ${outfile}`);
  return 0;
}

async function main(argv) {
  if (argv[0] === 'harvest' && argv[1]) return harvest(argv[1]);
  if (argv[0] === 'merge-shards' && argv.length >= 4) return mergeShards(argv[1], argv[2], argv.slice(3));
  console.error('usage: pep-worldwide.mjs harvest <outfile>\n       pep-worldwide.mjs merge-shards <outfile> <checkpoint> <shard-file>...');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(c => process.exit(c)).catch(e => { console.error(e); process.exit(1); });
}
