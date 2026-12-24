// Server-side tools the browser cannot run itself: webfetch, websearch and remote MCP servers.
// Behaviour follows opencode (packages/core/src/tool/plugin/webfetch.ts, plugin/websearch/*, MCP over HTTP).
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import fs from 'node:fs';
import { convertHTMLToMarkdown } from './html-markdown.mjs';

const MAX_FETCH_BYTES = 5 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 100_000;
const MAX_REDIRECTS = 10;
const USER_AGENT = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OpenCode-User/1.0; +https://opencode.ai';

// ---- webfetch: only public internet addresses, checked on every lookup and redirect ----
export function isPublicAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT, Tailscale
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return false;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    if (/^(fc|fd|fe[89ab]|ff)/.test(x) || x.startsWith('64:ff9b:') || x.startsWith('2001:db8')) return false;
    return true;
  }
  return false;
}

// Used as the socket's lookup, so the address actually connected to is the one checked (no DNS rebinding gap).
export function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const blocked = addresses.find((a) => !isPublicAddress(a.address));
    if (blocked) return callback(new Error(`Blocked: ${hostname} resolves to a private address`));
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

export function checkUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('URL must use http:// or https://');
  if (url.username || url.password) throw new Error('URL must not include credentials');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !isPublicAddress(host)) throw new Error('Blocked: private address');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new Error('Blocked: private address');
  }
  url.hash = '';
  return url;
}

// One request, no redirects followed. Pass publicLookup for an address the user did not choose.
export function requestOnce(url, { body, ...options }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, options, (res) => {
      const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
      const stream = encoding === 'gzip' ? res.pipe(zlib.createGunzip())
        : encoding === 'deflate' ? res.pipe(zlib.createInflate())
          : encoding === 'br' ? res.pipe(zlib.createBrotliDecompress())
            : res;
      const chunks = [];
      let size = 0;
      stream.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_FETCH_BYTES) {
          req.destroy();
          reject(new Error(`Response exceeded ${MAX_FETCH_BYTES / 1024 / 1024} MB`));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      stream.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
    req.end(body);
  });
}

const ACCEPT = {
  markdown: 'text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1',
  text: 'text/plain;q=1.0, text/markdown;q=0.9, text/html;q=0.8, */*;q=0.1',
  html: 'text/html;q=1.0, application/xhtml+xml;q=0.9, text/plain;q=0.8, text/markdown;q=0.7, */*;q=0.1',
};

export async function webfetch({ url, format = 'markdown', timeout }) {
  const fmt = ACCEPT[format] ? format : 'markdown';
  const timeoutMs = Math.min(Math.max(Number(timeout) || 30, 1), 120) * 1000;
  const headers = { 'User-Agent': USER_AGENT, Accept: ACCEPT[fmt], 'Accept-Language': 'en-US,en;q=0.9', 'Accept-Encoding': 'gzip, deflate, br' };
  let target = checkUrl(url);
  let res;
  for (let redirects = 0; ; redirects++) {
    res = await requestOnce(target, { headers, lookup: publicLookup, timeout: timeoutMs });
    if (![301, 302, 303, 307, 308].includes(res.status) || !res.headers.location) break;
    if (redirects >= MAX_REDIRECTS) throw new Error(`Too many redirects (more than ${MAX_REDIRECTS})`);
    target = checkUrl(new URL(res.headers.location, target).href);
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`Request failed with status code ${res.status}`);
  const contentType = String(res.headers['content-type'] || '');
  if (/^(image|audio|video)\//.test(contentType) || contentType.includes('application/pdf')) {
    return `Fetched ${contentType} (${res.body.length} bytes). This content type cannot be shown as text.`;
  }
  let output = res.body.toString('utf8');
  if (fmt !== 'html' && /html/i.test(contentType)) output = convertHTMLToMarkdown(output);
  if (output.length > MAX_OUTPUT_CHARS) output = output.slice(0, MAX_OUTPUT_CHARS) + `\n\n(Output truncated at ${MAX_OUTPUT_CHARS} characters.)`;
  return output;
}

// ---- MCP over HTTP (streamable HTTP transport): JSON-RPC by POST, answer as JSON or as SSE ----
function extractResult(body, id) {
  const parse = (text) => {
    const trimmed = text.trim();
    if (!trimmed.startsWith('{')) return undefined;
    try {
      const message = JSON.parse(trimmed);
      if (message.id !== id || 'method' in message) return undefined;
      return message;
    } catch {
      return undefined;
    }
  };
  const direct = parse(body);
  if (direct) return direct;
  for (const line of body.split('\n')) {
    if (line.startsWith('data:')) {
      const message = parse(line.slice(5));
      if (message) return message;
    }
  }
  return undefined;
}

let rpcId = 0;
async function rpc(server, method, params, { notify = false, renewed = false } = {}) {
  const id = notify ? undefined : ++rpcId;
  const token = await server.token?.();
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(server.headers || {}),
    ...(server.session ? { 'Mcp-Session-Id': server.session } : {}),
    ...(server.protocol ? { 'MCP-Protocol-Version': server.protocol } : {}),
  };
  const res = await fetch(server.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', ...(notify ? {} : { id }), method, ...(params ? { params } : {}) }),
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401) {
    server.challenge = res.headers.get('www-authenticate') || undefined;
    if (token && !renewed && await server.token(token)) return rpc(server, method, params, { notify, renewed: true });
  }
  if (notify) return undefined;
  const session = res.headers.get('mcp-session-id');
  if (session) server.session = session;
  const body = await res.text();
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  const message = extractResult(body, id);
  if (!message) throw new Error(`No answer to ${method}`);
  if (message.error) throw new Error(message.error.message || `${method} failed`);
  return message.result;
}

async function initialize(server) {
  server.session = undefined;
  server.protocol = undefined;
  const result = await rpc(server, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'opencode-web', version: '1.0.0' },
  });
  server.protocol = result.protocolVersion;
  await rpc(server, 'notifications/initialized', undefined, { notify: true });
}

// A request on an expired session (404) starts a new session and tries once more.
async function request(server, method, params) {
  if (!server.protocol) await initialize(server);
  try {
    return await rpc(server, method, params);
  } catch (error) {
    if (error.status !== 404 && error.status !== 400) throw error;
    await initialize(server);
    return rpc(server, method, params);
  }
}

const toolName = (serverName, tool) => `${serverName}_${tool}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);

function resultText(result) {
  const parts = (result?.content || []).map((item) => {
    if (item.type === 'text') return item.text;
    if (item.type === 'resource' && item.resource?.text) return item.resource.text;
    return `[${item.type} content omitted]`;
  });
  return parts.join('\n') || JSON.stringify(result?.structuredContent ?? {});
}

// Servers configured like opencode's "mcp" section: { "mcp": { "name": { "type": "remote", "url", "headers", "oauth", "enabled" } } }
const hasKey = (headers) => Object.keys(headers || {}).some((key) => key.toLowerCase() === 'authorization');

export class McpServers {
  constructor(file, auth) {
    this.file = file;
    this.auth = auth; // McpAuth: sign-ins and their tokens
    this.state = new Map(); // name -> { url, headers, oauth, session, protocol, tools, toolsAt, error, needsAuth }
  }

  config() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')).mcp || {};
    } catch {
      return {};
    }
  }

  write(mcp) {
    fs.writeFileSync(this.file, JSON.stringify({ mcp }, null, 2), { mode: 0o600 });
  }

  servers() {
    const config = this.config();
    for (const name of this.state.keys()) if (!config[name]) this.state.delete(name);
    return Object.entries(config)
      .filter(([, entry]) => entry && entry.type === 'remote' && typeof entry.url === 'string' && entry.enabled !== false)
      .map(([name, entry]) => {
        let server = this.state.get(name);
        const same = (key) => JSON.stringify(server[key]) === JSON.stringify(entry[key] || {});
        if (!server || server.url !== entry.url || !same('headers') || !same('oauth')) {
          server = { name, url: entry.url, headers: entry.headers || {}, oauth: entry.oauth || {} };
          // A key the user typed is used as it is; otherwise the sign-in's token.
          if (!hasKey(server.headers)) server.token = (refused) => this.auth.token(server, refused);
          this.state.set(name, server);
        }
        return server;
      });
  }

  async tools() {
    const all = await Promise.all(this.servers().map(async (server) => {
      if (server.tools && Date.now() - server.toolsAt < 5 * 60 * 1000) return server.tools;
      try {
        const tools = [];
        let cursor;
        do {
          const page = await request(server, 'tools/list', cursor ? { cursor } : {});
          tools.push(...(page.tools || []));
          cursor = page.nextCursor;
        } while (cursor && tools.length < 500);
        server.tools = tools.map((tool) => ({
          server: server.name,
          tool: tool.name,
          name: toolName(server.name, tool.name),
          description: tool.description || '',
          title: tool.title || tool.annotations?.title || tool.name,
          readOnly: tool.annotations?.readOnlyHint === true,
          inputSchema: tool.inputSchema || { type: 'object', properties: {} },
        }));
        server.toolsAt = Date.now();
        server.error = undefined;
        server.needsAuth = false;
      } catch (error) {
        server.tools = [];
        server.toolsAt = Date.now();
        server.error = error.cause?.code || error.message;
        server.needsAuth = error.status === 401 && Boolean(server.token);
      }
      return server.tools;
    }));
    return all.flat();
  }

  // What the user chose per tool, by the name the model calls it: "ask" or "deny". Anything else is allowed.
  rules() {
    return Object.fromEntries(Object.entries(this.config()).flatMap(([server, entry]) =>
      Object.entries(entry?.permissions || {}).map(([tool, action]) => [toolName(server, tool), action])));
  }

  // The tools the model may know about: all but the blocked ones.
  async allowed() {
    const rules = this.rules();
    return (await this.tools()).filter((t) => rules[t.name] !== 'deny');
  }

  async call(name, args) {
    const tool = (await this.allowed()).find((t) => t.name === name);
    if (!tool) return undefined;
    const server = this.state.get(tool.server);
    const result = await request(server, 'tools/call', { name: tool.tool, arguments: args || {} }).catch((error) => {
      if (error.status !== 401) throw error;
      this.reconnect(server.name);
      throw new Error(`The MCP server "${server.name}" needs the user to sign in again: type /mcp and choose it.`);
    });
    const text = resultText(result);
    if (result?.isError) throw new Error(text || `${tool.tool} returned an error`);
    return text.length > MAX_OUTPUT_CHARS ? text.slice(0, MAX_OUTPUT_CHARS) + '\n\n(Output truncated.)' : text;
  }

  // Forgets the connection, so the next use starts a new one.
  reconnect(name) {
    this.state.delete(name);
  }

  // For the settings page: never returns header values, which may hold keys.
  async status() {
    await this.tools();
    const config = this.config();
    return Object.entries(config).map(([name, entry]) => {
      const server = this.state.get(name);
      const signedIn = Boolean(this.auth.entry({ name, url: entry.url }));
      return {
        name,
        url: entry.url,
        enabled: entry.enabled !== false,
        // Some servers (Google's) list tools to anyone; with a client ID set, the sign-in is still to come.
        needsAuth: Boolean(server?.needsAuth || (server && entry.oauth?.clientId && !signedIn)),
        signedIn,
        headers: Object.keys(entry.headers || {}),
        tools: (server?.tools || []).map((t) => ({ name: t.tool, title: t.title, description: t.description.slice(0, 600), readOnly: t.readOnly, permission: entry.permissions?.[t.tool] || 'allow' })),
        error: server?.error,
      };
    });
  }
}

// ---- websearch: Exa's public MCP endpoint, keyless unless EXA_API_KEY is set (opencode plugin/websearch/exa.ts) ----
export async function websearch({ query }, apiKey) {
  const url = new URL('https://mcp.exa.ai/mcp');
  if (apiKey) url.searchParams.set('exaApiKey', apiKey);
  const result = await rpc({ url: url.href }, 'tools/call', { name: 'web_search_exa', arguments: { query, numResults: 8 } });
  const text = resultText(result);
  if (result?.isError) throw new Error(text || 'Web search failed');
  const results = text.split(/\n\n---\n\n/).flatMap((block) => {
    const link = block.match(/^URL:\s*(.+)$/m)?.[1]?.trim();
    if (!link) return [];
    const title = block.match(/^Title:\s*(.+)$/m)?.[1]?.trim();
    const published = block.match(/^Published:\s*(.+)$/m)?.[1]?.trim();
    const content = block.match(/^(?:Highlights|Text):\s*\n?([\s\S]*)$/m)?.[1]?.trim();
    return [{
      url: link,
      ...(title && title !== 'N/A' ? { title } : {}),
      ...(published && published !== 'N/A' ? { published } : {}),
      ...(content ? { content: content.slice(0, 4000) } : {}),
    }];
  });
  return results.length ? JSON.stringify(results, null, 2) : 'No search results found. Please try a different query.';
}
