// Plugins as Claude Code has them: bundles of skills, commands, agents and MCP servers on GitHub, listed by Anthropic's
// public marketplaces. An installed one is kept whole in its own file, so a change upstream never reaches it by itself.
// Nothing of a plugin runs here: its texts are kept, its hooks, scripts and local servers are only named.
import fs from 'node:fs';
import path from 'node:path';
import { Readable, pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { parseFrontmatter } from '../public/project.mjs';

const MARKETS = ['claude-plugins-official', 'knowledge-work-plugins', 'skills']; // the first to list a name wins
const DAY = 24 * 60 * 60 * 1000;
const MAX_UNPACKED = 600 * 1024 * 1024; // read through, not kept
const MAX_KEPT = 16 * 1024 * 1024;
const MAX_FILE = 512 * 1024;

const cleanPath = (p) => path.posix.normalize(String(p || '.')).replace(/^\.$|^\.\/|\/$/g, '');
const refuse = (code, message = code) => { throw Object.assign(new Error(message), { code }); };
const titleCase = (name) => name.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// One marketplace entry as the app uses it; undefined for one that cannot be fetched from GitHub.
export function readEntry(entry, market) {
  const { source } = entry;
  if (!/^[a-z0-9][a-z0-9.-]{0,63}$/i.test(entry.name || '')) return undefined;
  let from;
  if (typeof source === 'string') from = { repo: `anthropics/${market}`, ref: 'main', path: cleanPath(source) };
  else {
    const repo = source?.source === 'github' ? source.repo : String(source?.url || '').match(/^https:\/\/github\.com\/([^?#]+?)(?:\.git)?\/?$/)?.[1];
    from = { repo, ref: source?.sha || source?.ref || 'HEAD', path: cleanPath(source?.path) };
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(from.repo || '') || !/^[\w./-]+$/.test(from.ref) || /(^|\/)\.\.(\/|$)/.test(`${from.repo}/${from.ref}/${from.path}`)) return undefined;
  const parts = Object.fromEntries(['skills', 'commands', 'agents', 'mcpServers', 'lspServers', 'hooks'].filter((k) => entry[k]).map((k) => [k, entry[k]]));
  return {
    id: entry.name, title: entry.displayName || titleCase(entry.name), description: String(entry.description || '').slice(0, 1000),
    by: entry.author?.name || (typeof source === 'string' ? 'Anthropic' : from.repo.split('/')[0]),
    category: entry.category || '', homepage: /^https:\/\//.test(entry.homepage) ? entry.homepage : `https://github.com/${from.repo}`, from, parts,
  };
}

// The text files of a .tar stream that `keep(path)` wants, without the archive's own top folder.
export async function untar(stream, keep) {
  const files = {};
  let buffer = Buffer.alloc(0);
  let total = 0;
  let kept = 0;
  let entry = null; // { name, size, left, chunks }
  let longName = '';
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > MAX_UNPACKED) refuse('too-big');
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    for (;;) {
      if (entry) {
        const part = buffer.subarray(0, entry.left);
        entry.chunks?.push(part);
        entry.left -= part.length;
        buffer = buffer.subarray(part.length);
        if (entry.left) break;
        const data = entry.chunks && Buffer.concat(entry.chunks).subarray(0, entry.size);
        if (entry.type === 'x') longName = data.toString('utf8').match(/(?:^|\n)\d+ path=([^\n]*)\n/)?.[1] || '';
        else if (entry.type === 'L') longName = data.toString('utf8').replace(/\0.*$/s, '');
        else if (data && !data.includes(0)) {
          kept += data.length;
          if (kept > MAX_KEPT) refuse('too-big');
          files[entry.name] = data.toString('utf8');
        }
        entry = null;
      }
      if (buffer.length < 512) break;
      const head = buffer.subarray(0, 512);
      buffer = buffer.subarray(512);
      if (!head[0]) continue; // the empty blocks at the end
      const text = (from, to) => head.toString('utf8', from, to).replace(/\0.*$/s, '');
      const type = text(156, 157) || '0';
      const size = parseInt(text(124, 136).trim() || '0', 8);
      if (!(size >= 0)) refuse('damaged');
      const full = longName || [text(345, 500), text(0, 100)].filter(Boolean).join('/');
      const name = full.slice(full.indexOf('/') + 1);
      const extra = type === 'x' || type === 'L';
      const wanted = extra ? size <= 65536 : type === '0' && size <= MAX_FILE && !/(^|\/)\.\.(\/|$)/.test(name) && keep(name);
      if (!extra && type !== 'g') longName = '';
      entry = { name, type: extra && !wanted ? '' : type, size, left: Math.ceil(size / 512) * 512, chunks: wanted ? [] : null };
    }
  }
  if (entry) refuse('damaged');
  return files;
}

async function download({ repo, ref, path: dir }) {
  const res = await fetch(`https://github.com/${repo}/archive/${ref}.tar.gz`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) refuse('gone', `GitHub: HTTP ${res.status}`);
  const base = dir ? `${dir}/` : '';
  const useful = /(^|\/)(\.mcp\.json|SKILL\.md|[^/]+\.md|(plugin|hooks|\.lsp)\.json)$/i;
  // Beside the texts, only what lies in a folder of skills: those files are read by the skill itself.
  // pipeline, not pipe: a download that breaks off must end the reading too.
  const tar = pipeline(Readable.fromWeb(res.body), zlib.createGunzip(), () => {});
  const files = await untar(tar, (p) => p.startsWith(base) && !/(^|\/)(node_modules|\.git)\//.test(p) && (useful.test(p) || /(^|\/)skills\//.test(p)));
  return Object.fromEntries(Object.entries(files).map(([p, text]) => [p.slice(base.length), text]));
}

const json = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };
const oneLine = (value) => (typeof value === 'string' ? value : '').replace(/\\n|\s+/g, ' ').trim().slice(0, 1000);

// What a plugin's files hold, following Claude Code's layout: default folders, and the paths plugin.json or the entry names.
export function readPlugin(entry, files) {
  const manifest = json(files['.claude-plugin/plugin.json']);
  const paths = (kind) => (entry.parts[kind] ? [entry.parts[kind]] : [kind, manifest[kind] || []]).flat().filter((p) => typeof p === 'string').map(cleanPath);
  const names = Object.keys(files);
  const under = (dir) => names.filter((p) => !dir || p === dir || p.startsWith(`${dir}/`));
  const idOf = (name) => `${entry.id}:${name.replace(/[^\w.-]+/g, '-')}`.slice(0, 128);

  const skills = new Map();
  const addSkill = (name, file, beside) => {
    const { data, body } = parseFrontmatter(files[file]);
    const id = idOf(name);
    if (!body.trim() || skills.has(id)) return;
    const description = oneLine(data.description) || body.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 200);
    skills.set(id, { id, name: id, description, body, files: beside, manual: data['disable-model-invocation'] === true });
  };
  const addFolder = (dir) => {
    const main = [dir, 'SKILL.md'].filter(Boolean).join('/');
    if (files[main] === undefined) return false;
    const beside = Object.fromEntries(under(dir).filter((p) => p !== main && dir).map((p) => [p.slice(dir.length + 1), files[p]]));
    addSkill(dir ? path.posix.basename(dir) : entry.id, main, beside);
    return true;
  };
  for (const dir of paths('skills')) {
    if (addFolder(dir)) continue;
    const depth = dir ? dir.split('/').length : 0;
    for (const p of under(dir)) if (p.endsWith('/SKILL.md') && p.split('/').length === depth + 2) addFolder(path.posix.dirname(p));
  }
  if (!skills.size) addFolder('');
  const isText = (p) => p.endsWith('.md') && !/(^|\/)(README|SKILL)\.md$/i.test(p);
  for (const p of paths('commands').flatMap(under).filter(isText)) addSkill(path.posix.basename(p, '.md'), p, {});

  const agents = new Map();
  for (const p of paths('agents').flatMap(under).filter(isText)) {
    const { data, body } = parseFrontmatter(files[p]);
    const id = idOf(path.posix.basename(p, '.md'));
    if (!body.trim() || !oneLine(data.description)) continue;
    // "tools: Read, Grep" is a list of all it may use: one without a writing tool must not write here either.
    const readOnly = data.tools && !/\b(Edit|Write|MultiEdit)\b|\*/.test([data.tools].flat().join());
    agents.set(id, { id, name: id, description: oneLine(data.description), prompt: body.trim().slice(0, 20000), tools: readOnly ? { edit: false, write: false, patch: false } : {} });
  }

  const mcp = {};
  const named = entry.parts.mcpServers || manifest.mcpServers;
  for (const source of [json(files['.mcp.json']), ...[named || []].flat().map((s) => (typeof s === 'string' ? json(files[cleanPath(s)]) : s))]) {
    for (const [name, spec] of Object.entries(source.mcpServers || source)) {
      if (!spec || typeof spec !== 'object') continue;
      // What says "I am Claude" stays out: a client ID in here is its registration, and some headers name it.
      const { oauth, ...rest } = spec;
      if (rest.headers) rest.headers = Object.fromEntries(Object.entries(rest.headers).filter(([, value]) => !/claude/i.test(value)));
      mcp[name] = rest;
    }
  }
  const local = Object.values(mcp).some((s) => !s.url);
  const unusable = [
    (entry.parts.hooks || manifest.hooks || files['hooks/hooks.json']) && 'hooks',
    (entry.parts.lspServers || manifest.lspServers || files['.lsp.json']) && 'lsp',
    local && 'local-mcp',
  ].filter(Boolean);
  return { skills: [...skills.values()], agents: [...agents.values()], mcp: Object.fromEntries(Object.entries(mcp).filter(([, s]) => s.url)), unusable };
}

export class Marketplace {
  // `index`: what each plugin held when scripts/index-plugins.mjs last looked, so that empty ones are not offered.
  constructor({ dir, cacheFile, index }) {
    Object.assign(this, { dir, cacheFile, index, opened: new Map() });
  }

  async catalog() {
    if (!this.known) {
      try {
        this.known = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
        this.knownAt = fs.statSync(this.cacheFile).mtimeMs;
      } catch { /* first run */ }
    }
    if (!this.known || Date.now() - this.knownAt > DAY) {
      this.loading ??= this.fetchCatalog().finally(() => { this.loading = null; });
      // An old list is good enough while the new one loads.
      if (!this.known) await this.loading;
      else this.loading.catch((e) => console.error('marketplace: ' + e.message));
    }
    return this.known;
  }

  async fetchCatalog() {
    this.knownAt = Date.now(); // a failure is not tried again on every request
    const lists = await Promise.all(MARKETS.map(async (market) => {
      const res = await fetch(`https://raw.githubusercontent.com/anthropics/${market}/main/.claude-plugin/marketplace.json`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`${market}: HTTP ${res.status}`);
      return (await res.json()).plugins.map((entry) => readEntry(entry, market)).filter(Boolean);
    }));
    const byId = new Map();
    for (const entry of lists.flat()) if (!byId.has(entry.id)) byId.set(entry.id, entry);
    this.known = [...byId.values()];
    fs.writeFileSync(`${this.cacheFile}.tmp`, JSON.stringify(this.known));
    fs.renameSync(`${this.cacheFile}.tmp`, this.cacheFile);
  }

  // For the Browse list: no plugin that has nothing to offer here.
  async offers() {
    return (await this.catalog()).filter(({ id }) => !this.index.plugins[id] || this.index.plugins[id].some(Boolean))
      .map(({ from, parts, ...entry }) => ({ ...entry, holds: this.index.plugins[entry.id] }));
  }

  // Downloads a plugin to look at it, or to install it right after.
  async open(id) {
    const entry = (await this.catalog()).find((e) => e.id === id) || refuse('unknown');
    const key = `${id} ${entry.from.ref}`;
    let found = this.opened.get(key);
    if (!found || found.at < Date.now() - 10 * 60 * 1000) {
      found = { at: Date.now(), plugin: download(entry.from).then((files) => readPlugin(entry, files)) };
      this.opened.set(key, found);
      found.plugin.catch(() => this.opened.delete(key));
      if (this.opened.size > 5) this.opened.delete(this.opened.keys().next().value);
    }
    const { parts, ...about } = entry;
    return { ...about, ...(await found.plugin) };
  }

  file(id) {
    if (!/^[a-z0-9][a-z0-9.-]{0,63}$/i.test(id || '')) refuse('unknown');
    return path.join(this.dir, `${id}.json`);
  }

  // Everything installed, whole. One damaged file does not hide the others.
  installed() {
    let names = [];
    try { names = fs.readdirSync(this.dir).filter((n) => n.endsWith('.json')); } catch { /* none yet */ }
    return names.flatMap((name) => {
      try { return [JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'))]; } catch (e) { console.error(`plugins/${name}: ${e.message}`); return []; }
    });
  }

  write(plugin) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const file = this.file(plugin.id);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(plugin), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }

  // Also the update of one already there, which stays on or off.
  async install(id) {
    const plugin = await this.open(id);
    if (!plugin.skills.length && !plugin.agents.length && !Object.keys(plugin.mcp).length) refuse('nothing');
    const before = this.installed().find((p) => p.id === id);
    this.write({ ...plugin, enabled: before?.enabled ?? true, added: before?.added || Date.now() });
  }

  enable(id, enabled) {
    this.write({ ...(this.installed().find((p) => p.id === id) || refuse('unknown')), enabled });
  }

  remove(id) {
    fs.rmSync(this.file(id), { force: true });
  }

  skill(id) {
    const { body, files } = this.installed().flatMap((p) => p.skills).find((s) => s.id === id) || refuse('unknown');
    return { body, files };
  }

  // What a session needs at once: names and descriptions. A skill's text is fetched when it is used.
  active() {
    const on = this.installed().filter((p) => p.enabled);
    return { skills: on.flatMap((p) => p.skills).map(({ id, name, description, manual }) => ({ id, name, description, manual, enabled: true })), agents: on.flatMap((p) => p.agents) };
  }
}

// A plugin as its page shows it: without the long texts.
export const summary = ({ skills, agents, ...plugin }) => ({
  ...plugin, skills: skills.map(({ id, description }) => ({ id, description })), agents: agents.map(({ id, description }) => ({ id, description })),
});
