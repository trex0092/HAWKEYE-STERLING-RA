# API Reference — Netlify Functions

The app's backend includes the assessment functions, a shared rate limiter, a CSP-report sink, and an optional governed Composio orchestration surface. **The Asana token and Anthropic key live in the Netlify
environment and never reach the browser.** All functions apply, at the boundary:
a **CORS origin allow-list** (same-origin + `PRIMARY_ORIGIN`/`ALLOWED_ORIGINS`),
**POST-only** (405 otherwise), **`application/json` only** (415), a **1 MB body
cap** (413), JSON validation (400), and a **per-IP sliding-window rate limit**
(429; best-effort per-instance — see [`_ratelimit.js`](../../netlify/functions/_ratelimit.js)).

Base path: `/.netlify/functions/`. All responses are JSON `{ ok: boolean, … }`.

---

## `asana-task` — deliver a completed assessment
Creates (or idempotently updates) one Asana task in **HAWKEYE STERLING APP**, filed
into the section matching the risk band and stamped with custom fields.

**Request** `POST /.netlify/functions/asana-task`
```json
{
  "name": "REF-123 · Acme DMCC · EDD 24",
  "notes": "…assessment narrative…",
  "band": "EDD",                 // CDD | SDD | EDD | PROHIBITED → section
  "score": "24",
  "ref": "REF-123",              // stable reference (dedup key)
  "due_on": "2026-12-31",        // YYYY-MM-DD → Next Review
  "gid": "1234567890"            // optional: update an existing task
}
```
**Response** `200` `{ ok, gid, url, section, updated?|deduplicated? }`
**Behaviour** — 60 s in-memory dedup cache; ref-prefix + `external.gid` dedup
against the project; custom fields applied best-effort (a bad GID never loses the
delivery); 429/5xx retried.

## `asana-mirror` — register / activity-log backup
Two-way mirror of the on-device register and audit log.

**Request** `POST` `{ "action": "write", "register": [...], "audit": [...] }` or
`{ "action": "read" }`.
**Response (write)** `{ ok, register: {gid,url}, audit: {gid,url} }` ·
**(read)** `{ ok, register: [...], audit: [...] }`.
**Guards** — 2 MB body cap, ≤10 000 register items, per-field 2 000-char clip.
**Merge** — a write merges with the stored backup: the newer `savedAt` wins per
reference, and only a `register.delete` audit row removes one. The audit note
keeps the newest rows that fit; a register too large for one note returns 413.

## `risk-backup` — risk-data override mirror
Mirrors the officer's Risk Data overrides into one dedicated task (monthly git
commit gives an off-device audit trail).
**Request** `POST` `{ "sheet": { app, version, overrides: {...} } }` ·
**Response** `{ ok, gid, url }`.

## `brain-soul` — AI Advisor relay (gated on `ANTHROPIC_API_KEY`)
Relays an AML question to the Anthropic API behind the server-held key; returns a
guardrailed cited answer. **No customer record is sent.**

**Request** `POST /.netlify/functions/brain-soul`
```json
{ "mode": "speed|default|deep", "persona": "…", "question": "…", "context": "…" }
```
**Response** `{ ok, text, mode, model, elapsedMs, tippingOffFlagged, auditLine }`
**Behaviour** — model per mode (`claude-haiku-4-5` / `claude-sonnet-5` /
`claude-opus-5`); token budgets clipped to what the platform execution cap
affords. Where the cap cannot carry deep mode in one call, a client declaring
`deepContinue: true` gets it as a **guarded continuation**: several sync hops of
the deep model (assistant-prefill resume), the tipping-off guard re-run over the
full accumulated text on **every** hop, intermediate `deepPartial` responses
carrying only the resume state (never rendered), and `deepHops=N` on the final
audit line. Clients that do not declare it get a visible degrade to balanced via
`modeDegraded` / `modeDegradedReason`. SOUL charter
guardrails; tipping-off guard (P4) can withhold
output; injection/charter-leak detection; kill switch `ADVISOR_ENABLED`; upstream
error bodies are **not** reflected to the client.


## `composio-router` — optional business-app orchestration
Server-side bridge to Composio Tool Router for approved Asana, Gmail, Google
Drive, Slack and GitHub connections. Disabled by default and excluded from
screening, scoring and runtime-assurance decisions.

**Request** `POST /.netlify/functions/composio-router`, with
`X-App-Token: <APP_SHARED_TOKEN>`.

Supported action families include per-user session lifecycle, connected-account
linking, toolkit and tool discovery, tool and meta-tool execution, hosted MCP
session metadata, trigger management, webhook subscription management, and
session mount file operations. Raw authenticated proxy execution remains
separately disabled unless `COMPOSIO_ALLOW_PROXY=1`.

**Guards** — requires `COMPOSIO_ENABLED=1`, `COMPOSIO_API_KEY` and a configured
`APP_SHARED_TOKEN`; toolkit allow-list; origin checks; independent rate-limit
bucket; project key never returned to the client.

See [Composio orchestration integration](../composio-integration.md).

## `composio-webhook` — signed Composio trigger receiver
Receives Composio trigger deliveries and verifies `webhook-id`,
`webhook-timestamp` and `webhook-signature` using HMAC-SHA256 and
`COMPOSIO_WEBHOOK_SECRET`, with a bounded replay window. A valid event is
audit-labelled and acknowledged. Receipt does not automatically execute an
external action.

## `csp-report` — CSP violation sink
Receives `report-uri` CSP violation reports for monitoring. No secrets, no PII.

---

## Environment variables (server-side only)
| Var | Used by | Purpose |
|---|---|---|
| `ASANA_ACCESS_TOKEN` | asana-task/mirror/risk-backup | Asana API auth |
| `ASANA_PROJECT_GID` | same | delivery target (default HAWKEYE STERLING APP) |
| `ASANA_CF_REF/TIER/SCORE/NEXT_REVIEW` | asana-task | custom-field GIDs |
| `ANTHROPIC_API_KEY` | brain-soul | Advisor (absent ⇒ Advisor off, no egress) |
| `PRIMARY_ORIGIN` / `ALLOWED_ORIGINS` | all | CORS allow-list |
| `COMPOSIO_API_KEY` | composio-router | server-side Composio project key |
| `COMPOSIO_ENABLED` | composio-router | master kill switch, default off |
| `COMPOSIO_TOOLKITS` | composio-router | approved toolkit allow-list |
| `COMPOSIO_ALLOW_PROXY` | composio-router | separate raw proxy execution gate, default off |
| `COMPOSIO_WEBHOOK_SECRET` | composio-webhook | verifies signed trigger delivery |
| `APP_SHARED_TOKEN` | composio-router and other protected data endpoints | required shared request token for Composio orchestration |
| `ADVISOR_ENABLED` | brain-soul | kill switch |
| `ADVISOR_PLATFORM_CAP_MS` | brain-soul | the site's function execution cap (default 10000). The abort budget and every mode's token budget derive from it, so the function returns its own governed answer rather than being killed mid-flight — a killed invocation runs none of the guards |

*Error codes are uniform across functions: 400 invalid JSON · 403 origin/method ·
405 non-POST · 413 body too large · 415 wrong content-type · 429 rate-limited ·
5xx upstream (retried). Contracts reflect the code at 2 Jul 2026.*
