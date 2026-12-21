// Looks into every plugin of the marketplaces once and writes lib/plugin-index.json: how many skills, agents and remote
// connectors each holds, and the connectors themselves, when they answer. Run now and then: node scripts/index-plugins.mjs
// (with --connectors: only check the connectors of the last run again).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Marketplace } from '../lib/marketplace.mjs';
import { discover } from '../lib/mcp-oauth.mjs';

const out = new URL('../lib/plugin-index.json', import.meta.url);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugins-'));
const market = new Marketplace({ dir, cacheFile: path.join(dir, 'catalog.json'), index: { plugins: {} } });

async function each(items, limit, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: limit }, async () => { while (queue.length) await work(queue.shift()); }));
}

const again = process.argv.includes('--connectors') && JSON.parse(fs.readFileSync(out, 'utf8'));
const plugins = again ? again.plugins : {};
const found = new Map((again ? again.connectors : []).map((c) => [c.url, c])); // url -> connector
const site = (host) => host.split('.').slice(-2).join('.');
const brand = (host) => host.split('.').at(-2);
const plain = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
if (!again) await each(await market.catalog(), 8, async (entry) => {
  try {
    const plugin = await market.open(entry.id);
    plugins[entry.id] = [plugin.skills.length, plugin.agents.length, Object.keys(plugin.mcp).length];
    for (const [name, spec] of Object.entries(plugin.mcp)) {
      if (!/^https:\/\/[^$?{}]+$/.test(spec.url)) continue;
      const url = spec.url.replace(/\/$/, '');
      const { hostname } = new URL(url);
      // The maker's own plugin says best what the connector is; others only mention it.
      const own = entry.by !== 'Anthropic' && Object.keys(plugin.mcp).length === 1 || plain(entry.id).includes(plain(brand(hostname)));
      if (found.has(url) && (found.get(url).own || !own)) continue;
      found.set(url, { own, name: own ? entry.id : name, title: own ? entry.title : name, by: own && entry.by !== 'Anthropic' ? entry.by : site(hostname), description: own ? entry.description : '', url, headers: spec.headers || {} });
    }
    console.log(entry.id, ...plugins[entry.id]);
  } catch (e) {
    if (e.code === 'too-big' || e.code === 'gone') plugins[entry.id] = [0, 0, 0]; // cannot be installed: not offered
    console.log(entry.id, 'FAILED', e.message);
  }
});

// Names as their makers write them.
const CASE = ['ClickUp', 'GitHub', 'GitLab', 'PayPal', 'MongoDB', 'MSCI', 'MYOB', 'BigQuery', 'Bigdata.com', 'RingEX', 'BioRender', 'FactSet', 'iCapital', 'Wealth.com', 'CAIS', 'TikTok', 'DocuSign', 'AWS', 'monday', 'CRM', 'CockroachDB', 'You.com', 'CodeRabbit', 'CodSpeed'];
const TITLES = { Ot: 'Open Targets', Youdotcom: 'You.com', 'Incident Io': 'incident.io', Planetscale: 'PlanetScale', 'Otter Ai': 'Otter.ai', 'Intuit Quickbooks': 'QuickBooks', Mercadopago: 'Mercado Pago', 'Amplitude Eu': 'Amplitude (EU)', Ads: 'Atlassian Ads', Forge: 'Atlassian Forge' };
function tidy(c) {
  const { hostname } = new URL(c.url);
  const by = /^[a-z0-9-]+$/.test(c.by) ? site(hostname) : c.by; // a GitHub account is no company name
  let title = c.title.replace(/[-_]+/g, ' ').replace(/(^| )[a-z]/g, (s) => s.toUpperCase()).replace(/ (Agent Skills|Skills|Plugin|Mcp|Developer Kit)$/, '');
  for (const word of CASE) title = title.replace(new RegExp(`(^| )${word.replace('.', '[ .]?')}(?= |$)`, 'i'), `$1${word}`);
  title = TITLES[title] || title;
  if (!title.includes(' ') && plain(title) === plain(by)) title = by.includes('.') && /^[a-z.]+$/.test(by) ? title : by;
  // Headers that only name the plugin are not ours to send; those with a value to fill in stay.
  return { ...c, title, by, description: c.description.slice(0, 300), headers: Object.fromEntries(Object.entries(c.headers).filter(([, v]) => v.includes('${'))) };
}

const connectors = [];
// Addresses made for Claude alone are left out, and so are test systems.
const usable = [...found.values()].filter((c) => !/claude|anthropic|sandbox/i.test(c.url)).map(tidy);
await each(usable, 8, async ({ own, ...connector }) => {
  try {
    const res = await fetch(connector.url, {
      method: 'POST', signal: AbortSignal.timeout(20_000), headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'opencode-web', version: '1' } } }),
    });
    res.body?.cancel();
    if (!res.ok && res.status !== 401 && res.status !== 403) throw new Error(`HTTP ${res.status}`);
    // Without a key of its own it must take a sign-in, and one that this site can register for.
    let access = res.ok ? 'open' : 'sign-in';
    if (new URL(connector.url).hostname.endsWith('.googleapis.com')) access = 'client'; // lists its tools to anyone, runs them for none
    else if (Object.keys(connector.headers).length) access = 'key';
    else if (!res.ok) {
      const meta = await discover({ ...connector, challenge: res.headers.get('www-authenticate') || '' }).then((d) => d.meta, () => null);
      if (!meta) access = 'key';
      else if (!meta.registration_endpoint) access = 'client';
    }
    connectors.push({ ...connector, access });
  } catch (e) {
    console.log(connector.url, 'NO ANSWER', e.message);
  }
});
// Two of one title: say what differs in their addresses.
for (const same of Map.groupBy(connectors, (c) => c.title).values()) {
  if (same.length < 2) continue;
  const words = same.map((c) => c.url.slice('https://'.length).split(/[./]/));
  same.forEach((c, i) => {
    const own = words[i].filter((w) => !words.every((other) => other.includes(w)));
    if (own.length) c.title += ` (${own.join(' ')})`;
  });
}
connectors.sort((a, b) => a.title.localeCompare(b.title));
fs.writeFileSync(out, JSON.stringify({ plugins: Object.fromEntries(Object.entries(plugins).sort()), connectors }, null, 1) + '\n');
fs.rmSync(dir, { recursive: true });
console.log(Object.keys(plugins).length, 'plugins,', connectors.length, 'connectors');
