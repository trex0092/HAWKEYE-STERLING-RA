# Obligation Register

**Every obligation, the instrument that creates it, who answers for it, and what proves it.**

**Owner:** MLRO · Compliance Engineering (operational)
**Source of truth:** [`data/obligations.json`](../../data/obligations.json) (machine-readable; this page is the human view)
**Enforcement:** [`test/obligations.test.mjs`](../../test/obligations.test.mjs) (CI, every pull request)
**Review cadence:** quarterly, on any change flagged by [Regulatory Watch](../regulatory-watch.md), and on any new instrument entering force.
**Last reviewed:** 2026-07-28

> **Citation policy.** Instrument-level citations only. Article-level mapping to
> Cabinet Resolution No. 134 of 2025 is counsel's worklist (open-actions item 5)
> and no article number is asserted here that has not been verified in-repo. The
> one exception is **Article 25 of FDL 10/2025** (tipping-off), already cited
> operatively in code and pinned by CI. Citing a repealed instrument — FDL
> 20/2018 or Cabinet Decision 10/2019 — as an operative basis fails the build.
>
> **Source-citation standard.** The obligation text below is the firm's
> paraphrase, never statutory text. Each row in `data/obligations.json` carries a
> `source_citation` in one of two shapes. **needs-source** asserts nothing:
> article, quote, URL and locator all stay empty, so no drafted wording can pass
> as law. **sourced** carries the article, the verbatim quote copied from the
> official text, the official publisher URL, a page/section locator, and the
> named human (MLRO or Counsel) and date of verification. Only that human
> promotes a row; tooling and AI agents never do. CI rejects a half-filled row,
> an elided or `PROPOSED` quote, a non-official or non-HTTPS source and a missing
> verifier. The rows still owed are counted as `obligationsWithoutSourcedCitation`
> in [GRC metrics](grc-metrics.md) — 21 of 21 today, closing through
> open-actions item 5.

---

## 1. Regulatory obligations

| ID | Obligation | Instrument | Owner | Status |
|---|---|---|---|---|
| OB-01 | Identify and verify the customer and the beneficial owner | FDL 10/2025 · CR 134/2025 | MLRO | ✅ met |
| OB-02 | Enhanced due diligence for high-risk customers, PEPs and jurisdictions | FDL 10/2025 · CR 134/2025 | MLRO | ✅ met |
| OB-03 | Ongoing monitoring and transaction scrutiny | FDL 10/2025 · CR 134/2025 | MLRO | 🟡 partial — item 6 |
| OB-04 | TFS screening against UN and UAE local lists; freeze without delay | CR 74/2020 | MLRO | ✅ met |
| OB-05 | PNMR / CNMR / FFR reporting via goAML | CR 74/2020 | MLRO | 🟡 partial — item 7 |
| OB-06 | STR/SAR reporting to the FIU via goAML | FDL 10/2025 | MLRO | 🟡 partial — item 7 |
| OB-07 | Tipping-off prohibition | FDL 10/2025, Art. 25 | MLRO | ✅ met |
| OB-08 | Record-keeping and production on request | FDL 10/2025 | MLRO | ✅ met |
| OB-09 | MLRO appointment, independence and authority | FDL 10/2025 · CR 134/2025 | Board | 🟡 partial — item 4 |
| OB-10 | Business-wide (enterprise) AML/CFT risk assessment | FDL 10/2025 · CR 134/2025 | MLRO | 🔴 pending — item 45 |
| OB-11 | Role-appropriate training and training records | FDL 10/2025 · CR 134/2025 | MLRO | 🟡 partial — item 7 |
| OB-12 | Independent audit of the AML/CFT programme | FDL 10/2025 · CR 134/2025 | Internal Audit | 🟡 partial — item 8 |
| OB-13 | DPMS cash-threshold reporting (AED 55,000, single or linked) | FDL 10/2025 · CR 134/2025 | MLRO | 🟡 partial — item 6 |
| OB-14 | PDPL: lawful basis, minimisation, cross-border transfer | FDL 45/2021 | MLRO / DPO | 🟡 partial — item 11 |
| OB-15 | Designation-list currency and change detection | CR 74/2020 | Compliance Eng. | ✅ met |
| OB-16 | Supervisor and goAML registration currency | FDL 10/2025 | MLRO / firm | 🔴 pending — item 46 |
| OB-20 | Assess and control **proliferation financing** as a standalone risk | FDL 10/2025, Art. 3(3) · CR 134/2025 | MLRO | 🟡 partial — item 18 |
| OB-21 | Wire-transfer originator/beneficiary data at or above AED 3,500 | CR 134/2025 | MLRO | 🟡 partial — item 6 |

## 2. Voluntary standards and monitored regimes

| ID | Obligation | Instrument | Status |
|---|---|---|---|
| OB-17 | EU AI Act obligations for the applicable role and risk class | Regulation (EU) 2024/1689 | 👁 monitored — outside territorial scope; general applicability 2 Aug 2026 is watched |
| OB-18 | AI management system to ISO/IEC 42001; certification path | ISO/IEC 42001:2023 | 👁 monitored — R6 decision at the board sitting (item 10) |
| OB-19 | Responsible sourcing and chain of custody | LBMA RGG · OECD DDG | 👁 monitored — firm programme outside this repository |

## 3. What the statuses mean

- **met** — control built, operating and evidenced. Nothing outstanding.
- **partial** — control built and evidenced; a *human act* is outstanding. Every
  partial row names the open-actions register item that closes it, and CI checks
  that item still exists.
- **pending** — firm-side obligation the repository cannot discharge or evidence.
  Every pending row also names the open-actions item that closes it, and CI
  checks it.
- **monitored** — not currently applicable; watched so that a change in
  applicability is detected rather than assumed.

Read alongside the [open-actions register](open-actions-register.md), the shape
is consistent: the engineering is done, the human acts are not. Six obligations are fully met, ten are built-but-waiting on a sitting, a filing,
a delivery or a signature, and two are firm-side. Every obligation now names the
governing instrument in [`../policies/`](../policies/README.md) that discharges
it — which is what changed on 2026-07-28: the controls existed, the policies
saying how they are applied did not.

## 4. Change detection

Every obligation names the [Regulatory Watch](../regulatory-watch.md) source
that would tell us it changed — `uae-moe` for supervisor guidance, `uae-fiu` for
goAML and filing formats, `uae-eocn` for TFS lists and duties, `uae-cbuae`,
`eu-ai-act` — or states why none applies. CI verifies each id against
`data/reg-sources.json`, so a watched source cannot be removed while an
obligation still depends on it, and the three UAE supervisors must each carry at
least one obligation.

Dated duties (training refreshes, procedure reviews, list reviews) are linked to
their `data/compliance-calendar.json` entry, which files the reminder with lead
time; CI verifies those ids too.

## 5. Framework mapping

| Framework | Clause | How this register satisfies it |
|---|---|---|
| FATF | R.1, R.34 (RBA, guidance and feedback) | Obligations enumerated with owner, control and evidence |
| ISO/IEC 42001 | 4.2 (needs and expectations of interested parties), 9.1 | Compliance obligations documented and measured |
| NIST AI RMF | GOVERN 1.1 (legal and regulatory requirements understood and managed) | The inventory that makes "understood" demonstrable |
| GRC practice | Obligation inventory + compliance register | Step 3 of the framework; the denominator of the compliance-completion metric |

---

**Related:** [`risk-appetite-statement-2026.md`](risk-appetite-statement-2026.md) ·
[`grc-metrics.md`](grc-metrics.md) ·
[`open-actions-register.md`](open-actions-register.md) ·
[`../executive/regulatory-readiness.md`](../executive/regulatory-readiness.md)

---

## 6. Verified-source local retrieval (staged, no model integration)

The zero-dependency library `scripts/verified-legal-retrieval.mjs` can rank
**human-verified** legal citations that already exist in
`data/obligations.json`. It is a local, read-only retrieval primitive, **not
live RAG**, a legal search service, or a verified legal opinion.

The retrieval gate accepts only rows with `source_citation.basis = sourced`,
a populated article, quoted source text, exact HTTPS source URL, locator,
verification date, and human verifier. It also requires an independently
trusted official-publisher hostname allowlist, a server-verified caller role,
and a valid as-of date. Text is ranked lexically and returned with source IDs
and verification metadata. No network, model, credentials, vector database,
or personal data are involved.

**Critical current limitation:** the 21 obligation citations remain
`needs-source` pending OA-5 counsel/MLRO work. Therefore the corpus of
verified operative legal passages is empty and retrieval returns
`insufficient_verified_sources`. This is the intended fail-closed answer.
Neither an AI model nor code should turn unsourced prose into source text.

**Activation gates:** human source verification, official publication and
effective-date checking, signed role authorization at a future server
boundary, independent source-list maintenance, relevance/evidence evaluation,
prompt-injection handling of retrieved text, and MLRO approval of any RAG
integration. Caller-supplied `approvedHosts` and `role` cannot establish
authority if supplied by a browser or LLM. This library has no public endpoint
and must only be invoked by trusted backend code. Tests:
`test/obligations.test.mjs`.


### Retrieval scope, source content and integrity hardening (staged)

The local library now permits explicitly scoped *future* corpus records through
`access_scope: { visibility: "tenant", tenant_id: "...", allowed_roles: ["Reviewer-MLRO"] }`.
A restricted row cannot be returned without both the exact tenant and an allowed
role. Invalid or incomplete scope metadata is excluded rather than made public.
Rows without that field are **only appropriate for this existing public legal
obligation register**; do not place tenant or customer documents into it.
A future production gateway MUST take role and tenant identity from a verified
backend principal, never a query parameter or a model-generated claim. This
library alone is **not an operational tenant-isolation control**.

The library also rejects quoted text containing selected overt prompt-injection,
role-spoofing or bidirectional Unicode control patterns. All retrieved passages
remain explicitly marked `untrusted_source_text`; this pattern filter cannot
detect every malicious instruction and does not replace source review,
document ingestion isolation, an authenticated retrieval gateway, or model
red-team evaluation. Each returned citation includes `content_sha256` to
detect changes to its recorded excerpt; this is a local fingerprint, **not**
a source-publisher digital signature or a substitute for an immutable evidence
store. Nothing in this change feeds content to the live Advisor, and OA-5 and
production governance approvals remain OPEN.
