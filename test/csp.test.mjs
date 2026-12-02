/* CSP regression guardrail (deterministic, no browser needed).

   Enforces the invariant established when page logic was externalised so the
   Content-Security-Policy could drop 'unsafe-inline' from script-src:
     1. netlify.toml script-src is 'self' and carries NO 'unsafe-inline'.
     2. The three HTML pages contain NO inline event handlers (on*=) and NO
        inline executable <script> (every <script> must have a src=).
   If anyone re-introduces an inline handler or inline script, this fails in CI
   before it can silently neuter the CSP.

   Usage: node test/csp.test.mjs */
import { readFileSync, existsSync, readdirSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

const toml = readFileSync(new URL('../netlify.toml', import.meta.url), 'utf8');
const cspLine = (toml.match(/Content-Security-Policy\s*=\s*"([^"]*)"/) || [])[1] || '';
check('CSP header present in netlify.toml', cspLine.length > 0);

const scriptSrc = (cspLine.match(/script-src([^;]*)/) || [])[1] || '';
check('script-src directive present', scriptSrc.trim().length > 0);
check("script-src does NOT allow 'unsafe-inline'", !/'unsafe-inline'/.test(scriptSrc));
check("script-src allows 'self'", /'self'/.test(scriptSrc));
check("object-src is 'none'", /object-src 'none'/.test(cspLine));
check("base-uri is 'self'", /base-uri 'self'/.test(cspLine));
check("CSP requires Trusted Types for script sinks", /require-trusted-types-for 'script'/.test(cspLine));
check('CSP restricts Trusted Types policies to the default', /trusted-types default/.test(cspLine));

/* The Trusted Types default policy is installed by sw-register.js (the first
   script on every page) and locks down the script sinks. */
const swReg = readFileSync(new URL('../sw-register.js', import.meta.url), 'utf8');
check("sw-register.js creates the 'default' Trusted Types policy", /createPolicy\(\s*['"]default['"]/.test(swReg));
check('Trusted Types policy blocks string-to-script (createScript throws)', /createScript[\s\S]{0,80}throw/.test(swReg));
check('Trusted Types policy gates createScriptURL to same-origin', /createScriptURL[\s\S]{0,160}url\.origin === location\.origin/.test(swReg));
check('CSP declares a violation report sink (report-to/report-uri)', /report-to\s+csp-endpoint/.test(cspLine) && /report-uri\s+\/\.netlify\/functions\/csp-report/.test(cspLine));
check('Reporting-Endpoints header maps csp-endpoint to the function', /Reporting-Endpoints\s*=\s*"csp-endpoint=\\?"\/\.netlify\/functions\/csp-report\\?""/.test(toml));

const styleSrc = (cspLine.match(/style-src([^;]*)/) || [])[1] || '';
check('style-src directive present', styleSrc.trim().length > 0);
check("style-src does NOT allow 'unsafe-inline'", !/'unsafe-inline'/.test(styleSrc));
check("style-src allows 'self'", /'self'/.test(styleSrc));
const fontSrc = (cspLine.match(/font-src([^;]*)/) || [])[1] || '';
check("font-src does NOT reference Google Fonts", !fontSrc.includes('gstatic'));
check('CSP references NO Google Fonts origins (self-hosted)', !cspLine.includes('googleapis') && !cspLine.includes('gstatic'));

const INLINE_HANDLER = /\son[a-z]+\s*=\s*["']/i;
const INLINE_STYLE = /\sstyle\s*=\s*["']/i;
/* The two legal pages are held to the same rule: their inline style attributes
   were silently discarded by style-src 'self' in production until 2 Dec 2026. */
for (const file of ['index.html', 'console.html', 'advisor.html', 'privacy-policy.html', 'terms.html', '404.html']) {
  const html = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  check(`${file}: no inline event handlers`, !INLINE_HANDLER.test(html));
  check(`${file}: no inline style attributes`, !INLINE_STYLE.test(html));
  check(`${file}: no Google Fonts <link>`, !html.includes('googleapis') && !html.includes('gstatic'));

  /* Every <script>/<style> opening tag must carry a src/href (no inline JS/CSS).
     Scan opening tags by index to avoid a tag-matching regex (CodeQL-friendly). */
  const lower = html.toLowerCase();
  let inlineScripts = 0;
  for (let i = lower.indexOf('<script'); i !== -1; i = lower.indexOf('<script', i + 7)) {
    const end = html.indexOf('>', i);
    if (end === -1) break;
    if (!/\ssrc\s*=/.test(html.slice(i, end))) inlineScripts++;
  }
  check(`${file}: no inline <script> blocks (all external)`, inlineScripts === 0);
  check(`${file}: no inline <style> blocks (all external)`, !lower.includes('<style'));
}

/* Inline styles must not reappear in the page logic either (they would be
   blocked by style-src 'self'); dynamic styling uses the CSSOM instead. */
for (const js of ['app.js', 'console.js', 'advisor.js']) {
  const src = readFileSync(new URL('../' + js, import.meta.url), 'utf8');
  /* Attribute form `style="` (no spaces) — distinct from a `const style = "…"`
     variable. Inline style attributes in template HTML would be CSP-blocked. */
  check(`${js}: no inline style="" in template strings`, !/style="/.test(src));
}

/* Self-hosted fonts are present. */
check('fonts.css exists and defines @font-face', /@font-face/.test(readFileSync(new URL('../fonts.css', import.meta.url), 'utf8')));

/* The SIL Open Font License requires its text to travel with the font files. */
for (const f of ['OFL-manrope.txt', 'OFL-space-grotesk.txt', 'OFL-jetbrains-mono.txt']) {
  check(`assets/fonts/${f}: licence text ships with the fonts`,
    /SIL Open Font License, Version 1\.1/.test(readFileSync(new URL('../assets/fonts/' + f, import.meta.url), 'utf8')));
}

/* No analytics: the consent-gated Google Analytics loader was removed on 2 Dec 2026
   (its script was blocked by the site's own Trusted Types policy and its measurement
   ID was a placeholder). Keep it from drifting back in piecemeal. */
check('analytics.js is gone', !existsSync(new URL('../analytics.js', import.meta.url)));
for (const file of ['index.html', 'console.html', 'advisor.html', 'privacy-policy.html', 'terms.html']) {
  check(`${file}: loads no analytics script`, !/analytics\.js|googletagmanager/.test(readFileSync(new URL('../' + file, import.meta.url), 'utf8')));
}
check('CSP names no Google analytics origin', !/googletagmanager|google-analytics|analytics\.google/.test(cspLine));

/* The privacy draft must name every provider the code can send data to. A new
   outbound host in the site's server functions fails here until it is mapped to a
   provider, and every mapped provider must appear in privacy-policy.html. */
{
  const PROVIDER_BY_HOST = {
    'api.anthropic.com': 'Anthropic',
    'app.asana.com': 'Asana',
    'backend.composio.dev': 'Composio',
    'api.openai.com': 'OpenAI',
    'api.fraudlabspro.com': 'FraudLabs Pro',
  };
  const OWN_HOSTS = new Set(['hawkeye-sterling-ra.netlify.app']);
  const privacy = readFileSync(new URL('../privacy-policy.html', import.meta.url), 'utf8');
  const fnDir = new URL('../netlify/functions/', import.meta.url);
  const fnHosts = new Set();
  for (const name of readdirSync(fnDir)) {
    if (!name.endsWith('.js')) continue;
    for (const m of readFileSync(new URL(name, fnDir), 'utf8').matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) fnHosts.add(m[1].toLowerCase());
  }
  check('server functions reference at least one outbound host (scan is live)', fnHosts.size > 0);
  for (const host of fnHosts) {
    if (OWN_HOSTS.has(host)) continue;
    check(`outbound host ${host} in netlify/functions is mapped to a named provider`, Object.hasOwn(PROVIDER_BY_HOST, host));
  }
  const engine = ['../ai.py', '../screen.py', '../scripts/openai-screening-enrichment.mjs']
    .map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  for (const [host, provider] of Object.entries(PROVIDER_BY_HOST)) {
    const used = fnHosts.has(host) || engine.includes(host);
    check(`${provider} (${host}) is still used by the code this guard reads`, used);
    check(`privacy-policy.html names ${provider}`, privacy.includes(provider));
  }
  check('privacy-policy.html names the hosting provider (Netlify)', privacy.includes('Netlify'));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
if (fail) process.exit(1);
