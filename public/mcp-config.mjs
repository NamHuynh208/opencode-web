// Reads what people copy to add an MCP server: a URL, a "claude mcp add" command, or the JSON of .mcp.json,
// opencode.json, Cursor or VS Code. Gives [{ name, url, headers, oauth }]; only servers reached over HTTP can work here.
import { parseJsonc } from './project.mjs';
import { L } from './settings.mjs';

const cleanName = (name) => String(name).trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'mcp';

// mcp.notion.com → notion
function nameFromUrl(url) {
  const host = new URL(url).hostname;
  const labels = host.split('.');
  return cleanName(/^[\d.]+$|[[:]/.test(host) ? host : labels.at(-2) || host);
}

const needsHttp = (name) => new Error(L(
  `“${name}” chạy bằng lệnh trên máy (stdio) nên không dùng được từ trình duyệt. Hãy tìm địa chỉ https://… của máy chủ này.`,
  `“${name}” runs as a local command (stdio), which a browser cannot use. Look for this server's https://… address.`));

// Splits a command line the way a shell does: quotes group words, a backslash (or ` or ^) ends a continued line.
function words(line) {
  const out = [];
  const text = line.replace(/[\\`^]\r?\n/g, ' ');
  for (const [word] of text.matchAll(/(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s"'])+/g)) {
    out.push(word.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'/g, (_, double, single) => single ?? double.replace(/\\(["\\$`])/g, '$1')));
  }
  return out;
}

export function addHeader(headers, text) {
  const colon = text.indexOf(':');
  if (colon < 1) throw new Error(L('Header phải có dạng "Tên: giá trị"', 'A header must look like "Name: value"'));
  headers[text.slice(0, colon).trim()] = text.slice(colon + 1).trim();
}

const VALUE_FLAGS = new Set(['-t', '--transport', '-s', '--scope', '-H', '--header', '-e', '--env', '--client-id', '--callback-port']);

function fromCommand(args) {
  const json = args.indexOf('add-json');
  if (json >= 0) {
    const [name, spec] = args.slice(json + 1).filter((a, i, all) => !/^(-s|--scope)$/.test(a) && !/^(-s|--scope)$/.test(all[i - 1] || ''));
    if (!spec) throw new Error(L('Lệnh này thiếu phần JSON', 'This command has no JSON'));
    return fromEntry(name, parseJsonc(spec));
  }
  const headers = {};
  const oauth = {};
  const plain = [];
  for (let i = args.indexOf('add') + 1; i < args.length; i++) {
    const [flag, inline] = args[i].startsWith('--') && args[i].includes('=') ? [args[i].slice(0, args[i].indexOf('=')), args[i].slice(args[i].indexOf('=') + 1)] : [args[i]];
    if (!VALUE_FLAGS.has(flag)) {
      if (!flag.startsWith('-')) plain.push(flag);
      continue;
    }
    const value = inline ?? args[++i] ?? '';
    if (flag === '-H' || flag === '--header') addHeader(headers, value);
    if (flag === '--client-id') oauth.clientId = value;
  }
  const at = plain.findIndex((a) => /^https?:\/\//.test(a));
  if (at < 0) throw needsHttp(plain[0] || 'MCP');
  // "npx mcp-remote <url>" only bridges to a remote server: its URL is all that is needed.
  const named = args.includes('mcp') && args.includes('add') && at > 0;
  return { name: cleanName(named ? plain[0] : nameFromUrl(plain[at])), url: plain[at], headers, oauth };
}

function fromEntry(name, spec) {
  const url = spec?.url || spec?.serverUrl || spec?.httpUrl;
  const command = [spec?.command, spec?.args].flat().filter((a) => typeof a === 'string');
  if (typeof url !== 'string' && !command.length) throw new Error(L(`“${name || 'MCP'}” không có địa chỉ (url)`, `“${name || 'MCP'}” has no address (url)`));
  const found = typeof url === 'string' ? { url, headers: { ...spec.headers }, oauth: {} } : fromRemoteBridge(name, command, spec);
  if (spec.oauth?.clientId) found.oauth = { clientId: String(spec.oauth.clientId), clientSecret: String(spec.oauth.clientSecret || '') };
  return { ...found, name: cleanName(name || nameFromUrl(found.url)) };
}

function fromRemoteBridge(name, command, spec) {
  if (!command.some((a) => /^mcp-remote(@|$)/.test(a))) throw needsHttp(name || command[0]);
  const found = fromCommand(command);
  // Its headers often point at the entry's own "env" values.
  const env = spec.env || spec.environment || {};
  for (const [key, value] of Object.entries(found.headers)) found.headers[key] = value.replace(/\$\{(\w+)\}/g, (all, v) => env[v] ?? all);
  return found;
}

// The servers of a parsed config file, and what is wrong with the ones that cannot be used.
export function readServers(config) {
  const map = config?.mcpServers || config?.mcp?.servers || config?.mcp || config?.servers || config;
  if (!map || typeof map !== 'object') return { servers: [], errors: [] };
  const single = ['url', 'serverUrl', 'httpUrl', 'command'].some((key) => typeof map[key] === 'string');
  const servers = [];
  const errors = [];
  for (const [name, spec] of single ? [['', map]] : Object.entries(map)) {
    try {
      servers.push(fromEntry(name, spec));
    } catch (e) {
      errors.push(e.message);
    }
  }
  return { servers, errors };
}

export function parseMcp(text) {
  const input = text.trim().replace(/^\$ /, '');
  if (/^["{]/.test(input)) {
    let config;
    try {
      config = parseJsonc(input.startsWith('{') ? input : `{${input.replace(/,$/, '')}}`);
    } catch (e) {
      throw new Error(L('JSON chưa đúng: ', 'The JSON is not valid: ') + e.message);
    }
    const { servers, errors } = readServers(config);
    if (!servers.length) throw new Error(errors[0] || L('Không thấy máy chủ nào trong JSON này', 'There is no server in this JSON'));
    return servers;
  }
  const args = words(input);
  if (args.length === 1 && !/^https?:\/\//.test(args[0]) && /^[\w-]+(\.[\w-]+)+([:/]|$)/.test(args[0])) args[0] = `https://${args[0]}`;
  const found = args.includes('add-json') || args.some((a) => /^https?:\/\//.test(a)) || args.length > 1 ? fromCommand(args) : null;
  if (!found) throw new Error(L('Dán một địa chỉ https://…, lệnh “claude mcp add …” hoặc đoạn JSON', 'Paste an https://… address, a “claude mcp add …” command, or JSON'));
  return [found];
}

// Fills ${NAME} and ${NAME:-default} (and opencode's {env:NAME}, VS Code's ${input:name}); `ask(name)` gives what only the user knows.
export function fillVariables(server, ask) {
  const known = {};
  const fill = (text) => String(text).replace(/\$\{(?:env:|input:)?([\w-]+?)(?::-([^}]*))?\}|\{env:(\w+)\}/g, (_, name, fallback, env) => {
    const key = name || env;
    known[key] ??= fallback ?? ask(key);
    if (!known[key]) throw new Error(L(`Cần giá trị cho ${key}`, `${key} needs a value`));
    return known[key].trim();
  });
  const fillAll = (values) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, fill(value)]));
  return { name: server.name, url: fill(server.url), headers: fillAll(server.headers), oauth: fillAll(server.oauth) };
}

// The names fillVariables would ask for.
export function variablesOf(server) {
  const names = new Set();
  fillVariables(server, (name) => names.add(name) && 'x');
  return [...names];
}

const google = (api) => ({
  oauth: { clientId: '${GOOGLE_CLIENT_ID}', clientSecret: '${GOOGLE_CLIENT_SECRET}' },
  help: (redirect) => L(
    `Google cần một OAuth client của riêng bạn. Trong Google Cloud Console: bật API ${api} và API MCP của nó, tạo OAuth client loại “Web application”, thêm ${redirect} vào “Authorized redirect URIs”, rồi dán ID và secret vào đây.`,
    `Google needs an OAuth client of your own. In Google Cloud Console: enable the ${api} API and its MCP API, create an OAuth client of type “Web application”, add ${redirect} to “Authorized redirect URIs”, then paste its ID and secret here.`),
});
const approvedOnly = L('Có thể chỉ nhận ứng dụng đã duyệt', 'May only accept approved apps');

// Official addresses; each one answered as an MCP server when it was added here.
export const POPULAR = [
  ['airtable', 'Airtable', 'Airtable', L('Bảng dữ liệu', 'Bases and records'), 'https://mcp.airtable.com/mcp'],
  ['atlassian', 'Atlassian', 'Atlassian', L('Jira và Confluence', 'Jira and Confluence'), 'https://mcp.atlassian.com/v1/mcp/authv2'],
  ['canva', 'Canva', 'Canva', approvedOnly, 'https://mcp.canva.com/mcp'],
  ['cloudflare', 'Cloudflare', 'Cloudflare', L('Tài khoản Cloudflare', 'Your Cloudflare account'), 'https://mcp.cloudflare.com/mcp'],
  ['context7', 'Context7', 'Upstash', L('Tài liệu mới nhất của thư viện', 'Up-to-date library docs'), 'https://mcp.context7.com/mcp'],
  ['deepwiki', 'DeepWiki', 'Cognition', L('Hỏi về kho mã GitHub công khai', 'Ask about public GitHub repos'), 'https://mcp.deepwiki.com/mcp'],
  ['figma', 'Figma', 'Figma', approvedOnly, 'https://mcp.figma.com/mcp'],
  ['github', 'GitHub', 'GitHub', L('Kho mã, issue, PR', 'Repos, issues, PRs'), 'https://api.githubcopilot.com/mcp/', {
    headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' },
    help: () => L('Tạo token ở GitHub: Settings → Developer settings → Personal access tokens, chỉ cấp quyền cho kho mã bạn cần.', 'Create a token on GitHub: Settings → Developer settings → Personal access tokens, with access only to the repositories you need.'),
  }],
  ['gmail', 'Gmail', 'Google', L('Thư và thư nháp', 'Mail and drafts'), 'https://gmailmcp.googleapis.com/mcp/v1', google('Gmail')],
  ['google-calendar', 'Google Calendar', 'Google', L('Lịch và sự kiện', 'Calendars and events'), 'https://calendarmcp.googleapis.com/mcp/v1', google('Google Calendar')],
  ['google-drive', 'Google Drive', 'Google', L('Tệp trên Drive', 'Files on Drive'), 'https://drivemcp.googleapis.com/mcp/v1', google('Google Drive')],
  ['huggingface', 'Hugging Face', 'Hugging Face', L('Mô hình, dữ liệu, bài báo', 'Models, datasets, papers'), 'https://huggingface.co/mcp'],
  ['linear', 'Linear', 'Linear', L('Issue và dự án', 'Issues and projects'), 'https://mcp.linear.app/mcp'],
  ['notion', 'Notion', 'Notion', L('Trang và cơ sở dữ liệu', 'Pages and databases'), 'https://mcp.notion.com/mcp'],
  ['sentry', 'Sentry', 'Sentry', L('Lỗi của ứng dụng', 'Application errors'), 'https://mcp.sentry.dev/mcp'],
  ['stripe', 'Stripe', 'Stripe', L('Thanh toán và khách hàng', 'Payments and customers'), 'https://mcp.stripe.com'],
  ['supabase', 'Supabase', 'Supabase', L('Cơ sở dữ liệu và dự án', 'Databases and projects'), 'https://mcp.supabase.com/mcp'],
].map(([name, title, by, description, url, more]) => ({ name, title, by, description, url, headers: {}, oauth: {}, ...more }));
