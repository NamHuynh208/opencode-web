// Model providers: the one from the environment, and those connected in the settings (opencode's "connect provider").
// Every provider is called through its OpenAI-compatible chat completions API. Names, prices and limits come from
// models.dev, the catalog opencode uses.
import fs from 'node:fs';

const DAY = 24 * 60 * 60 * 1000;
const FIVE_MINUTES = 5 * 60 * 1000;

// OpenAI-compatible addresses of providers models.dev lists without one (opencode has an SDK for each).
const BASE_URLS = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta/openai',
  xai: 'https://api.x.ai/v1',
  mistral: 'https://api.mistral.ai/v1',
  groq: 'https://api.groq.com/openai/v1',
  cerebras: 'https://api.cerebras.ai/v1',
  deepinfra: 'https://api.deepinfra.com/v1/openai',
  togetherai: 'https://api.together.xyz/v1',
  perplexity: 'https://api.perplexity.ai',
  cohere: 'https://api.cohere.ai/compatibility/v1',
};
const COMPATIBLE = new Set(['@ai-sdk/openai-compatible', '@openrouter/ai-sdk-provider']);
const POPULAR = ['openai', 'anthropic', 'google', 'openrouter', 'opencode', 'deepseek', 'xai', 'groq', 'mistral'];
// Whose price counts for a model id that several providers sell.
const PRICE_ORDER = ['openai', 'anthropic', 'google', 'xai', 'deepseek', 'mistral'];

const positive = (v) => (Number(v) > 0 ? Number(v) : undefined);

function trimCost(cost) {
  if (!cost || typeof cost.input !== 'number' || typeof cost.output !== 'number') return undefined;
  const price = ({ input, output, cache_read }) => ({ input, output, ...(typeof cache_read === 'number' ? { cached: cache_read } : {}) });
  const tiers = (cost.tiers || []).filter((t) => t.tier?.type === 'context' && typeof t.input === 'number').map((t) => ({ over: t.tier.size, ...price(t) }));
  return { ...price(cost), ...(tiers.length ? { tiers } : {}) };
}

// models.dev's catalog (7 MB) reduced to what the app uses.
export function trimCatalog(data) {
  const providers = {};
  for (const p of Object.values(data)) {
    if (!p?.id || !p.models) continue;
    const baseURL = BASE_URLS[p.id] || (COMPATIBLE.has(p.npm) && /^https:\/\/[^$]+$/.test(p.api || '') ? p.api : undefined);
    const models = {};
    for (const m of Object.values(p.models)) {
      models[m.id] = {
        name: m.name || m.id,
        context: positive(m.limit?.context),
        images: Boolean(m.modalities?.input?.includes('image')),
        efforts: (m.reasoning_options || []).find((o) => o.type === 'effort')?.values?.filter((v) => typeof v === 'string') || [],
        cost: trimCost(m.cost),
        // Only models that can use tools over this API work as an agent.
        usable: m.tool_call === true && m.status !== 'deprecated' && (!m.provider?.npm || COMPATIBLE.has(m.provider.npm)),
      };
    }
    providers[p.id] = { id: p.id, name: p.name || p.id, baseURL, models };
  }
  return providers;
}

export class Providers {
  // `builtin`: { baseURL, apiKey, model, contextLimit } from the environment.
  constructor({ file, cacheFile, catalogURL, builtin }) {
    Object.assign(this, { file, cacheFile, catalogURL, builtin });
    this.listed = new Map(); // provider id -> { at, models, error }
  }

  // ---- Catalog: refreshed daily in the background; the last good copy serves meanwhile and after a restart ----
  async catalog() {
    if (!this.known) {
      try {
        this.known = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
        this.knownAt = fs.statSync(this.cacheFile).mtimeMs;
      } catch {
        this.knownAt = 0;
      }
    }
    if (Date.now() - this.knownAt > DAY && !this.loading) {
      this.loading = fetch(this.catalogURL, { signal: AbortSignal.timeout(30000) })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
        .then((data) => {
          this.known = trimCatalog(data);
          this.knownAt = Date.now();
          this.listed.clear();
          fs.writeFileSync(this.cacheFile, JSON.stringify(this.known));
        })
        .catch((e) => {
          console.error('models.dev: ' + e.message);
          this.knownAt = Date.now() - DAY + 10 * 60 * 1000; // try again in 10 minutes
        })
        .finally(() => (this.loading = null));
    }
    if (!this.known) await this.loading;
    return this.known || {};
  }

  config() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')).providers || {};
    } catch {
      return {};
    }
  }

  write(providers) {
    fs.writeFileSync(this.file, JSON.stringify({ providers }, null, 2), { mode: 0o600 });
    this.listed.clear();
  }

  async connected() {
    const catalog = await this.catalog();
    return [
      { id: '', name: new URL(this.builtin.baseURL).hostname, baseURL: this.builtin.baseURL, apiKey: this.builtin.apiKey, builtin: true },
      ...Object.entries(this.config()).map(([id, p]) => ({ id, name: p.name || catalog[id]?.name || id, baseURL: p.baseURL || catalog[id]?.baseURL, apiKey: p.apiKey })),
    ];
  }

  // ---- Models ----
  async fetchModels(provider) {
    const r = await fetch(provider.baseURL.replace(/\/$/, '') + '/models', { headers: { Authorization: 'Bearer ' + provider.apiKey }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
    const data = await r.json();
    return (data.data || []).filter((m) => typeof m?.id === 'string').map((m) => ({ ...m, id: m.id.replace(/^models\//, '') })); // Gemini's prefix
  }

  async modelsOf(provider) {
    const hit = this.listed.get(provider.id);
    if (hit && Date.now() - hit.at < FIVE_MINUTES) return hit;
    const catalog = await this.catalog();
    const own = catalog[provider.id]?.models;
    const entry = { at: Date.now(), models: [], error: undefined };
    let live = [];
    try {
      live = await this.fetchModels(provider);
    } catch (e) {
      entry.error = e.message;
    }
    const lookup = (id) => own?.[id] || [...PRICE_ORDER, ...Object.keys(catalog)].map((p) => catalog[p]?.models[id]).find(Boolean);
    // A catalog provider may serve hundreds of models: keep those known to work as an agent.
    let ids = live.map((m) => m.id);
    if (own) ids = (ids.length ? ids : Object.keys(own)).filter((id) => own[id]?.usable);
    if (provider.builtin && !ids.length) {
      ids = [this.builtin.model];
      entry.at = 0; // without its model list the server only has the default: ask again next time
    }
    // A provider that is down for a moment keeps the models it had.
    entry.models = !live.length && hit?.models.length ? hit.models : ids.map((id) => this.describe(provider, live.find((m) => m.id === id) || { id }, lookup(id)));
    this.listed.set(provider.id, entry);
    return entry;
  }

  // Details for the picker: the provider's own metadata when it has any (codex-lb does), then models.dev.
  describe(provider, m, known = {}) {
    // codex-lb's stand-in for a model it has no details for yet: its own id as description, no reasoning levels,
    // 128k of text only. models.dev, when it knows the model, says better.
    const standIn = m.metadata?.description === m.id && !m.metadata?.supported_reasoning_levels?.length && known.context;
    const meta = standIn ? {} : m.metadata || {};
    const levels = Array.isArray(meta.supported_reasoning_levels) ? meta.supported_reasoning_levels.map((l) => l.effort).filter((e) => typeof e === 'string') : undefined;
    return {
      id: provider.id ? `${provider.id}/${m.id}` : m.id,
      model: m.id,
      name: typeof meta.display_name === 'string' ? meta.display_name : known.name || m.id,
      provider: provider.name,
      context: positive(meta.context_window) || known.context || this.builtin.contextLimit,
      efforts: levels || known.efforts || [],
      defaultEffort: typeof meta.default_reasoning_level === 'string' ? meta.default_reasoning_level : undefined,
      images: Array.isArray(meta.input_modalities) ? meta.input_modalities.includes('image') : known.images ?? true,
      cost: known.cost,
    };
  }

  async models() {
    const lists = await Promise.all((await this.connected()).map((p) => this.modelsOf(p)));
    return lists.flatMap((l) => l.models);
  }

  // Where a listed model is served; the environment's default model when the id is unknown.
  async resolve(id) {
    const models = await this.models();
    const info = models.find((m) => m.id === id) || models.find((m) => m.id === this.builtin.model) || models[0];
    const provider = (await this.connected()).find((p) => info.id === (p.id ? `${p.id}/${info.model}` : info.model));
    return { info, provider };
  }

  // ---- Settings page; keys never leave the server ----
  async status() {
    const catalog = await this.catalog();
    const connected = await this.connected();
    return {
      connected: await Promise.all(connected.map(async (p) => {
        const { models, error } = await this.modelsOf(p);
        return { id: p.id, name: p.name, baseURL: p.baseURL, builtin: Boolean(p.builtin), models: models.length, error };
      })),
      catalog: Object.values(catalog)
        .filter((p) => p.baseURL && Object.values(p.models).some((m) => m.usable))
        .map(({ id, name, baseURL }) => ({ id, name, baseURL, popular: POPULAR.includes(id) }))
        .sort((a, b) => b.popular - a.popular || (a.popular ? POPULAR.indexOf(a.id) - POPULAR.indexOf(b.id) : a.name.localeCompare(b.name))),
    };
  }

  // Connects a catalog provider (id + key) or any OpenAI-compatible one (id, name, address, key). The key is tried first.
  async connect({ id, name, baseURL, apiKey }) {
    const known = (await this.catalog())[id];
    const provider = { id, name: name || known?.name || id, baseURL: baseURL || known?.baseURL, apiKey };
    let models = [];
    try {
      models = await this.fetchModels(provider);
    } catch (e) {
      // Some catalog providers have no /models; a refused key or a wrong custom address is an error.
      if (!known || e.status === 401 || e.status === 403) throw e;
    }
    if (!known && !models.length) throw new Error('no models');
    this.write({ ...this.config(), [id]: { ...(known && !name ? {} : { name: provider.name }), ...(baseURL ? { baseURL } : {}), apiKey } });
  }

  disconnect(id) {
    const { [id]: removed, ...rest } = this.config();
    this.write(rest);
  }
}
