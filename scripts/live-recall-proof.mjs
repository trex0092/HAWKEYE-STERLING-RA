#!/usr/bin/env node
/* Live recall proof: take real designated names from the official OFAC and UN
   files as published now, alter them the way names get altered in practice, and
   screen each altered name against the full lists with the production matcher.
   A line reports how many still reach the designation they came from.
   This measures recall on known designations only. It is not a comparison with
   any commercial product and says nothing about false positives.
   Usage: node scripts/live-recall-proof.mjs [namesPerShape=200] */
import { pathToFileURL } from 'node:url';
import {
  buildIndex, screenName, normalizeName, screenableTokens, parseOfacCsv, parseOfacAltCsv, parseUnXml
} from './sanctions-match.mjs';

const SOURCES = [
  ['OFAC SDN', 'https://www.treasury.gov/ofac/downloads/sdn.csv', parseOfacCsv, 10000],
  ['OFAC SDN aliases', 'https://www.treasury.gov/ofac/downloads/alt.csv', parseOfacAltCsv, 10000],
  ['UN consolidated', 'https://scsanctions.un.org/resources/xml/en/consolidated.xml', parseUnXml, 500]
];

/* Drop the middle letter of the longest word. */
export function dropLetter(name) {
  const w = name.split(' ');
  const k = w.reduce((b, y, i) => (y.length > w[b].length ? i : b), 0);
  const m = w[k].length >> 1;
  w[k] = w[k].slice(0, m) + w[k].slice(m + 1);
  return w.join(' ');
}
export const SHAPES = {
  'exact name': n => n,
  'one letter dropped': dropLetter,
  'word order reversed': n => n.replace(/,/g, '').split(' ').reverse().join(' '),
  'renamed: "New Horizon Venture (ex NAME)"': n => 'New Horizon Venture (ex ' + n.replace(/[()]/g, '') + ')',
  'company name written without spaces': n => n.replace(/[^A-Za-z ]/g, '').toLowerCase()
    .replace(/(^| )([a-z])/g, (m, p, c) => c.toUpperCase())
};
const FIRM = /\b(LLC|LTD|COMPANY|LIMITED|TRADING|SHIPPING)\b/i;

/* Evenly spaced, so the same list always gives the same sample. */
export function sample(arr, n) {
  if (arr.length <= n) return arr;
  return Array.from({ length: n }, (_, i) => arr[Math.floor(i * arr.length / n)]);
}

export function measure(lists, perShape = 200) {
  const index = buildIndex(lists);
  const names = [...new Set(lists.flatMap(l => l.names))]
    .filter(n => /^[\x20-\x7e]+$/.test(n) && screenableTokens(normalizeName(n)).length >= 2);
  return Object.entries(SHAPES).map(([shape, alter]) => {
    const pool = sample(shape.startsWith('company') ? names.filter(n => FIRM.test(n)) : names, perShape);
    const caught = pool.filter(n => screenName(alter(n), index).lists
      .some(h => normalizeName(h.hitName) === normalizeName(n))).length;
    return { shape, caught, of: pool.length };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lists = [];
  for (const [name, url, parse, floor] of SOURCES) {
    const res = await fetch(url, { signal: globalThis.AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(name + ': HTTP ' + res.status);
    const names = parse(await res.text());
    if (names.length < floor) throw new Error(name + ': only ' + names.length + ' names, expected at least ' + floor);
    console.log(name + ': ' + names.length + ' names');
    lists.push({ id: name, name, names });
  }
  for (const r of measure(lists, Number(process.argv[2]) || 200)) {
    console.log(r.shape + ': ' + r.caught + '/' + r.of + ' (' + (100 * r.caught / r.of).toFixed(1) + '%)');
  }
}
