#!/usr/bin/env node
// Read-only public-provider connectivity diagnostics. NEVER screening assurance.
import { writeFileSync, mkdirSync } from 'node:fs';
const targets = [
  {id:'google-news-en-us', url:'https://news.google.com/rss/search?q=international%20sanctions&hl=en-US&gl=US&ceid=US:en', kind:'rss'},
  {id:'gdelt-doc-original', url:'https://api.gdeltproject.org/api/v2/doc/doc?query=international%20sanctions&mode=artlist&format=json&maxrecords=10', kind:'json'},
  {id:'wikidata-entity', url:'https://www.wikidata.org/w/api.php?action=wbgetentities&ids=Q48352&props=labels&languages=en&format=json', kind:'json'}
];
// Spaced retries: GDELT rate-limits shared runner addresses (HTTP 429) and drops
// connections. A provider that still refuses after the last wait stays red.
const WAITS_MS = [10000, 30000, 60000];
const fetchPatiently = async (url, options) => {
  for (const wait of WAITS_MS) {
    try { const r = await fetch(url, options()); if (r.status !== 429 && r.status < 500) return r; } catch { /* next attempt */ }
    await new Promise(done => setTimeout(done, wait));
  }
  return fetch(url, options());
};
const result = {schemaVersion:1, diagnosticOnly:true, assurance:false, startedAt:new Date().toISOString(), gitSha:process.env.GITHUB_SHA||null, checks:[]};
for (const item of targets) {
  const start = Date.now();
  const entry = {id:item.id, url:item.url, checkedAt:new Date().toISOString(), httpStatus:null, responseKindVerified:false, ok:false, elapsedMs:null, errorCode:null};
  try {
    const response = await fetchPatiently(item.url,()=>({headers:{'User-Agent':'HawkeyeSterling-PublicSourceDiagnostic/1.0 (https://github.com/trex0092/HAWKEYE-STERLING-RA)','Accept':item.kind==='rss'?'application/rss+xml,application/xml':'application/json'},redirect:'error',signal:globalThis.AbortSignal.timeout(20000)}));
    entry.httpStatus=response.status;
    // Name a refusal as one: a 429 page is not JSON and was reported as a SyntaxError.
    if(!response.ok) throw new Error('http_'+response.status);
    const body=await response.text();
    if(body.length>250000) throw new Error('response_too_large');
    if(item.kind==='rss') entry.responseKindVerified=/<rss[\s>]/i.test(body)&&/<channel[\s>]/i.test(body);
    else { const data=JSON.parse(body); entry.responseKindVerified=!!data&&typeof data==='object'&&!data.error&&!data.errors; }
    entry.ok=response.ok&&entry.responseKindVerified;
  } catch(error) {
    const name=String(error?.name||'error');
    entry.errorCode=/^http_\d{3}$/.test(error?.message||'')?error.message:/^(AbortError|TimeoutError|SyntaxError|TypeError)$/.test(name)?name:'provider_response_unusable';
  }
  entry.elapsedMs=Date.now()-start;
  result.checks.push(entry);
}
result.finishedAt=new Date().toISOString();
mkdirSync('evidence/public-provider-diagnostics',{recursive:true});
writeFileSync('evidence/public-provider-diagnostics/latest.json',JSON.stringify(result,null,2)+'\n');
// Explicitly fail incomplete diagnostics, never claim population screening coverage.
console.log(JSON.stringify({diagnosticOnly:true,assurance:false,checks:result.checks.map(({id,httpStatus,ok,errorCode})=>({id,httpStatus,ok,errorCode}))}));
if(result.checks.some(x=>!x.ok)) process.exitCode=1;
