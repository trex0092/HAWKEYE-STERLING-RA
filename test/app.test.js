/* Functional tests for the Entity Risk Assessment app (index.html).
   Runs the app's full inline script against a minimal DOM stub — no dependencies.
   Usage: node test/app.test.js */
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
/* App logic now lives in an external same-origin file (app.js) so the CSP can
   drop 'unsafe-inline' from script-src; load it directly rather than scraping
   an inline <script> block out of the HTML. */
const appjs = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

/* ── DOM stub ── */
const els = {};
function makeEl() {
  const el = {
    style: {}, value: '', textContent: '', className: '', _inner: '',
    classList: {
      _s: new Set(),
      add(c){ this._s.add(c); }, remove(c){ this._s.delete(c); },
      toggle(c){ this._s.has(c) ? this._s.delete(c) : this._s.add(c); },
      contains(c){ return this._s.has(c); }
    },
    appendChild(){}, addEventListener(){}, click(){},
    setAttribute(k,v){ this['_a_'+k] = String(v); },
    getAttribute(k){ const v = this['_a_'+k]; return v==null ? null : v; },
  };
  Object.defineProperty(el, 'innerHTML', {
    get(){ return this._inner; },
    set(v){ this._inner = v; for(const m of String(v).matchAll(/id="([^"]+)"/g)) register(m[1]); }
  });
  return el;
}
function register(id){ if(!els[id]) els[id] = makeEl(); return els[id]; }
for(const m of html.matchAll(/id="([^"]+)"/g)) register(m[1]);

global.document = {
  getElementById(id){ return els[id] || null; },  // browser-accurate: null for unknown
  createElement(){ return makeEl(); },
  createDocumentFragment(){ return makeEl(); },   // rdRender builds rows off-DOM (browser API)
  createTextNode(t){ return { nodeType: 3, textContent: String(t) }; },
  addEventListener(){}  // event-delegation layer in app.js registers here
};
global.window = { addEventListener(){} };
global.localStorage = {
  _m: {},
  getItem(k){ return Object.prototype.hasOwnProperty.call(this._m,k) ? this._m[k] : null; },
  setItem(k,v){ this._m[k] = String(v); },
  removeItem(k){ delete this._m[k]; }
};
global.confirm = () => true;
global.alert = (m) => { throw new Error('alert called: '+m); };
global.Blob = class { constructor(parts){ this.parts = parts; } };
global.URL = { createObjectURL(){ return 'blob:test'; }, revokeObjectURL(){} };

/* ── Load app script; let/const are eval-scoped, so export a bridge ── */
const script = appjs;
(0, eval)(script + `
;globalThis.__app = {
  get state(){ return state; }, set state(v){ state = v; },
  computeAssessment, setToggle, onYears, onJurisdiction, onActivity, onSupplier,
  onSign, onField, useSuggestedReview, recalc, syncUI, freshState, mergeState,
  saveDraft, loadDraft, purgeStaleDraft, RETENTION_DAYS, exportJSON, buildPrintReport, newAssessment, MAX_SCORE,
  addMonths, exportFileName, toggleComplete,
  rdSetOverride, rdClearOverride, rdResetAll, rdCount, mergeRiskData,
  saveRiskData, loadRiskData, rdExportSheet, rdRender,
  setAnalystOverride, reassess, priorChanges, fmtDate, fmtDateTime, toISO, dmyToISO, dateFieldChanged,
  buildNarrative, insertNarrative, asanaPayload, sendToAsana, deliveredGid, rememberDelivered,
  scheduleRiskBackup,
  regAll, regUpsert, regDelete, regOpenEntry, regRender, regOpenIdx, regDeleteIdx,
  openRegister, closeRegister, reviewStatus, reviewCounts,
  parsePrincipals, uboInitials, uboTrunc, renderUboGraph,
  batchParseCsv, mapBatchRow, scoreBatchRow, scoreBatch, batchToCsv,
  I18N, translateKey, applyLang, getLang, toggleLang,
  storeFailedDelivery, clearFailedDelivery, getFailedPayload, paintRetryButton, retryAsanaDelivery,
  asanaTokenised, setAsanaTokenised, toggleAsanaTokenised, asanaStatus,
  _deriveKey, encryptStr, decryptStr, sha256Hex, auditAppend, auditAll, auditVerify,
  currentRole, setRole, can, roleAtLeast, ROLES, ROLE_KEY, policyMissing,
  addRCA, exportAuditTokenized,
  mfaGenSecret, totpNow, totpVerify, _b32encode, _b32decode,
  _sessSave, _sessRead, _sessRestore, _sessClear, _sessExpiredReason, _idbPut, _idbGet, _idbDel,
  SESS_KEY, SEC_IDB_KEY,
  get _secKey(){ return _secKey; }, set _secKey(v){ _secKey = v; },
  get _sessExp(){ return _sessExp; }, set _sessExp(v){ _sessExp = v; },
  QUESTIONS_OC, get riskData(){ return riskData; }
};`);
const A = globalThis.__app;
const txt = el => String(el.textContent);
/* The reference customer these totals are anchored on buys from one LBMA Good
   Delivery supplier (1 point); a new assessment itself starts with none. */
const anchor = () => { A.state.suppliers.recycled[0] = 'LBMA GD Bullion/DGD Good Delivery'; A.syncUI(); };
const reset = () => { A.state = A.freshState(); anchor(); };

/* ── Assertions ── */
let passed = 0, failed = 0;
function check(name, cond){
  if(cond){ passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}

// 1. A new assessment selects no supplier; the reference customer is 19 / CDD
check('new assessment starts with no material source selected (total 18)', A.computeAssessment().total === 18
  && [...A.state.suppliers.recycled, ...A.state.suppliers.mined].every(v => v === 'N/A'));
check('questions carry the numbers of the firm form and guidance in both languages',
  A.QUESTIONS_OC.map(q => q.ref).join() === 'Q03,Q04,Q05,Q06,Q07,Q08,Q10,Q11,Q12,Q13,Q14'
  && A.QUESTIONS_OC.every(q => q.help && A.I18N['qh.' + q.id].en === q.help && A.I18N['qh.' + q.id].ar));
check('PEP question covers family, close associates and former PEPs',
  /family member or close associate/.test(A.QUESTIONS_OC.find(q => q.id === 'pep').text) && /former PEP/.test(A.QUESTIONS_OC.find(q => q.id === 'pep').text));
anchor();
let a = A.computeAssessment();
check('default total = 19', a.total === 19);
check('default outcome = CDD', a.outcome === 'CDD' && a.numericBand === 'CDD');
check('default has no escalations', a.escalations.length === 0 && a.prohibited === false);
check('default parts count = 22', a.parts.length === 22);
check('totalScore rendered "19"', txt(els.totalScore) === '19');
check('verdict text CDD', txt(els.verdictText) === 'CDD — Customer Due Diligence');
check('banner hidden by default', els.critBanner.style.display === 'none');
check('ref generated RA-YYYYMMDD-001', /^RA-\d{8}-001$/.test(A.state.meta.ref));
check('MAX_SCORE = 66', A.MAX_SCORE === 66);

// 2. Every prohibitive question forces PROHIBITED
for(const q of ['sanctions_person','sanctions_entity','tf','pf']){
  reset();
  A.setToggle(q,'Yes');
  a = A.computeAssessment();
  check(q+' Yes → PROHIBITED (numeric stays '+a.numericBand+')',
    a.outcome === 'PROHIBITED' && a.prohibited === true && a.total === 21 && a.numericBand === 'SDD');
}

// 3. PROHIBITED rendering: pill, banner, chips, review
reset();
A.setToggle('sanctions_entity','Yes');
check('pill solid red PROHIBITED', els.verdictPill.className === 'verdict-pill vp-proh');
check('verdict text Do Not Onboard', txt(els.verdictText) === 'PROHIBITED — Do Not Onboard');
check('banner instructs freeze + report', txt(els.critBanner).includes('Do not onboard')
  && txt(els.critBanner).includes('Freeze funds') && txt(els.critBanner).includes('Sanctions — legal entity'));
check('chips track numeric band (SDD)', els['tc-med'].classList.contains('tc-active')
  && !els['tc-high'].classList.contains('tc-active'));
check('no review when prohibited', A.state.signoff.nextReview === ''
  && els.reviewHint._inner.includes('No review — relationship prohibited'));

// 4. Non-trigger Yes lands in SDD with no escalation
reset();
A.setToggle('criminal','Yes');
a = A.computeAssessment();
check('criminal Yes → 21 SDD, no escalation', a.total === 21 && a.outcome === 'SDD' && a.escalations.length === 0);
check('banner hidden for plain SDD', els.critBanner.style.display === 'none');

// 5. PEP = mandatory EDD floor
reset();
A.setToggle('pep','Yes');
a = A.computeAssessment();
check('PEP Yes → outcome EDD over numeric SDD', a.outcome === 'EDD' && a.numericBand === 'SDD' && !a.prohibited);
check('PEP escalation reason cites FATF R.12', a.escalations.some(e=>e.level==='edd' && e.reason.includes('PEP') && e.reason.includes('FATF R.12')));
check('banner says EDD mandatory', txt(els.critBanner).includes('Enhanced Due Diligence mandatory'));
A.state.meta.date = '2026-06-11'; A.recalc();
check('PEP review +3mo (EDD cadence, KYC policy)', A.state.signoff.nextReview === '2026-09-11');

// 6. Forbidden jurisdictions: no business, and no designated-party wording
for(const c of ['Islamic Republic of Iran','North Korea','Myanmar']){
  reset();
  els.jurisdictionSelect.value = c;
  A.onJurisdiction();
  a = A.computeAssessment();
  check(c+' → PROHIBITED (numeric '+a.numericBand+')',
    a.outcome === 'PROHIBITED' && a.numericBand === 'SDD' && a.escalations.some(e=>e.reason.includes('Forbidden jurisdiction')));
}
check('forbidden country banner: do not onboard, no freeze or designated-party claim',
  txt(els.critBanner).includes('Do not onboard') && !/Freeze|designated-party/.test(txt(els.critBanner)));
A.buildPrintReport();
check('forbidden country report: same wording as the banner',
  els.printReport._inner.includes('Forbidden jurisdiction') && !/Freeze funds|designated-party/.test(els.printReport._inner));
A.setToggle('tf','Yes');
check('forbidden country plus a designated-party answer keeps freeze and report', txt(els.critBanner).includes('Freeze funds'));

// 7. A high-risk flag alone is NOT a floor; ASM + high-risk country IS (OECD Annex II)
reset();
els.jurisdictionSelect.value = 'Kenya'; A.onJurisdiction();             // score 2, high-risk flag, not CFA
els.activitySelect.value = 'Regulated Financial Entities'; A.onActivity(); // -2 to keep numeric in SDD
a = A.computeAssessment();
check('Kenya alone → no escalation (18 CDD)', a.total === 18 && a.outcome === 'CDD' && a.escalations.length === 0);
check('the high-risk flag is shown next to the score', txt(els.jurisdictionScore).includes('High-risk country'));
els.sel_mined_0.value = 'ASM — Artisanal Mining'; A.onSupplier('mined',0);
a = A.computeAssessment();
check('Kenya + ASM → EDD floor at numeric SDD', a.total === 21 && a.numericBand === 'SDD' && a.outcome === 'EDD');
check('reason cites OECD Annex II', a.escalations.some(e=>e.reason.includes('OECD Annex II')));
reset();
els.sel_mined_0.value = 'ASM — Artisanal Mining'; A.onSupplier('mined',0);
a = A.computeAssessment();
check('ASM + low-risk UK → no floor (22 SDD)', a.total === 22 && a.outcome === 'SDD' && a.escalations.length === 0);

// 8. Priority: prohibition beats every floor
reset();
A.setToggle('sanctions_entity','Yes');
A.setToggle('pep','Yes');
els.jurisdictionSelect.value = 'Islamic Republic of Iran'; A.onJurisdiction();
a = A.computeAssessment();
check('prohibit + PEP + Iran → PROHIBITED', a.outcome === 'PROHIBITED');
check('all escalations recorded', a.escalations.filter(e=>e.level==='prohibit').length === 2
  && a.escalations.filter(e=>e.level==='edd').length === 2);

// 9. Years scoring
reset();
els.entityYearsInput.value = '0'; A.onYears('entity');
check('0 years → total 21', A.computeAssessment().total === 21);
els.entityYearsInput.value = '1'; A.onYears('entity');
check('1 year → total 20 (CDD)', A.computeAssessment().total === 20 && A.computeAssessment().outcome === 'CDD');
els.entityYearsInput.value = '0.999'; A.onYears('entity');
check('0.999 years is below one year, never rounded up', A.computeAssessment().total === 21);
els.entityYearsInput.value = '1.4'; A.onYears('entity');
check('1.4 years is kept as typed', A.state.profile.entityYears === 1.4 && A.computeAssessment().total === 20);
els.entityYearsInput.value = '2'; A.onYears('entity');
check('2 years → back to 19', A.computeAssessment().total === 19);

// 10. Review suggestion follows outcome; manual override respected
reset();
A.state.meta.date = '2026-06-11'; A.recalc();
check('CDD review +12mo (KYC policy)', A.state.signoff.nextReview === '2027-06-11');
A.onSign('nextReview','2026-12-31');
check('manual review kept', A.state.signoff.nextReview === '2026-12-31' && A.state.signoff.reviewManual === true);
check('hint offers "use suggested"', els.reviewHint._inner.includes('use suggested'));
A.useSuggestedReview();
check('back to suggested', A.state.signoff.nextReview === '2027-06-11' && A.state.signoff.reviewManual === false);

// 11. Persistence round-trip
reset();
A.state.entity.name = 'Golden Falcon Trading LLC';
A.state.entity.regno = 'REG-123';
A.state.meta.assessor = 'J. Smith';
A.state.signoff.completedBy = 'J. Smith';
A.recalc(); A.saveDraft();
const restored = A.loadDraft();
check('draft restores entity name', restored && restored.state.entity.name === 'Golden Falcon Trading LLC');
check('mergeState round-trip stable', JSON.stringify(A.mergeState(JSON.parse(JSON.stringify(A.state)))) === JSON.stringify(A.state));
check('mergeState sanitises bad values',
  A.mergeState({questions:{tf:'MAYBE'}}).questions.tf === 'No'
  && A.mergeState({suppliers:{mined:['bogus']}}).suppliers.mined[0] === 'N/A'
  && A.mergeState({entity:{jurisdiction:'Narnia'}}).entity.jurisdiction === 'United Kingdom');

// 12. Export carries outcome + escalations; print report reflects PROHIBITED and escapes input
reset();
A.setToggle('pf','Yes');
let exportOk = true;
try { A.exportJSON(); } catch (e) { exportOk = false; }
check('export did not throw', exportOk);
A.state.entity.name = '<img src=x onerror=alert(1)> & Co';
A.state.notes = 'line1\nline2 <script>';
A.buildPrintReport();
let pr = els.printReport._inner;
check('print shows PROHIBITED - DO NOT ONBOARD', pr.includes('PROHIBITED - DO NOT ONBOARD'));
check('print prohibition box cites factor + instruction', pr.includes('Proliferation financing connections')
  && pr.includes('Freeze funds where held'));
check('print escapes HTML in name', pr.includes('&lt;img src=x onerror=alert(1)&gt; &amp; Co') && !pr.includes('<img src=x'));
check('print escapes notes + newlines', pr.includes('line1<br>line2 &lt;script&gt;'));
check('print shows score caption (0-30 display scale)', pr.includes('/ 30+'));
reset();
A.setToggle('pep','Yes');
A.buildPrintReport();
pr = els.printReport._inner;
check('print shows EDD-mandatory box for floors', pr.includes('Enhanced Due Diligence mandatory') && !pr.includes('DO NOT ONBOARD'));

// 13. New assessment increments reference and resets
reset();
const prevRef = A.state.meta.ref;
A.newAssessment();
check('new ref differs and matches format', A.state.meta.ref !== prevRef && /^RA-\d{8}-\d{3}$/.test(A.state.meta.ref));
check('new assessment resets to 18/CDD', A.computeAssessment().total === 18 && A.computeAssessment().outcome === 'CDD');

/* ── 14. Principals are plain record data (print + import) ── */
reset();
A.state.entity.principals = 'John Smith, Jane Doe';
A.buildPrintReport();
check('print includes principals', els.printReport._inner.includes('John Smith, Jane Doe'));
check('mergeState keeps principals', A.mergeState({entity:{principals:'A, B'}}).entity.principals === 'A, B');
// `screening` is now the evidence-fields record; legacy live-screening exports
// ({at, subjects}) must still import cleanly with their junk keys dropped.
const oldScr = A.mergeState({screening:{at:'x', subjects:[]}, entity:{name:'Y'}});
check('legacy screening import sanitised to evidence fields',
  oldScr.screening.sanctions.system === '' && !('at' in oldScr.screening) && !('subjects' in oldScr.screening));

/* ── 15. Deep-review regressions ── */
// addMonths clamps day overflow instead of rolling into the next month
check('addMonths: 29 Feb + 12mo clamps to 28 Feb', A.addMonths('2028-02-29',12) === '2029-02-28');
check('addMonths: 31 Jan + 1mo clamps to 28 Feb', A.addMonths('2026-01-31',1) === '2026-02-28');
check('addMonths: plain dates unaffected', A.addMonths('2026-06-11',36) === '2029-06-11');
reset();
A.state.meta.date = '2028-02-29'; A.recalc();
check('leap-day assessment → review 2029-02-28 (CDD +12mo)', A.state.signoff.nextReview === '2029-02-28');

// mergeState rejects objects, coerces scalars, drops unknown keys
const hard = A.mergeState({meta:{ref:{a:1}}, entity:{name:123, evil:'x'}, signoff:{reviewManual:'true'}});
check('import: object value rejected (no "[object Object]")', hard.meta.ref === '');
check('import: scalar coerced to string', hard.entity.name === '123');
check('import: unknown keys dropped', !('evil' in hard.entity));
check('import: reviewManual normalised to boolean', hard.signoff.reviewManual === true);

// mergeState accepts only ISO (YYYY-MM-DD) dates — a garbage date must fall back
// to the default instead of flowing into addMonths and poisoning nextReview
const badDates = A.mergeState({meta:{date:'12/06/2026'}, signoff:{completedDate:'garbage', approvedDate:'2026-6-1', nextReview:'soon'}, screening:{sanctions:{date:'not-a-date'}}});
check('import: non-ISO dates fall back to the default', badDates.meta.date === ''
  && badDates.signoff.completedDate === '' && badDates.signoff.approvedDate === ''
  && badDates.signoff.nextReview === '' && badDates.screening.sanctions.date === '');
check('import: ISO dates still cross the boundary', A.mergeState({meta:{date:'2026-06-12'}, screening:{pep:{date:'2026-01-01'}}}).meta.date === '2026-06-12'
  && A.mergeState({screening:{pep:{date:'2026-01-01'}}}).screening.pep.date === '2026-01-01');
A.state = A.mergeState({meta:{date:'June 12, 2026'}, entity:{name:'DateGuard Ltd'}});
A.recalc();
check('import: garbage meta.date cannot poison nextReview (no NaN-NaN-NaN)',
  !/NaN/.test(String(A.state.signoff.nextReview)) && /^\d{4}-\d{2}-\d{2}$/.test(String(A.state.signoff.nextReview)));

// export filename is sanitised
reset();
A.state.meta.ref = 'RA/2026:te*st?"x"<y>|z';
check('export filename sanitised', A.exportFileName() === 'RA-2026-te-st--x--y--z.json');
A.state.meta.ref = '  ';
check('blank ref falls back to default filename', A.exportFileName() === 'risk-assessment.json');

/* ── 16. Dark-redesign additions: gauge, complete toggle, signatory titles ── */
reset();
check('gauge arc tracks score (19/30 of the 396-unit sweep)', els.gaugeArc.style.strokeDasharray === '250.8 600');
A.setToggle('criminal','Yes');                                 // 21
check('gauge arc updates on change', els.gaugeArc.style.strokeDasharray === '277.2 600');
reset();
A.toggleComplete();
check('complete toggle sets state + button', A.state.complete === true
  && txt(els.btnComplete) === '✓ Mark as Draft');
A.toggleComplete();
check('complete toggle back to draft', A.state.complete === false
  && txt(els.btnComplete) === '✓ Complete Assessment');
check('mergeState keeps signatory titles', A.mergeState({signoff:{completedTitle:'Analyst', approvedTitle:'MLRO'}}).signoff.completedTitle === 'Analyst'
  && A.mergeState({signoff:{approvedTitle:'MLRO'}}).signoff.approvedTitle === 'MLRO');
check('mergeState normalises complete flag', A.mergeState({complete:'true'}).complete === true
  && A.mergeState({complete:{}}).complete === false && A.mergeState({}).complete === false);

/* ── 17. Risk Data overrides: mandatory reason, scoring, flags, persistence ── */
reset();
check('risk data starts at baseline', A.rdCount() === 0 && A.computeAssessment().total === 19);
check('override rejects empty reason', A.rdSetOverride('countries','United Kingdom',{score:3, reason:'  '}) === false && A.rdCount() === 0);
check('override rejects N/A and out-of-range scores',
  A.rdSetOverride('mined','N/A',{score:2, reason:'x'}) === false
  && A.rdSetOverride('countries','United Kingdom',{score:9, reason:'x'}) === false
  && A.rdSetOverride('countries','United Kingdom',{score:0, reason:'x'}) === false);
check('override applies: UK 1→3 lifts total to 21 SDD',
  A.rdSetOverride('countries','United Kingdom',{score:3, reason:'Test escalation'}) === true
  && A.computeAssessment().total === 21 && A.computeAssessment().outcome === 'SDD');
a = A.computeAssessment();
check('breakdown part carries override audit', !!a.parts[0].ov
  && a.parts[0].ov.baseScore === 1 && a.parts[0].ov.reason === 'Test escalation');
check('jurisdiction tag marks override', txt(els.jurisdictionScore).includes('✱'));
A.buildPrintReport();
pr = els.printReport._inner;
check('report flags the override with audit detail', pr.includes('United Kingdom: 1 → 3') && pr.includes('Test escalation'));
check('report flags risk-data overrides applied', pr.includes('Risk data overrides applied') && pr.includes('Test escalation'));
check('cfa-only override is a stored delta', A.rdSetOverride('countries','United Kingdom',{score:1, cfa:true, reason:'CFA test'}) === true && A.rdCount() === 1);
a = A.computeAssessment();
check('CFA override triggers the EDD floor', a.outcome === 'EDD'
  && a.escalations.some(e=>e.reason.includes('call-for-action')));
check('setting baseline values clears the override',
  A.rdSetOverride('countries','United Kingdom',{score:1, cfa:false, reason:'back'}) === true && A.rdCount() === 0);
const rdHard = A.mergeRiskData({overrides:{
  countries:{ Narnia:{score:3, reason:'x'}, Hungary:{score:9, reason:'x'}, France:{score:3} },
  bogus:{ France:{score:3, reason:'x'} }
}});
check('mergeRiskData drops unknown names/kinds and bad scores',
  !rdHard.overrides.countries.Narnia && !rdHard.overrides.countries.Hungary && !rdHard.overrides.bogus);
check('mergeRiskData coerces missing reason', rdHard.overrides.countries.France
  && rdHard.overrides.countries.France.reason === '(no reason recorded)');
check('mergeRiskData drops non-delta entries',
  !A.mergeRiskData({overrides:{countries:{France:{score:1, reason:'same as baseline'}}}}).overrides.countries.France);
A.rdSetOverride('activities','Jewellery Trading',{score:2, reason:'Mitigated channel'});
const rdLoaded = A.loadRiskData();
check('risk data persists via localStorage', rdLoaded.overrides.activities['Jewellery Trading'].score === 2
  && rdLoaded.overrides.activities['Jewellery Trading'].reason === 'Mitigated channel');
check('export sheet did not throw', (A.rdExportSheet(), true));
check('panel render did not throw', (A.rdRender(), true));
A.rdResetAll();
check('reset restores baseline scoring', A.rdCount() === 0 && A.computeAssessment().total === 19);

/* ── 18. Screening evidence fields ── */
reset();
A.state.screening.sanctions = {system:'OpenSanctions', date:'2026-06-12', ref:'SCR-001'};
A.buildPrintReport();
pr = els.printReport._inner;
check('report shows screening evidence', pr.includes('Sanctions screening')
  && pr.includes('OpenSanctions · 12/06/2026 · Ref SCR-001'));
check('report dashes unscreened checks', pr.includes('PEP screening') && pr.includes('Adverse media screening'));
const scrMerged = A.mergeState({screening:{sanctions:{system:'DJ', date:'2026-01-01', ref:'R1', evil:'x'}, pep:'bogus'}});
check('mergeState sanitises screening fields', scrMerged.screening.sanctions.system === 'DJ'
  && !('evil' in scrMerged.screening.sanctions) && scrMerged.screening.pep.system === '');
check('screening survives draft round-trip', (A.saveDraft(), A.loadDraft().state.screening.sanctions.ref === 'SCR-001'));

/* ── 19. Analyst override (one-way ratchet) ── */
reset();
a = A.computeAssessment();
check('no override by default', a.analystOv === null && a.outcome === a.engineOutcome);
A.setAnalystOverride('EDD', '');
check('override without justification is inactive', A.computeAssessment().analystOv === null
  && A.computeAssessment().outcome === 'CDD');
A.setAnalystOverride('EDD', 'Complex layered ownership');
a = A.computeAssessment();
check('override raises CDD → EDD', a.outcome === 'EDD' && a.engineOutcome === 'CDD'
  && a.analystOv.reason === 'Complex layered ownership');
check('verdict pill reflects override with marker', els.verdictPill.className === 'verdict-pill vp-edd'
  && txt(els.verdictText).includes('✱'));
check('override banner shown with from→to', els.ovBanner.style.display === 'block'
  && txt(els.ovBanner).includes('CDD → EDD'));
A.state.meta.date = '2026-06-11'; A.recalc();
check('review cadence follows the overridden band (+3mo, EDD)', A.state.signoff.nextReview === '2026-09-11');
A.buildPrintReport();
pr = els.printReport._inner;
check('report shows analyst override box + computed outcome', pr.includes('Analyst override')
  && pr.includes('Complex layered ownership') && pr.includes('Computed outcome: CDD'));
reset();
A.setToggle('pep','Yes');                            // mandatory-EDD floor
A.setAnalystOverride('SDD', 'attempt to lower');
a = A.computeAssessment();
check('override cannot weaken the outcome', a.outcome === 'EDD' && a.analystOv === null);
reset();
A.setToggle('sanctions_entity','Yes');
A.setAnalystOverride('EDD', 'irrelevant');
a = A.computeAssessment();
check('override never applies when prohibited', a.outcome === 'PROHIBITED' && a.analystOv === null);
check('mergeState whitelists override band', A.mergeState({override:{band:'CDD', reason:'x'}}).override.band === ''
  && A.mergeState({override:{band:'EDD', reason:'why', at:'2026-06-12'}}).override.reason === 'why');

/* ── 20. Periodic re-assessment flow ── */
reset();
A.state.entity.name = 'Golden Falcon Trading LLC';
A.state.notes = 'old rationale';
A.state.signoff.completedBy = 'J. Smith';
A.state.complete = true;
const oldRef = A.state.meta.ref;
A.reassess();
check('re-assess issues a new ref and keeps the facts', A.state.meta.ref !== oldRef
  && A.state.entity.name === 'Golden Falcon Trading LLC' && A.state.prior && A.state.prior.ref === oldRef);
check('re-assess clears rationale, sign-off, status', A.state.notes === ''
  && A.state.signoff.completedBy === '' && A.state.complete === false);
check('prior snapshot records result + factors', A.state.prior.total === 19
  && A.state.prior.outcome === 'CDD' && A.state.prior.parts.length === 22);
check('no changes right after cloning', (A.priorChanges(A.computeAssessment()) || []).length === 0
  && txt(els.priorChangesLbl).includes('No changes'));
els.jurisdictionSelect.value = 'Afghanistan'; A.onJurisdiction();
let ch = A.priorChanges(A.computeAssessment());
check('factor change is diffed against prior', ch.length === 2
  && ch[0].includes('United Kingdom (1) → Afghanistan (3)') && ch[1].includes('Result: 19 · CDD → 21 · SDD'));
check('prior block painted', els.priorBlock.style.display === 'block'
  && txt(els.priorInfo).includes(oldRef) && txt(els.priorChangesLbl).includes('2 changes'));
A.buildPrintReport();
pr = els.printReport._inner;
check('report shows re-assessment box with changes', pr.includes('Periodic re-assessment')
  && pr.includes(oldRef) && pr.includes('United Kingdom (1) → Afghanistan (3)'));
check('mergeState round-trips the prior snapshot',
  JSON.stringify(A.mergeState(JSON.parse(JSON.stringify(A.state))).prior) === JSON.stringify(A.state.prior));
check('mergeState rejects malformed priors', A.mergeState({prior:{total:'NaNish', outcome:'CDD'}}).prior === null
  && A.mergeState({prior:{total:19, outcome:'BOGUS'}}).prior === null);
A.newAssessment();
check('new assessment clears the prior', A.state.prior === null && els.priorBlock.style.display === 'none');

/* ── 21. Accessibility: toggle buttons expose pressed state ── */
reset();
check('aria-pressed reflects the AML answer (Yes default)',
  els.btn_aml_yes.getAttribute('aria-pressed') === 'true' && els.btn_aml_no.getAttribute('aria-pressed') === 'false');
A.setToggle('aml','No');
check('aria-pressed follows toggling', els.btn_aml_yes.getAttribute('aria-pressed') === 'false'
  && els.btn_aml_no.getAttribute('aria-pressed') === 'true');

/* ── 22. DD/MM/YYYY display with ISO state ── */
check('fmtDate renders dd/mm/yyyy', A.fmtDate('2026-06-12') === '12/06/2026' && A.fmtDate('') === '' && A.fmtDate('junk') === '');
check('dmyToISO parses and pads', A.dmyToISO('1/6/2026') === '2026-06-01' && A.dmyToISO('31/12/2026') === '2026-12-31');
check('dmyToISO rejects impossible dates', A.dmyToISO('31/02/2026') === '' && A.dmyToISO('12/13/2026') === ''
  && A.dmyToISO('2026-06-12') === '');
reset();
const dEl = {value:'1/6/2026'};
A.dateFieldChanged(dEl, v => A.onField('meta','date', v));
check('date field stores ISO and normalises display', A.state.meta.date === '2026-06-01' && dEl.value === '01/06/2026');
check('next-review input shows dd/mm/yyyy', /^\d{2}\/\d{2}\/\d{4}$/.test(els.nextReview.value));

/* ── 23. Narrative template (formal, plain, human voice, audit-ready) ── */
reset();
let nar = A.buildNarrative();
check('low narrative cites policies by full name', nar.includes('low risk band')
  && nar.includes("Company's Risk Assessment methodology") && nar.includes('Standard due diligence')
  && nar.includes('every twelve months') && nar.includes('Targeted Financial Sanctions')
  && nar.includes('Know Your Customer procedure'));
check('narrative contains no manual codes', nar.indexOf('FG/') === -1);
check('narrative uses placeholder when entity unnamed', nar.includes('[Entity Legal Name]'));
check('narrative contains no em-dash', nar.indexOf('—') === -1);
A.state.entity.name = 'Golden Falcon Trading LLC';
nar = A.buildNarrative();
check('narrative auto-fills entity, date, and score', nar.includes('We assessed Golden Falcon Trading LLC on ')
  && nar.includes('19 / 30+'));
A.setToggle('criminal','Yes');                                  // 21 → SDD
nar = A.buildNarrative();
check('medium narrative reads human with six-month cycle', nar.includes('medium risk band')
  && nar.includes('Simplified due diligence') && nar.includes('every six months')
  && nar.indexOf('—') === -1);
reset();
A.setToggle('pep','Yes');                                       // EDD floor
nar = A.buildNarrative();
check('high narrative covers EDD measures and three-month cycle', nar.includes('high risk band')
  && nar.includes('Enhanced due diligence') && nar.includes('every three months')
  && nar.includes('senior management approval') && nar.indexOf('—') === -1);
reset();
A.setToggle('adverse','Yes');
nar = A.buildNarrative();
check('narrative never says screening was cleared when adverse media is Yes', !/completed and cleared/.test(nar)
  && nar.includes('Q06') && !/is approved\./.test(nar) && nar.indexOf('—') === -1);
A.setToggle('sof','Yes'); A.setToggle('criminal','Yes');
nar = A.buildNarrative();
check('narrative never says funds are verified when source of funds is a concern', !/can be verified|is verifiable|found no concerns/.test(nar)
  && nar.includes('Q08') && nar.includes('Q05') && !/approval is recorded/.test(nar));
reset();
A.setToggle('sanctions_entity','Yes');
nar = A.buildNarrative();
check('prohibited narrative cites the law + FIU (no article number), freeze, no em-dash',
  nar.includes('The relationship is prohibited')
  && nar.includes('Federal Decree-Law No. (10) of 2025') && nar.includes('Financial Intelligence Unit')
  && nar.indexOf('Article 11') === -1 && nar.includes('Funds are frozen')
  && nar.indexOf('—') === -1);
reset();
A.insertNarrative();
check('insertNarrative fills the notes box', A.state.notes.includes('low risk band')
  && els.notesInput.value === A.state.notes);
A.buildPrintReport();
check('narrative prints in the report notes', els.printReport._inner.includes('low risk band')
  && els.printReport._inner.includes('Risk Assessment methodology'));

/* ── 24. Asana delivery payload + Netlify function ── */
reset();
A.state.entity.name = 'Golden Falcon Trading LLC';
A.recalc();
let ap = A.asanaPayload();
check('asana task name carries ref, entity, band, score',
  /^RA-\d{8}-\d{3} · Golden Falcon Trading LLC · CDD 19$/.test(ap.name));
check('asana notes fall back to the generated narrative', ap.notes.includes('low risk band')
  && ap.notes.includes('Ref: ' + A.state.meta.ref) && ap.notes.includes('Result: 19 / 30+ (CDD)'));
A.state.notes = 'Officer-written rationale.';
ap = A.asanaPayload();
check('asana notes prefer the officer narrative', ap.notes.startsWith('Officer-written rationale.')
  && ap.notes.includes('Next review:'));
check('asana shows unsigned sign-off as dashes', ap.notes.includes('Assessed by: -')
  && ap.notes.includes('Approved by (MLRO): -'));
A.state.signoff.completedBy = 'J. Smith'; A.state.signoff.completedTitle = 'Senior Compliance Analyst';
A.state.signoff.completedDate = '2026-06-12';
A.state.signoff.approvedBy = 'A. Jones'; A.state.signoff.approvedTitle = 'MLRO'; A.state.signoff.approvedDate = '2026-06-13';
ap = A.asanaPayload();
check('asana delivers manually-entered assessor and MLRO',
  ap.notes.includes('Assessed by: J. Smith (Senior Compliance Analyst), 12/06/2026')
  && ap.notes.includes('Approved by (MLRO): A. Jones (MLRO), 13/06/2026'));
check('asana due date mirrors the next-review date (risk level)', ap.due_on === A.state.signoff.nextReview
  && /^\d{4}-\d{2}-\d{2}$/.test(ap.due_on));
check('asana payload carries the risk band for sectioning', ap.band === 'CDD');
A.onSign('nextReview','2026-08-01');                      // manual entry (e.g. change in law)
check('manual review date drives the asana due date', A.asanaPayload().due_on === '2026-08-01');
A.setToggle('sanctions_entity','Yes');                    // prohibited → no review date
check('prohibited assessments carry no due date', A.asanaPayload().due_on === '');
check('prohibited payload band = PROHIBITED', A.asanaPayload().band === 'PROHIBITED');
A.setToggle('sanctions_entity','No');
check('payload carries no task gid before first delivery', A.asanaPayload().gid === '');
A.rememberDelivered(A.state.meta.ref, '4242');
check('delivered gid remembered per reference for update-not-duplicate',
  A.deliveredGid(A.state.meta.ref) === '4242' && A.deliveredGid('RA-OTHER') === ''
  && A.asanaPayload().gid === '4242');
check('asana payload carries the numeric score for the Score custom field', A.asanaPayload().score === 19);

// B2: tokenised delivery keeps customer/staff PII on device.
A.setAsanaTokenised(true);
const tp = A.asanaPayload();
check('tokenised: task title drops the entity name', !tp.name.includes('Golden Falcon Trading LLC')
  && /· CDD 19$/.test(tp.name) && tp.name.startsWith(A.state.meta.ref));
check('tokenised: notes withhold entity / assessor / MLRO PII', !tp.notes.includes('Golden Falcon Trading LLC')
  && !tp.notes.includes('J. Smith') && !tp.notes.includes('A. Jones')
  && tp.notes.includes('Tokenised delivery') && tp.notes.includes('Result: 19 / 30+ (CDD)'));
check('tokenised: band + score still delivered for triage/sectioning', tp.band === 'CDD' && tp.score === 19);
A.setAsanaTokenised(false);
check('untokenised: full detail restored', A.asanaPayload().notes.includes('Entity: Golden Falcon Trading LLC'));

// A5: register delivery-status chip reflects delivered / failed / pending / none.
check('asana status: a delivered ref shows the delivered chip', (A.asanaStatus(A.state.meta.ref, true)||{}).cls === 'reg-st-done');
A.storeFailedDelivery('RA-FAIL-1', {name:'x'});
check('asana status: a failed ref shows the fail chip', (A.asanaStatus('RA-FAIL-1', true)||{}).cls === 'reg-st-fail');
check('asana status: a completed-but-undelivered ref shows pending', (A.asanaStatus('RA-NEW-1', true)||{}).cls === 'reg-st-draft');
check('asana status: a draft (not complete, not delivered) shows no chip', A.asanaStatus('RA-NEW-2', false) === null);
A.clearFailedDelivery('RA-FAIL-1');
check('toggleComplete is safe without fetch (sandbox/test)', (A.toggleComplete(), A.state.complete === true));
A.toggleComplete();

/* ── 25. Assessment register (the filing cabinet) ── */
localStorage.removeItem('hsra.register.v1');               // earlier sections filed entries; start clean
reset();
A.saveDraft();
check('register ignores unnamed assessments', Object.keys(A.regAll()).length === 0);
A.state.entity.name = 'Alpha Gold DMCC';
A.saveDraft();
const regRef1 = A.state.meta.ref;
let regItems = A.regAll();
check('named assessment files itself on save', Object.keys(regItems).length === 1
  && regItems[regRef1].summary.entity === 'Alpha Gold DMCC'
  && regItems[regRef1].summary.total === 19 && regItems[regRef1].summary.outcome === 'CDD'
  && regItems[regRef1].summary.complete === false
  && regItems[regRef1].state.entity.name === 'Alpha Gold DMCC');
A.state.complete = true;
A.saveDraft();
check('completion status reaches the register', A.regAll()[regRef1].summary.complete === true);
A.newAssessment();                                          // files Alpha, opens a fresh ref
check('reset keeps the filed assessment and issues a new ref',
  A.state.meta.ref !== regRef1 && A.regAll()[regRef1] != null && A.state.entity.name === '');
A.state.entity.name = 'Beta Jewellery LLC';
A.setToggle('pep','Yes');                                   // EDD floor for a distinct summary
A.saveDraft();
const regRef2 = A.state.meta.ref;
check('second entity files alongside the first', Object.keys(A.regAll()).length === 2
  && A.regAll()[regRef2].summary.outcome === 'EDD');
check('regOpenEntry restores a filed assessment', A.regOpenEntry(regRef1)
  && A.state.meta.ref === regRef1 && A.state.entity.name === 'Alpha Gold DMCC'
  && A.state.complete === true && A.computeAssessment().total === 19);
check('opening filed Beta first (auto-file on switch)', A.regAll()[regRef2].state.questions.pep === 'Yes');
A.regAll()[regRef1].state.entity.jurisdiction = 'Narnia';   // returned copy only — store is untouched
check('regAll returns copies, store stays clean', A.regAll()[regRef1].state.entity.jurisdiction === 'United Kingdom');
localStorage.setItem('hsra.register.v1',
  JSON.stringify({version:1, items:{'RA-X':{savedAt:'2026-01-01', summary:{entity:'Tampered'}, state:{questions:{}, entity:{jurisdiction:'Narnia', name:'Tampered'}}}}}));
check('tampered snapshot is sanitised through mergeState', A.regOpenEntry('RA-X')
  && A.state.entity.jurisdiction === 'United Kingdom' && A.state.entity.name === 'Tampered');
localStorage.setItem('hsra.register.v1', '{corrupt');
check('corrupt register degrades to empty, app survives', Object.keys(A.regAll()).length === 0);
localStorage.removeItem('hsra.register.v1');
reset();
A.state.entity.name = 'Gamma Metals FZE';
A.state.signoff.nextReview = '2020-01-01'; A.state.signoff.reviewManual = true;
A.saveDraft();
A.openRegister();
check('register panel opens and renders rows', els.regOverlay.classList.contains('open')
  && els.regRows._inner.includes('Gamma Metals FZE') && els.regRows._inner.includes('Open')
  && txt(els.regCountLbl) === '1 assessment filed');
check('overdue reviews are flagged', els.regRows._inner.includes('REVIEW OVERDUE — 01/01/2020'));
check('the open assessment is marked current', els.regRows._inner.includes('reg-cur'));
els.regSearch.value = 'zzz-no-match';
A.regRender();
check('filter hides non-matching rows', els.regRows._inner.includes('No matches'));
els.regSearch.value = '';
A.regRender();
A.regDeleteIdx(0);                                          // confirm is stubbed true
check('delete removes the filed copy', Object.keys(A.regAll()).length === 0
  && els.regRows._inner.includes('Nothing filed yet'));
check('deleting a missing ref is a clean no-op', A.regDelete('RA-NOPE') === false);
A.closeRegister();
check('register panel closes', !els.regOverlay.classList.contains('open'));

/* ── 26. Review fixes: ref rename, invalid date display ── */
localStorage.removeItem('hsra.register.v1');
reset();
A.state.entity.name = 'Rename Co';
A.saveDraft();
const renameFrom = A.state.meta.ref;
A.onField('meta','ref', renameFrom + 'B');                 // typing in the reference field
A.saveDraft();
check('renaming the reference moves its register entry (no duplicate)',
  A.regAll()[renameFrom] == null && A.regAll()[renameFrom + 'B'] != null
  && A.regAll()[renameFrom + 'B'].summary.entity === 'Rename Co');
{
  // another customer's reference can never be taken over, deleted or overwritten
  const taken = renameFrom + 'B';
  reset();
  A.state.entity.name = 'Second Co';
  A.saveDraft();
  const own = A.state.meta.ref;
  A.onField('meta','ref', taken);
  A.saveDraft();
  check('a reference that belongs to another filed assessment is refused',
    own !== taken && A.state.meta.ref === own && A.regAll()[taken].summary.entity === 'Rename Co'
    && A.regAll()[own].summary.entity === 'Second Co');
  A.onField('meta','ref', '  ');
  check('an empty reference is refused', A.state.meta.ref === own);
  check('the reference field commits on change, never per keystroke',
    /id="refInput"[^>]*data-evt="change"/.test(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')));
}
const badDate = { value: '31/02/2026' };
let badGot = 'x';
A.dateFieldChanged(badDate, v => badGot = v);
check('invalid date clears both the field and the state', badDate.value === '' && badGot === '');
const goodDate = { value: '1/6/2026' };
A.dateFieldChanged(goodDate, v => {});
check('valid date still normalises in place', goodDate.value === '01/06/2026');
check('risk-backup scheduler is inert without fetch (test/file://)', (A.scheduleRiskBackup(), true));

/* ── 27. Retention control: purge a stale, unfiled draft (Layer 2 data governance) ── */
localStorage.removeItem('hsra.register.v1');
localStorage.removeItem('hsra.draft.v2');
const DAY = 86400000;
const ageDraft = days => { const d = JSON.parse(localStorage.getItem('hsra.draft.v2'));
  d.savedAt = new Date(Date.now() - days * DAY).toISOString();
  localStorage.setItem('hsra.draft.v2', JSON.stringify(d)); };
// A fresh, unfiled working draft must survive.
reset(); A.saveDraft();
check('retention: a fresh draft is NOT purged', A.purgeStaleDraft(Date.now()) === false && A.loadDraft() != null);
// An unfiled (unnamed) draft older than the window is purged + logged.
ageDraft(A.RETENTION_DAYS + 5);
check('retention: a stale unfiled draft IS purged', A.purgeStaleDraft(Date.now()) === true && A.loadDraft() == null);
// (the purge's activity-log entry is checked in the async block below, after the fire-and-forget append flushes)
// A stale draft that is already filed in the register (an AML record) must be kept.
reset();
A.state.entity.name = 'Filed Co';
A.saveDraft();                        // regUpsert files it under its ref (named ⇒ a record)
ageDraft(A.RETENTION_DAYS + 30);
check('retention: a filed (registered) assessment is NEVER purged', A.purgeStaleDraft(Date.now()) === false && A.loadDraft() != null);

(async () => {
  // Flush the fire-and-forget audit append from purgeStaleDraft (block 27) before asserting.
  // auditAppend chains async WebCrypto, so poll a few ticks rather than relying on a single one.
  // Same 300-tick budget as the delivery polls below: 50 ticks (~50ms) was too tight on a loaded
  // runner (CI run 36388610815 failed here while the same commit passed in its sibling run).
  for (let i = 0; i < 300 && !A.auditAll().some(e => e.event === 'retention.purge'); i++) await new Promise(r => setTimeout(r, 1));
  check('retention: the purge is recorded in the activity log', A.auditAll().some(e => e.event === 'retention.purge'));

  const fn = require('../netlify/functions/asana-task.js');
  let sent = null, calls = [];
  let sectionsOnServer = [{ gid: 's-low', name: 'LOW RISK (CDD)' }];
  let projectTasksOnServer = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('/sections?')) return { ok: true, status: 200, json: async () => ({ data: sectionsOnServer }) };
    if (url.includes('/tasks?')) return { ok: true, status: 200, json: async () => ({ data: projectTasksOnServer }) };
    if (/\/projects\/[^/]+\/sections$/.test(url)) return { ok: true, status: 200, json: async () => ({ data: { gid: 's-new' } }) };
    if (url.includes('/tasks/42?')) return { ok: true, status: 200, json: async () => ({ data: { gid: '42', name: 'RA U2 · Co · CDD 9', projects: [{ gid: '1216203370612914' }] } }) };
    if (url.includes('/tasks/410?')) return { ok: false, status: 404, json: async () => ({ errors: [{ message: 'Not Found' }] }) };
    if (url.includes('/addTask')) return { ok: true, status: 200, json: async () => ({ data: {} }) };
    if (opts && opts.method === 'PUT') return url.endsWith('/tasks/410')
      ? { ok: false, status: 404, json: async () => ({ errors: [{ message: 'Not Found' }] }) }
      : { ok: true, status: 200, json: async () => ({ data: { gid: url.split('/').pop(), permalink_url: 'https://app.asana.com/x/upd' } }) };
    sent = { url, opts };
    return { ok: true, status: 200, json: async () => ({ data: { gid: '42', permalink_url: 'https://app.asana.com/x/42' } }) };
  };
  process.env.ASANA_ACCESS_TOKEN = 'test-token';
  let r = await fn.handler({httpMethod:'POST', body:JSON.stringify({name:'RA X · Y · CDD 19', notes:'n', due_on:'2027-06-12'})});
  const body = JSON.parse(r.body), sentBody = JSON.parse(sent.opts.body);
  check('fn creates the asana task in RISK ASSESSMENTS', r.statusCode === 200 && body.ok === true
    && sent.url === 'https://app.asana.com/api/1.0/tasks'
    && sent.opts.headers.Authorization === 'Bearer test-token'
    && sentBody.data.projects[0] === '1216203370612914' && sentBody.data.name === 'RA X · Y · CDD 19');
  check('fn passes the due date through to asana', sentBody.data.due_on === '2027-06-12');
  await fn.handler({httpMethod:'POST', body:JSON.stringify({name:'x', due_on:'junk'})});
  check('fn drops malformed due dates', !('due_on' in JSON.parse(sent.opts.body).data));
  check('fn assigns the task so Asana sends due-date reminders', JSON.parse(sent.opts.body).data.assignee === 'me');
  calls = [];
  r = await fn.handler({httpMethod:'POST', body:JSON.stringify({name:'RA Z · Low Co · CDD 19', band:'CDD'})});
  check('fn files CDD tasks into the LOW RISK section', r.statusCode === 200
    && JSON.parse(r.body).section === 'LOW RISK (CDD)'
    && calls.some(c => c.url.includes('/sections?limit=100'))
    && calls.some(c => c.url.endsWith('/sections/s-low/addTask')));
  calls = [];
  r = await fn.handler({httpMethod:'POST', body:JSON.stringify({name:'RA W · High Co · EDD 24', band:'EDD'})});
  const mkSection = calls.find(c => /\/projects\/[^/]+\/sections$/.test(c.url));
  check('fn creates a missing band section on demand', mkSection
    && JSON.parse(mkSection.opts.body).data.name === 'HIGH RISK (EDD)'
    && calls.some(c => c.url.endsWith('/sections/s-new/addTask'))
    && JSON.parse(r.body).section === 'HIGH RISK (EDD)');
  calls = [];
  r = await fn.handler({httpMethod:'POST', body:JSON.stringify({name:'RA V · Junk Band Co', band:'NOT-A-BAND'})});
  check('fn ignores unknown bands (task still created, no section calls)', r.statusCode === 200
    && JSON.parse(r.body).section === null && !calls.some(c => c.url.includes('section')));
  calls = [];
  r = await fn.handler({httpMethod:'POST', body:JSON.stringify({name:'RA U2 · Co · SDD 21', band:'SDD', gid:'42'})});
  const put = calls.find(c => c.opts && c.opts.method === 'PUT');
  check('fn updates the existing task instead of duplicating', r.statusCode === 200
    && JSON.parse(r.body).updated === true && put && put.url.endsWith('/tasks/42')
    && !calls.some(c => c.opts.method === 'POST' && c.url.endsWith('/tasks')));
  check('fn re-files the updated task into its (new) band section',
    calls.some(c => /\/projects\/[^/]+\/sections$/.test(c.url))
    && calls.some(c => c.url.endsWith('/sections/s-new/addTask')));
  calls = [];
  r = await fn.handler({httpMethod:'POST', body:JSON.stringify({name:'RA U3 · Co · CDD 19', band:'CDD', gid:'410'})});
  check('fn falls back to create when the remembered task is gone', r.statusCode === 200
    && JSON.parse(r.body).updated !== true && JSON.parse(r.body).gid === '42'
    && calls.some(c => c.opts.method === 'POST' && c.url.endsWith('/tasks')));
  r = await fn.handler({httpMethod:'GET'});
  check('fn rejects non-POST', r.statusCode === 405);
  r = await fn.handler({httpMethod:'POST', body:'{}'});
  check('fn requires a task name', r.statusCode === 400);
  delete process.env.ASANA_ACCESS_TOKEN;
  r = await fn.handler({httpMethod:'POST', body:JSON.stringify({name:'x'})});
  check('fn fails clearly without token', r.statusCode === 500 && JSON.parse(r.body).error.includes('ASANA_ACCESS_TOKEN'));

  /* origin guard: cross-site browser origin is rejected; same-origin / header-less pass.
     Restore the token so a passing CORS check reaches the Asana path, not the 500 path. */
  process.env.ASANA_ACCESS_TOKEN = 'test-token';
  r = await fn.handler({httpMethod:'POST', headers:{origin:'https://evil.example', host:'hawkeye-sterling-ra.netlify.app'}, body:JSON.stringify({name:'x'})});
  check('fn rejects a foreign browser origin (403)', r.statusCode === 403);
  r = await fn.handler({httpMethod:'POST', headers:{origin:'https://hawkeye-sterling-ra.netlify.app', host:'hawkeye-sterling-ra.netlify.app'}, body:JSON.stringify({name:'x'})});
  check('fn allows the same-origin request past the guard', r.statusCode !== 403);
  r = await fn.handler({httpMethod:'POST', body:JSON.stringify({name:'x'})});
  check('fn allows header-less (server-to-server) requests past the guard', r.statusCode !== 403);

  /* risk-backup function: browser overrides → Asana mirror task */
  const rb = require('../netlify/functions/risk-backup.js');
  const sheet = {app:'x', version:'3.6.0', riskDataVersion:'2026-06', updatedAt:'2026-06-12',
    overrides:{countries:{Hungary:{score:3, reason:'FATF grey-listing', at:'2026-06-12'}}, activities:{}, recycled:{}, mined:{}}};
  process.env.ASANA_ACCESS_TOKEN = 'test-token';
  calls = []; projectTasksOnServer = [];
  sectionsOnServer = [{ gid: 's-low', name: 'LOW RISK (CDD)' }, { gid: 's-act', name: 'ACTIVITY LOG' }];
  r = await rb.handler({httpMethod:'POST', body:JSON.stringify({sheet})});
  const rbMade = calls.find(c => c.opts.method === 'POST' && c.url.endsWith('/tasks'));
  check('risk-backup creates the mirror task with the sheet between markers', r.statusCode === 200
    && JSON.parse(r.body).updated === false && rbMade
    && JSON.parse(rbMade.opts.body).data.name === 'RISK DATA SHEET (auto-backup)'
    && JSON.parse(rbMade.opts.body).data.notes.includes('===RISK DATA SHEET===')
    && JSON.parse(rbMade.opts.body).data.notes.includes('FATF grey-listing'));
  check('risk-backup files the mirror into the ACTIVITY LOG section',
    calls.some(c => c.url.includes('/sections?')) && calls.some(c => c.url.endsWith('/sections/s-act/addTask')));
  calls = []; projectTasksOnServer = [{gid:'rb1', name:'RISK DATA SHEET (auto-backup)'}];
  r = await rb.handler({httpMethod:'POST', body:JSON.stringify({sheet})});
  check('risk-backup updates the existing mirror task in place', r.statusCode === 200
    && JSON.parse(r.body).updated === true
    && calls.some(c => c.opts.method === 'PUT' && c.url.endsWith('/tasks/rb1')));
  check('risk-backup re-files the updated mirror into ACTIVITY LOG',
    calls.some(c => c.url.endsWith('/sections/s-act/addTask')));
  r = await rb.handler({httpMethod:'POST', body:JSON.stringify({sheet:{nope:1}})});
  check('risk-backup rejects payloads without overrides', r.statusCode === 400);
  r = await rb.handler({httpMethod:'GET'});
  check('risk-backup rejects non-POST', r.statusCode === 405);

  /* asana-mirror function: register + activity-log backups → ACTIVITY LOG section */
  const mirror = require('../netlify/functions/asana-mirror.js');
  sectionsOnServer = [{ gid: 's-low', name: 'LOW RISK (CDD)' }, { gid: 's-act', name: 'ACTIVITY LOG' }];
  const mirrorBody = JSON.stringify({action:'write', register:[{ref:'RA-1', entity:'Acme'}], audit:[{ts:'2026-06-18T09:47:28.041Z', event:'security.enabled', detail:'on'}]});
  calls = []; projectTasksOnServer = [];
  r = await mirror.handler({httpMethod:'POST', body: mirrorBody});
  check('asana-mirror creates both backups and files them under ACTIVITY LOG', r.statusCode === 200
    && JSON.parse(r.body).ok === true
    && calls.some(c => c.url.includes('/sections?'))
    && calls.filter(c => c.url.endsWith('/sections/s-act/addTask')).length === 2
    && !calls.some(c => c.url.endsWith('/sections/s-low/addTask')));
  calls = []; projectTasksOnServer = [{gid:'m-reg', name:'ASSESSMENT REGISTER (auto-backup)'}, {gid:'m-log', name:'ACTIVITY LOG (auto-backup)'}];
  r = await mirror.handler({httpMethod:'POST', body: mirrorBody});
  check('asana-mirror updates existing backups in place and re-files them into ACTIVITY LOG', r.statusCode === 200
    && calls.some(c => c.opts.method === 'PUT' && c.url.endsWith('/tasks/m-reg'))
    && calls.some(c => c.opts.method === 'PUT' && c.url.endsWith('/tasks/m-log'))
    && calls.filter(c => c.url.endsWith('/sections/s-act/addTask')).length === 2
    && !calls.some(c => c.opts.method === 'POST' && c.url.endsWith('/tasks')));
  {
    const row = (ref, savedAt, entity) => ({ ref, savedAt, entity });
    const del = (ref, ts) => ({ ts, event:'register.delete', detail:ref });
    const stored = [row('RA-1','2026-12-01T00:00:00Z','One'), row('RA-2','2026-12-01T00:00:00Z','Two')];
    const m = mirror._mergeRegister;
    check('asana-mirror: a device with no records leaves the backup alone', m(stored, [], []).length === 2);
    check('asana-mirror: the newer copy of a reference wins', m(stored, [row('RA-1','2026-12-02T00:00:00Z','New')], [])[0].entity === 'New'
      && m(stored, [row('RA-1','2026-11-02T00:00:00Z','Old')], [])[0].entity === 'One');
    check('asana-mirror: a logged deletion removes the reference, an older one does not',
      m(stored, [], [del('RA-1','2026-12-03T00:00:00Z')]).map(x=>x.ref).join() === 'RA-2'
      && m(stored, [], [del('RA-1','2026-11-03T00:00:00Z')]).length === 2);
    const many = Array.from({length:1000}, (_, i) => ({ ts:'2026-12-01T00:00:00.' + String(i).padStart(3,'0') + 'Z', who:'Officer', ref:'RA-20261201-001', event:'assessment.save', detail:'x'.repeat(60), hash:'a'.repeat(64) }));
    calls = []; projectTasksOnServer = [];
    r = await mirror.handler({httpMethod:'POST', body: JSON.stringify({action:'write', register:stored, audit:many})});
    const fit = mirror._fitAudit(many);
    check('asana-mirror: a long activity log is trimmed to the newest rows, never refused', r.statusCode === 200
      && fit.length > 150 && fit.length < 1000 && fit[fit.length-1] === many[999]
      && mirror._buildNotes('activity log', fit).length <= 60000 && mirror._parseSheet(mirror._buildNotes('x', fit)).length === fit.length);
  }
  const baseFetch = global.fetch;
  global.fetch = async (url, opts) => { if (String(url).includes('/addTask')) throw new Error('section boom'); return baseFetch(url, opts); };
  calls = []; projectTasksOnServer = [];
  r = await mirror.handler({httpMethod:'POST', body: mirrorBody});
  check('asana-mirror keeps the backup even when section filing fails', r.statusCode === 200 && JSON.parse(r.body).ok === true);
  global.fetch = baseFetch;
  r = await mirror.handler({httpMethod:'GET'});
  check('asana-mirror rejects non-POST', r.statusCode === 405);

  delete process.env.ASANA_ACCESS_TOKEN;
  delete global.fetch;

  // ── Edge-case resilience tests ──

  // Corrupted localStorage recovery: loadRiskData must return a fresh empty sheet,
  // never throw, even when the stored value is not valid JSON.
  (function(){
    const savedM = Object.assign({}, global.localStorage._m);
    global.localStorage._m['hsra.riskdata.v1'] = '{corrupted:{{{not json';
    const rd = A.loadRiskData();
    check('loadRiskData recovers from corrupted localStorage', rd && typeof rd.overrides === 'object' && Object.keys(rd.overrides.countries).length === 0);
    global.localStorage._m = savedM;
  })();

  // Year field clamping: mergeState must clamp entityYears and relYears to 0–99.
  (function(){
    const s = A.mergeState({profile:{activity:'Non-Manufactured Precious Metal Trading', onboard:'No', entityYears:9999, relYears:-5}});
    check('mergeState clamps entityYears to 99', s.profile.entityYears === 99);
    check('mergeState clamps relYears to 0',     s.profile.relYears   === 0);
  })();

  // Very long string handling: mergeState must not crash and must preserve long strings as-is.
  (function(){
    const longName = 'A'.repeat(12000);
    const s = A.mergeState({entity:{name: longName, jurisdiction:'United Kingdom'}, profile:{}, questions:{}, signoff:{}});
    check('mergeState handles 12k-char entity name without throwing', typeof s.entity.name === 'string' && s.entity.name.length === 12000);
  })();

  // Asana retry: storeFailedDelivery / clearFailedDelivery round-trip.
  (function(){
    const ref = 'RA-TEST-999';
    const payload = {name: ref + ' · Test · CDD 19', band: 'CDD'};
    A.storeFailedDelivery(ref, payload);
    check('storeFailedDelivery persists payload',   JSON.stringify(A.getFailedPayload(ref)) === JSON.stringify(payload));
    A.clearFailedDelivery(ref);
    check('clearFailedDelivery removes payload',    A.getFailedPayload(ref) === null);
  })();

  // Asana delivery observability (#4) + retry-all-pending (#5) from the 2026-07 audit.
  await (async () => {
    ['RA-A','RA-B','RA-C','RA-D'].forEach(r => A.clearFailedDelivery(r));
    // Two failures pending on DIFFERENT references…
    A.storeFailedDelivery('RA-A', {name:'RA-A · Alpha · CDD 19', ref:'RA-A', band:'CDD'});
    A.storeFailedDelivery('RA-B', {name:'RA-B · Beta · EDD 24',  ref:'RA-B', band:'EDD'});
    // …while the current assessment is a THIRD reference with no failure of its own.
    A.state = A.freshState(); A.state.meta.ref = 'RA-C';
    const btn = document.getElementById('btnRetryAsana');
    btn.classList.add('hidden');
    A.paintRetryButton();
    check('retry button stays visible when another assessment has a pending failure (#5)',
      !btn.classList.contains('hidden'));

    // Retry must flush BOTH pending references, not only the current one.
    let n = 0;
    global.location = { protocol: 'https:' };
    global.fetch = async () => ({ json: async () => ({ ok: true, gid: 'DLV' + (++n), updated: false, section: 'LOW RISK (CDD)' }) });
    A.retryAsanaDelivery();
    for (let i = 0; i < 300 && (A.getFailedPayload('RA-A') || A.getFailedPayload('RA-B')); i++) await new Promise(r => setTimeout(r, 1));
    check('retryAsanaDelivery flushes ALL pending failed deliveries, not just the current ref (#5)',
      A.getFailedPayload('RA-A') === null && A.getFailedPayload('RA-B') === null && n === 2);
    for (let i = 0; i < 300 && !A.auditAll().some(e => e.event === 'asana.delivery.ok'); i++) await new Promise(r => setTimeout(r, 1));
    check('a successful Asana delivery is recorded in the tamper-evident activity log (#4)',
      A.auditAll().some(e => e.event === 'asana.delivery.ok'));

    // A failed delivery is likewise recorded — no silent failures.
    A.storeFailedDelivery('RA-D', {name:'RA-D · Delta · CDD 19', ref:'RA-D', band:'CDD'});
    global.fetch = async () => ({ json: async () => ({ ok: false, error: 'name required' }) });
    A.state.meta.ref = 'RA-D';
    A.retryAsanaDelivery();
    for (let i = 0; i < 300 && !A.auditAll().some(e => e.event === 'asana.delivery.failed'); i++) await new Promise(r => setTimeout(r, 1));
    check('a failed Asana delivery is recorded in the activity log (#4)',
      A.auditAll().some(e => e.event === 'asana.delivery.failed'));

    delete global.fetch; delete global.location;
    ['RA-A','RA-B','RA-C','RA-D'].forEach(r => A.clearFailedDelivery(r));
    A.paintRetryButton();
    check('retry button hides when no Asana delivery is pending (#5)', btn.classList.contains('hidden'));
  })();

  // NARRATIVE_POLICIES: buildNarrative must still reference all policy long-form names.
  (function(){
    reset(); A.state.entity.name = 'Test Co'; A.state.entity.jurisdiction = 'United Kingdom'; A.recalc();
    const n = A.buildNarrative();
    check('narrative cites TFS policy by full name',  n.includes('Targeted Financial Sanctions procedure'));
    check('narrative cites KYC policy by full name',  n.includes('Know Your Customer procedure'));
    check('narrative cites RAS by full name',         n.includes('Risk Appetite Statement'));
  })();

  // UI entry-point regression: these functions are tested above; the buttons
  // ensure users can actually reach them without the browser console.
  // (Export/Import JSON are intentionally code-only — no UI button.)
  check('reassess button wired in HTML', html.includes('data-act="reassess"'));
  check('retry Asana button wired in HTML', html.includes('data-act="retryAsanaDelivery"'));
  check('print preflight wired in HTML', html.includes('data-act="printPreflight"'));

  /* a11y: every form control is programmatically labelled (WCAG2AA 1.3.1 / 4.1.2).
     Guards the label/for associations so they can't silently regress. */
  check('jurisdiction select has an associated label', html.includes('<label for="jurisdictionSelect">'));
  check('activity select has an associated label', html.includes('<label for="activitySelect">'));
  check('entity name input has an associated label', html.includes('<label for="entityName"'));
  check('year inputs have associated labels', html.includes('<label for="entityYearsInput">') && html.includes('<label for="relYearsInput">'));
  check('screening + sign-off fields are labelled', html.includes('<label for="scr_sanctions_date"') && html.includes('<label for="approvedDate"'));
  check('onboarding toggle-group is a labelled group',
    html.includes('<label id="onboardLbl">') && html.includes('aria-labelledby="onboardLbl"'));
  check('generated question toggle-groups are labelled groups',
    appjs.includes('id="qtext_${q.id}"') && appjs.includes('role="group" aria-labelledby="qtext_${q.id}"'));
  check('generated supplier select is labelled', appjs.includes('<label for="sel_${prefix}_${i}">'));
  check('no bare <label> remains — all are associated', !/<label>/.test(html));

  /* a11y: skip link (WCAG 2.4.1 bypass blocks) — pa11y cannot catch its
     absence, so this pins it: first-in-body link to a focusable #main. */
  const cssApp = fs.readFileSync(path.join(__dirname, '..', 'app.css'), 'utf8');
  check('skip link is the first element in <body>',
    /<body>\s*(\n\s*)*<a class="skip-link" href="#main">/.test(html));
  check('skip link targets a focusable main container',
    html.includes('id="main" tabindex="-1"'));
  check('skip link is parked off-canvas until keyboard focus (never display:none)',
    cssApp.includes('.skip-link{ position:absolute; left:-9999px;')
    && cssApp.includes('.skip-link:focus{ left:0; }')
    && !/\.skip-link\{[^}]*display:none/.test(cssApp));

  /* ── 27. Encryption-at-rest primitives (WebCrypto) ── */
  await (async function(){
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await A._deriveKey('correct horse battery staple', salt, 1000);
    const plain = 'sensitive client data — Golden Falcon Trading LLC, REG-123';
    const blob = await A.encryptStr(key, plain);
    check('encryptStr produces tagged ciphertext, not plaintext',
      blob.startsWith('hsx1:') && !blob.includes('Golden Falcon') && !blob.includes('REG-123'));
    check('decryptStr round-trips to the original plaintext', (await A.decryptStr(key, blob)) === plain);
    const wrong = await A._deriveKey('wrong passphrase', salt, 1000);
    let rejected = false; try{ await A.decryptStr(wrong, blob); }catch(e){ rejected = true; }
    check('wrong passphrase cannot decrypt (AES-GCM auth fails)', rejected);
    let plainRejected = false; try{ await A.decryptStr(key, 'just-some-plaintext'); }catch(e){ plainRejected = true; }
    check('decryptStr rejects non-encrypted input', plainRejected);
  })();

  /* ── 27b. Locked-while-encrypted: writes must NOT overwrite the ciphertext ──
     Regression for the plaintext-leak / register-wipe bug: on an encrypted device
     that is locked (passphrase gate up, store not yet unlocked this session), any
     autosave/register write must be dropped, never written as plaintext over the
     encrypted blobs (which unlock would then migrate as "legacy plaintext",
     destroying every other filed record). */
  (function(){
    const savedM = Object.assign({}, global.localStorage._m);
    try{
      global.localStorage._m = {};
      const cipherDraft = 'hsx1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBB';
      global.localStorage.setItem('hsra.sec.v1', JSON.stringify({v:1, salt:'x', iter:250000, iv:'y', ct:'z'})); // encrypted device
      global.localStorage.setItem('hsra.draft.v2', cipherDraft);                                                 // existing ciphertext
      A.state = A.freshState(); A.state.entity.legalName = 'Locked Co';
      A.saveDraft();  // fires while _secActive is false (locked)
      check('locked encrypted device: autosave does NOT clobber the encrypted draft',
        global.localStorage.getItem('hsra.draft.v2') === cipherDraft);
      check('locked encrypted device: no plaintext register written',
        global.localStorage.getItem('hsra.register.v1') == null);
    } finally {
      global.localStorage._m = savedM;
    }
    // Control: with no passphrase verifier present (unencrypted device), saveDraft persists normally.
    const savedM2 = Object.assign({}, global.localStorage._m);
    try{
      global.localStorage._m = {};
      A.state = A.freshState(); A.state.entity.legalName = 'Plain Co';
      A.saveDraft();
      const raw = global.localStorage.getItem('hsra.draft.v2');
      check('unencrypted device: saveDraft persists the draft as before', !!raw && raw.indexOf('Plain Co') !== -1);
    } finally {
      global.localStorage._m = savedM2;
    }
  })();

  /* ── 27c. fmtDateTime pairs the LOCAL date with the LOCAL time ──
     Regression for the UTC-date/local-time mismatch that showed the previous
     day's date for entries in the first hours of the day east of UTC. */
  (function(){
    const d = new Date('2026-07-09T22:00:00Z');   // 02:00 next-day local east of UTC → UTC date is a day behind
    const expectDate = A.fmtDate(A.toISO(d));   // local calendar date
    const hh = String(d.getHours()).padStart(2,'0'), mm = String(d.getMinutes()).padStart(2,'0');
    const got = A.fmtDateTime(d.toISOString());
    check('fmtDateTime uses the local date, not the UTC date', got === expectDate + ' ' + hh + ':' + mm);
  })();

  /* ── 28. Tamper-evident activity log (hash chain) ── */
  await (async function(){
    global.localStorage.removeItem('hsra.audit.v1');
    await A.auditAppend('test.one', 'first');
    await A.auditAppend('test.two', 'second');
    const log = A.auditAll();
    check('audit log appends hash-chained entries',
      log.length === 2 && !!log[0].hash && !!log[1].hash && log[0].hash !== log[1].hash);
    check('audit chain verifies as intact', (await A.auditVerify()) === true);
    const sameHash = await A.sha256Hex('x'); const sameHash2 = await A.sha256Hex('x');
    check('sha256Hex is deterministic 64-hex', sameHash === sameHash2 && /^[0-9a-f]{64}$/.test(sameHash));
    log[0].detail = 'tampered'; global.localStorage.setItem('hsra.audit.v1', JSON.stringify(log));
    check('audit chain detects a tampered earlier entry', (await A.auditVerify()) === false);
    global.localStorage.removeItem('hsra.audit.v1');
  })();

  /* ── 29. Operator role gating (RBAC / ABAC) ── */
  (function(){
    global.localStorage.removeItem(A.ROLE_KEY);
    check('role defaults to admin (single-operator, backward compatible)', A.currentRole() === 'admin');
    check('admin can approve, edit risk data and change security',
      A.can('approve') && A.can('riskdata') && A.can('security'));
    A.setRole('analyst');
    check('analyst cannot approve / edit risk data / change security',
      !A.can('approve') && !A.can('riskdata') && !A.can('security'));
    check('analyst role blocks a risk-data override', A.rdSetOverride('countries','United Kingdom',{score:3, reason:'x'}) === false);
    A.setRole('reviewer');
    check('reviewer (MLRO) can approve + edit risk data but not security',
      A.can('approve') && A.can('riskdata') && !A.can('security'));
    check('roleAtLeast orders analyst < reviewer < admin', A.roleAtLeast('reviewer') && !A.roleAtLeast('admin'));
    A.setRole('admin');
    global.localStorage.removeItem(A.ROLE_KEY);
  })();

  /* ── 30. POLICY completeness gate ── */
  (function(){
    A.state = A.freshState();
    check('policyMissing lists assessor + both sign-off lines when empty', A.policyMissing().length === 3);
    A.state.meta.assessor = 'A. Officer';
    A.state.signoff.completedBy = 'J. Smith';
    A.state.signoff.approvedBy = 'M. Lro';
    check('policyMissing is empty once the mandated fields are filled', A.policyMissing().length === 0);
  })();

  /* ── 31. TOTP second factor (MFA, RFC 6238) ── */
  await (async function(){
    check('base32 round-trips', A._b32encode(A._b32decode('JBSWY3DPEHPK3PXP')) === 'JBSWY3DPEHPK3PXP');
    const secret = A.mfaGenSecret();
    check('generated TOTP secret is base32, length ~32', /^[A-Z2-7]+$/.test(secret) && secret.length >= 30);
    const code = await A.totpNow(secret);
    check('totpNow yields a 6-digit code', /^\d{6}$/.test(code));
    check('totpVerify accepts the current code', (await A.totpVerify(secret, code)) === true);
    check('totpVerify rejects a wrong code', (await A.totpVerify(secret, '000000')) === false || code === '000000');
    check('totpVerify rejects malformed input', (await A.totpVerify(secret, 'abc')) === false);
  })();

  /* ── 32. RCA record (RCause) appends to the hash-chained log ── */
  await (async function(){
    global.localStorage.removeItem('hsra.audit.v1');
    await A.addRCA({incident:'Advisor returned uncited claim', trigger:'weekly eval', rootCause:'missing source in prompt', corrective:'add source gate', owner:'MLRO'});
    const log = A.auditAll();
    check('addRCA appends an rca.record entry', log.length === 1 && log[0].event === 'rca.record' && /rootCause=missing source/.test(log[0].detail));
    check('RCA record keeps the chain intact', (await A.auditVerify()) === true);
    global.localStorage.removeItem('hsra.audit.v1');
  })();

  /* ── 33. Tokenised export (TOKEN) ── */
  await (async function(){
    global.localStorage.removeItem('hsra.audit.v1');
    A.state = A.freshState(); A.state.meta.assessor = 'Jane Analyst'; A.state.meta.ref = 'RA-20260621-001';
    await A.auditAppend('assessment.complete', 'Marked complete');
    const origCreate = global.document.createElement;
    global.document.createElement = () => ({ set href(v){}, get href(){ return 'blob:test'; }, download:'', click(){} });
    const origBlob = global.Blob;
    global.Blob = class { constructor(parts){ this.text = String(parts[0]); } };
    // capture the serialised payload via Blob
    let payloadText = '';
    global.Blob = class { constructor(parts){ payloadText = String(parts[0]); } };
    await A.exportAuditTokenized();
    global.document.createElement = origCreate; global.Blob = origBlob;
    check('tokenised export replaces the assessor identifier with a stable token',
      payloadText.includes('ID-') && !payloadText.includes('Jane Analyst'));
    check('tokenised export replaces the reference with a stable token',
      payloadText.includes('REF-') && !payloadText.includes('RA-20260621-001'));
    global.localStorage.removeItem('hsra.audit.v1');
  })();

  /* ── review scheduler (pure helpers) ── */
  {
    const today = '2026-06-27', soon = '2026-07-27';
    check('reviewStatus: prohibited → no review', A.reviewStatus({prohibited:true, nextReview:'2020-01-01'}, today, soon) === 'prohibited');
    check('reviewStatus: past date → overdue', A.reviewStatus({nextReview:'2026-06-01'}, today, soon) === 'overdue');
    check('reviewStatus: within window → soon', A.reviewStatus({nextReview:'2026-07-10'}, today, soon) === 'soon');
    check('reviewStatus: far future → scheduled', A.reviewStatus({nextReview:'2027-01-01'}, today, soon) === 'scheduled');
    check('reviewStatus: missing/invalid date → none',
      A.reviewStatus({}, today, soon) === 'none' && A.reviewStatus({nextReview:'nope'}, today, soon) === 'none');
    const items = {
      A:{summary:{nextReview:'2026-06-01'}}, B:{summary:{nextReview:'2026-07-10'}},
      C:{summary:{nextReview:'2027-01-01'}}, D:{summary:{prohibited:true}}, E:{summary:{nextReview:'2026-05-01'}},
    };
    const cts = A.reviewCounts(items, today, soon);
    check('reviewCounts tallies overdue + due-soon', cts.overdue === 2 && cts.soon === 1);
    check('reviewCounts tolerates empty/null', A.reviewCounts({}, today, soon).overdue === 0 && A.reviewCounts(null, today, soon).soon === 0);
  }

  /* ── UBO / ownership graph ── */
  {
    check('parsePrincipals splits, trims and dedupes case-insensitively',
      JSON.stringify(A.parsePrincipals('John Smith, jane doe; John  Smith ,, JANE DOE')) === JSON.stringify(['John Smith','jane doe']));
    check('parsePrincipals tolerates empty/null', A.parsePrincipals('').length === 0 && A.parsePrincipals(null).length === 0);
    check('uboInitials takes first + last initial', A.uboInitials('John Quincy Adams') === 'JA' && A.uboInitials('Cher') === 'C' && A.uboInitials('') === '?');
    check('uboTrunc adds an ellipsis past the limit', A.uboTrunc('abcdefghij', 5) === 'abcd…' && A.uboTrunc('abc', 5) === 'abc');
    A.state = A.freshState();
    A.state.entity.name = 'Acme Trading FZE';
    A.state.entity.principals = 'John Smith, Jane Doe';
    A.renderUboGraph();
    const g = document.getElementById('uboGraph');
    check('renderUboGraph paints an SVG with the entity and one node per principal',
      g && /<svg/.test(g.innerHTML) && g.innerHTML.includes('Acme Trading FZE') && (g.innerHTML.match(/ubo-ring"/g) || []).length === 2);
    A.state.entity.name = ''; A.state.entity.principals = '';
    A.renderUboGraph();
    check('renderUboGraph shows the empty hint when there is nothing to graph',
      /ubo-empty/.test(document.getElementById('uboGraph').innerHTML));
  }

  /* ── batch screening (CSV triage) ── */
  {
    const csv = 'name,jurisdiction,activity,sanctions,pep\n'
      + '"Smith, John Co",United Kingdom,Non-Manufactured Precious Metal Trading,No,Yes\n'
      + 'Bad Actor Ltd,Nowhereland,Non-Manufactured Precious Metal Trading,Yes,No\n';
    const parsed = A.batchParseCsv(csv);
    check('batchParseCsv reads headers + quoted comma fields',
      parsed.headers[0]==='name' && parsed.rows.length===2 && parsed.rows[0]['name']==='Smith, John Co');
    const m = A.mapBatchRow({name:'X', country:'France', 'business activity':'Refining', onboard:'remote', pep:'yes'});
    check('mapBatchRow resolves header aliases + yes/remote detection',
      m.name==='X' && m.jurisdiction==='France' && m.activity==='Refining' && m.onboard==='Yes' && m.flags.pep==='Yes');
    const before = A.state;
    const results = A.scoreBatch(csv);
    check('scoreBatch scores every data row', results.length===2);
    check('a sanctions flag forces PROHIBITED', results[1].prohibited===true && results[1].outcome==='PROHIBITED');
    check('a PEP flag escalates to EDD', results[0].outcome==='EDD');
    check('an unmatched jurisdiction is flagged in notes', results[1].notes.some(n=>/jurisdiction/i.test(n)));
    check('scoring a batch restores the live state', A.state===before);
    const out = A.batchToCsv(results);
    const outLines = out.split('\n');
    check('batchToCsv emits a header + one row per result', outLines.length===3 && /Prohibited/i.test(outLines[0]));
    check('batchToCsv quotes fields containing commas', /"Smith, John Co"/.test(out));
    // CSV injection: cells starting with = + - @ or tab must be apostrophe-prefixed
    // so they never execute as formulas in Excel/Sheets, while the app's own
    // numeric Score column stays a plain number.
    const injRow = A.batchToCsv([{name:'=2+5', jurisdiction:'+SUM(A1)', activity:'@cmd', total:19, outcome:'CDD',
      prohibited:false, escalations:['-2+3'], notes:['\tping']}]).split('\n')[1];
    check('batchToCsv neutralises formula prefixes (= + - @ tab)',
      injRow.includes("'=2+5") && injRow.includes("'+SUM(A1)") && injRow.includes("'@cmd")
      && injRow.includes("'-2+3") && injRow.includes("'\tping") && !/(^|,)=2\+5/.test(injRow));
    check('batchToCsv leaves the numeric Score column untouched', injRow.split(',')[3] === '19');
    // batch must NOT consume real RA reference numbers (defaultState, not freshState)
    const seqBefore = global.localStorage.getItem('hsra.seq');
    A.scoreBatch('name,jurisdiction,activity\nA,United Kingdom,Non-Manufactured Precious Metal Trading\nB,United Kingdom,Non-Manufactured Precious Metal Trading\n');
    check('scoreBatch does not consume RA reference numbers (hsra.seq unchanged)',
      global.localStorage.getItem('hsra.seq') === seqBefore);
    // a row with no jurisdiction/activity is flagged, not silently scored on the default
    const blank = A.scoreBatch('name\nNo Factors Co\n')[0];
    check('scoreBatch flags a row with no jurisdiction/activity provided',
      blank.notes.some(n=>/no jurisdiction provided/i.test(n)) && blank.notes.some(n=>/no activity provided/i.test(n)));
    // sanctions / PEP status that was never supplied, or is not a plain yes/no,
    // must never read as a clean "No"
    const unk = A.scoreBatch('name,jurisdiction,activity,sanctions,pep\n'
      + 'Acme Gold,United Kingdom,Non-Manufactured Precious Metal Trading,Potential match,unknown\n')[0];
    check('scoreBatch treats an unrecognised sanctions value as Yes, never a clean No',
      unk.prohibited===true && unk.notes.some(n=>/sanctions value "Potential match" not recognised/.test(n)));
    const act = ',Non-Manufactured Precious Metal Trading\n';
    const byName = n => A.scoreBatch('name,jurisdiction,activity\nX,' + n + act)[0];
    check('scoreBatch prohibits a no-business country under its everyday name',
      ['Iran','iran','IRAN (Islamic Republic of)','DPRK','north korea','Burma'].every(n => byName(n).prohibited===true));
    check('scoreBatch maps everyday country names to the list',
      byName('Russia').jurisdiction==='Russian Federation' && byName('UAE').jurisdiction==='United Arab Emirates'
      && byName('Türkiye').jurisdiction==='Turkey' && byName('united kingdom').outcome===byName('United Kingdom').outcome);
    check('scoreBatch never scores an unidentified or missing country low',
      ['Persia','Congo','constructor',''].every(n => byName(n).outcome==='EDD' && byName(n).notes.some(t=>/jurisdiction/.test(t)))
      && byName('Persia').total===byName('United Kingdom').total+2);
    check('scoreBatch scores an unrecognised activity high, not low',
      A.scoreBatch('name,jurisdiction,activity\nX,United Kingdom,Unknown thing\n')[0].total===byName('United Kingdom').total);
    const nocol = A.scoreBatch('name,jurisdiction,activity\nAcme Gold,United Kingdom,Non-Manufactured Precious Metal Trading\n')[0];
    check('scoreBatch names screening flags that were not supplied',
      nocol.notes.some(n=>/sanctions, PEP, adverse media, TF, PF not supplied/.test(n)));
    const forb = A.scoreBatch('name,jurisdiction,activity\n' + ['Iran','iran','DPRK','myanmar','Burma','"Iran, Islamic Republic of"','Iran (Islamic Republic of)',"Democratic People's Republic of Korea"].map(c=>'X,'+c+act).join(''));
    check('scoreBatch prohibits a forbidden country however it is spelled', forb.length===8 && forb.every(r=>r.prohibited && r.outcome==='PROHIBITED'));
    const odd = A.scoreBatch('name,jurisdiction,activity\nX,Irann' + act + 'Y,uae' + act);
    check('scoreBatch never clears a row whose country it cannot identify',
      odd[0].outcome==='EDD' && odd[0].escalations.some(e=>/not identified/.test(e)) && odd[1].jurisdiction==='United Arab Emirates' && odd[1].outcome==='CDD');
    const quo = A.scoreBatch('name,jurisdiction\nAl Noor 5" Bars,United Kingdom\nBad Co,North Korea\n"C ""Q"" Ltd",Myanmar\n');
    check('a quote inside a name does not swallow the rows after it',
      quo.length===3 && quo[0].name==='Al Noor 5" Bars' && quo[1].prohibited && quo[2].name==='C "Q" Ltd' && quo[2].prohibited);
    const word = A.scoreBatch('\uFEFFname,jurisdiction\n\u201CAl Noor, LLC\u201D,North\u00A0Korea\n');
    check('curly quotes and hidden spaces from Word do not shift the columns',
      word.length===1 && word[0].name==='Al Noor, LLC' && word[0].prohibited);
    check('an unclosed quoted field is an error, not a short result',
      /never closed/.test(A.batchParseCsv('name,jurisdiction\n"Open,United Kingdom\nBad Co,North Korea\n').error || ''));
    const yrs = A.scoreBatch('name,jurisdiction,entityYears,relYears\nA,United Kingdom,6 months,soon\nB,United Kingdom,,\nC,United Kingdom,3 years,1.2\n');
    check('batch years: months are months, unreadable text scores highest, blanks are named',
      yrs[0].total===yrs[1].total+4 && yrs[0].notes.some(n=>/"soon" not recognised/.test(n))
      && yrs[1].notes.some(n=>/entity years not supplied/.test(n)) && yrs[2].total===yrs[1].total+1);
    check('scoreBatch accepts an explicit "No" without a note',
      !results[0].notes.some(n=>/sanctions|PEP value/.test(n)));
  }

  /* ── bilingual (EN/AR) interface i18n ── */
  {
    const keys = Object.keys(A.I18N);
    check('i18n dictionary carries a non-empty EN + AR string for every key',
      keys.length >= 18 && keys.every(k => A.I18N[k] && typeof A.I18N[k].en === 'string' &&
        typeof A.I18N[k].ar === 'string' && A.I18N[k].ar.trim().length > 0));
    check('translateKey returns the requested language',
      A.translateKey('nav.advisor','ar') === 'المستشار' && A.translateKey('nav.advisor','en') === 'Advisor');
    check('translateKey falls back to English for an unknown language', A.translateKey('nav.console','xx') === 'Console');
    check('translateKey returns null for an unknown key', A.translateKey('nope','ar') === null);
    A.applyLang('ar');
    check('applyLang persists the chosen language', global.localStorage.getItem('hsra.lang') === 'ar');
    check('applyLang flips the toggle label to EN in Arabic mode', document.getElementById('langToggle').textContent === 'EN');
    A.applyLang('en');
    check('applyLang back to English restores the عربي toggle label', document.getElementById('langToggle').textContent === 'عربي');
  }

  /* ── 33. Session key at rest: non-extractable + IndexedDB (never raw in localStorage) ──
     Regression for the raw-AES-key-in-localStorage exposure. The 1-hour cross-page
     session must cache the key OBJECT in IndexedDB (non-extractable), keep only
     {exp,seen} in localStorage, and FAIL CLOSED when IndexedDB is unavailable —
     never falling back to writing the raw key. */
  await (async function(){
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await A._deriveKey('correct horse battery staple', salt, 1000);

    // (a) The derived key is non-extractable — raw export is refused.
    let exportRejected = false;
    try{ await crypto.subtle.exportKey('raw', key); }catch(e){ exportRejected = true; }
    check('session-key: _deriveKey yields a NON-extractable key (raw export refused)', exportRejected);

    // (b) Fail closed with NO IndexedDB (Node has none): _sessSave caches nothing,
    //     _sessRestore returns false — and the raw key is never in localStorage.
    const saved = Object.assign({}, global.localStorage._m);
    try{
      global.localStorage._m = {};
      global.localStorage.setItem('hsra.sec.v1', JSON.stringify({v:1, salt:'AAAA', iter:1000, iv:'AAAA', ct:'AAAA'}));
      A._secKey = key; A._sessExp = Date.now() + 3600000;
      await A._sessSave();
      check('session-key: no IndexedDB → _sessSave caches no session blob (fail closed)',
        global.localStorage.getItem('hsra.sess.v1') == null);
      const restored = await A._sessRestore({ exp: A._sessExp, seen: Date.now() });
      check('session-key: no IndexedDB → _sessRestore fails closed (false)', restored === false);

      // (c) A legacy blob carrying a raw key (k) is refused by _sessRead.
      global.localStorage.setItem('hsra.sess.v1', JSON.stringify({ k: 'AAAA', exp: Date.now() + 3600000, seen: Date.now() }));
      check('session-key: a legacy blob carrying a raw key is refused by _sessRead', A._sessRead() === null);

      // (d) With IndexedDB present: the key object goes to IDB; localStorage holds
      //     only {exp,seen} (no k); the round-tripped key still decrypts; clear wipes both.
      installFakeIDB();
      global.localStorage._m = {};
      global.localStorage.setItem('hsra.sec.v1', JSON.stringify({v:1, salt:'AAAA', iter:1000, iv:'AAAA', ct:'AAAA'}));
      A._secKey = key; A._sessExp = Date.now() + 3600000;
      await A._sessSave();
      const blob = JSON.parse(global.localStorage.getItem('hsra.sess.v1') || 'null');
      check('session-key: IDB present → localStorage holds {exp,seen} only, no raw key',
        !!blob && !!blob.exp && !!blob.seen && !('k' in blob));
      const gotKey = await A._idbGet(A.SEC_IDB_KEY);
      check('session-key: the CryptoKey object is retrievable from IndexedDB',
        !!gotKey && gotKey.type === 'secret');
      const rt = await A.decryptStr(gotKey, await A.encryptStr(gotKey, 'sensitive'));
      check('session-key: the IDB-cached key still encrypts/decrypts (usable)', rt === 'sensitive');
      A._sessClear();
      await new Promise(r => setTimeout(r, 10));   // let the async idbDel land
      check('session-key: _sessClear wipes the localStorage metadata', global.localStorage.getItem('hsra.sess.v1') == null);
      check('session-key: _sessClear wipes the cached key from IndexedDB', (await A._idbGet(A.SEC_IDB_KEY)) == null);
    } finally {
      delete global.indexedDB;
      global.localStorage._m = saved;
      A._secKey = null; A._sessExp = 0;
    }
  })();

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();

/* Minimal in-memory IndexedDB shim (browsers have the real thing; Node does not).
   Enough of the surface for _idbOpen/_idbPut/_idbGet/_idbDel: async open with
   onupgradeneeded→onsuccess, and a store with put/get/delete firing oncomplete. */
function installFakeIDB(){
  const dbs = {};
  global.indexedDB = {
    open(name){
      const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null, error: null };
      setTimeout(function(){
        const store = (dbs[name] = dbs[name] || {});
        const db = {
          createObjectStore(s){ store[s] = store[s] || new Map(); return {}; },
          transaction(s){
            const map = (store[s] = store[s] || new Map());
            const tx = { oncomplete: null, onerror: null, onabort: null, error: null,
              objectStore(){ return {
                put(val, key){ const rq = { onsuccess: null, onerror: null, result: undefined };
                  setTimeout(function(){ map.set(key, val); if(rq.onsuccess) rq.onsuccess(); if(tx.oncomplete) tx.oncomplete(); }, 0); return rq; },
                get(key){ const rq = { onsuccess: null, onerror: null, result: undefined };
                  setTimeout(function(){ rq.result = map.has(key) ? map.get(key) : undefined; if(rq.onsuccess) rq.onsuccess(); if(tx.oncomplete) tx.oncomplete(); }, 0); return rq; },
                delete(key){ const rq = { onsuccess: null, onerror: null };
                  setTimeout(function(){ map.delete(key); if(rq.onsuccess) rq.onsuccess(); if(tx.oncomplete) tx.oncomplete(); }, 0); return rq; }
              }; }
            };
            return tx;
          },
          close(){}
        };
        req.result = db;
        if(req.onupgradeneeded) req.onupgradeneeded({ target: req });
        if(req.onsuccess) req.onsuccess();
      }, 0);
      return req;
    }
  };
}
