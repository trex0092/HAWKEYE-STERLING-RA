# Lovable integration

How to use Hawkeye Sterling reference data in an app built with
[Lovable](https://docs.lovable.dev/integrations/introduction), and what must stay
out of it. Lovable's behaviour below is taken from its documentation, read on
23 December 2026.

## What you can connect today

These files are public in this repository, need no key and hold no customer data.
Lovable can call a service without credentials
[with no connector](https://docs.lovable.dev/integrations/any-api.md).

Base address: `https://raw.githubusercontent.com/trex0092/HAWKEYE-STERLING-RA/main/`

| File | Content |
|---|---|
| `data/jurisdiction-risk.json` | FATF lists: `grey` and `high` (call for action) |
| `data/fatf-assessments.json` | Each listed country with its FATF statement and source link |
| `data/red-flags.json` | Red-flag indicators by category, for review only |

Read from `main`, not from the live site, which can be behind `main`.

### Prompt to paste into Lovable

```text
Build a read-only page that shows the FATF grey list and call-for-action list.
Load this JSON from a server function, not from the browser:
https://raw.githubusercontent.com/trex0092/HAWKEYE-STERLING-RA/main/data/jurisdiction-risk.json
Use the arrays "grey" and "high", and show "_meta.last_reviewed" as the review date.
If the request fails or either array is missing or empty, show an error.
Never show an empty list as "no countries listed".
Do not collect, store or ask for customer data.
```

## What must not be connected

- **`APP_SHARED_TOKEN`.** There is one shared token. It also opens
  [`asana-mirror`](api/functions.md), which returns the assessment register with
  customer names. Do not enter it in a Lovable connector, secret or chat.
- **Asana, Anthropic or Composio keys.** They stay in the Netlify and GitHub settings.
- **Customer, employee, screening or case data**, in prompts, uploads or databases.
- **Screening or risk decisions.** A Lovable page may display reference data. It must
  not clear, score or onboard anyone.

## MCP server

Lovable accepts a [custom MCP server](https://docs.lovable.dev/integrations/custom-mcp.md)
by URL. [`mcp_server.py`](mcp-server.md) speaks over standard input and output on one
machine and has no URL, so it cannot be added. Putting it on the internet would expose
the screening engine and needs its own security review first.

## Before connecting anything private

A connection that carries firm or customer data needs all of these first:

1. Lovable recorded in the third-party register: data processing agreement,
   subprocessors, retention, region and the UAE PDPL transfer basis.
2. A separate read-only endpoint with its own key, so the key can be revoked alone.
3. Approval by the owner named in [`GOVERNANCE.md`](../GOVERNANCE.md).
