# 6 Layers of Agentic AI Governance — Alignment (2026)

**Subject:** Hawkeye Sterling suite (RA scoring engine, Advisor, operations console) **and** the
Asana automation layer (GitHub Actions watchers + assessment delivery).
**Assessed against:** *6 Layers of Agentic AI Governance — from AI Visibility to AI Assurance.*
**Date:** 2026-06-21 · **Prepared by:** Compliance engineering · **Owner:** MLRO

**Status key:** ✅ strong · 🟡 partial / analogue · 🔴 weak (applicable, open) · N-A not applicable.

> **Companion docs:** the AI inventory lives in [`ai-asset-register.md`](ai-asset-register.md) (L1),
> retention in [`data-retention.md`](data-retention.md) (L2), and the tile-level security posture in
> [`ai-governance-gap-analysis-2026.md`](ai-governance-gap-analysis-2026.md). The five-*level*
> operational-stack view of the same territory (visibility → monitoring → controls → evidence →
> continuous governance) is scored separately in
> [`operational-ai-governance-stack-2026.md`](operational-ai-governance-stack-2026.md).
>
> The organization-wide companion view, using the separate Policy → Roles → Risk → Data/Model → Monitoring → Audit taxonomy, is [`enterprise-ai-governance-6layers-2026.md`](enterprise-ai-governance-6layers-2026.md).

---

## What is and isn't AI here

The **RA scoring engine** (`index.html`), the **operations console** (`console.html`), and every
**Asana watcher** (`fatf-watchdog`, `sanctions-watch`, `sanctions-screen`, regulatory-watch
*detection*, the expiry notifier, assessment delivery via `asana-task.js`) are
**deterministic, rules-based automations — not AI**. They are auditable code on schedules, not
models. The only **AI surfaces** are the **MLRO Advisor** (`brain-soul.js` → Anthropic Claude) and
the optional **Regulatory-Watch AI draft** (`reg-draft.mjs`) — both inventoried in the asset register.
The same register also lists the adverse-media triage in `ai.py` and, since 22 December 2026, 135
read-only **GitHub compliance agents** (`.github/agents/`), which run on GitHub only when a person
selects one and use public repository material only.

This matters for the framework: the *generative-AI* obligations (Layer 4 assurance, AI inventory in
Layer 1) bite on the Advisor; the Asana automations are governed as **deterministic data
automations** (lineage, quality, audit) rather than as models.

---

## Scorecard

| # | Layer | Before | After this change |
|---|-------|--------|-------------------|
| 1 | AI Discovery & Inventory | 🟡 | ✅ register + risk tiering added |
| 2 | Data Governance Foundation | 🟡 | ✅ retention auto-purge + DPIA + bias-review method |
| 3 | Security & Resilience | ✅ | ✅ |
| 4 | Model & Agent Assurance | 🔴 | ✅ red-team + charter-drift + schema tests, live eval, runbook |
| 5 | Human Oversight | ✅ | ✅ |
| 6 | Governance, Compliance & Audit | ✅ | ✅ NIST/ISO crosswalks + incident runbook + AUP |

---

## Layer 1 — AI Discovery & Inventory
*"You can't secure what you can't see."*

| Sub-block | Status | Evidence |
|---|---|---|
| AI asset register | ✅ | [`data/ai-assets.json`](../../data/ai-assets.json) + [`ai-asset-register.md`](ai-asset-register.md) |
| Shadow-AI detection | ✅ | Register `shadow_ai_note` + onboarding gate; small, fully-enumerated codebase |
| Agent classification | ✅ | Each asset classified assistive/agentic + autonomy described |
| Risk tiering | ✅ | Advisor = MEDIUM, reg-draft = LOW, with rationale |
| Ownership assignment | ✅ | MLRO accountable / Compliance Engineering operational |
| Prompt inventory & change control | ✅ | [`data/prompt-assets.json`](../../data/prompt-assets.json) + [`prompt-lifecycle-register.md`](prompt-lifecycle-register.md) — seven prompts fingerprinted; an edit fails `test/prompt-register.test.mjs` until re-approved **(added 2026-07-28)** |
| Tool & connector inventory | ✅ | [`data/tool-surfaces.json`](../../data/tool-surfaces.json) + [`tool-connector-register.md`](tool-connector-register.md) — actions, credentials, egress and MCP posture, cross-checked against `agents.py` **(added 2026-07-28)** |

**Verdict:** ✅. The register is the new control; any future AI surface must be added before deploy.
**Update 2026-07-28.** Inventory now answers all three questions, not one: *which*
surfaces exist (asset register), *what* they are told to do (prompt register), and
*what they may invoke* (tool & connector register). Each has a machine-readable
source of truth and a CI drift guard.

## Layer 2 — Data Governance Foundation
*"Good data powers trustworthy AI."*

| Sub-block | Status | Evidence |
|---|---|---|
| Data lineage | ✅ | Versioned risk data (`RISK_DATA_VERSION`); fingerprint state in `data/*-state.json`; git history |
| Data quality | ✅ | Watcher fingerprinting ignores markup churn; fetch errors never counted as changes; `ai-assets.json` schema |
| Bias screening | ✅ | Deterministic engine has no model bias; Advisor: paired-prompt method + log ([`advisor-bias-review-2026.md`](advisor-bias-review-2026.md)) **automated** by `scripts/advisor-bias-eval.mjs` |
| PII / data-minimisation guard | ✅ | Input PII guard (client warning + server `piiFlagged`) in `advisor.html` / `brain-soul.js` |
| Retention controls | ✅ | [`data-retention.md`](data-retention.md) + `purgeStaleDraft` auto-purge of abandoned drafts (`index.html`); 5-yr AML record-keeping for filed records |
| Third-party data risk | ✅ | Anthropic (sole LLM processor) + Asana documented; regulatory sources are public; [`dpia-2026.md`](dpia-2026.md) §3 |

**Verdict:** 🟡→✅. DPIA now in place ([`dpia-2026.md`](dpia-2026.md)); residual: first bias-review cycle.

## Layer 3 — Security & Resilience
*"Protect AI systems, data, and tools."*

| Sub-block | Status | Evidence |
|---|---|---|
| Identity & access mgmt | 🟡 | Device passphrase gate + idle auto-lock (`index.html` security module). No backend IdP by design |
| Least privilege | ✅ | Scoped Action permissions (e.g. `contents: write, issues: write`); function CORS origin guard |
| Agent authentication | ✅ | Server-held `ANTHROPIC_API_KEY` / `ASANA_ACCESS_TOKEN`; never reach the browser |
| Secure tool access | ✅ | All Asana/Anthropic calls server-side (Netlify functions / Actions) |
| Cyber-resilience controls | ✅ | CSP + HSTS + anti-clickjacking (`netlify.toml`); CodeQL, Gitleaks, dependency-review in CI; AES-256 at rest |

**Verdict:** ✅ (backend RBAC/MFA/SSO N-A for a single-operator, zero-backend tool).

## Layer 4 — Model & Agent Assurance
*"Validate performance. Detect issues early."*

| Sub-block | Status | Evidence |
|---|---|---|
| Model validation | 🟡 | Underlying models are Anthropic's responsibility; we validate **our usage** of them |
| Agent testing | ✅ | [`test/advisor-assurance.test.js`](../../test/advisor-assurance.test.js): handler paths, 503/400/403 guards, audit line |
| Red teaming | ✅ | Tipping-off red-team battery (must-catch) + false-positive control in the same test |
| Drift monitoring | ✅ | Charter-integrity / model-routing pins (offline) + live [`scripts/advisor-eval.mjs`](../../scripts/advisor-eval.mjs) via [`advisor-eval.yml`](../../.github/workflows/advisor-eval.yml) (weekly) |
| Performance evaluation | ✅ | Live eval asserts P1/P4/P5/P6/P7/P9/P10 + injection guardrails hold against the real model; bias eval (`advisor-bias-eval.mjs`) |
| Runtime guards | ✅ | `brain-soul.js`: output-structure validator (`structureFlagged`, P7/P9), PII guard (`piiFlagged`), budget flag (`budgetFlagged`), kill switch (`ADVISOR_ENABLED`) |

**Verdict:** 🔴→✅. This was the weak layer; the red-team + charter-drift tests, the key-gated live +
bias evals, and the runtime guards close it. *(The red-team battery already surfaced and fixed two real
gaps in the live tipping-off guard — reversed-order "a SAR was filed" and "we are reporting".)*

## Layer 5 — Human Oversight
*"Humans decide. AI executes."* (here: AI **advises**; humans decide and execute.)

| Sub-block | Status | Evidence |
|---|---|---|
| Human-in-the-loop | ✅ | Every assessment is a human decision; Advisor is advisory only |
| Human-on-the-loop | ✅ | Watchers/AI-draft surface changes for human ratification; reg-draft never auto-publishes |
| Escalation protocols | ✅ | PROHIBITED / mandatory-EDD floors; MLRO four-eyes alerts; hard outcomes |
| Override authority | ✅ | One-way analyst override + mandatory justification; never weakens PROHIBITED |
| Accountability mapping | ✅ | MLRO sign-off + dual attestation; audit line "decision support, not a decision. MLRO review required." |

**Verdict:** ✅.

## Layer 6 — Governance, Compliance & Audit
*"Prove it. Improve it. Assure it."*

| Sub-block | Status | Evidence |
|---|---|---|
| NIST AI RMF | ✅ | Control-by-control crosswalk: [`nist-ai-rmf-mapping-2026.md`](nist-ai-rmf-mapping-2026.md) (self-assessment) |
| ISO 42001 | ✅ | Statement of Applicability: [`iso-42001-soa-2026.md`](iso-42001-soa-2026.md) (self-assessment) |
| UAE AI Charter | ✅ | Principle-by-principle mapping of all 12 Charter principles: [`uae-ai-charter-mapping-2026.md`](uae-ai-charter-mapping-2026.md) (self-assessment) |
| Turing FAST/SUM + responsible-AI | ✅ | Ethics-framework crosswalk: [`ai-frameworks-crosswalk-2026.md`](ai-frameworks-crosswalk-2026.md); lifecycle: [`pbg-lifecycle-map-2026.md`](pbg-lifecycle-map-2026.md); stakeholder impact: [`stakeholder-impact-assessment-2026.md`](stakeholder-impact-assessment-2026.md) |
| EU AI Act | ✅ | Advisor classed **limited risk** (transparency) in the register; on-screen notice in `advisor.html`; not high-risk (human decides) |
| Audit trails | ✅ | Tamper-evident hash-chained log (`index.html`); git + Asana trails; Advisor audit line |
| Continuous assurance | ✅ | Daily/weekly watchers; CI incl. assurance + register-schema tests; weekly live eval |
| Incident response | ✅ | [`ai-incident-runbook.md`](ai-incident-runbook.md) + kill switch (unset `ANTHROPIC_API_KEY` → 503) |
| Acceptable use | ✅ | [`ai-acceptable-use-policy.md`](ai-acceptable-use-policy.md) — **enforced in-app** via an acknowledgment gate (`hsra.aup.ack.v1`) |

**Verdict:** ✅. NIST/ISO are now mapped (self-assessment); a third-party conformity audit is optional.

---

## Overall verdict

**Aligned across all six layers.** Strong on Security (3), Human Oversight (5), and Governance/Audit
(6); Discovery (1) and Data Governance (2) are inventoried, retention-controlled (`purgeStaleDraft`)
and DPIA'd; and **Model & Agent Assurance (4)** — previously the weak point — now has offline red-team
+ charter-drift + register-schema tests in CI, a key-gated live eval, an incident runbook with a kill
switch, and NIST/ISO self-assessments. Remaining items are **operational, not control gaps**: run the
first **bias-review cycle** (L2), and — if desired — engage a **third-party conformity audit** for
NIST AI RMF / ISO 42001 (L6).

**Re-review** this document whenever an AI surface is added/changed (update the register first), when
the Advisor's models change, or if a backend is introduced.

---

## Staged bounded read-only plan runner, 8 October 2026

`agent_plan.py` adds an **offline, deterministic** plan executor with
explicit task and input schemas, at most six steps, eight total calls,
one retry per read-only step, bounded output sizes and a post-step
time budget. Supported tool labels are limited to local
`normalize_name`, `jurisdiction_risk` and `name_variants`. The
trusted caller must supply an independently verified Analyst,
Reviewer-MLRO or Admin role and bound implementations of approved
read-only functions. No function is imported by name from an LLM output.

The executor shares in-memory results across steps, but records only
step IDs, tool labels, attempt counts, outcomes and SHA-256 result
fingerprints in its diagnostic event trail. A failed, unauthorized
or oversized operation becomes HOLD or DEGRADED, never a "no match"
conclusion. Even when the plan succeeds, its terminal state is
`REVIEW_REQUIRED` and `authorized_for_action` stays false.

**Limitations:** This is not an autonomous AI agent, model-controlled
tool gateway, live screening pipeline, persistent shared case state
or regulatory decision. It performs no external network operations,
tool discovery, autonomous replanning or write actions. The
time budget is evaluated around each local callback and cannot
interrupt a blocking or untrusted callback. Production use must
also establish a verified server identity, tenant isolation, a
proper resource-isolated executor, durable audit evidence, intake
approval, model/tool red-team validation and MLRO authority.

**Safety gate:** `data/tool-surfaces.json` continues to set
`model_tool_calling.enabled=false`. Do not change that gate solely
because an offline plan library exists. Tests: `test/engine_test.py`.
