# AI Asset Register — Hawkeye Sterling

**Layer 1 of the 6 Layers of Agentic AI Governance — AI Discovery & Inventory.**
*"You can't secure what you can't see."*

**Owner:** MLRO (accountable) · Compliance Engineering (operational)
**Source of truth:** [`data/ai-assets.json`](../../data/ai-assets.json) (machine-readable; this page is the human view)
**Sibling registers:** [`prompt-lifecycle-register.md`](prompt-lifecycle-register.md) — what each surface is *told* to do (fingerprinted, version-controlled) · [`tool-connector-register.md`](tool-connector-register.md) — what may be *invoked*, by whom, with which credential
**Review cadence:** Quarterly, and on any change to model id, provider, prompt charter, or data flow.
**Last reviewed:** 2026-07-15

> **Scope note.** The Hawkeye Sterling RA **scoring engine** (`index.html`), the operations console
> (`console.html`), and every watcher (`fatf-watchdog`, `sanctions-watch`, `sanctions-screen`,
> regulatory-watch *detection*, the expiry notifier) are **deterministic, rules-based
> — not AI**, and are deliberately excluded from this register. Only generative-AI/LLM surfaces are
> inventoried here.

---

## Inventory

| ID | Asset | Provider / Models | Risk tier | EU AI Act class | Oversight | Status |
|----|-------|-------------------|-----------|-----------------|-----------|--------|
| `advisor` | **MLRO Advisor** (`netlify/functions/brain-soul.js` → `advisor.html`) | Anthropic — Claude (haiku/sonnet/opus by mode) | **MEDIUM** | Limited risk (transparency) | Human-in-the-loop | active |
| `reg-draft` | **Regulatory-Watch AI Draft** (`scripts/reg-draft.mjs`) | Anthropic — Claude | **LOW** | Minimal risk | Human-on-the-loop | optional (off unless `ANTHROPIC_API_KEY` set) |
| `ai-triage` | **Adverse-Media LLM Triage** (`ai.py`) | Anthropic — Claude (haiku, classification only) | **MEDIUM** | Minimal risk | Human-in-the-loop | runtime configuration not verifiable from the repository; code defaults OFF, while the third-party register records a 2026-07-16 owner attestation that `LLM_TRIAGE=1` was enabled; item 36 reconciles the DPA/runtime evidence |
| `github-compliance-agents` | **GitHub compliance agents** (135 profiles in `.github/agents/`) | GitHub Copilot — model chosen by GitHub, not pinned | **LOW** (public repository material only) | Minimal risk | Human-in-the-loop | profiles available; MLRO ratification pending; not approved for customer, employee or case data |

---

## 1. MLRO Advisor (`advisor`)

- **What it is:** An optional, on-request advisory assistant for the MLRO/Compliance Officer across
  AML/CFT, sanctions, operational and reporting questions. Served by `brain-soul.js` calling the
  Anthropic API (key held server-side, never in the browser). 16 personas; three modes (speed/
  balanced/deep) routing to Haiku/Sonnet/Opus respectively.
- **Risk tier — MEDIUM.** It is **decision support only**: it never decides, files, freezes, or
  records. The worst-case failure is a misleading suggestion, mitigated by mandatory MLRO review and
  the charter guardrails. It is therefore **not** an EU-AI-Act high-risk system — the human makes and
  records the compliance decision.
- **Agent classification:** Assistive generative-AI, **non-agentic** (no tools, no autonomous
  actions, no writes).
- **Controls:** `SOUL_CHARTER` (prohibitions P1–P10), refusal protocol, prompt-injection resistance,
  post-output tipping-off guard (Article 25, FDL 10/2025), abort budget derived from the platform execution cap (`ADVISOR_PLATFORM_CAP_MS`, default 10 s) so the guards always run, audit line on every
  response, CORS origin guard. **Assurance:** `test/advisor-assurance.test.js` (offline, in CI) and
  the key-gated live eval `scripts/advisor-eval.mjs` (weekly).
- **Data flow & retention:** transient; Anthropic API usage with no training on inputs; the function
  persists nothing server-side. See [`data-retention.md`](data-retention.md).

## 2. Regulatory-Watch AI Draft (`reg-draft`)

- **What it is:** An optional drafting aid inside the Regulatory Watch workflow. When a public
  regulatory source changes **and** `ANTHROPIC_API_KEY` is set, it drafts a proposed update for human
  review. It reads public regulatory text only — **no customer data**.
- **Risk tier — LOW.** Off by default; output is a reviewed draft committed for human ratification;
  **never auto-published** (detection is automatic, the wording change stays a reviewed decision).
- **Oversight:** human-on-the-loop — every draft is ratified or discarded in a commit/PR.

## 3. Adverse-Media LLM Triage (`ai-triage`)

- **What it is:** Grounded relevance/severity classification of real, pre-existing adverse-media
  headlines inside a screening run (`ai.py`). It judges provided text only; the raw headline and
  link are always attached, and no generative prose ever enters a filed report
  (`REPORT_ALLOW_LLM=0`).
- **Risk tier — MEDIUM.** When enabled it sends a subject's **name + one public headline** to the
  processor (a cross-border transfer of personal data). Code is fail-closed by default and requires
  explicit `LLM_TRIAGE=1` plus the API key. The repository does not prove the current production
  variable value: the third-party register records an owner attestation that it was enabled on
  2026-07-16, while the formal DPA execution block remains unresolved under open action 36. See
  [`../aims/anthropic-dpa-execution-pack.md`](../aims/anthropic-dpa-execution-pack.md).
- **Controls:** double gate (`ANTHROPIC_API_KEY` **and** `LLM_TRIAGE=1`), `GROUNDING_SYSTEM`
  prompt-security contract, in-code data minimisation (name + single headline only), degrade-loudly
  fallback to the deterministic path, mandatory MLRO review of every output.
- **Oversight:** human-in-the-loop — labels are decision support attached to raw evidence.

## 4. GitHub compliance agents (`github-compliance-agents`)

- **What it is:** 135 read-only assistant profiles for the repository's **Agents** tab on GitHub.
  Each explains or reviews one compliance subject using the firm's own policies and data files. They
  need the GitHub Copilot coding agent to be available to the account. They are separate from the
  screening engine's agents in `agents.py` and take no part in any screening run.
- **Risk tier — LOW, inside this scope only:** public repository material. **Never enter real customer,
  employee, transaction or case data.** The repository is public, and GitHub states that agent
  sessions are visible to anyone with access to the repository. This ban rests on operator discipline
  (risk R-21); there is no technical block on what a user types.
- **Controls:** read and search tools only, no automatic selection, one identical set of shared rules,
  a fingerprint per profile. `test/prompt-register.test.mjs` fails if any of these change.
- **Not verified:** the profiles have not been evaluated in a live GitHub session, the model GitHub
  uses is not pinned, and session retention is not recorded here. MLRO ratification is pending.
- **Kill switch:** disable the Copilot coding agent for this repository, or delete `.github/agents/`.

### Sanctions and TFS (11)

| Agent | What it does |
|---|---|
| [`sanctions-crypto-address-reviewer`](../../.github/agents/sanctions-crypto-address-reviewer.agent.md) | Reviews how digital asset addresses and related exposure are covered in screening. |
| [`sanctions-delisting-guide`](../../.github/agents/sanctions-delisting-guide.agent.md) | Reviews what the firm's files say about delisting, unfreezing and mistaken identity. |
| [`sanctions-eocn-list-updater`](../../.github/agents/sanctions-eocn-list-updater.agent.md) | Walks through the UAE local terrorist list update and review procedure. |
| [`sanctions-evasion-analyst`](../../.github/agents/sanctions-evasion-analyst.agent.md) | Reviews circumvention indicators for gold and precious metals and turns them into practical questions. |
| [`sanctions-false-positive-reviewer`](../../.github/agents/sanctions-false-positive-reviewer.agent.md) | Teaches how to prove that a name match is a different party and how to record the reasoning. |
| [`sanctions-freeze-procedure-guide`](../../.github/agents/sanctions-freeze-procedure-guide.agent.md) | Explains the freeze and reporting steps after a confirmed designation, in order. |
| [`sanctions-list-coverage-reviewer`](../../.github/agents/sanctions-list-coverage-reviewer.agent.md) | Checks which sanctions lists are loaded, which are fallback or manual, and where coverage is thin. |
| [`sanctions-ownership-rule-analyst`](../../.github/agents/sanctions-ownership-rule-analyst.agent.md) | Applies the policy's ownership and control test for sanctions to fictional company structures. |
| [`sanctions-partial-match-guide`](../../.github/agents/sanctions-partial-match-guide.agent.md) | Explains the partial name match route when a match can be neither confirmed nor excluded. |
| [`sanctions-tfs-analyst`](../../.github/agents/sanctions-tfs-analyst.agent.md) | Explains sanctions screening, match handling and targeted financial sanctions steps from the firm's own policy and procedures. |
| [`sanctions-vessel-reviewer`](../../.github/agents/sanctions-vessel-reviewer.agent.md) | Reviews how vessels, former vessel names and shipping routes are screened. |

### Customer due diligence (11)

| Agent | What it does |
|---|---|
| [`cdd-corporate-onboarding-guide`](../../.github/agents/cdd-corporate-onboarding-guide.agent.md) | Builds the due diligence checklist for onboarding a company customer. |
| [`cdd-document-quality-checker`](../../.github/agents/cdd-document-quality-checker.agent.md) | Explains how to check that identity, licence and ownership documents are valid, current and consistent. |
| [`cdd-enhanced-measures-planner`](../../.github/agents/cdd-enhanced-measures-planner.agent.md) | Plans enhanced due diligence measures that match the risk that triggered them. |
| [`cdd-exit-and-refusal-guide`](../../.github/agents/cdd-exit-and-refusal-guide.agent.md) | Explains what the policy requires when due diligence cannot be completed or a relationship must end. |
| [`cdd-individual-onboarding-guide`](../../.github/agents/cdd-individual-onboarding-guide.agent.md) | Builds the due diligence checklist for an individual customer, including walk-in buyers. |
| [`cdd-intermediary-reviewer`](../../.github/agents/cdd-intermediary-reviewer.agent.md) | Reviews reliance on agents, introducers and other third parties in due diligence. |
| [`cdd-periodic-review-planner`](../../.github/agents/cdd-periodic-review-planner.agent.md) | Explains customer review cycles by risk level and the events that bring a review forward. |
| [`cdd-simplified-eligibility-checker`](../../.github/agents/cdd-simplified-eligibility-checker.agent.md) | Tests whether a fictional case would meet the policy's conditions for simplified due diligence. |
| [`cdd-source-of-funds-reviewer`](../../.github/agents/cdd-source-of-funds-reviewer.agent.md) | Explains how to test source of funds for a transaction and what evidence supports it. |
| [`cdd-source-of-wealth-reviewer`](../../.github/agents/cdd-source-of-wealth-reviewer.agent.md) | Explains how to build and test a source of wealth picture for higher-risk customers. |
| [`kyc-cdd-reviewer`](../../.github/agents/kyc-cdd-reviewer.agent.md) | Builds and checks customer due diligence requirements: standard, simplified and enhanced, without using real customer files. |

### Beneficial ownership (4)

| Agent | What it does |
|---|---|
| [`ownership-register-guide`](../../.github/agents/ownership-register-guide.agent.md) | Reviews what the files say about beneficial owner registers and keeping them up to date. |
| [`ownership-related-party-analyst`](../../.github/agents/ownership-related-party-analyst.agent.md) | Reviews how directors, owners and connected companies are identified and screened. |
| [`ownership-trust-structure-analyst`](../../.github/agents/ownership-trust-structure-analyst.agent.md) | Explains beneficial ownership in trusts and similar arrangements using fictional examples. |
| [`ubo-ownership-analyst`](../../.github/agents/ubo-ownership-analyst.agent.md) | Works through ownership and control structures to explain beneficial owner identification and related-party screening. |

### PEPs and adverse media (10)

| Agent | What it does |
|---|---|
| [`adverse-media-reviewer`](../../.github/agents/adverse-media-reviewer.agent.md) | Reviews how adverse media is searched, graded and recorded, and helps improve search terms and assessment steps. |
| [`media-allegation-stage-guide`](../../.github/agents/media-allegation-stage-guide.agent.md) | Explains how to record the difference between allegation, investigation, charge, conviction and acquittal. |
| [`media-identity-resolution-guide`](../../.github/agents/media-identity-resolution-guide.agent.md) | Explains how to decide whether a news story concerns the same person or company. |
| [`media-search-language-reviewer`](../../.github/agents/media-search-language-reviewer.agent.md) | Reviews adverse media search terms across languages and suggests missing ones. |
| [`media-source-credibility-reviewer`](../../.github/agents/media-source-credibility-reviewer.agent.md) | Reviews how news sources are ranked and how weak sources are handled. |
| [`media-triage-control-reviewer`](../../.github/agents/media-triage-control-reviewer.agent.md) | Reviews the controls around automatic grading of adverse media. |
| [`pep-family-associate-guide`](../../.github/agents/pep-family-associate-guide.agent.md) | Explains how family members and close associates of PEPs are treated. |
| [`pep-former-official-guide`](../../.github/agents/pep-former-official-guide.agent.md) | Explains how to treat people who have left public office. |
| [`pep-source-coverage-reviewer`](../../.github/agents/pep-source-coverage-reviewer.agent.md) | Reviews which PEP sources are used, how current they are and where coverage is weak. |
| [`pep-specialist`](../../.github/agents/pep-specialist.agent.md) | Explains PEP, family member and close associate handling, and what the PEP detection can and cannot find. |

### Transaction monitoring (11)

| Agent | What it does |
|---|---|
| [`monitoring-alert-quality-reviewer`](../../.github/agents/monitoring-alert-quality-reviewer.agent.md) | Reviews alert explanations, prioritisation and closing notes. |
| [`monitoring-cash-activity-analyst`](../../.github/agents/monitoring-cash-activity-analyst.agent.md) | Reviews controls for cash purchases and sales of precious metals. |
| [`monitoring-customer-profile-analyst`](../../.github/agents/monitoring-customer-profile-analyst.agent.md) | Explains how to compare actual activity with a customer's expected profile. |
| [`monitoring-data-gap-reviewer`](../../.github/agents/monitoring-data-gap-reviewer.agent.md) | Reviews the missing transaction feed and the controls that compensate for it. |
| [`monitoring-rapid-resale-analyst`](../../.github/agents/monitoring-rapid-resale-analyst.agent.md) | Reviews quick buy-and-sell patterns and trades that make no economic sense. |
| [`monitoring-refund-and-reversal-analyst`](../../.github/agents/monitoring-refund-and-reversal-analyst.agent.md) | Reviews refunds, cancelled orders and overpayments as possible laundering patterns. |
| [`monitoring-rule-tuning-reviewer`](../../.github/agents/monitoring-rule-tuning-reviewer.agent.md) | Reviews proposed changes to monitoring thresholds and their effect on missed cases. |
| [`monitoring-structuring-analyst`](../../.github/agents/monitoring-structuring-analyst.agent.md) | Explains and tests detection of payments split to stay below a threshold. |
| [`monitoring-third-party-payment-analyst`](../../.github/agents/monitoring-third-party-payment-analyst.agent.md) | Reviews risks and rules for payments made or received by someone other than the customer. |
| [`monitoring-wire-transfer-reviewer`](../../.github/agents/monitoring-wire-transfer-reviewer.agent.md) | Reviews required originator and beneficiary information and red flags in transfers. |
| [`transaction-monitoring-analyst`](../../.github/agents/transaction-monitoring-analyst.agent.md) | Reviews monitoring rules and typologies for a precious-metals dealer and finds coverage gaps. |

### STR, goAML and DPMSR (9)

| Agent | What it does |
|---|---|
| [`dpmsr-filing-quality-reviewer`](../../.github/agents/dpmsr-filing-quality-reviewer.agent.md) | Reviews the preparation checklist and common errors for threshold reports. |
| [`dpmsr-linked-transaction-analyst`](../../.github/agents/dpmsr-linked-transaction-analyst.agent.md) | Explains when several dealer transactions should be treated as linked for threshold reporting. |
| [`dpmsr-threshold-checker`](../../.github/agents/dpmsr-threshold-checker.agent.md) | Explains threshold-based dealer reporting, including linked transactions, with worked fictional examples. |
| [`str-escalation-guide`](../../.github/agents/str-escalation-guide.agent.md) | Explains how staff raise a concern to the MLRO and what happens next. |
| [`str-goaml-guide`](../../.github/agents/str-goaml-guide.agent.md) | Explains the internal escalation and suspicious transaction report preparation steps without handling any real report. |
| [`str-narrative-coach`](../../.github/agents/str-narrative-coach.agent.md) | Teaches clear suspicious transaction narratives through fictional examples only. |
| [`str-no-action-record-guide`](../../.github/agents/str-no-action-record-guide.agent.md) | Explains how to record a decision not to file a report. |
| [`str-red-flag-library-reviewer`](../../.github/agents/str-red-flag-library-reviewer.agent.md) | Reviews the suspicion indicators for duplicates, gaps and unclear wording. |
| [`str-tipping-off-reviewer`](../../.github/agents/str-tipping-off-reviewer.agent.md) | Reviews procedures and templates for wording that could reveal a suspicion or report. |

### Proliferation financing (5)

| Agent | What it does |
|---|---|
| [`pf-dual-use-goods-guide`](../../.github/agents/pf-dual-use-goods-guide.agent.md) | Explains where controlled goods could matter to a metals dealer and what the files do not cover. |
| [`pf-end-use-reviewer`](../../.github/agents/pf-end-use-reviewer.agent.md) | Prepares questions about who will use goods, where and for what purpose. |
| [`pf-risk-assessment-reviewer`](../../.github/agents/pf-risk-assessment-reviewer.agent.md) | Reviews whether proliferation financing has its own risk assessment and controls. |
| [`pf-trade-route-analyst`](../../.github/agents/pf-trade-route-analyst.agent.md) | Reviews shipping routes, transit points and intermediaries for proliferation and diversion risk. |
| [`proliferation-financing-analyst`](../../.github/agents/proliferation-financing-analyst.agent.md) | Covers proliferation financing risk factors, end-use questions, dual-use concerns and sanctions evasion routes. |

### Responsible sourcing (10)

| Agent | What it does |
|---|---|
| [`responsible-sourcing-auditor`](../../.github/agents/responsible-sourcing-auditor.agent.md) | Checks gold supply-chain due diligence against the responsible sourcing policy, from supplier onboarding to provenance. |
| [`sourcing-annual-report-planner`](../../.github/agents/sourcing-annual-report-planner.agent.md) | Plans the contents and evidence for the annual responsible sourcing report. |
| [`sourcing-artisanal-mining-guide`](../../.github/agents/sourcing-artisanal-mining-guide.agent.md) | Explains the policy's treatment of artisanal and small-scale mined gold. |
| [`sourcing-audit-preparation-guide`](../../.github/agents/sourcing-audit-preparation-guide.agent.md) | Prepares evidence for an independent responsible sourcing audit. |
| [`sourcing-chain-of-custody-reviewer`](../../.github/agents/sourcing-chain-of-custody-reviewer.agent.md) | Explains how to follow metal from origin to receipt and find missing links. |
| [`sourcing-conflict-area-analyst`](../../.github/agents/sourcing-conflict-area-analyst.agent.md) | Reviews how conflict-affected and high-risk areas are identified for sourcing. |
| [`sourcing-grievance-process-reviewer`](../../.github/agents/sourcing-grievance-process-reviewer.agent.md) | Reviews the channel for supply-chain complaints and concerns. |
| [`sourcing-provenance-document-checker`](../../.github/agents/sourcing-provenance-document-checker.agent.md) | Explains how to check assay, invoice, export and transport documents against each other. |
| [`sourcing-recycled-gold-reviewer`](../../.github/agents/sourcing-recycled-gold-reviewer.agent.md) | Reviews controls for scrap and recycled gold, including false recycling claims. |
| [`sourcing-supplier-onboarding-guide`](../../.github/agents/sourcing-supplier-onboarding-guide.agent.md) | Builds the know-your-supplier checklist for gold and precious metals suppliers. |

### Risk and country risk (12)

| Agent | What it does |
|---|---|
| [`country-fatf-change-analyst`](../../.github/agents/country-fatf-change-analyst.agent.md) | Explains how a FATF list change should flow into ratings, reviews and customer checks. |
| [`country-organised-crime-analyst`](../../.github/agents/country-organised-crime-analyst.agent.md) | Reviews organised crime indicators and their relevance to gold trading risk. |
| [`country-risk-analyst`](../../.github/agents/country-risk-analyst.agent.md) | Reviews country risk ratings and the FATF, sanctions and conflict sources behind them. |
| [`country-tax-and-secrecy-analyst`](../../.github/agents/country-tax-and-secrecy-analyst.agent.md) | Reviews corporate secrecy and tax-related country indicators and how they affect ratings. |
| [`risk-appetite-monitor`](../../.github/agents/risk-appetite-monitor.agent.md) | Compares recorded risk indicators with the approved appetite and escalation rules. |
| [`risk-assessment-specialist`](../../.github/agents/risk-assessment-specialist.agent.md) | Reviews customer and business-wide risk assessment, scoring logic and risk appetite. |
| [`risk-business-wide-assessor`](../../.github/agents/risk-business-wide-assessor.agent.md) | Structures the firm-wide risk assessment across customers, products, countries, channels and delivery. |
| [`risk-control-effectiveness-reviewer`](../../.github/agents/risk-control-effectiveness-reviewer.agent.md) | Tests whether recorded controls are designed well and proven to work. |
| [`risk-customer-rating-explainer`](../../.github/agents/risk-customer-rating-explainer.agent.md) | Explains in plain English how a customer rating is calculated. |
| [`risk-delivery-channel-analyst`](../../.github/agents/risk-delivery-channel-analyst.agent.md) | Reviews risk from remote, face-to-face and intermediary sales channels. |
| [`risk-new-product-assessor`](../../.github/agents/risk-new-product-assessor.agent.md) | Assesses compliance risk before a new product, service or delivery channel starts. |
| [`risk-override-reviewer`](../../.github/agents/risk-override-reviewer.agent.md) | Reviews the rules for changing a calculated risk rating by hand. |

### Regulation and policy (12)

| Agent | What it does |
|---|---|
| [`policy-approval-status-reviewer`](../../.github/agents/policy-approval-status-reviewer.agent.md) | Checks which policies are draft, approved or due for review. |
| [`policy-consistency-checker`](../../.github/agents/policy-consistency-checker.agent.md) | Finds conflicting numbers, roles, deadlines and definitions across policies. |
| [`policy-gap-analyst`](../../.github/agents/policy-gap-analyst.agent.md) | Compares obligations with policies to find duties that no policy covers. |
| [`policy-plain-english-editor`](../../.github/agents/policy-plain-english-editor.agent.md) | Rewrites compliance text so staff can understand it without changing the duty. |
| [`policy-reviewer`](../../.github/agents/policy-reviewer.agent.md) | Reviews compliance policies for gaps, contradictions, unclear duties and outdated references. |
| [`regulatory-calendar-planner`](../../.github/agents/regulatory-calendar-planner.agent.md) | Reviews recurring compliance deadlines, owners and dependencies. |
| [`regulatory-change-tracker`](../../.github/agents/regulatory-change-tracker.agent.md) | Assesses how a regulatory change affects policies, obligations, code and training, and drafts an impact note. |
| [`regulatory-circular-summariser`](../../.github/agents/regulatory-circular-summariser.agent.md) | Summarises regulatory text already held in the repository into plain-English duties. |
| [`regulatory-citation-checker`](../../.github/agents/regulatory-citation-checker.agent.md) | Checks that policies and procedures cite current instruments correctly. |
| [`regulatory-obligation-mapper`](../../.github/agents/regulatory-obligation-mapper.agent.md) | Maps each legal duty to an owner, control, evidence and review date. |
| [`regulatory-penalty-risk-analyst`](../../.github/agents/regulatory-penalty-risk-analyst.agent.md) | Explains recorded penalty instruments and which control gaps could create exposure. |
| [`regulatory-supervisor-directory-guide`](../../.github/agents/regulatory-supervisor-directory-guide.agent.md) | Explains which authority is recorded for each compliance subject and report. |

### Audit and inspection (10)

| Agent | What it does |
|---|---|
| [`audit-cdd-file-test-designer`](../../.github/agents/audit-cdd-file-test-designer.agent.md) | Designs a customer file review test without using customer files. |
| [`audit-corrective-action-reviewer`](../../.github/agents/audit-corrective-action-reviewer.agent.md) | Reviews whether corrective actions address the cause and have proof of completion. |
| [`audit-finding-writer`](../../.github/agents/audit-finding-writer.agent.md) | Structures audit findings so facts, cause and recommendation are clear. |
| [`audit-goaml-control-tester`](../../.github/agents/audit-goaml-control-tester.agent.md) | Designs tests for report timing, quality, access and filing records. |
| [`audit-sampling-planner`](../../.github/agents/audit-sampling-planner.agent.md) | Plans samples for compliance testing and explains their limits. |
| [`audit-tfs-control-tester`](../../.github/agents/audit-tfs-control-tester.agent.md) | Designs audit tests for sanctions screening, freezing and reporting controls. |
| [`inspection-evidence-pack-planner`](../../.github/agents/inspection-evidence-pack-planner.agent.md) | Plans a clear evidence pack for a supervisor's request. |
| [`inspection-interview-coach`](../../.github/agents/inspection-interview-coach.agent.md) | Prepares staff for supervisory questions using honest, evidence-based answers. |
| [`inspection-readiness-auditor`](../../.github/agents/inspection-readiness-auditor.agent.md) | Prepares for a supervisory inspection by testing whether evidence exists for each obligation. |
| [`internal-audit-tester`](../../.github/agents/internal-audit-tester.agent.md) | Designs independent audit tests for compliance controls, with sampling, evidence and corrective actions. |

### Records and privacy (7)

| Agent | What it does |
|---|---|
| [`privacy-breach-response-guide`](../../.github/agents/privacy-breach-response-guide.agent.md) | Explains the recorded steps after personal data is exposed or sent to the wrong place. |
| [`privacy-data-minimisation-reviewer`](../../.github/agents/privacy-data-minimisation-reviewer.agent.md) | Reviews whether each compliance process uses only the personal data it needs. |
| [`privacy-public-log-reviewer`](../../.github/agents/privacy-public-log-reviewer.agent.md) | Reviews workflow code for anything that could print personal data in public logs. |
| [`privacy-transfer-reviewer`](../../.github/agents/privacy-transfer-reviewer.agent.md) | Reviews where personal data leaves the country and what agreement supports it. |
| [`records-privacy-reviewer`](../../.github/agents/records-privacy-reviewer.agent.md) | Reviews record retention, retrieval, deletion and personal data handling. |
| [`records-retention-calculator`](../../.github/agents/records-retention-calculator.agent.md) | Calculates example retention end dates from the policy's starting events. |
| [`records-retrieval-test-designer`](../../.github/agents/records-retrieval-test-designer.agent.md) | Designs a test that records can be found and produced on time. |

### Training and culture (7)

| Agent | What it does |
|---|---|
| [`compliance-training-builder`](../../.github/agents/compliance-training-builder.agent.md) | Creates role-based AML, sanctions and dealer training, quizzes and fictional case studies from firm policies. |
| [`culture-conflict-of-interest-reviewer`](../../.github/agents/culture-conflict-of-interest-reviewer.agent.md) | Reviews conflict declarations, approval and separation of duties. |
| [`culture-whistleblowing-reviewer`](../../.github/agents/culture-whistleblowing-reviewer.agent.md) | Reviews how staff can raise concerns safely and how retaliation is prevented. |
| [`training-board-briefing-builder`](../../.github/agents/training-board-briefing-builder.agent.md) | Prepares short compliance briefings for Board members from recorded evidence. |
| [`training-counter-staff-coach`](../../.github/agents/training-counter-staff-coach.agent.md) | Trains sales staff on identification, cash, warning signs and escalation. |
| [`training-needs-analyst`](../../.github/agents/training-needs-analyst.agent.md) | Compares role duties with training topics and recorded competence requirements. |
| [`training-sanctions-quiz-builder`](../../.github/agents/training-sanctions-quiz-builder.agent.md) | Creates sanctions quizzes at beginner, practitioner and management levels. |

### Governance (5)

| Agent | What it does |
|---|---|
| [`governance-continuity-reviewer`](../../.github/agents/governance-continuity-reviewer.agent.md) | Reviews how screening and reporting continue during staff absence or system failure. |
| [`governance-incident-reviewer`](../../.github/agents/governance-incident-reviewer.agent.md) | Reviews compliance control failures, causes and prevention without exposing case data. |
| [`governance-kri-reviewer`](../../.github/agents/governance-kri-reviewer.agent.md) | Reviews compliance indicators for usefulness, thresholds and missing data. |
| [`governance-outsourcing-reviewer`](../../.github/agents/governance-outsourcing-reviewer.agent.md) | Reviews vendor due diligence, contracts, oversight and exit plans. |
| [`governance-role-separation-reviewer`](../../.github/agents/governance-role-separation-reviewer.agent.md) | Reviews whether compliance duties are independent from sales and from self-review. |

### AI governance (5)

| Agent | What it does |
|---|---|
| [`ai-bias-reviewer`](../../.github/agents/ai-bias-reviewer.agent.md) | Reviews whether AI-supported compliance work treats names, languages and nationalities fairly. |
| [`ai-governance-reviewer`](../../.github/agents/ai-governance-reviewer.agent.md) | Reviews AI use against the AI register, intake gate, risk register and human oversight rules. |
| [`ai-incident-guide`](../../.github/agents/ai-incident-guide.agent.md) | Explains what to do when an AI tool gives harmful, false or confidential output. |
| [`ai-output-verification-guide`](../../.github/agents/ai-output-verification-guide.agent.md) | Teaches staff how to check AI answers before using them in compliance work. |
| [`ai-use-case-intake-guide`](../../.github/agents/ai-use-case-intake-guide.agent.md) | Helps complete the AI approval form without filling in decisions that belong to people. |

### Screening quality (6)

| Agent | What it does |
|---|---|
| [`screening-company-name-reviewer`](../../.github/agents/screening-company-name-reviewer.agent.md) | Reviews company suffixes, former names, branches and abbreviations in name matching. |
| [`screening-failure-mode-reviewer`](../../.github/agents/screening-failure-mode-reviewer.agent.md) | Reviews how screening behaves when a list, network or customer record fails. |
| [`screening-gap-checklist-reviewer`](../../.github/agents/screening-gap-checklist-reviewer.agent.md) | Reviews progress against the screening gap checklist and the evidence for each item. |
| [`screening-quality-reviewer`](../../.github/agents/screening-quality-reviewer.agent.md) | Reviews name-matching accuracy, missed-match risk, false positives and list coverage using the benchmarks. |
| [`screening-transliteration-reviewer`](../../.github/agents/screening-transliteration-reviewer.agent.md) | Reviews name spelling variants across Arabic, Cyrillic, Greek and other scripts. |
| [`screening-whitelist-reviewer`](../../.github/agents/screening-whitelist-reviewer.agent.md) | Reviews rules that suppress repeat alerts so a real match is not hidden. |

---

## Onboarding a new AI surface (process)

Before any new AI/LLM capability is deployed it **must**:

1. Be added to [`data/ai-assets.json`](../../data/ai-assets.json) with an owner and a **risk tier**.
2. Be classified (agentic vs assistive; EU AI Act tier) and have its data flow + retention documented.
3. Have guardrails and an **assurance test** (extend `test/advisor-assurance.test.js`) before merge.
4. Be reflected in the 6-layer mapping
   ([`agentic-ai-governance-6layers-2026.md`](agentic-ai-governance-6layers-2026.md)).

This register is the control that prevents **Shadow AI** — undocumented AI running in production.
