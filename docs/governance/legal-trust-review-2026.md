# Legal, privacy and trust review of the web app (2 December 2026)

**What this is:** an engineering review of the static web app against a 35-point
checklist of legal documents, cookies, personal data, providers, accessibility,
fair design, honest claims and intellectual property. It records what the code
does, what was tested, and what is still open.

**What this is not:** legal advice, a compliance opinion, or a sign-off. It does
not say the app complies with any law. Every point that depends on the law is
marked **For counsel**, and every fact only the firm can supply is marked
**PENDING**. Approval of the privacy and terms pages belongs to the roles named
in [`GOVERNANCE.md`](../../GOVERNANCE.md); nothing here grants it.

**Scope:** `index.html`, `console.html`, `advisor.html`, `privacy-policy.html`,
`terms.html`, the Netlify functions, and the data flows of the screening engine
as far as they bear on the privacy notice. The checklist was written for consumer
apps, so twelve points do not apply to an internal tool with no sign-up, no
payments and no marketing.

## 1. Result

**These results describe the code on `main`, not the live site.** On 2 December
2026 production still served the build published on 22 November 2026 (commit
`dc66cb2c`), because production deploys are blocked on Netlify credits. Until a
deploy of `main` completes, the live site still shows the analytics consent
banner and the legal and 404 pages without their layout, so points 7 and 8 and
the fixes listed in section 2 are not yet true of what visitors see.

12 of the 23 applicable points pass. Calculation: 35 points, minus 12 that do
not apply, leaves 23; the table below marks 12 of those as passing.

| # | Point | Result | Evidence, or what is missing |
|---|---|---|---|
| 1 | Privacy policy | Open | `privacy-policy.html` exists and is linked from the footer of every page, but is a draft: controller, contact and storage countries are PENDING |
| 2 | Terms | Open | `terms.html` is a draft; limits of liability and governing law are For counsel |
| 3 | Acceptance checkbox | Not applicable | No sign-up and no payment |
| 4 | Record of who accepted | Not applicable | No user accounts |
| 5 | Refund policy | Not applicable | No payments in the code |
| 6 | Business contact details | Open | The firm's name appears in the attestation text of `index.html`; a contact address and country are PENDING |
| 7 | Cookie banner | Passes | The site sets no cookies and runs no analytics since PR #1245, so no banner is needed |
| 8 | Trackers off until consent | Passes | Browser test under the production CSP: zero third-party requests on five pages; `script-src` and `connect-src` are `'self'` only |
| 9 | Separate marketing consent | Not applicable | No marketing email in the code |
| 10 | Unsubscribe link | Not applicable | Same |
| 11 | Only necessary data | Open | Whether each form field is needed is the firm's judgement. The Advisor's identifier filter defaults to `audit`, which records a detection and still sends the text (`netlify/functions/_data-boundary.js`) |
| 12 | Retention limits | Open | An unfiled draft is removed after 90 days untouched (`purgeStaleDraft` in `app.js`). Filed assessments are never removed automatically; what happens at the end of the retention period is PENDING |
| 13 | View and delete own data | Open | Export and delete exist in the app. No code path deletes the copy in Asana. For counsel: how deletion requests interact with the AML retention duty |
| 14 | Minors | Open | The privacy draft says the tool is not for anyone under 18; the firm's confirmation is PENDING |
| 15 | No AI training without consent | Open | Depends on the firm's account terms with each AI provider; PENDING |
| 16 | Third-party SDK review | Passes | No runtime dependencies and no third-party script |
| 17 | Data-processing agreements | Open | Acceptance status for each provider is PENDING; see [`../aims/third-party-register.md`](../aims/third-party-register.md) |
| 18 | Public list of processors | Open | A provider table is in the privacy draft; the storage country for each is PENDING |
| 19 | Colour contrast | Passes | axe-core, WCAG 2.0, 2.1 and 2.2 A and AA rules: zero violations on the five pages. Automated only; the README records that some badge colours were never independently audited |
| 20 | Alt text | Passes | Same automated check |
| 21 | Keyboard navigation | Passes | `test/keyboard.spec.mjs` in Chromium, now including the two legal pages. Other engines run in CI |
| 22 | No dark patterns | Passes | No pre-ticked boxes or unequal choices found on the pages; with no purchase flow most of this point has nothing to test |
| 23 | No fake countdown timers | Not applicable | No offers or deadlines |
| 24 | No hidden charges | Not applicable | No payments |
| 25 | Renewal notice | Not applicable | No subscriptions |
| 26 | Easy cancellation | Not applicable | No subscriptions |
| 27 | No unprovable promises | Passes | No "guaranteed", "best", "number one" or "100%" claims in the HTML pages. Text built by JavaScript was not searched |
| 28 | No fake reviews | Not applicable | No reviews shown |
| 29 | No false certification seals | Passes | No SOC 2, ISO 27001 or HIPAA seal and no "GDPR compliant" claim on the pages |
| 30 | Realistic uptime | Passes | No uptime promise; the "UPTIME" tile on the console is a session clock |
| 31 | Customer logos | Not applicable | None shown |
| 32 | AI content labelled | Passes | The Advisor page states that the user is interacting with an AI system and that output is decision support |
| 33 | Image and font licences | Open | Font licences now ship with the fonts. The origin and licence of the persona and robot images is PENDING |
| 34 | Open-source licence duties | Passes | The three typefaces are under the SIL Open Font License and its text is in `assets/fonts/`. No GPL or AGPL licence in `package-lock.json` or in the PyPI metadata of the packages pinned in `ci/requirements.txt` |
| 35 | DMCA agent registration | Not applicable | Users do not publish content |

## 2. What was changed as a result

- PR #1245: Google Analytics removed; the two legal pages restyled so the
  production CSP no longer discards their layout; both legal drafts extended
  from the data inventory; font licence texts added.
- The follow-up change that adds this record: suite navigation and a skip link
  on the two legal pages, and the legal pages added to the axe, runtime-CSP,
  keyboard and pa11y checks so a regression there fails CI. The same change
  restyles `404.html` (its inline style block was discarded by the CSP), caches
  the legal pages for offline use, adds a print layout for them, and adds a guard
  in `test/csp.test.mjs` that fails when the server functions gain an outbound
  host that the privacy page does not name.

## 3. Open items

**PENDING (facts only the firm has)**

- The firm's full legal name, country and a working privacy contact.
- Where staff and customers are located, and whether anyone under 18 uses the tool.
- The storage country and data-processing-agreement status for each provider.
- Whether any AI provider may use the firm's inputs for training.
- The origin and licence of the persona and robot images.
- What happens to a filed record when its retention period ends.

**For counsel**

- The legal basis for sending data to providers outside the UAE.
- Which privacy rights apply, and where AML record-keeping limits them.
- Whether sending customer and employee names to public news search services
  must be disclosed, and in which notice.
- Limits of liability and governing law in the terms.

## 4. How to repeat this review

- `npm test` runs the static guards, including `test/csp.test.mjs`.
- `npx playwright test --config=playwright.cross-browser.config.mjs` runs the
  axe, runtime-CSP and keyboard specs on all five pages.
- The data inventory behind points 1, 11 to 13 and 16 to 18 was built by
  reading every outbound request in `app.js`, `advisor.js`, `console.js`,
  `netlify/functions/`, the Python engine and `scripts/`. Re-read those when a
  provider is added.
