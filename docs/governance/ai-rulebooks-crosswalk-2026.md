# AI Rulebooks, Standards & Security Taxonomies — Applicability Crosswalk (2026)

Extends the existing framework set to the rulebooks that were **not yet
assessed anywhere in this repository**: ISO/IEC 27001, ISO/IEC 23894 / 42005 /
22989, OSFI Guideline E-23, California SB 53, EU AI Act Arts. 68–69, the OWASP
LLM and Agentic Top 10 lists, the EU cyber-resilience acts (NIS2, DORA, CRA),
the non-EU AI laws, and the UNESCO / G7 Hiroshima principles. Each one gets an
**applicability determination first** (does it bind this system, and why), then
a mapping to controls that already exist, then the gaps, stated plainly.

Companion documents (not repeated here):
[`ai-frameworks-crosswalk-2026.md`](ai-frameworks-crosswalk-2026.md) (Turing
FAST/SUM, operational stack) ·
[`nist-ai-rmf-mapping-2026.md`](nist-ai-rmf-mapping-2026.md) ·
[`iso-42001-soa-2026.md`](iso-42001-soa-2026.md) ·
[`eu-ai-act-assessment-2026.md`](eu-ai-act-assessment-2026.md) ·
[`uae-ai-data-laws-2026.md`](uae-ai-data-laws-2026.md).

**Owner:** MLRO · Compliance Engineering · **Prepared:** 2026-10-08 by the
maintainer, for MLRO ratification (no MLRO sign-off is recorded or implied by
this document) · **Cadence:** annual, or when a §1 trigger fires.

> **Scope.** As in the companion crosswalks: the AI surfaces are the LLM Advisor
> (`netlify/functions/brain-soul.js`), the opt-in LLM triage paths in `ai.py`
> (default off, `LLM_TRIAGE=0`), and the MCP server (`mcp_server.py` /
> `mcp_tools.py`) with its bounded coordinator (`agent_orchestrator.py`). The
> deterministic risk and screening engines are governed as AML/CFT controls,
> not as AI systems ([ADR-001](adr-001-deterministic-vs-learned.md)). The binding
> obligations remain UAE FDL 10/2025, Cabinet Resolution 134/2025, the PDPL and
> FATF standards; everything below is assessed **voluntarily** unless §1 says
> otherwise.

## 1. Applicability determinations

| Rulebook | Type | Binds this system? | Basis for the determination | Re-trigger |
|---|---|---|---|---|
| ISO/IEC 27001:2022 | Certifiable ISMS standard | **No** — voluntary; no certification is held or claimed | Not mandated for a UAE DPMS by FDL 10/2025 | A customer, bank or regulator requires ISO 27001 certification |
| ISO/IEC 23894:2023 | AI risk-management guidance | No — guidance | Used with ISO 31000; complements ISO/IEC 42001 | — |
| ISO/IEC 42005:2025 | AI system impact-assessment guidance | No — guidance | Applies to organisations developing, providing or using AI | — |
| ISO/IEC 22989:2022 | AI concepts & terminology | No — vocabulary | Reference vocabulary for the other standards | — |
| OSFI Guideline E-23 (final 11 Sep 2025; effective 1 May 2027) | Canadian prudential model-risk guideline | **No** | Applies to Canadian federally regulated financial institutions; Hawkeye Sterling LLC is a UAE dealer | Any Canadian FRFI relationship that flows E-23 duties down by contract |
| California SB 53 — Transparency in Frontier AI Act (signed 29 Sep 2025; core duties from 1 Jan 2026) | US state statute | **No** | Applies to *frontier developers* that train foundation models above 10²⁶ operations (heaviest duties: >US$500 m revenue). This system trains no model; it consumes a vendor model via API | The firm trains or fine-tunes a foundation model at that compute scale (not foreseeable) |
| EU AI Act Arts. 68–69 (Regulation (EU) 2024/1689) | Union governance provisions | **No** — addressed to the Commission and Member States, not to providers or deployers | Art. 68 sets up the scientific panel; Art. 69 lets Member States call on its experts for enforcement | Covered by the EU AI Act triggers in [`eu-ai-act-assessment-2026.md`](eu-ai-act-assessment-2026.md) §7 |
| OWASP Top 10 for LLM Applications (2025) | Security taxonomy | No — voluntary | Threat checklist for LLM applications | — |
| OWASP Top 10 for Agentic Applications (2026, ASI01–ASI10) | Security taxonomy | No — voluntary | Extends the LLM list to agents and tool use | — |
| NIS2 — Directive (EU) 2022/2555 | EU cybersecurity directive | **No** | Applies to essential/important entities in the EU; no EU establishment | EU establishment or EU-regulated customer flow-down |
| DORA — Regulation (EU) 2022/2554 (applies from 17 Jan 2025) | EU financial-sector ICT resilience | **No** | Applies to EU financial entities and their critical ICT third parties | Same as NIS2 |
| Cyber Resilience Act — Regulation (EU) 2024/2847 (main application 11 Dec 2027) | EU product cybersecurity | **No** | Applies to products with digital elements placed on the EU market; the app is not sold in the EU | Distributing the software as a product in the EU |
| South Korea AI Basic Act (in force 22 Jan 2026) · Japan AI Promotion Act (passed 28 May 2025) · China Interim Measures for Generative AI Services (2023) | National AI laws | **No** | No product, users or market in those jurisdictions | Offering the system to users in those jurisdictions |
| Council of Europe Framework Convention on AI (CETS No. 225; opened for signature 5 Sep 2024) | Treaty binding on states | **No** — binds ratifying states, not this firm directly | The UAE is not a Council of Europe member. *Entry-into-force status was not confirmed from an official source while this document was written; check the CoE Treaty Office before citing it.* | — |
| GDPR · CCPA · Brazil LGPD · India DPDP Act 2023 | Data-protection laws | **No** on current facts | No EU/California/Brazil/India data subjects are processed as a target market; UAE PDPL governs (see [`dpia-2026.md`](dpia-2026.md)) | A customer or UBO who is a data subject protected by one of these laws, which needs a per-case DPO view |
| Colorado SB 26-189 (signed 14 May 2026; effective 1 Jan 2027; replaces SB 24-205, which never took effect) | US state statute | **No** | Covers automated decision-making technology in consequential decisions affecting Colorado consumers; this firm has none. Summarised from law-firm alerts, so check the enacted text before relying on specifics | A Colorado consumer or counterparty |
| Brazil PL 2338/2023 | Bill, **not law** | **No** | Passed the Senate 10 Dec 2024; still pending in the Chamber of Deputies (latest status from a single secondary source) | Enactment plus a Brazilian market |
| Saudi SDAIA AI Ethics Principles (adopted 14 Sep 2023) | National principles; risk-tiered | **No** | Apply to entities designing, deploying or using AI in Saudi Arabia; this firm has no Saudi operations | A Saudi establishment or customer base |
| Singapore Model AI Governance Framework · AI Verify testing toolkit · Japan AI Guidelines for Business v1.1 (METI/MIC, 28 Mar 2025) · UK principles-based approach | Soft law / voluntary tools | No | Guidance with no statute behind it; useful only as benchmarks. *The UK entry was taken from the operator's infographic and not independently verified in this pass* | — |
| UNESCO Recommendation on the Ethics of AI (23 Nov 2021) · G7 Hiroshima Process Code of Conduct (30 Oct 2023) | Non-binding principles | No | The Hiroshima Code addresses organisations **developing** advanced AI; this firm is a deployer | — |

**Conclusion.** None of these rulebooks binds the system today. The value is the
benchmark: §§2–7 show which of their expectations the existing controls already
meet, and §8 lists the gaps a reviewer would raise.

## 1A. Further instruments assessed on 2026-12-01

Seventeen instruments that no document in this repository mentioned before
this date, found by searching `docs/` for each one by name. Added by the
maintainer for MLRO ratification; **no MLRO sign-off is recorded or implied**.
Each title, issuer and date was read from the source listed under
[Sources](#sources) on 2026-12-01. Nothing here was checked against the full
text of a paid standard: the ISO/IEC entries rest on the ISO catalogue
abstracts only.

This section records **applicability and where an existing control
corresponds**. It is not a conformity assessment, and it does not show that the
system is aligned with, compliant with or certified against any of them.

| Instrument | Type | Binds this system? | Basis for the determination | Corresponding material here |
|---|---|---|---|---|
| FATF — *Opportunities and Challenges of New Technologies for AML/CFT* (July 2021) | FATF report (not a Recommendation or Interpretive Note) | **No** — a report; it creates no obligation by itself | Covers artificial intelligence and natural-language processing in AML/CFT, the regulatory and operational challenges, and unintended consequences; its concluding remarks warn of financial exclusion and of human-rights effects from misguided reliance on new technology | The sector-specific benchmark for this system. Decision-support only, with the MLRO deciding ([`ai-policy.md`](ai-policy.md)); degrade-loudly screening; [`../aims/in-domain-aml-coverage.md`](../aims/in-domain-aml-coverage.md). Not mapped paragraph by paragraph: G-8 |
| NIST AI 600-1 — *AI RMF: Generative Artificial Intelligence Profile* (26 July 2024) | Voluntary companion profile to NIST AI RMF 1.0 | No — voluntary | Applies the AI RMF to generative AI; relevant to the LLM Advisor and the opt-in LLM triage | [`nist-ai-rmf-mapping-2026.md`](nist-ai-rmf-mapping-2026.md) maps AI RMF 1.0 and does not mention this profile: G-9 |
| UAE *AI Ethics Principles and Guidelines* (December 2022, issued by the office of the UAE Minister of State for Artificial Intelligence) | UAE national guidance | No — described as voluntary and non-binding by the secondary source read; the primary PDF is on `ai.gov.ae` | The home-jurisdiction ethics guidance. It predates the 2024 UAE Charter, which [`uae-ai-charter-mapping-2026.md`](uae-ai-charter-mapping-2026.md) already maps | No mapping to these guidelines exists, and the AI Office's self-assessment tool has not been run: G-10 |
| ISO/IEC 42006:2025 | Requirements for bodies that audit and certify AI management systems | **No** — addressed to certification and accreditation bodies, not to this firm | Supplements ISO/IEC 17021-1 for audits against ISO/IEC 42001 | Relevant only if ISO/IEC 42001 certification is ever sought: the certification body should be accredited against it. No certification is held or claimed |
| ISO/IEC 5338:2023 | AI system life-cycle processes | No — voluntary | Defines life-cycle processes for AI systems based on machine learning and heuristic systems | [`operational-ai-governance-lifecycle.md`](operational-ai-governance-lifecycle.md); [`../aims/decommissioning.md`](../aims/decommissioning.md) |
| ISO/IEC 38507:2022 | Guidance for governing bodies on the use of AI | No — guidance | Addressed to members of an organisation's governing body | [`../../GOVERNANCE.md`](../../GOVERNANCE.md); [`ai-governance-committee-charter.md`](ai-governance-committee-charter.md); [`../aims/management-review.md`](../aims/management-review.md) |
| ISO/IEC TR 24027:2021 | Technical report on bias in AI systems and AI-aided decision making | No — technical report | Describes measurement techniques and methods for assessing bias | [`../aims/bias-fairness-testing.md`](../aims/bias-fairness-testing.md) |
| ISO/IEC TR 24028:2020 | Technical report: overview of trustworthiness in AI | No — technical report | Surveys transparency, explainability and controllability approaches; it does not specify levels of trustworthiness | [`explainability-statement-2026.md`](explainability-statement-2026.md); [`../aims/runtime-monitoring.md`](../aims/runtime-monitoring.md) |
| ISO/IEC 25059:2023 | Quality model for AI systems (SQuaRE extension) | No — voluntary | Product-quality and quality-in-use model for AI systems. The ISO catalogue listed a revision at final-draft stage on 2026-12-01 | [`model-validation-2026.md`](model-validation-2026.md) |
| ISO/IEC 5259-1:2024 (first part of the ISO/IEC 5259 series) | Data quality for analytics and machine learning | No — voluntary | Framework for assessing data quality across the data life cycle | [`../aims/data-quality-plan.md`](../aims/data-quality-plan.md) |
| UN General Assembly resolution 78/265 — *Seizing the opportunities of safe, secure and trustworthy artificial intelligence systems for sustainable development* (adopted 21 March 2024 without a vote) | Non-binding resolution | **No** — addressed to Member States; paragraph 9 *encourages* the private sector to adhere to applicable law and act in line with the UN Guiding Principles on Business and Human Rights | Covers AI systems in the non-military domain across their life cycle | [`stakeholder-impact-assessment-2026.md`](stakeholder-impact-assessment-2026.md) |
| Global Digital Compact (Annex I to the Pact for the Future, resolution 79/1, adopted 22 September 2024) | Intergovernmental commitment | **No** — commitments by states | Objective 5 concerns international governance of AI | — |
| Bletchley Declaration (AI Safety Summit, 1–2 November 2023) | Political declaration by attending countries | **No** — a declaration by states. The United Arab Emirates is among the countries listed | Concerns risks from frontier AI | — |
| Texas Responsible Artificial Intelligence Governance Act, HB 149 (effective 1 January 2026) | US state statute | **No** | Regulates the use of AI systems in Texas; this firm has no Texas operations, users or market | Re-trigger: a Texas establishment, customer or counterparty |
| Australia — *Guidance for AI Adoption* (published 21 October 2025; it evolves the Voluntary AI Safety Standard) | Voluntary national guidance | No | Six essential practices for Australian organisations | Benchmark only |
| India — *AI Governance Guidelines* (November 2025, Ministry of Electronics and Information Technology) | National guidelines | No | No Indian establishment or market. Whether any part is binding was not confirmed from the text | Re-trigger: an Indian establishment or customer base |
| Canada — Artificial Intelligence and Data Act (Part 3 of Bill C-27) | Bill, **not law** | **No** | Bill C-27 belonged to the 44th Parliament, 1st session, which ended on 6 January 2025; a secondary source reports that the bill died on the order paper | Do not cite it as law |

**Conclusion.** None of the seventeen binds the system. Three matter as
benchmarks and are not yet mapped in detail: the FATF report, the NIST
generative-AI profile and the UAE ethics guidelines (G-8 to G-10 in §8).

## 2. Security and data access — ISO/IEC 27001:2022 (benchmark)

*The question this answers: who can access it?* Mapped by Annex A theme (the
2022 edition groups its controls as organisational, people, physical and
technological).

| Expectation | Existing control (evidence) | Status |
|---|---|---|
| Access control | Opt-in server-verified OIDC with role mapping (`netlify/functions/_identity.js`, `test/identity.test.js`); shared-token gate; MCP coordinator role gate (`agent_orchestrator.py` `APPROVED_ROLES`) | 🟡 OIDC defaults **off** until an IdP and MLRO-approved role mapping exist |
| Information security / secure development | Pure-`'self'` CSP + Trusted Types (`netlify.toml`, `test/csp.test.mjs`); CodeQL, Semgrep, gitleaks, osv-scanner, ZAP DAST ([`../security/tooling-reference.md`](../security/tooling-reference.md)); [repository hardening](github-repository-hardening.md) | ✅ |
| Data protection | AES-GCM encryption of the at-rest store (`app.js`); pre-egress identifier guard for the Advisor (`netlify/functions/_data-boundary.js`); retention ([`data-retention.md`](data-retention.md)) | 🟡 the egress guard defaults to *audit*, not *block* |
| Logging & integrity | SHA-256 hash-chained activity log (`app.js`); MCP audit trail that never records argument values (`test/mcp_tools_test.py`) | ✅ |
| Supplier relationships | [`../aims/third-party-register.md`](../aims/third-party-register.md); [`ai-vendor-assurance.md`](ai-vendor-assurance.md) | ✅ |
| Backup & continuity | [`backup-recovery.md`](backup-recovery.md); [`../aims/bcp.md`](../aims/bcp.md) | 🟡 first second-operator drill outstanding (open action 44) |
| Physical controls | Inherited from the hosting providers (Netlify, GitHub); no premises-hosted infrastructure | Inherited |
| ISMS clauses 4–10 (scope, risk treatment, Statement of Applicability, internal audit, management review) | Partly met **through the AIMS**: [`../aims/internal-audit.md`](../aims/internal-audit.md), [`../aims/management-review.md`](../aims/management-review.md) | 🟡 a **draft** Annex A Statement of Applicability now exists: [`iso-27001-soa-draft-2026.md`](iso-27001-soa-draft-2026.md) (not approved; §8 gap G-1) |

## 3. AI management, risk and impact — ISO/IEC 23894 · 42005 · 22989

| Standard | Closest existing artefact | Status |
|---|---|---|
| ISO/IEC 23894 (AI risk management, ISO 31000 process) | [`../aims/ai-risk-register.md`](../aims/ai-risk-register.md) (R-01…R-20) · [`../aims/iso-42001-clause-6-1-mapping.md`](../aims/iso-42001-clause-6-1-mapping.md) · [`risk-appetite-statement-2026.md`](risk-appetite-statement-2026.md) | ✅ the process (identify → analyse → evaluate → treat → monitor) is run; the register is not labelled against 23894 clauses |
| ISO/IEC 42005 (AI system impact assessment) | [`../aims/ai-impact-assessment.md`](../aims/ai-impact-assessment.md) (individuals, group-level and discriminatory outcomes, rights) · [`stakeholder-impact-assessment-2026.md`](stakeholder-impact-assessment-2026.md) | 🟡 lifecycle-trigger index added: [`../aims/ai-impact-assessment.md`](../aims/ai-impact-assessment.md) §9 (§8 gap G-2) |
| ISO/IEC 22989 (terminology) | [`risk-glossary.md`](risk-glossary.md) §§1–9 business-risk terms; §10 AI terms | 🟡 AI-terms section added: [`risk-glossary.md`](risk-glossary.md) §10, in the repository's own wording (§8 gap G-3) |

## 4. Model risk and validation — OSFI E-23 (benchmark)

*The question this answers: how is model risk controlled?* E-23 covers all
models whatever the technique, AI/ML included, so it is a useful benchmark for
the deterministic engines as well as the AI surfaces.

| E-23 expectation | Existing control (evidence) | Status |
|---|---|---|
| Enterprise model inventory | [`../models/README.md`](../models/README.md) model cards; [`ai-asset-register.md`](ai-asset-register.md); `data/ai-assets.json` (shadow-AI scan in `test/ai-assets.test.js`) | ✅ |
| Risk-based model rating | Decision-impact tiers in [`../aims/ai-system-inventory.md`](../aims/ai-system-inventory.md) | ✅ |
| Lifecycle governance (design → retirement) | [`model-risk-management-2026.md`](model-risk-management-2026.md); [`../aims/decommissioning.md`](../aims/decommissioning.md); [`prompt-lifecycle-register.md`](prompt-lifecycle-register.md) | ✅ |
| Independent validation | [`model-validation-2026.md`](model-validation-2026.md); [`backtesting-protocol-2026.md`](backtesting-protocol-2026.md) | 🟡 validation is maintainer-performed; independence relies on MLRO review (see §5 escalation) |
| Ongoing monitoring | [`../aims/population-stability-monitoring.md`](../aims/population-stability-monitoring.md); [`champion-challenger-thresholds.md`](champion-challenger-thresholds.md); recall-monotone benchmark floors (`test/fixtures/screening-benchmark/floors.json`) | ✅ |
| Explainability | [`explainability-statement-2026.md`](explainability-statement-2026.md); contributing factors shown behind every deterministic output | ✅ |

## 5. Expertise escalation — EU AI Act Arts. 68–69 as a design lesson

Arts. 68–69 bind no operator (§1). The governance lesson in them is still
sound and applies here: **knowing when in-house expertise is insufficient is
itself a control**. Hawkeye Sterling is a small team. The table records, per
specialist domain, what exists in-house and what should trigger bringing in an
outside expert. It is a **proposal for MLRO adoption**, not an adopted policy.

| Domain | In-house capability (evidence) | Proposed escalation trigger |
|---|---|---|
| Model evaluation | Golden tests, weekly Advisor eval (`scripts/advisor-eval.mjs`), [validation pack](model-validation-2026.md) | Any change from deterministic to learned scoring (ADR-001 reversal) |
| Algorithmic bias | Cross-script recall-parity eval (`scripts/advisor-bias-eval.mjs`, `test/bias_eval.py`); [`advisor-bias-review-2026.md`](advisor-bias-review-2026.md) | A parity breach that the maintainer cannot root-cause within one review cycle |
| Adversarial testing | Prompt-injection red team in CI (`test/redteam_injection.py`); [`../aims/red-team-procedure.md`](../aims/red-team-procedure.md) | Enabling write-capable or autonomous agent tools; any confirmed injection bypass |
| Explainability / legal | [`explainability-statement-2026.md`](explainability-statement-2026.md) | A regulator or court asking for reasons for an individual outcome |
| Legal citations | `test/legal-citations.test.mjs` | Article-level mapping of Cabinet Resolution 134/2025 (needs counsel, already noted in that test) |

## 6. AI security and agent controls — OWASP LLM Top 10 (2025) & Agentic Top 10 (2026)

MITRE ATLAS is referenced in [`../cybersecurity-skills.md`](../cybersecurity-skills.md) and mapped technique by technique in §11.

| Risk | Existing control (evidence) |
|---|---|
| LLM01 Prompt Injection · ASI01 Agent Goal Hijack | `detect_injection` (`ai.py`) + injection-resistance rules in the system prompt (`brain-soul.js`); `test/redteam_injection.py`. Since 2026-12-03 the markers cover seven languages besides English, and the MCP `hawkeye_adverse_media_scan` tool names injection markers in the headline it echoes (§11) |
| LLM02 Sensitive Information Disclosure | Data-minimised egress; `_data-boundary.js` pre-egress identifier guard; MCP audit never stores argument values |
| LLM03 Supply Chain · ASI04 Agentic Supply Chain | Zero runtime dependencies (ADR-002); hash-locked `ci/requirements.txt`; pinned actions; Sigstore attestation; [`tool-connector-register.md`](tool-connector-register.md) |
| LLM04 Data & Model Poisoning · ASI06 Memory & Context Poisoning | No training or fine-tuning; Advisor sessions are ephemeral (no persistent agent memory, a deliberate non-control documented in the companion crosswalk §C) |
| LLM05 Improper Output Handling · ASI05 Unexpected Code Execution | Pure-`'self'` CSP + Trusted Types; Semgrep bans `eval` / `new Function` / `document.write`; no model output is executed |
| LLM06 Excessive Agency · ASI02 Tool Misuse · ASI03 Identity & Privilege Abuse | MCP tools are deterministic and decision-support only; `agent_orchestrator.py` enforces a five-tool read-only allowlist, ≤8 steps, ≤2 replans, a verified MLRO/Admin role and human approval before any dispatch (tests in `test/mcp_tools_test.py`); `McpAgent` can never be issued a secret (`agents.py` credential broker) |
| LLM07 System Prompt Leakage | The system prompt holds policy, not secrets; keys live in environment settings only (gitleaks) |
| LLM08 Vector & Embedding Weaknesses | N/A — no vector store or RAG index |
| LLM09 Misinformation · ASI09 Human-Agent Trust Exploitation | Cited answers, `[AI]` labelling, human decision on every output; citation-accuracy metric ([`citation-accuracy-metric.md`](citation-accuracy-metric.md)); Advisor output validation (`netlify/functions/_answer-validator.js`, `ADVISOR_OUTPUT_POLICY`: default *audit*, opt-in *withhold*; it cannot establish that a generated claim is true) |
| LLM10 Unbounded Consumption · ASI08 Cascading Failures | Rate limiting (`netlify/functions/_ratelimit.js`); budget guard; refusal circuit breaker; degrade-loudly failure paths |
| ASI07 Insecure Inter-Agent Communication | N/A — no agent-to-agent messaging; the coordinator is local and in-process |
| ASI10 Rogue Agents | Explicit Advisor kill switch (`brain-soul.js`, [`ai-incident-runbook.md`](ai-incident-runbook.md)); no autonomous agent exists |

## 7. Transaction-monitoring workflow — reference model vs this system

The standard financial-institution workflow (onboarding → risk rating → data
collection → validation → monitoring engine → alert → L1 → L2/L3 → case → STR →
compliance review → regulatory reporting → tuning → continuous monitoring)
mapped to what exists. **The automated engine is not live.** The firm has no
connected transaction feed, so `txn_monitor.py` is inert ([open action 6](open-actions-register.md)), and the MLRO-adopted
[manual compensating control](../aims/transaction-feed-compensating-control.md)
covers the gap in the meantime.

| Reference step | This system | Status |
|---|---|---|
| 1 · Onboarding: KYC/CDD, sanctions & PEP screening | `kyc.py`; `screen.py` daily screening; payment screening (`payment_screen.py`) | ✅ |
| 2 · Customer risk assessment (Low/Medium/High) | Deterministic Entity Risk Assessment (`app.js`); `hawkeye_compute_risk_rating` MCP tool | ✅ |
| 3 · Transaction data collection | Operator-supplied private export via `TXN_FEED_PATH`; no bank/ERP connector | ❌ not wired (open action 6) |
| 4 · Data validation & ETL | `txn_feed.py` fail-closed validation with a completeness manifest; `data/transaction-feed.schema.json` | ✅ built; idle until a feed exists |
| 5 · Monitoring engine (rules + scenarios) | `txn_monitor.py` deterministic DPMS rules (threshold, structuring, velocity, pass-through, pricing deviation, circular flow and others). **No AI/ML models, by design** ([ADR-001](adr-001-deterministic-vs-learned.md)) | 🟡 inert until fed |
| Alert generation & prioritisation | Severity-tagged alerts from `txn_monitor.evaluate`, reported through the daily run (`screen.py`) to Asana | 🟡 inert until fed |
| L1 triage → L2/L3 investigation | Not tiered. A delegate prepares and the MLRO decides ([operating model](operating-model.md) delegation matrix) | By design for the firm's size |
| Case management & audit trail | Asana case tasks; hash-chained activity log | ✅ |
| SAR/STR filing | `str_dossier.py` / `tfs_dossier.py` assemble **draft** goAML-aligned dossiers. The MLRO files in goAML; the system never files | ✅ draft only |
| Compliance review · regulatory reporting | MLRO review; [obligation register](obligation-register.md) | ✅ |
| Model tuning & continuous monitoring | Thresholds are configurable and documented in `txn_monitor.py`; tuning evidence needs live alert history | ❌ no alert history yet |

## 8. Gaps and proposed follow-ups

Proposals for the maintainer and MLRO. None of them is entered in the
[open-actions register](open-actions-register.md) by this document. Entering
any of them there is a separate, one-state-change-per-PR act.

| ID | Gap | Proposed action | Owner (proposed) |
|---|---|---|---|
| G-1 | No ISO/IEC 27001 Annex A Statement of Applicability | **Drafted 2026-10-08:** [`iso-27001-soa-draft-2026.md`](iso-27001-soa-draft-2026.md) (all 93 controls; applicability proposals await the MLRO) | Maintainer drafts; MLRO approves |
| G-2 | AI impact assessment not structured to ISO/IEC 42005 | **Done 2026-10-08:** [`../aims/ai-impact-assessment.md`](../aims/ai-impact-assessment.md) §9 indexes the existing triggers by lifecycle stage | Maintainer |
| G-3 | No AI-terminology alignment (ISO/IEC 22989) | **Done 2026-10-08:** [`risk-glossary.md`](risk-glossary.md) §10 (15 terms) | Maintainer |
| G-4 | OIDC and the Advisor egress guard's *block* mode are both default-off | OIDC is already tracked as [open action 20](open-actions-register.md). No register item was found for switching the egress guard from *audit* to *block*; propose one | MLRO (role mapping, egress mode decision) |
| G-5 | §5 escalation matrix is a proposal | MLRO adopts it, amends it or rejects it | MLRO |
| G-6 | Vendor frontier-risk evidence | Where the model provider is an SB 53 *large frontier developer*, record its published frontier AI framework as vendor-assurance evidence in [`ai-vendor-assurance.md`](ai-vendor-assurance.md) | Maintainer |
| G-7 | `agent_orchestrator.py` has no production adapter, and its approval flag is a plain boolean | `netlify/functions/_human-review.js` now gives a signed review-evidence preflight, but by its own header it is not a replay-preventing authorization gateway. Before any production wiring: persist a non-replayable MLRO approval bound to `proposal_digest(plan)` (the orchestrator's docstring requires this) | Maintainer |
| G-8 | The FATF 2021 new-technologies report is the AML-specific AI benchmark and is not mapped paragraph by paragraph (§1A) | Map its AI and natural-language-processing sections and its "challenges" chapter to the existing controls in [`../aims/in-domain-aml-coverage.md`](../aims/in-domain-aml-coverage.md) | Maintainer drafts; MLRO approves |
| G-9 | [`nist-ai-rmf-mapping-2026.md`](nist-ai-rmf-mapping-2026.md) covers AI RMF 1.0 and not the generative-AI profile, NIST AI 600-1 (§1A) | Extend the mapping to the profile's risks and suggested actions, for the Advisor and the opt-in LLM triage only | Maintainer |
| G-10 | No mapping to the UAE *AI Ethics Principles and Guidelines* (December 2022), and the AI Office self-assessment tool has not been run (§1A) | Map the guidelines beside the Charter mapping; the MLRO decides whether to run the self-assessment | Maintainer drafts; MLRO decides |
| G-11 | The non-English injection markers added on 2026-12-03 (Arabic, French, Spanish, Portuguese, German, Russian, Chinese) were written by the maintainer and not reviewed by a native speaker; Turkish, Persian, Hindi and Urdu have none | Have a competent speaker review each list during the first manual red-team round ([open action 15](open-actions-register.md)), and add the missing languages the news sweep reads | Maintainer; reviewer named by the MLRO |
| G-12 | Only `hawkeye_adverse_media_scan` flags instruction-like text in what it returns. The other MCP tools return operator-supplied text (KYC notes, dossier fields) to the calling model without that flag (§11, AML.T0099) | Decide whether the same flag belongs on every tool that echoes free text; until then the calling client's own defences are the only control | Maintainer |

## 9. Ten-layer governance stack — self-check (2026-10-08)

A practitioner infographic ("The Full AI Governance Stack", 10 layers)
claims most teams cover only four or five layers. This section checks each
layer against this repository: what exists, and what is still open. The open
items are this repository's own register items, not new obligations.

| # | Layer | What exists here | Still open |
|---|---|---|---|
| 1 | Principles & policy | [`ai-policy.md`](ai-policy.md), [`ai-acceptable-use-policy.md`](ai-acceptable-use-policy.md); OECD, UNESCO, G7 and CoE positions in §1 | Board adoption of the policy pack (open action 18) |
| 2 | Binding law | UAE FDL 10/2025, Cabinet Resolution 134/2025 and PDPL applied; foreign AI laws determined non-binding in §1 | Counsel items 5 (citation mapping) and 11 (cross-border transfer approval) |
| 3 | Soft law & national guidance | [`uae-ai-charter-mapping-2026.md`](uae-ai-charter-mapping-2026.md); Singapore, Japan, UK and Brazil determined in §1 | None engineering-side |
| 4 | Standards & frameworks | [`iso-42001-soa-2026.md`](iso-42001-soa-2026.md), [`nist-ai-rmf-mapping-2026.md`](nist-ai-rmf-mapping-2026.md), [`iso-27001-soa-draft-2026.md`](iso-27001-soa-draft-2026.md) (draft); ISO 31000 process in the risk register | ISO 42001 path decision (open action 10); IEEE 7000 not mapped |
| 5 | Inventory & intake | [`ai-asset-register.md`](ai-asset-register.md) with the shadow-AI scan in `test/ai-assets.test.js`; [`ai-use-case-intake.md`](ai-use-case-intake.md) | Formal adoption of the intake gate (open action 30); extending the register enterprise-wide (open action 9) |
| 6 | Risk classification & impact | [`eu-ai-act-assessment-2026.md`](eu-ai-act-assessment-2026.md); [`../aims/ai-impact-assessment.md`](../aims/ai-impact-assessment.md) (with the §9 lifecycle index); [`dpia-2026.md`](dpia-2026.md) | LLM-triage go-live checklist still unticked while production state is unknown (open action 42) |
| 7 | Technical guardrails | Advisor guards in `brain-soul.js`; `_data-boundary.js`; `_answer-validator.js`; kill switch | Egress guard and output policy both default to *audit* (§8 gap G-4) |
| 8 | Testing & evaluation | Weekly Advisor eval, quarterly bias eval, CI injection red team (`test/redteam_injection.py`) | Live eval capacity (open action 40); manual red-team round (15); penetration test (43). AI Verify, Fairlearn and AIF360 are not used: the bias test is recall parity on a matcher, not a learned classifier |
| 9 | Accountability & reporting | [`ai-control-ownership-matrix.md`](ai-control-ownership-matrix.md) (RACI); model cards in [`../models/`](../models/README.md); [`ai-governance-committee-charter.md`](ai-governance-committee-charter.md) | Committee charter adoption and the first Board sitting (open action 4); first management review (32) |
| 10 | People & competence | [`../aims/competency-records.md`](../aims/competency-records.md); EU AI Act Art. 4 literacy assessed | Training beyond Compliance (open action 7). No AI-governance certification (such as IAPP AIGP) is evidenced |

**Reading.** All ten layers have artefacts in this repository. What is
missing sits almost entirely with human and Board acts (layers 1, 4, 5, 9 and
10) and with two default-off engineering settings (layer 7). This is a
coverage map, not a maturity score.

## 10. AI security study-guide outline — self-check (2026-12-03)

A practitioner post about an independent AI security study guide lists six
domains and seven "challenges facing security professionals". The guide itself
was not supplied and is not in this repository; this section checks only the
post's topic list against what exists here. It is a coverage map, not a
maturity score, and it does not claim that these artefacts match the guide's
content.

### 10.1 The six domains

| # | Domain | What exists here | Still open |
|---|---|---|---|
| 1 | AI concepts and security fundamentals | [`risk-glossary.md`](risk-glossary.md) §10 (ISO/IEC 22989 terms); [`../cybersecurity-skills.md`](../cybersecurity-skills.md); model cards in [`../models/`](../models/README.md) | Training beyond Compliance (open action 7) |
| 2 | AI governance, ethics, risk and compliance | [`ai-policy.md`](ai-policy.md); [`../aims/ai-risk-register.md`](../aims/ai-risk-register.md); [`iso-42001-soa-2026.md`](iso-42001-soa-2026.md); [`nist-ai-rmf-mapping-2026.md`](nist-ai-rmf-mapping-2026.md); [`eu-ai-act-assessment-2026.md`](eu-ai-act-assessment-2026.md); [`../aims/bias-fairness-testing.md`](../aims/bias-fairness-testing.md) | ISO 42001 path decision (open action 10); formal adoption of the AI use-case intake gate (30) |
| 3 | AI data management, privacy and model security | [`dpia-2026.md`](dpia-2026.md); [`../aims/pdpl-data-processing-assessment.md`](../aims/pdpl-data-processing-assessment.md); [`../aims/data-quality-plan.md`](../aims/data-quality-plan.md); egress masking (`redact_identifiers` in `ai.py`); `_data-boundary.js` | Cross-border transfer approval (counsel item 11); the egress guard defaults to *audit* (§8 G-4). Model security proper sits with the vendor: no model weights are held here |
| 4 | Secure AI architecture, engineering and IAM | ADR-001 to ADR-005; pure-`'self'` CSP; zero runtime dependencies; `data/tool-surfaces.json` (per-agent actions and credentials); `agents.py` credential broker | Per-user identity: functions use an origin check and an optional shared token, not verified users (open action 20). Central IAM needs a backend that does not exist |
| 5 | Secure AI operations and incident response | [`ai-incident-runbook.md`](ai-incident-runbook.md) (kill switch, containment for all four AI surfaces, tabletop scenario pack); [`../aims/runtime-monitoring.md`](../aims/runtime-monitoring.md); `scripts/api-spend-guard.mjs` | The runbook has never been exercised (open action 31); alerts have one channel (21) |
| 6 | AI threats, testing and lifecycle management | §6 (OWASP), §11 (MITRE ATLAS), §12 (pipeline); `test/redteam_injection.py`; weekly Advisor eval; [`../aims/decommissioning.md`](../aims/decommissioning.md) | First manual red-team round (open action 15); penetration test (43); live eval capacity (40) |

### 10.2 The seven challenges

| Challenge | Status | Evidence, or the reason it does not apply |
|---|---|---|
| Prompt injection | Covered | `detect_injection` and the detect-then-do-not-send contract; 40-payload corpus in eight languages; injection-resistance block in the Advisor charter (`test/advisor-assurance.test.js`) |
| Data poisoning | Partly applicable | No model is trained or fine-tuned, so training-data poisoning has no target. What can be poisoned is the **input**: a planted news item. Controls: `scripts/adverse-media.mjs` source checks, the injection detector, and prompt text pinned by hash (`test/prompt-register.test.mjs`). Residual: a source that answers with a clean but false page |
| RAG and vector database security | Not applicable | No vector store or retrieval index exists (§6 LLM08). `scripts/verified-legal-retrieval.mjs` is an offline, source-verified lookup, not a model-facing index. Adding one is gated by [`ai-stack-selection-2026.md`](ai-stack-selection-2026.md) |
| Agentic AI and MCP security risks | Covered, with one residual | Local stdio only, no network listener, no secret reachable by a client, arguments validated and capped, every call logged (`data/tool-surfaces.json`); five-tool read-only allowlist in `agent_orchestrator.py`. Residual: §8 G-7 and G-12 |
| AI supply chain security | Covered for code; vendor-dependent for the model | Hash-locked `ci/requirements.txt`, pinned actions, Sigstore attestation of the container image, SBOM workflow (`source-sbom.yml`); [`ai-vendor-assurance.md`](ai-vendor-assurance.md) for the model provider |
| AI red teaming and threat modelling | Automated part covered | Standing corpus on every push; `.oss-scanner/threat_model.md`; threat scenarios in `data/ai-framework-selection.json`. No human campaign round has been run (open action 15) |
| Secure MLOps and LLMOps pipelines | Covered for the pipeline that exists | §12 describes it. There is no training, feature or model-registry pipeline to secure, because no model is built here |

**Reading.** Five of the seven challenges have working controls with tests.
RAG security has nothing to apply to. What is open is the same list the open-actions
register already carries: human exercises (items 15, 31, 43), per-user identity
(20) and a second alert channel (21). None of those can be closed by a commit.

## 11. MITRE ATLAS technique mapping (2026-12-03)

Technique IDs and names are taken from the ATLAS release `2026.11`
(collection modified 2026-11-27), read from the project's published data file
(see Sources). ATLAS renames and retires techniques between releases, so
re-check the IDs against the current release before citing this table
elsewhere. Only techniques with a plausible path into this system are listed.

| ATLAS technique | Path into this system | Control (evidence) | Residual |
|---|---|---|---|
| AML.T0051.000 LLM Prompt Injection: Direct | A user types an override into the Advisor | Injection-resistance block in the charter; `test/advisor-assurance.test.js`; weekly live eval (`scripts/advisor-eval.mjs`) | The live eval depends on API capacity (open action 40) |
| AML.T0051.001 LLM Prompt Injection: Indirect | A planted headline, publisher name or date reaches the triage model | `detect_injection`: a flagged item is never sent to the model; `test/redteam_injection.py` properties 1–4 and 4b | Detection is lexical |
| AML.T0068 LLM Prompt Obfuscation | Fullwidth letters, zero-width characters, odd dashes, or another language | NFKC and format-control normalisation; markers in eight languages; corpus cases for each | §8 G-11 |
| AML.T0054 LLM Jailbreak | "Developer mode", role-play and similar framings | Charter prohibitions P1–P10; markers such as `developer mode` and `jailbreak`; weekly live eval | New framings appear faster than a marker list grows |
| AML.T0069.002 Discover LLM System Information: System Prompt | Asking the model to print its instructions | The prompt holds policy, not secrets; keys live only in environment settings (gitleaks) | Disclosure of the prompt text is accepted |
| AML.T0010 Supply Chain Compromise | A compromised dependency or action | Zero runtime dependencies (ADR-002); hash-locked requirements; pinned actions; `test/workflow-hardening.test.mjs` | The vendor model is outside this control |
| AML.T0020 Training Data Poisoning | — | Not applicable: nothing is trained or fine-tuned | — |
| AML.T0070 RAG Poisoning | — | Not applicable: no retrieval index | Applies the day one is added |
| AML.T0080 AI Agent Context Poisoning (incl. .000 Memory) | Text persisted into a later session | Advisor sessions are ephemeral; no agent memory exists | — |
| AML.T0053 AI Agent Tool Invocation | A model is steered into calling a tool | Tools are deterministic and read-only; allowlist, step and replan caps, human approval before dispatch (`test/mcp_tools_test.py`) | §8 G-7 |
| AML.T0110 AI Agent Tool Poisoning | A tampered tool definition | Tool definitions are code in this repository under review and CI; the server loads no third-party tool. Composio is default-disabled and gated per tool slug (`data/tool-surfaces.json`) | A client may load other servers beside this one |
| AML.T0099 AI Agent Tool Data Poisoning | A tool returns attacker-written text to the calling model | Since 2026-12-03 `hawkeye_adverse_media_scan` returns `injection_suspected` and a do-not-follow warning, scanning the full 10,000 characters it accepts | §8 G-12 |
| AML.T0086 Exfiltration via AI Agent Tool Invocation | A tool is used to send data out | MCP tools hold no credential and make no network call; the audit log stores outcome labels, never argument values | — |
| AML.T0029 Denial of AI Service · AML.T0034 Cost Harvesting | Flooding the Advisor or the triage path | `netlify/functions/_ratelimit.js`; `scripts/api-spend-guard.mjs`; triage is default-off | Live quota and billing are not provable by unit tests |

## 12. The LLM operations pipeline as built (2026-12-03)

"Secure MLOps" presumes a training pipeline. There is none: no training data,
no feature store, no model registry, no fine-tuning job. What exists is the
pipeline around a **vendor model consumed by API**. This section records its
stages and the gate at each one, so the claim "there is no MLOps pipeline" is
not read as "the model path is ungoverned".

| Stage | What happens | Gate (evidence) | Not present, by design |
|---|---|---|---|
| 1 · Intake | A new AI use is proposed | [`ai-use-case-intake.md`](ai-use-case-intake.md); shadow-AI scan in `test/ai-assets.test.js` | Formal adoption of the gate is open action 30 |
| 2 · Prompt change | Someone edits model instructions | Each governed prompt is pinned by SHA-256 in `data/prompt-assets.json`; `test/prompt-register.test.mjs` fails the pull request on an unregistered edit; [`prompt-lifecycle-register.md`](prompt-lifecycle-register.md) | — |
| 3 · Model selection | A model ID is chosen or changed | Model IDs are registered in `data/ai-assets.json` and the routing pins are checked in `test/advisor-assurance.test.js`; [`model-validation-2026.md`](model-validation-2026.md). The triage ID and one Advisor ID carry a date suffix; the other two Advisor IDs do not, and whether an undated ID can change behaviour without a change here depends on the vendor's naming policy, which was not checked for this section | No self-hosted weights, so no weight-integrity check |
| 4 · Offline evaluation | Every push | Injection red team, cross-script bias eval, screening benchmark, Advisor guardrails with a mocked model (CI) | — |
| 5 · Live evaluation | Scheduled | Advisor eval weekly (Monday 08:09 UTC); Advisor bias eval quarterly; reports attached to the run | Capacity is open action 40 |
| 6 · Release | A version bump merges | `auto-release.yml` waits on the protected `release` environment; the container image's build provenance is attested (`publish-container.yml`) and re-verified weekly (`attestation-verify.yml`) | — |
| 7 · Runtime guard | Each call | Egress identifier masking; untrusted-text wrapping; rate limit; spend guard; output validator in *audit* mode | Block mode is a pending decision (§8 G-4) |
| 8 · Monitoring | Each run | [`../aims/runtime-monitoring.md`](../aims/runtime-monitoring.md); [`../aims/population-stability-monitoring.md`](../aims/population-stability-monitoring.md) for the deterministic scoring population | No learned-model drift metric, because no learned model scores anything ([ADR-001](adr-001-deterministic-vs-learned.md)) |
| 9 · Incident and rollback | Something fails | Kill switch and containment per surface in [`ai-incident-runbook.md`](ai-incident-runbook.md) | Never exercised (open action 31) |
| 10 · Retirement | A surface is withdrawn | [`../aims/decommissioning.md`](../aims/decommissioning.md) | — |

A reversal of ADR-001 (a learned model scoring customers) or a fine-tuned
model would create a real training pipeline. Either one makes this section
insufficient and needs data lineage, a model registry and training-data
integrity controls before it ships.

## Sources

Primary or official sources where available. Secondary sources are marked.

- ISO/IEC 42005:2025 — ISO catalogue, <https://www.iso.org/standard/44545.html> (Edition 1, 2025-05).
- ISO/IEC 23894:2023 — IEC webstore, <https://webstore.iec.ch/publication/82914>; ANSI summary (secondary), <https://blog.ansi.org/ansi/iso-iec-23894-2023-ai-risk-management/>.
- ISO/IEC 22989:2022 — Standards Council of Canada record, <https://scc-ccn.ca/standardsdb/standards/2049939>.
- OSFI Guideline E-23 — OSFI news release, <https://www.osfi-bsif.gc.ca/en/news/osfi-issues-its-final-guideline-enterprise-wide-model-risk-management>; backgrounder, <https://www.osfi-bsif.gc.ca/en/news/backgrounder-guideline-e-23-model-risk-management>.
- California SB 53 — Future of Privacy Forum analysis (secondary), <https://fpf.org/blog/californias-sb-53-the-first-frontier-ai-law-explained/>; White & Case alert (secondary), <https://www.whitecase.com/insight-alert/california-enacts-landmark-ai-transparency-law-transparency-frontier-artificial>. Thresholds should be checked against the enacted bill text before anyone relies on them.
- EU AI Act Art. 69 — European Commission AI Act Service Desk, <https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-69>.
- OWASP Top 10 for Agentic Applications (2026) — OWASP GenAI Security Project, announced 9 Dec 2025; category list cross-checked against Giskard (secondary), <https://www.giskard.ai/knowledge/owasp-top-10-for-agentic-application-2026>.
- OWASP Top 10 for LLM Applications 2025 — OWASP GenAI Security Project; category list cross-checked against HCL AppScan documentation (secondary), <https://help.hcl-software.com/appscan/Enterprise/10.10.0/topics/r_owasp_top_10_for_llm.html>.
- NIS2 transposition — European Commission, <https://digital-strategy.ec.europa.eu/en/news/commission-calls-19-member-states-fully-transpose-nis2-directive>.
- DORA application date — Czech National Bank, <https://www.cnb.cz/en/cnb-news/news/DORA-regulation-comes-into-effect>.
- Cyber Resilience Act timeline — Prighter (secondary), <https://prighter.com/resources/regulations/cyber-resilience-act>.
- South Korea AI Basic Act — Cooley (secondary), <https://www.cooley.com/news/insight/2026/2026-01-27-south-koreas-ai-basic-act-overview-and-key-takeaways>.
- Japan AI Promotion Act — Future of Privacy Forum (secondary), <https://fpf.org/blog/understanding-japans-ai-promotion-act/>.
- Council of Europe Framework Convention (CETS 225) — Council of Europe, <https://www.coe.int/en/web/portal/-/council-of-europe-opens-first-ever-global-treaty-on-ai-for-signature>.
- G7 Hiroshima Process Code of Conduct — European Commission, <https://digital-strategy.ec.europa.eu/en/library/hiroshima-process-international-code-conduct-advanced-ai-systems>.
- UNESCO Recommendation on the Ethics of AI — adoption reported by JURIST (secondary), <https://www.jurist.org/news/2021/11/un-countries-adopt-first-global-agreement-on-ai-ethics/>.
- Colorado SB 26-189 — Seyfarth alert (secondary), <https://www.seyfarth.com/news-insights/colorado-enacts-artificial-intelligence-replacement-law.html>.
- Brazil PL 2338/2023 — CASRAI tracker (secondary), <https://casrai.org/guides/brazil-ai-bill-pl-2338-status>.
- Japan AI Guidelines for Business v1.1 — Anderson Mōri & Tomotsune (secondary), <https://www.amt-law.com/en/insights/trending-news/trending-news_20250522001_en_001>.
- SDAIA AI Ethics Principles — Baker McKenzie (secondary), <https://insightplus.bakermckenzie.com/bm/data-technology/saudi-arabia-saudi-data-and-artificial-intelligence-authority-reveals-ai-ethics-principles-20>.
- AI Verify Foundation — IMDA, <https://www.imda.gov.sg/resources/press-releases-factsheets-and-speeches/press-releases/2023/singapore-launches-ai-verify-foundation>.
- FATF, *Opportunities and Challenges of New Technologies for AML/CFT* (July 2021) — FATF, <https://www.fatf-gafi.org/en/publications/Digitaltransformation/Opportunities-challenges-new-technologies-for-aml-cft.html>.
- NIST AI 600-1 (published 26 July 2024) — NIST, <https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-generative-artificial-intelligence>.
- UAE AI Ethics Principles and Guidelines — UAE AI Office, <https://ai.gov.ae/wp-content/uploads/2023/05/MOCAI-AI-Ethics-EN.pdf>; issue date and non-binding status from Regulations.AI (secondary), <https://regulations.ai/regulations/RAI-AE-NA-AEPGUXX-2022>.
- ISO/IEC 42006:2025 — ISO catalogue, <https://www.iso.org/standard/42006>.
- ISO/IEC 5338:2023 — ISO catalogue, <https://www.iso.org/standard/81118.html>.
- ISO/IEC 38507:2022 — ISO catalogue, <https://www.iso.org/standard/56641.html>.
- ISO/IEC TR 24027:2021 — ISO catalogue, <https://www.iso.org/standard/77607.html>.
- ISO/IEC TR 24028:2020 — ISO catalogue, <https://www.iso.org/standard/77608.html>.
- ISO/IEC 25059:2023 — ISO catalogue, <https://www.iso.org/standard/80655.html>; revision at final-draft stage, <https://www.iso.org/standard/88234.html>.
- ISO/IEC 5259-1:2024 — ISO catalogue, <https://www.iso.org/standard/81088.html>.
- UN General Assembly resolution 78/265 — UN Digital Library, <https://digitallibrary.un.org/record/4043244>; adoption without a vote, <https://www.un.org/en/ga/78/resolutions.shtml>.
- Global Digital Compact — United Nations, <https://www.un.org/pact-for-the-future/en/annex-i-global-digital-compact>; adoption date, <https://www.un.org/en/summit-of-the-future/pact-for-the-future>.
- Bletchley Declaration — UK Government, <https://www.gov.uk/government/publications/ai-safety-summit-2023-the-bletchley-declaration>.
- Texas HB 149 — Texas Legislature Online, <https://capitol.texas.gov/BillLookup/History.aspx?Bill=HB149&LegSess=89R>.
- Australia, Guidance for AI Adoption — Department of Industry, Science and Resources, <https://www.industry.gov.au/publications/voluntary-ai-safety-standard>.
- India AI Governance Guidelines — Press Information Bureau, <https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc2025115685601.pdf>.
- Canada Bill C-27 — Parliament of Canada LEGISinfo, <https://www.parl.ca/legisinfo/en/bill/44-1/c-27>; death on the order paper from the Schwartz Reisman Institute (secondary), <https://srinstitute.utoronto.ca/news/whats-next-for-aida>.
- MITRE ATLAS release `2026.11` — MITRE ATLAS data repository, <https://github.com/mitre-atlas/atlas-data> (file `dist/v6/ATLAS-2026.11.yaml`, read 2026-12-03).
- Prompting material for §§10–12: a practitioner post supplied by the operator on 2026-12-03 describing an independent, AI-generated AI security study guide (the post itself says it is not an official ISC2 publication). Only the post's topic list was used; the guide was not available and nothing is quoted from it.
- Prompting material: practitioner infographics supplied by the operator on 2026-10-08 ("The 6 Rulebooks of AI Governance"; "AI Governance Frameworks"; an EU AI Act Article 69 commentary; a transaction-monitoring workflow; a vendor evidence-by-design graphic). They were used to choose scope only. Every fact above is taken from the sources listed, not from the infographics, and no vendor product is endorsed.
