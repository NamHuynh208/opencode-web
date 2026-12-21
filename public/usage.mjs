// Tokens and cost of a request: usage reported by the model, priced with the model's list price per million tokens.

export const newUsage = () => ({ input: 0, cached: 0, output: 0, cost: 0, priced: true });

// `cost`: { input, output, cached?, tiers?: [{ over, input, output, cached? }] }; a tier applies to the whole call.
export function addUsage(total, usage, cost) {
  const input = usage.prompt_tokens || 0;
  const cached = Math.min(input, usage.prompt_tokens_details?.cached_tokens || 0);
  const output = usage.completion_tokens || 0;
  total.input += input;
  total.cached += cached;
  total.output += output;
  if (!cost) {
    total.priced = false;
    return;
  }
  const price = (cost.tiers || []).filter((t) => input > t.over).sort((a, b) => b.over - a.over)[0] || cost;
  total.cost += ((input - cached) * price.input + cached * (price.cached ?? price.input) + output * price.output) / 1e6;
}

export const formatTokens = (n) => (n < 1000 ? String(n) : n < 1e6 ? `${+(n / 1000).toFixed(n < 10000 ? 1 : 0)}k` : `${+(n / 1e6).toFixed(1)}M`);
export const formatCost = (usd) => (usd < 0.01 ? (usd < 0.0001 ? '$0' : `$${usd.toFixed(4)}`) : `$${usd.toFixed(2)}`);
export const formatDuration = (ms) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};
