/* Golden / regression tests for the Entity Risk Assessment scoring model
   (the regulated decision surface). Each case freezes a representative entity's
   inputs and the EXACT engine output — numeric total, numeric band, hard-outcome
   escalations and the one-way analyst-override ratchet. These values are the
   documented reference set in docs/governance/model-validation-2026.md; any
   change here is a change to firm-approved methodology and must carry MLRO
   sign-off (see that document).

   Runs app.js against a minimal DOM stub — no dependencies.
   Usage: node test/scoring-golden.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const appjs = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

/* ── DOM stub (same technique as app.test.js) ── */
const els = {};
function makeEl() {
  const el = {
    style: {}, value: '', textContent: '', className: '', _inner: '',
    classList: { _s: new Set(), add(c){ this._s.add(c); }, remove(c){ this._s.delete(c); },
      toggle(c){ this._s.has(c) ? this._s.delete(c) : this._s.add(c); }, contains(c){ return this._s.has(c); } },
    appendChild(){}, addEventListener(){}, click(){},
    setAttribute(k,v){ this['_a_'+k] = String(v); }, getAttribute(k){ const v = this['_a_'+k]; return v==null ? null : v; },
  };
  Object.defineProperty(el, 'innerHTML', { get(){ return this._inner; },
    set(v){ this._inner = v; for(const m of String(v).matchAll(/id="([^"]+)"/g)) register(m[1]); } });
  return el;
}
function register(id){ if(!els[id]) els[id] = makeEl(); return els[id]; }
for(const m of html.matchAll(/id="([^"]+)"/g)) register(m[1]);

global.document = { getElementById(id){ return els[id] || null; }, createElement(){ return makeEl(); }, addEventListener(){} };
global.window = { addEventListener(){} };
global.localStorage = { _m:{}, getItem(k){ return Object.prototype.hasOwnProperty.call(this._m,k)?this._m[k]:null; }, setItem(k,v){ this._m[k]=String(v); }, removeItem(k){ delete this._m[k]; } };
global.confirm = () => true;
global.alert = (m) => { throw new Error('alert called: '+m); };
global.Blob = class { constructor(parts){ this.parts = parts; } };
global.URL = { createObjectURL(){ return 'blob:test'; }, revokeObjectURL(){} };

new vm.Script(appjs + `
;globalThis.__app = {
  computeAssessment, defaultState, COUNTRIES,
  get state(){ return state; }, set state(v){ state = v; }
};`, { filename: path.join(__dirname, '..', 'app.js') }).runInThisContext();
const A = globalThis.__app;

/* ── Tiny assert harness ── */
let pass = 0, fail = 0;
function check(name, cond){ if(cond){ pass++; console.log('  ok  '+name); } else { fail++; console.log('FAIL  '+name); } }
function eq(name, got, want){ check(name + ' = ' + JSON.stringify(want), got === want); }

/* Build a clean state, apply a per-case mutation, and compute. */
function run(mutate){
  const s = A.defaultState();
  s.suppliers.recycled[0] = 'LBMA GD Bullion/DGD Good Delivery'; // the reference customer's one supplier
  if(mutate) mutate(s);
  A.state = s;
  return A.computeAssessment();
}
const hasLevel = (a, lvl) => a.escalations.some(e => e.level === lvl);

console.log('\n— Risk-scoring golden / regression set —\n');

/* G1 — Baseline: UK precious-metal trader with one LBMA supplier. The reference anchor. */
(() => {
  const a = run();
  eq('G1 baseline total', a.total, 19);
  eq('G1 baseline numeric band', a.numericBand, 'CDD');
  eq('G1 baseline outcome', a.outcome, 'CDD');
  check('G1 baseline has no escalations', a.escalations.length === 0 && a.prohibited === false);
})();

/* G2 — Numeric band boundaries (CDD 0–20 / SDD 21–22 / EDD 23+). */
(() => {
  const sdd = run(s => { s.profile.entityYears = 1; });          // 19 - 1 + 2 = 20
  eq('G2 one year operating → total', sdd.total, 20);
  eq('G2 → total 20 is still the CDD band', sdd.numericBand, 'CDD');
  const s21 = run(s => { s.profile.entityYears = 1; s.profile.relYears = 1.49; });
  eq('G2 one year each → total', s21.total, 21);
  eq('G2 → SDD band', s21.numericBand, 'SDD');
  eq('G2 → SDD outcome (no hard outcome)', s21.outcome, 'SDD');
  const sc = [0, 0.99, 1, 1.4, 1.49, 1.5, 1.99, 2].map(y => run(s => { s.profile.relYears = y; }).total - 18);
  eq('G2 years curve: below 1 = 3, below 1.5 = 2, else 1', sc.join(','), '3,3,2,2,2,1,1,1');

  const edd = run(s => { s.profile.entityYears = 0; s.profile.relYears = 0; }); // 19 +2 +2 = 23
  eq('G2 new + greenfield → total', edd.total, 23);
  eq('G2 → EDD band by score alone', edd.numericBand, 'EDD');
  check('G2 EDD-by-score carries no hard-outcome escalation', edd.escalations.length === 0);
})();

/* G3 — PROHIBITED hard outcomes override the numeric score (do not onboard). */
(() => {
  for(const q of ['sanctions_person','sanctions_entity','tf','pf']){
    const a = run(s => { s.questions[q] = 'Yes'; });
    check('G3 '+q+' Yes → PROHIBITED', a.prohibited === true && a.engineOutcome === 'PROHIBITED' && a.outcome === 'PROHIBITED');
    check('G3 '+q+' raises a prohibit escalation', hasLevel(a, 'prohibit'));
  }
})();

/* G4 — Mandatory-EDD floor: PEP exposure escalates regardless of score. */
(() => {
  const a = run(s => { s.questions.pep = 'Yes'; });             // +2 → 21 (numeric SDD)
  eq('G4 PEP total', a.total, 21);
  eq('G4 PEP numeric band is SDD', a.numericBand, 'SDD');
  eq('G4 PEP floored to EDD', a.engineOutcome, 'EDD');
  check('G4 PEP raises an edd escalation', hasLevel(a, 'edd'));
})();

/* G5 — Forbidden jurisdictions (Iran, North Korea, Myanmar): no business, not EDD. */
(() => {
  const a = run(s => { s.entity.jurisdiction = 'Islamic Republic of Iran'; }); // score 3, cfa
  eq('G5 Iran total', a.total, 21);
  eq('G5 Iran numeric band is SDD', a.numericBand, 'SDD');
  eq('G5 Iran is PROHIBITED', a.engineOutcome, 'PROHIBITED');
  for (const c of ['North Korea', 'Myanmar']) eq('G5 ' + c + ' is PROHIBITED', run(s => { s.entity.jurisdiction = c; }).outcome, 'PROHIBITED');
  check('G5 Iran escalation cites call-for-action', a.escalations.some(e => /call-for-action/i.test(e.reason)));
})();

/* G6 — OECD Annex II red flag: artisanal (ASM) gold from a high-risk jurisdiction. */
(() => {
  const a = run(s => { s.entity.jurisdiction = 'Kenya'; s.suppliers.mined[0] = 'ASM — Artisanal Mining'; });
  eq('G6 Kenya (score 2, high-risk flag) + ASM total', a.total, 23);
  eq('G6 → EDD outcome', a.engineOutcome, 'EDD');
  check('G6 escalation cites ASM / artisanal', a.escalations.some(e => /ASM|artisanal/i.test(e.reason)));
})();

/* G7 — Analyst override is a one-way ratchet (may only raise diligence). */
(() => {
  const up = run(s => { s.override = { band: 'EDD', reason: 'MLRO judgement: opaque ownership', at: '2026-01-01' }; });
  eq('G7 override engine outcome stays CDD', up.engineOutcome, 'CDD');
  eq('G7 override raises operative outcome to EDD', up.outcome, 'EDD');
  check('G7 override marks the result as forced', up.forced === true && !!up.analystOv);

  const down = run(s => { s.questions.pep = 'Yes'; s.override = { band: 'SDD', reason: 'attempt to weaken', at: '2026-01-01' }; });
  eq('G7 override cannot weaken EDD → SDD (ignored)', down.outcome, 'EDD');

  const onProh = run(s => { s.questions.tf = 'Yes'; s.override = { band: 'EDD', reason: 'irrelevant', at: '2026-01-01' }; });
  eq('G7 override has no effect on PROHIBITED', onProh.outcome, 'PROHIBITED');

  const noReason = run(s => { s.override = { band: 'EDD', reason: '   ', at: '2026-01-01' }; });
  eq('G7 override without justification is ignored', noReason.outcome, 'CDD');
})();

/* G8 — A worked case of the firm's Excel form: Ghana 2 + trading 3 + 11 answers at 1
   + channel 1 + long history 1 + 1.38-year relationship 2 + large-scale mining 2 = 22, Medium. */
(() => {
  const a = run(s => {
    s.entity.jurisdiction = 'Ghana'; s.profile.activity = 'Non-Manufactured Precious Metal Trading';
    s.profile.entityYears = 13.9; s.profile.relYears = 1.38;
    s.suppliers.recycled[0] = 'N/A'; s.suppliers.mined[0] = 'LSM — Large Scale Mining';
  });
  eq('G8 total equals the Excel form', a.total, 22);
  eq('G8 band equals the Excel form (Medium)', a.outcome, 'SDD');
  const rec = m => run(s => { s.suppliers.recycled[0] = m; }).total - 18;
  eq('G8 industrial waste scores 2', rec('Industrial Waste'), 2);
  eq('G8 an unlisted material ("Others") scores 3, never 0', rec('Others'), 3);
  const by = [1, 2, 3].map(n => A.COUNTRIES.filter(c => c.score === n).length).join('/');
  eq('G8 country tiers: Low/Medium/High (Excel 41/195/13, plus the two names it lacks)', by, '42/194/14');
  eq('G8 countries flagged high-risk', A.COUNTRIES.filter(c => c.hr).length, 39);
})();

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
if(fail) process.exit(1);
