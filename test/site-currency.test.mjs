/* Site currency — the check that must not be able to pass on a stale site.

   On 30 Jul 2026 the previous probe printed "CURRENT — production serves the
   version at HEAD of main" while production was serving a build 31 commits
   behind. It compared APP_VERSION, a hand-maintained string that had not
   moved since 16 Jul, so it passed by measuring a constant.

   These checks pin the two properties that failure taught us:
     1. the verdict is derived from CONTENT, so it cannot pass on stale bytes;
     2. "could not read the site" is a FAILURE, never a pass — an unverified
        site is not a current site, and that distinction is the whole point.

   Usage: node test/site-currency.test.mjs */
import { assessDeploymentIntegrity, decide, discoverServedAssets, firstDivergence,
  isDeployRelevantPath, isNetlifyCommentOnly, sha256, verifiedDeployComparison } from '../scripts/site-currency.mjs';

let passed = 0, failed = 0;
const check = (name, cond) => { if (cond) { passed++; console.log('  ok  ' + name); } else { failed++; console.log('FAIL  ' + name); } };

const NOW = 1_700_000_000;
const at = (secondsAgo) => NOW - secondsAgo;
const opts = { graceSeconds: 86400, now: NOW };

/* ---- Netlify's own serve-time comment, and nothing else, is recognised ---- */
{
  const head = '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n';
  const rest = '<title>Synthetic – page</title>\n</head><body></body></html>\n';
  const comment = '<!-- This site is hosted on Netlify. Anyone can build and deploy a site\n'
    + '     like this one for free: https://netlify.new/?utm_campaign=loops&utm_source=ai-legible&utm_medium=owned&utm_content=comment&utm_id=475b8e6f-bfe0-40fd-99bc-4a9282853475\n'
    + '     Netlify hosting facts for this site: static/SSR served via Netlify Edge. -->\n';
  const only = (live, name = 'index.html') => isNetlifyCommentOnly(name, Buffer.from(head + rest), Buffer.from(live));
  check('the exact Netlify comment after the charset tag is recognised', only(head + comment + rest));
  check('a page with no comment is not reported as commented', !only(head + rest));
  check('one changed byte elsewhere is still drift', !only(head + comment + rest.replace('Synthetic', 'Synthetik')));
  check('a script beside the comment is still drift', !only(head + comment + '<script src="https://x.example/a.js"></script>' + rest));
  check('a reworded comment is still drift', !only(head + comment.replace('for free', 'today') + rest));
  check('a different link in the comment is still drift', !only(head + comment.replace('netlify.new', 'evil.example') + rest));
  check('a comment that closes early and adds markup is still drift',
    !only(head + comment.replace('475b8e6f-bfe0-40fd-99bc-4a9282853475', '--><script>1</script><!--') + rest));
  check('a second copy is still drift', !only(head + comment + comment + rest));
  check('the comment in another position is still drift', !only(head + rest + comment));
  check('the comment in a script file is still drift', !only(head + comment + rest, 'app.js'));
}

/* ---- the verdict comes from content ---- */
{
  const allMatch = [
    { name: 'app.js', status: 'match', changedAt: at(10) },
    { name: 'index.html', status: 'match', changedAt: at(999999) },
  ];
  const d = decide(allMatch, opts);
  check('every asset matching -> current', d.verdict === 'current' && d.ok === true);
  check('current reports no stale assets', d.stale.length === 0);
}

/* The exact 30 Jul situation: a long-unchanged version string, but the served
   bytes are old. The old probe passed here; this one must not. */
{
  const d = decide([
    { name: 'app.js', status: 'match', changedAt: at(1_200_000) },      // APP_VERSION untouched
    { name: 'advisor.js', status: 'differ', changedAt: at(1_000_000) }, // real code, never published
  ], opts);
  check('stale bytes behind an unchanged version string -> drift', d.verdict === 'drift');
  check('drift is not ok', d.ok === false);
  check('drift names the stale asset', d.stale.some((r) => r.name === 'advisor.js'));
}

/* ---- deploy lag vs genuine drift ---- */
{
  const d = decide([{ name: 'console.js', status: 'differ', changedAt: at(60) }], opts);
  check('a divergence inside the grace window -> lag', d.verdict === 'lag' && d.ok === true);
}
{
  const d = decide([{ name: 'console.js', status: 'differ', changedAt: at(86401) }], opts);
  check('a divergence one second past grace -> drift', d.verdict === 'drift' && d.ok === false);
}
/* The case that makes "lag" honest: one fresh merge must not launder an old
   one. If ANY divergence is old, production is behind, full stop. */
{
  const d = decide([
    { name: 'console.js', status: 'differ', changedAt: at(60) },        // just merged
    { name: 'advisor.js', status: 'differ', changedAt: at(1_000_000) }, // stale for weeks
  ], opts);
  check('one recent divergence does not launder an old one', d.verdict === 'drift');
}
/* An unknown commit date must not be read as "recent". */
{
  const d = decide([{ name: 'app.js', status: 'differ', changedAt: NaN }], opts);
  check('an undatable divergence is drift, not lag', d.verdict === 'drift');
}

/* ---- an asset main ships but production does not serve ---- */
{
  const d = decide([{ name: 'i18n.js', status: 'missing', changedAt: at(1_000_000) }], opts);
  check('an absent asset counts as drift', d.verdict === 'drift' && d.ok === false);
}

/* ---- unreadable is a failure, not a pass ---- */
{
  const d = decide([
    { name: 'app.js', status: 'match', changedAt: at(10) },
    { name: 'sw.js', status: 'error', detail: 'timed out', changedAt: at(10) },
  ], opts);
  check('an unreadable asset -> unverifiable', d.verdict === 'unverifiable');
  check('unverifiable is NOT ok (an unread site is not a current site)', d.ok === false);
  check('unverifiable names what could not be read', d.unreadable.some((r) => r.name === 'sw.js'));
}
/* A total outage must not resolve to "current" via an empty stale list. */
{
  const d = decide([
    { name: 'app.js', status: 'error', detail: 'HTTP 503', changedAt: at(10) },
    { name: 'index.html', status: 'error', detail: 'HTTP 503', changedAt: at(10) },
  ], opts);
  check('a site-wide outage is unverifiable, not current', d.verdict === 'unverifiable' && d.ok === false);
}

/* ---- complete deployment evidence must not be inferred from a marker ---- */
{
  const CURRENT = 'a'.repeat(40);
  const OLDER = 'b'.repeat(40);
  const match = decide([{name:'index.html',status:'match',changedAt:at(900000)}],opts);
  const absent = decide([{name:'telemetry.js',status:'missing',changedAt:at(900000)}],opts);
  const unavailable = decide([{name:'sw.js',status:'error',changedAt:at(900000)}],opts);
  const recentlyModified = decide([{name:'app.js',status:'differ',changedAt:at(10)}],opts);

  check('matching deploy SHA AND matching files are provably current',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:CURRENT,
      assetDecision:match}).verdict==='current');
  check('matching deploy SHA does NOT excuse missing telemetry.js',
    !assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:CURRENT,
      assetDecision:absent}).ok);
  check('matching deploy SHA does NOT excuse unreadable root JavaScript',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:CURRENT,
      assetDecision:unavailable}).verdict==='integrity_failure');
  check('matching deploy SHA does NOT excuse mutated files as grace-window lag',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:CURRENT,
      assetDecision:recentlyModified,graceSeconds:86400}).verdict==='integrity_failure');

  check('stale deploy SHA and stale Netlify function fails despite matching root HTML',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:['netlify/functions/brain-soul.js'],changedAtSeconds:[at(900000)],
      assetDecision:match,graceSeconds:86400,now:NOW}).verdict==='drift');
  check('stale deploy SHA and RECENT changed function is classified only as lag',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:['netlify/functions/brain-soul.js'],changedAtSeconds:[at(60)],
      markerCommittedAt:at(300), assetDecision:match,
      graceSeconds:86400,now:NOW}).verdict==='lag');

  check('a fresh edit cannot launder a weeks-old stale deployed marker',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:['netlify/functions/brain-soul.js'],
      changedAtSeconds:[at(60)],markerCommittedAt:at(900000),
      assetDecision:match,graceSeconds:86400,now:NOW}).verdict==='drift');
  check('unknown marker date is not enough to excuse a stale Function',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:['netlify/functions/brain-soul.js'],
      changedAtSeconds:[at(60)],assetDecision:match,
      graceSeconds:86400,now:NOW}).ok===false);
  check('known stale static files remain DRIFT even when GitHub compare is truncated',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:null,assetDecision:decide([
        {name:'app.js',status:'differ',changedAt:at(900000)}],opts)
    }).verdict==='drift');
  check('zero lag budget cannot falsely call stale Function deployment current',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:['netlify/functions/brain-soul.js'],changedAtSeconds:[at(1)],
      assetDecision:match,graceSeconds:0,now:NOW}).ok===false);
  check('a single old function amongst recent files defeats deploy lag',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:['app.js','netlify/functions/brain-soul.js'],
      changedAtSeconds:[at(60),at(900000)],
      assetDecision:match,graceSeconds:86400,now:NOW}).verdict==='drift');
  check('unable to date a changed Function is NOT treated as harmless lag',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:['netlify/functions/brain-soul.js'],changedAtSeconds:[NaN],
      assetDecision:match,graceSeconds:86400,now:NOW}).verdict==='drift');
  check('unavailable GitHub compare API is UNVERIFIABLE, not CURRENT',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:null,assetDecision:match}).verdict==='unverifiable');
  check('docs-only commits require matching root assets before passing',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:[],assetDecision:match}).verdict==='current' &&
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:[],assetDecision:absent}).verdict==='integrity_failure' &&
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:[],assetDecision:recentlyModified}).verdict==='integrity_failure');
  check('a missing deploy marker cannot verify even byte-identical static HTML',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:null,
      assetDecision:match}).verdict==='unverifiable');
  check('an invalid deploy marker cannot verify Netlify Function freshness',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:'not-sha',
      assetDecision:match}).ok===false);
  check('local asset-only probes remain usable when no expected commit is given',
    assessDeploymentIntegrity({expectedCommit:'',markerCommit:null,
      assetDecision:match}).verdict==='current');
  check('no more than 100 path histories may be excused by the grace window',
    assessDeploymentIntegrity({expectedCommit:CURRENT,markerCommit:OLDER,
      changedPaths:Array(101).fill('netlify/functions/example.js'),
      changedAtSeconds:Array(101).fill(at(1)),
      assetDecision:match,graceSeconds:86400,now:NOW}).verdict==='drift');
}


/* ---- GitHub compare API must be complete before granting Netlify grace ---- */
{
  const BASE = 'a'.repeat(40);
  const HEAD = 'b'.repeat(40);
  const makeCompare = ({
    files = [{filename:'netlify/functions/brain-soul.js'}],
    totalCommits = 2,
    commits = [
      {sha:'c'.repeat(40),commit:{committer:{date:'2026-10-09T06:00:00Z'}}},
      {sha:HEAD,commit:{committer:{date:'2026-10-10T07:00:00Z'}}},
    ],
    markerDate = '2026-10-08T07:00:00Z',
    mergeBase = BASE, base = BASE, status='ahead'
  } = {}) => ({
    status,files,total_commits:totalCommits,commits,
    base_commit:{sha:base,commit:{committer:{date:markerDate}}},
    merge_base_commit:{sha:mergeBase},
  });
  const sound = verifiedDeployComparison(makeCompare(),BASE,HEAD);
  check('complete compare returns every deploy-relevant path and marker age',
    sound.changedPaths.length===1 &&
    sound.changedPaths[0]==='netlify/functions/brain-soul.js' &&
    Number.isFinite(sound.markerCommittedAt) &&
    Number.isFinite(sound.oldestComparedCommitAt) &&
    sound.oldestComparedCommitAt < Math.floor(Date.parse('2026-10-10T07:00:00Z')/1000));
  check('any comparison at GitHub 300-file hard cap is INCOMPLETE, not current',
    verifiedDeployComparison(makeCompare({files:Array(300).fill({filename:'README.md'})}),BASE,HEAD)===null);
  check('finite sub-limit comparison can verify docs-only changes',
    verifiedDeployComparison(makeCompare({files:Array(299).fill({filename:'README.md'})}),BASE,HEAD)
      .changedPaths.length===0);
  check('incomplete commit page must never justify a grace period',
    verifiedDeployComparison(makeCompare({totalCommits:251}),BASE,HEAD)===null);
  check('divergent merge base cannot establish ancestor-to-main history',
    verifiedDeployComparison(makeCompare({mergeBase:'e'.repeat(40)}),BASE,HEAD)===null);
  check('a comparison not ending at expected HEAD is untrustworthy',
    verifiedDeployComparison(makeCompare({commits:[
      {sha:'c'.repeat(40),commit:{committer:{date:'2026-10-09T06:00:00Z'}}},
      {sha:'d'.repeat(40),commit:{committer:{date:'2026-10-10T07:00:00Z'}}},
    ]}),BASE,HEAD)===null);
  check('unknown commit or deploy marker timestamps fail closed',
    verifiedDeployComparison(makeCompare({markerDate:'not-a-date'}),BASE,HEAD)===null &&
    verifiedDeployComparison(makeCompare({commits:[
      {sha:'c'.repeat(40),commit:{committer:{date:'not-a-date'}}},
      {sha:HEAD,commit:{committer:{date:'2026-10-10T07:00:00Z'}}},
    ]}),BASE,HEAD)===null);
  check('file history cannot be forged by a diff that does not identify a filename',
    verifiedDeployComparison(makeCompare({files:[{}]}),BASE,HEAD)===null);
  const early = Math.floor(Date.parse('2026-10-09T06:00:00Z')/1000);
  const recent = Math.floor(Date.parse('2026-10-10T07:00:00Z')/1000);
  check('earliest intervening commit is used even after later same-file edits',
    sound.oldestComparedCommitAt===early && recent>early);
  check('oldest deploy commit cannot be excused by a recent rewrite of same Function',
    assessDeploymentIntegrity({
      expectedCommit:HEAD,markerCommit:BASE,
      changedPaths:sound.changedPaths,changedAtSeconds:[recent],
      markerCommittedAt:sound.markerCommittedAt,
      assetDecision:decide([{name:'index.html',status:'match'}],opts),
      graceSeconds:86400,now:recent,
    }).verdict==='drift');
}

/* ---- the asset list is discovered, not hardcoded ---- */
{
  const assets = discoverServedAssets();
  check('discovery finds the app entry points', ['index.html', 'console.html', 'advisor.html'].every((f) => assets.includes(f)));
  check('discovery finds the page logic', ['app.js', 'console.js', 'advisor.js', 'i18n.js', 'sw.js'].every((f) => assets.includes(f)));
  check('discovery finds the stylesheets', ['app.css', 'console.css', 'advisor.css'].every((f) => assets.includes(f)));
  /* The #338 lesson: a hardcoded list acquires a blind spot exactly where a new
     file hides. Every served root asset must come from disk. */
  check('discovery covers every root html/js/css file', assets.length >= 13);
  check('legal and missing-page assets are covered by exact-byte verification',
    ['privacy-policy.html', 'terms.html', '404.html'].every(name => assets.includes(name)));
  check('live site probe includes the browser-fetched country suggestions and robots.txt',
    assets.includes('data/country-score-suggested.json') && assets.includes('robots.txt'));
  check('discovery excludes non-served roots and ephemeral state',
    !assets.includes('package.json') && !assets.includes('README.md') &&
    !assets.includes('data/run-metrics.json') && !assets.includes('data/grc-metrics.json'));
}

/* ---- hashing is over raw bytes ---- */
{
  check('sha256 is stable', sha256(Buffer.from('hawkeye')) === sha256(Buffer.from('hawkeye')));
  check('sha256 separates a one-byte change', sha256(Buffer.from('hawkeye')) !== sha256(Buffer.from('hawkeyf')));
}

/* ---- deploy relevance classifier ---- */
{
  check('served root HTML is deploy-relevant', isDeployRelevantPath('index.html'));
  check('served root JS is deploy-relevant', isDeployRelevantPath('app.js'));
  check('Netlify config is deploy-relevant', isDeployRelevantPath('netlify.toml'));
  check('Netlify functions are deploy-relevant', isDeployRelevantPath('netlify/functions/brain-soul.js'));
  check('assets are deploy-relevant', isDeployRelevantPath('assets/logo.svg'));
  check('browser-read country suggestions are deploy-relevant, but proposals do not become approvals',
    isDeployRelevantPath('data/country-score-suggested.json'));
  check('published robots.txt is deploy-relevant', isDeployRelevantPath('robots.txt'));
  check('legal and 404 root pages remain deploy-relevant',
    ['privacy-policy.html','terms.html','404.html'].every(isDeployRelevantPath));
  check('unrelated transient JSON state is NOT deploy-relevant',
    !isDeployRelevantPath('data/temporary-transaction-state.json'));
  check('workflow-only changes are not deploy-relevant', !isDeployRelevantPath('.github/workflows/ci.yml'));
  check('docs-only changes are not deploy-relevant', !isDeployRelevantPath('README.md'));
  check('screening data-only changes are not deploy-relevant', !isDeployRelevantPath('data/sanctions-country-coverage.json'));
}

/* ---- a divergence names itself ----
   2026-08-04: the three HTML shells diverged for hours behind hash-only rows;
   the injector's own markup would have identified it in one line. The excerpt
   must show the divergent bytes, stay bounded, and stay printable. */
{
  check('identical buffers -> no excerpt', firstDivergence(Buffer.from('same'), Buffer.from('same')) === null);
}
{
  const repo = Buffer.from('<head>\n<meta charset="utf-8">\n</head>');
  const live = Buffer.from('<head>\n<meta charset="utf-8">\n<script data-injected-by="edge"></script>\n</head>');
  const e = firstDivergence(repo, live);
  check('the live snippet shows the injected markup', e !== null && e.live.includes('data-injected-by="edge"'));
  /* Both sides share the '<' that opens the next tag; the split is one past it. */
  check('the divergence offset is where the buffers split', e.at === repo.indexOf('</head>') + 1);
  check('byte totals expose an injection as growth', e.repoBytes === repo.length && e.liveBytes === live.length && e.liveBytes > e.repoBytes);
  check('newlines are literalised so the snippet stays one line', !e.repo.includes('\n') && !e.live.includes('\n'));
}
{
  /* A pure append (same prefix) still excerpts: at == shorter length. */
  const repo = Buffer.from('<body></body>');
  const live = Buffer.from('<body></body><!-- edge stamp -->');
  const e = firstDivergence(repo, live);
  check('an appended mutation is excerpted at the old end', e.at === repo.length && e.live.includes('edge stamp'));
}
{
  /* Multi-megabyte bodies must not flood the log. */
  const big = 'x'.repeat(2_000_000);
  const e = firstDivergence(Buffer.from(big + 'AAA'), Buffer.from(big + 'BBB'), { cap: 160 });
  check('excerpts stay capped on huge bodies', e.repo.length <= 160 && e.live.length <= 160);
}
{
  /* Binary garbage becomes printable dots, never raw control bytes. */
  const e = firstDivergence(Buffer.from('ok'), Buffer.from([0x6f, 0x6b, 0x00, 0x07, 0x1b]));
  check('non-printables are made printable', e !== null && !/[\x00-\x1f]/.test(e.live));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
