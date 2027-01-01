/* Advisor switch: is the paid live Advisor meant to be ON or OFF?

   An Advisor that cannot answer looks the same whether the owner switched it
   off or its key broke. The difference is INTENT, and only a person can state
   it, so it is written down in .github/advisor-switch.json and changed only by
   a reviewed change. Everything else is verified, never assumed:

     declared on   every check behaves exactly as it did before this file existed;
     declared off  "cannot answer because no key works" is the expected state;
                   an Advisor that still answers (it can still cost money), a
                   function that is down, or a failure that does not prove the
                   Advisor is off all stay faults.

   Fails towards "on": a missing, unreadable or misspelt declaration can never
   silence a check. Checks never print what a function replied; only the fixed
   sentences below. Offline tests: test/advisor-eval-http.test.mjs. */
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SWITCH_FILE = fileURLToPath(new URL('../.github/advisor-switch.json', import.meta.url));

/* ADVISOR_SWITCH_FILE lets the offline tests point at their own declaration. */
export function advisorSwitchedOff(file = process.env.ADVISOR_SWITCH_FILE || SWITCH_FILE) {
  try { return JSON.parse(readFileSync(file, 'utf8')).advisor === 'off'; } catch { return false; }
}

export const OFF_TITLE = 'Advisor is switched off';

/* The report an evaluation leaves when it is not run because of the switch.
   It never says "pass": nothing was tested. */
export function switchedOffReport(name, day = new Date().toISOString().slice(0, 10)) {
  return '# ' + name + ' — ' + day + '\n\n**Result: SWITCHED OFF. ' + OFF_TITLE +
    ' on purpose (.github/advisor-switch.json), so nothing was tested and no paid request was made. ' +
    'This run is NOT assurance evidence.**\n';
}

/* Reply of brain-soul to one real question, while the switch is declared off.
   Only the function's own fixed wordings for "no working key" prove "off". */
const PROVES_OFF = [
  /^Advisor disabled \(ADVISOR_ENABLED=false\)/,
  /^ANTHROPIC_API_KEY not configured/,
  /^\[API error 40[13]\b/,
  /^\[API error (?:400|402|429) — the API account has hit its usage limit or run out of credit/,
];
export function classifySwitchedOffReply(body) {
  let reply;
  try { reply = JSON.parse(body); } catch { reply = null; }
  if (!reply || typeof reply !== 'object' || typeof reply.ok !== 'boolean') return 'unreadable';
  if (reply.ok) return 'still-answering';
  const text = String(reply.error || reply.text || '');
  return PROVES_OFF.some(re => re.test(text)) ? 'off' : 'unproven';
}

const SENTENCE = {
  off: OFF_TITLE + ' on purpose, as declared. No paid answer was given.',
  'still-answering': 'The Advisor is declared switched off but it STILL ANSWERS, so it can still cost money. Disable its API key, or change .github/advisor-switch.json back to on.',
  unproven: 'The Advisor is declared switched off, but its error does not prove that. Check the function and the API key.',
  unreadable: 'The Advisor is declared switched off, but its function gave no readable reply. The function may be down.',
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--reply') {
    const verdict = classifySwitchedOffReply(readFileSync(0, 'utf8'));
    console.log(SENTENCE[verdict]);
    process.exitCode = verdict === 'off' ? 0 : 1;
  } else {
    console.log('state=' + (advisorSwitchedOff() ? 'off' : 'on'));
  }
}
