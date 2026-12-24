// Browser sign-in for remote MCP servers, as the MCP authorization spec describes and Claude Code does it:
// find the authorization server, register this site as a client, OAuth code flow with PKCE, refresh tokens.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { checkUrl, publicLookup, requestOnce } from './web.mjs';

const FLOW_MS = 10 * 60 * 1000;
const random = () => crypto.randomBytes(32).toString('base64url');

// Addresses here come from the MCP server's metadata, so only the server's own origin may be private or plain http.
function checkEndpoint(server, raw) {
  const url = new URL(raw);
  if (url.origin === new URL(server.url).origin && /^https?:$/.test(url.protocol)) return url;
  if (url.protocol !== 'https:') throw new Error(`Refused a sign-in address that is not https: ${url.origin}`);
  return checkUrl(raw);
}

async function send(server, raw, { method = 'GET', headers = {}, body } = {}) {
  const url = checkEndpoint(server, raw);
  const own = url.origin === new URL(server.url).origin;
  const res = await requestOnce(url, {
    method, body, timeout: 15_000, lookup: own ? undefined : publicLookup,
    headers: { Accept: 'application/json', 'User-Agent': 'opencode-web', ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...headers },
  });
  let data = {};
  try { data = JSON.parse(res.body.toString('utf8')) || {}; } catch { /* not JSON: judged by its status */ }
  return { ok: res.status >= 200 && res.status < 300, status: res.status, data };
}

async function firstJson(server, urls, valid) {
  for (const url of urls.filter(Boolean)) {
    const { ok, data } = await send(server, url);
    if (ok && valid(data)) return data;
  }
  return undefined;
}

// `server.challenge` is the WWW-Authenticate header of its last 401, if any.
export async function discover(server) {
  const { origin, pathname } = new URL(server.url);
  const path = pathname.replace(/\/$/, '');
  const hint = (key) => server.challenge?.match(new RegExp(`${key}="([^"]+)"`))?.[1];
  const known = `${origin}/.well-known/oauth-protected-resource`;
  const resource = await firstJson(server, [hint('resource_metadata'), path && known + path, known], (d) => d.resource && d.authorization_servers?.length);
  if (resource) {
    // A token must only ever be asked for this server.
    const covers = new URL(resource.resource);
    if (covers.origin !== origin || !`${path}/`.startsWith(covers.pathname.replace(/\/?$/, '/'))) throw new Error(`The sign-in is for another address: ${resource.resource}`);
  }
  const issuer = new URL(resource?.authorization_servers[0] || origin);
  const base = issuer.pathname.replace(/\/$/, '');
  const meta = await firstJson(server, [
    `${issuer.origin}/.well-known/oauth-authorization-server${base}`,
    `${issuer.origin}/.well-known/openid-configuration${base}`,
    base && `${issuer.origin}${base}/.well-known/openid-configuration`,
  ], (d) => d.authorization_endpoint && d.token_endpoint);
  if (!meta) throw Object.assign(new Error('No sign-in page found'), { code: 'no-oauth' });
  return { meta, resource: resource?.resource, scope: hint('scope') || resource?.scopes_supported?.join(' ') };
}

// How the client proves itself at the token endpoint.
function tokenRequest({ client, method }, params) {
  const body = new URLSearchParams(params);
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (client.client_secret && method === 'client_secret_basic') {
    headers.Authorization = 'Basic ' + Buffer.from(`${encodeURIComponent(client.client_id)}:${encodeURIComponent(client.client_secret)}`).toString('base64');
  } else {
    body.set('client_id', client.client_id);
    if (client.client_secret) body.set('client_secret', client.client_secret);
  }
  return { method: 'POST', headers, body: body.toString() };
}

const tokensFrom = (data) => ({
  access_token: data.access_token,
  ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
  expiresAt: Number(data.expires_in) > 0 ? Date.now() + data.expires_in * 1000 : undefined,
});

const reason = (res) => res.data.error_description || (typeof res.data.error === 'string' && res.data.error) || `HTTP ${res.status}`;

export class McpAuth {
  constructor(file) {
    this.file = file;
    this.flows = new Map(); // state -> a sign-in waiting for its browser to come back
    this.refreshing = new Map(); // name -> promise, so a one-time refresh token is used once
  }

  read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return {};
    }
  }

  save(name, entry) {
    const all = this.read();
    if (entry) all[name] = entry;
    else delete all[name];
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }

  // Tokens belong to an address, not a name: a server re-added elsewhere never gets the old ones.
  entry(server) {
    const entry = this.read()[server.name];
    return entry?.url === server.url ? entry : undefined;
  }

  // Returns the page to open in the browser.
  async begin(server, redirect, lang) {
    for (const [state, flow] of this.flows) if (flow.until < Date.now()) this.flows.delete(state);
    const { meta, resource, scope } = await discover(server);
    const supported = meta.token_endpoint_auth_methods_supported || ['client_secret_basic', 'none'];
    let client;
    let method;
    if (server.oauth?.clientId) {
      client = { client_id: server.oauth.clientId, client_secret: server.oauth.clientSecret || undefined };
      method = supported.includes('client_secret_post') ? 'client_secret_post' : 'client_secret_basic';
    } else {
      if (!meta.registration_endpoint) throw Object.assign(new Error('The server does not register clients'), { code: 'no-registration' });
      method = ['none', 'client_secret_post', 'client_secret_basic'].find((m) => supported.includes(m)) || 'none';
      const res = await send(server, meta.registration_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'OpenCode Web', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
          token_endpoint_auth_method: method, ...(scope ? { scope } : {}),
        }),
      });
      if (!res.ok || !res.data.client_id) throw new Error(`Registration refused: ${reason(res)}`);
      client = { client_id: res.data.client_id, client_secret: res.data.client_secret };
      method = res.data.token_endpoint_auth_method || method;
    }
    const state = random();
    const verifier = random();
    const url = checkEndpoint(server, meta.authorization_endpoint);
    const params = {
      response_type: 'code', client_id: client.client_id, redirect_uri: redirect, state,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      ...(scope ? { scope } : {}), ...(resource ? { resource } : {}),
      ...(scope?.split(' ').includes('offline_access') ? { prompt: 'consent' } : {}),
    };
    // Google gives a refresh token only when asked its own way.
    if (url.hostname === 'accounts.google.com') Object.assign(params, { access_type: 'offline', prompt: 'consent' });
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    this.flows.set(state, { server, client, method, verifier, redirect, resource, lang, issuer: meta.issuer, tokenUrl: meta.token_endpoint, until: Date.now() + FLOW_MS });
    return url.href;
  }

  // The browser is back: trade the code for tokens. `state` is secret and works once.
  take(state) {
    const flow = this.flows.get(state);
    this.flows.delete(state);
    return flow && flow.until > Date.now() ? flow : undefined;
  }

  async finish(flow, query) {
    if (query.get('iss') && flow.issuer && query.get('iss') !== flow.issuer) throw new Error('The answer came from another sign-in server');
    if (query.get('error')) throw new Error(query.get('error_description') || query.get('error'));
    const { server, client, method, resource, tokenUrl } = flow;
    const res = await send(server, tokenUrl, tokenRequest(flow, {
      grant_type: 'authorization_code', code: query.get('code') || '', redirect_uri: flow.redirect, code_verifier: flow.verifier, ...(resource ? { resource } : {}),
    }));
    if (!res.ok || !res.data.access_token) throw new Error(reason(res));
    this.save(server.name, { url: server.url, client, method, resource, tokenUrl, ...tokensFrom(res.data) });
  }

  // The access token to send, refreshed when it is about to expire or when the server `refused` it.
  async token(server, refused) {
    const entry = this.entry(server);
    if (!entry) return undefined;
    // A parallel call may have renewed it already; renewing again would waste a one-use refresh token.
    if (entry.access_token !== refused && !(entry.expiresAt < Date.now() + 60_000)) return entry.access_token;
    if (!entry.refresh_token) return undefined;
    if (!this.refreshing.has(server.name)) {
      this.refreshing.set(server.name, this.refresh(server, entry).finally(() => this.refreshing.delete(server.name)));
    }
    return this.refreshing.get(server.name);
  }

  async refresh(server, entry) {
    const res = await send(server, entry.tokenUrl, tokenRequest(entry, {
      grant_type: 'refresh_token', refresh_token: entry.refresh_token, ...(entry.resource ? { resource: entry.resource } : {}),
    }));
    // Signed out or signed in again meanwhile: that wins.
    if (this.entry(server)?.refresh_token !== entry.refresh_token) return this.entry(server)?.access_token;
    if (res.ok && res.data.access_token) {
      this.save(server.name, { ...entry, ...tokensFrom(res.data) });
      return res.data.access_token;
    }
    if (res.status !== 400 && res.status !== 401) throw new Error(`Could not renew the sign-in: ${reason(res)}`);
    this.save(server.name, undefined);
    return undefined;
  }
}
