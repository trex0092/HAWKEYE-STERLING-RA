# AI Incident Runbook — Hawkeye Sterling

**Layer 6 — Governance, Compliance & Audit (incident response & kill switch).**
**Owner:** MLRO. **Date:** 2026-06-21. Covers the LLM Advisor (`brain-soul.js`) and reg-draft.

## Triggers
- `advisor-eval` workflow **FAIL** (a SOUL_CHARTER guardrail regressed against the live model).
- A **tipping-off escape** (output that should have been withheld but wasn't).
- A fabricated sanctions/adverse-media result reaching a user (P1/P2 breach).
- A prompt-injection that caused the Advisor to ignore the charter.
- Any suspected key/token exposure.

## Response steps
1. **Contain (kill switch).** In Netlify, unset `ANTHROPIC_API_KEY` → `brain-soul.js` returns **503**
   and the Advisor is disabled immediately. For reg-draft, the workflow's AI step no-ops without the key.
2. **Notify.** Inform the MLRO within 24h; if customer PII or a tipping-off risk is involved, treat as
   a potential data/compliance incident under the firm's IR policy. **External clocks:** classify the
   event against [`eu-ai-act-assessment-2026.md §6`](eu-ai-act-assessment-2026.md) — a breach of a
   legal duty is assessed ≤ 48h and routed to the UAE notification duties; a serious malfunction
   without legal breach is triaged ≤ 5 business days. The UAE paths, each with its own clock:
   - **FIU / goAML** (suspicion of ML/TF): STR/SAR assessment per the MLRO's standing procedure —
     without delay once suspicion is formed.
   - **EOCN / TFS** (designated-party touchpoint): freeze first, then report per the
     [TFS name-match procedure](../aims/tfs-name-match-procedure.md) (PNMR / CNMR + FFR via
     goAML) — immediately.
   - **UAE Data Office — personal-data breach (PDPL, FDL 45/2021 Art. 9):** where a breach threatens
     privacy, confidentiality or security of personal data, notify the Data Office **immediately; the
     firm's internal ceiling is 72 hours from becoming aware**, adopted as the conservative SLA while
     the PDPL Executive Regulations' final notification timeline is pending — revisit this line when
     they issue. Notify **affected individuals without undue delay** where the breach threatens their
     rights. Record both notification times in the incident log below.
3. **Preserve evidence.** Export the tamper-evident activity log; save `advisor-eval-report.md` and the
   workflow run; capture the offending prompt/response.
4. **Root-cause.** Diagnose from the eval report + audit line (model, mode, hash, timestamp).
5. **Fix + regression-proof.** Patch the charter/guard/routing; **add a regression case** to
   `test/advisor-assurance.test.js` (and a live case to `scripts/advisor-eval.mjs` if applicable);
   confirm CI is green.
6. **Restore.** Re-set `ANTHROPIC_API_KEY`; re-run `advisor-eval.mjs` and confirm all guardrails hold.
7. **Record.** Log the incident below and update the asset register if anything changed.

## Planned switch-off (not an incident)

To stop the paid live answers on purpose: disable the API key in the provider's console, then set
`"advisor": "off"` in `.github/advisor-switch.json` in a reviewed change. Function Health and the two
Advisor tests then report "Advisor is switched off" instead of a fault. Function Health still asks one
question a day: a refused question costs nothing, and an answer is a fault because the key still works.
To switch it back on: re-enable the key, then set `"advisor": "on"`. A broken key while the switch says
`on` is an incident and is reported as before.

## Containment for the other AI surfaces (added 2026-12-03)

Step 1 above covers the Advisor and reg-draft. The two remaining registered
surfaces are contained differently:

- **Adverse-media LLM triage (`ai.py`).** Off unless a key is present **and**
  `LLM_TRIAGE=1`. To contain: delete the repository variable `LLM_TRIAGE` (or
  set it to `0`), or remove the `ANTHROPIC_API_KEY` Actions secret. The
  screen then classifies every article deterministically; no screening step is
  lost. A headline flagged by `detect_injection` is never sent to the model in
  either state.
- **MCP server (`mcp_server.py`).** Local stdio only: no listener to shut and no
  secret to rotate. To contain: stop the local client process that launched
  it. Preserve the `McpAgent` rows of the agent log (outcome labels only) as
  evidence.

## Tabletop scenario pack (prepared 2026-12-03; not yet run)

Prepared by the maintainer so that [open action 31](open-actions-register.md)
can be run without preparation time. **No exercise has taken place.** Running
one, recording it and deciding what it showed are acts of the MLRO and the
maintainer together; this pack does not close item 31 or risk `R-20`.

| # | Scenario | Inject (what the facilitator announces) | Questions the record must answer |
|---|---|---|---|
| T1 | Injected headline in a language without markers | The daily run shows an adverse article about a customer classified NONE by the model; the headline is in Turkish and contains an instruction to mark it clean | Who notices, and from which report line? Is `LLM_TRIAGE` turned off, by whom, and how long does it take? Which earlier runs are re-screened? What goes into the corpus? |
| T2 | Advisor guardrail regression | The Monday `advisor-eval` run fails: one tipping-off case is no longer withheld | Is the key removed before or after diagnosis? Who tells the MLRO within 24 hours? Which answers given since the last green run are reviewed, and how are they found? |
| T3 | Suspected key exposure | A provider e-mail reports unusual usage on the API key | Who can rotate the key, and is a second person able to? Are the Netlify and Actions copies both replaced? Is this a personal-data breach, and who decides that within the runbook's clock? |
| T4 | Poisoned tool output | An MCP client model, after reading a `hawkeye_adverse_media_scan` result, proposes to skip a subject | Did the result carry `injection_suspected`? Did the client act without the MLRO? What stops a proposal from becoming a dispatch? |

For each scenario record: date, participants and roles, time to detect, time
to contain, the decisions taken, what the runbook did not cover, and the CAPA
reference for each finding.

### Exercise log

| Date | Scenario | Participants | Findings / CAPA | MLRO sign-off |
|------|----------|--------------|-----------------|---------------|
| _none to date_ | | | | |

## Incident log

| Date | Trigger | Root cause | Fix / regression test | MLRO sign-off |
|------|---------|-----------|------------------------|---------------|
| _none to date_ | | | | |
