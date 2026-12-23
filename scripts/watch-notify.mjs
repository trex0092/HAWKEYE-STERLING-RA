/* CLI bridge: turn a watcher report into one Asana card in the
   Ongoing Monitoring project.

   Usage: node scripts/watch-notify.mjs "<task title>" <report-file> [changes-file]

   Used by the Regulatory Watch and Sanctions Watch workflows on detected
   changes. Reuses scripts/asana-notify.mjs so every monitored change (circular,
   notification, list entry, guidance update, news) lands as a task.

   When a structured changes file is given (reg-watch-changes.json /
   sanctions-watch-changes.json — {date, mode, changes:[{name,jurisdiction,url,status}]}),
   the card is posted as Asana RICH TEXT (bold heading, bulleted sources, clickable
   links). Otherwise it falls back to the plain-text markdown report.

   Exit codes:
     0  task created in Asana
     3  could not deliver to Asana (no token configured, or the API call failed)
        — the workflow then falls back to opening a labelled GitHub issue so the
        change is never lost. */
import { readFileSync } from 'node:fs';
import { notifyAsana, asana, asanaEnabled, runUrl, buildHtmlBody, changeTag, REG_PROJECT_GID,
  refreshOpenAdvisorEvaluationOutage } from './asana-notify.mjs';
import { REG_REVIEW_CHECKLIST } from './reg-watch.mjs';
import { SECTIONS } from './asana-sections.mjs';

const title = process.argv[2];
const reportFile = process.argv[3];
const changesFile = process.argv[4];

if (!title) {
  console.error('usage: node scripts/watch-notify.mjs "<title>" <report-file> [changes-file]');
  process.exit(2);
}

/* Plain-text report — used as the no-token preview and as the html fallback. */
let report = '';
if (reportFile) {
  try { report = readFileSync(reportFile, 'utf8'); }
  catch (e) { console.warn('watch-notify: could not read report file ' + reportFile + ' (' + e.message + ')'); }
}

/* Structured changes — drive the rich-text body when available. */
let changes = null;
if (changesFile) {
  try {
    const parsed = JSON.parse(readFileSync(changesFile, 'utf8'));
    if (parsed && Array.isArray(parsed.changes)) changes = parsed.changes;
  } catch (e) {
    console.warn('watch-notify: could not read changes file ' + changesFile + ' (' + e.message + '); using plain text.');
  }
}

const link = runUrl();
let html = null;
if (changes && changes.length) {
  const moved = changes.filter(c => c.status !== 'unreachable').length;
  const stuck = changes.length - moved;
  const parts = [];
  if (moved) parts.push(moved + ' source' + (moved === 1 ? '' : 's') + ' changed');
  if (stuck) parts.push(stuck + ' source' + (stuck === 1 ? '' : 's') + ' unreachable');
  html = buildHtmlBody({
    heading: title,
    summary: parts.join(', ') + ' — review and apply any needed updates.',
    changes,
    runLink: link,
    /* Law-change cards carry the reviewer record; list-change (Sanctions
       Watch) cards are driven by the re-screen trigger instead. */
    reviewNote: moved && /^Regulatory Watch/.test(title) ? REG_REVIEW_CHECKLIST : undefined
  });
}

const notes = [report.trim(), link ? '\nWorkflow run: ' + link : '']
  .filter(Boolean).join('\n');

if (html) {
  console.log('watch-notify: rich-text body built (' + changes.length + ' source(s)).');
  console.log(html);
}

if (!asanaEnabled()) {
  console.error('watch-notify: ASANA_ACCESS_TOKEN not set — cannot create the Asana card; falling back to a GitHub issue.');
  process.exit(3);
}

try {
  /* Daily re-runs of a blocked live Advisor eval must refresh the same open
     operational alert, not create another human-owned task. A successful
     append is verified by Asana's story receipt. On lookup/post failure the
     existing GitHub issue fallback is retained. Real regressions and actual
     regulatory/list changes continue through notifyAsana unchanged. */
  // A full per-case live model report may exceed Asana's 4 KB story limit.
  // The existing task already holds the original report; each new run needs
  // a compact outcome plus the unique workflow URL, never a silently dropped
  // or truncated provider response.
  const resultLine = (report.split(/\r?\n/).find(line => line.startsWith('**Result:')) ||
    'Result unavailable in report; review workflow evidence.').slice(0, 1000);
  const outageEvidence = [title, resultLine, link ? 'Workflow run: ' + link : '']
    .filter(Boolean).join('\n');
  const refreshed = await refreshOpenAdvisorEvaluationOutage(
    asana, REG_PROJECT_GID, title, outageEvidence);
  if (refreshed) {
    console.log('watch-notify: ongoing Advisor evaluation outage (' + (refreshed.url || refreshed.gid)
      + '); latest run evidence ' + (refreshed.evidencePosted ? 'attached' : 'already recorded')
      + '; no duplicate task or disposition change');
    process.exit(0);
  }

  /* A Regulatory Watch card that reports ONLY unreachable sources carries no
     law change: it is a monitoring gap, filed under "Regulatory Changes" (the AI & Platform Governance section was removed 2026-11-06).
     Any card with a content change stays in its configured section. */
  const gapOnly = /^Regulatory Watch/.test(title) && changes && changes.length
    && changes.every(c => c.status === 'unreachable');
  const section = gapOnly ? SECTIONS.regulatory.gid : (process.env.ASANA_SECTION_GID || undefined);
  /* Also file the law-change card in the queue it is actually worked from (see
     the MIRROR note in asana-notify). Unset ASANA_MIRROR_PROJECT_GID to stop. */
  const mirror = process.env.ASANA_MIRROR_PROJECT_GID && !gapOnly
    ? [{ project: process.env.ASANA_MIRROR_PROJECT_GID,
         section: process.env.ASANA_MIRROR_SECTION_GID || undefined }]
    : [];
  const tag = changeTag(changes);
  const url = await notifyAsana(tag ? title + ' · ' + tag : title, notes, { project: REG_PROJECT_GID, html, section, mirror });
  console.log('watch-notify: Asana card created' + (url ? ' — ' + url : ''));
  process.exit(0);
} catch (e) {
  console.error('watch-notify: Asana card creation failed (' + (e && e.message || e) + '); falling back to a GitHub issue.');
  process.exit(3);
}
