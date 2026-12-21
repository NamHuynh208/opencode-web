// The user's own Chrome as tools for the agent, through OpenCode Browse on this computer and the bridge in browse.ps1.
// Calls go from this page to 127.0.0.1; the server only tells the model which tools there are.
import { L } from './settings.mjs';

const BRIDGE = 'http://127.0.0.1:19870/rpc';
// Not offered: what reads or writes files on the computer, changes Browse's settings, or is of little use here.
const OFFERED = ['status', 'tabs', 'handoff', 'navigate', 'snapshot', 'click', 'fill', 'type', 'press', 'select', 'hover', 'drag', 'scroll', 'wait_for', 'dialog', 'screenshot', 'eval', 'console'];
const READING = new Set(['status', 'tabs', 'handoff', 'navigate', 'snapshot', 'scroll', 'wait_for', 'screenshot', 'console']);
const MAX_TEXT = 50_000;

// The bridge opens this page with its token after the #, which no server ever sees.
const given = globalThis.location?.hash.match(/^#browse=([0-9a-f]{64})$/)?.[1];
if (given) {
  localStorage.setItem('browse-token', given);
  history.replaceState(history.state, '', location.pathname + location.search);
}

export const browse = { tools: [], justPaired: Boolean(given), paired: () => Boolean(localStorage.getItem('browse-token')) };
const seen = new Map(); // tab -> its last snapshot, to know what a ref names

async function rpc(method, params, signal) {
  const id = crypto.randomUUID();
  const post = (query, message, more) => fetch(BRIDGE + query, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('browse-token')}` },
    body: JSON.stringify({ jsonrpc: '2.0', ...message }), ...more,
  });
  let res;
  try {
    res = await post(`?id=${id}`, { id, method, params }, { signal });
  } catch (e) {
    if (e.name === 'AbortError') {
      post('', { method: 'notifications/cancelled', params: { requestId: id } }).catch(() => {});
      throw e;
    }
    browse.tools = [];
    throw new Error('The browser is not connected: the bridge to OpenCode Browse is not running on this computer.');
  }
  if (!res.ok) throw new Error(`The bridge to OpenCode Browse refused the call (HTTP ${res.status}).`);
  const { result, error } = await res.json();
  if (error) throw new Error(error.message);
  return result;
}

// Finds out whether the bridge runs. Quiet: most of the time it simply is not started.
export async function connectBrowse() {
  if (!browse.paired()) return false;
  try {
    const { tools } = await rpc('tools/list', {}, AbortSignal.timeout(20_000));
    browse.tools = tools.filter((t) => OFFERED.includes(t.name)).map(({ name, description, inputSchema }) => {
      const { path, ...properties } = inputSchema.properties || {}; // screenshot's: a file to write
      return { name: `browse_${name}`, description, parameters: { ...inputSchema, properties } };
    });
  } catch {
    browse.tools = [];
  }
  return browse.tools.length > 0;
}

export function forgetBrowse() {
  localStorage.removeItem('browse-token');
  browse.tools = [];
}

const textOf = (result) => result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');

// What the model wrote as an address, as Browse would read it. Only web pages: no files, no page sources.
export function webAddress(raw) {
  const text = String(raw).trim();
  const url = new URL(/^:\d/.test(text) ? `http://localhost${text}` : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text) ? text : `${/^(localhost|127\.)/i.test(text) ? 'http' : 'https'}://${text}`);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`Only http and https pages can be opened, not ${url.protocol}`);
  return url;
}

// Words of buttons that send, pay, publish or delete: asked about every time, whatever the site was allowed.
const GRAVE = /(^|[^\p{L}])(send|submit|buy|pay|purchase|order|checkout|check out|book|donate|transfer|delete|remove|erase|publish|post|tweet|reply|share|confirm|accept|agree|approve|authorize|allow|grant|subscribe|unsubscribe|sign up|merge|deploy|gửi|mua|thanh toán|đặt|chuyển|nạp|xóa|xoá|gỡ|đăng|trả lời|chia sẻ|xác nhận|đồng ý|chấp nhận|cho phép|duyệt|hủy|huỷ)(?=$|[^\p{L}])/iu;
const SEARCH = /search|find|tìm|searchbox/i;

// Why a call must be asked about even on an allowed site: the text to show, or '' when it need not be.
export function graveAction(tool, args, snapshot = '') {
  const named = (ref) => (ref ? snapshot.split('\n').find((line) => line.includes(`[ref=${ref}]`)) : '')?.trim().replace(/^- /, '') || '';
  const target = named(args.ref);
  const shown = target || args.selector || (args.x !== undefined ? `(${args.x}, ${args.y})` : '');
  if (tool === 'eval') return String(args.expression);
  if (tool === 'dialog') return args.action === 'accept' || args.auto === 'accept' ? L('Bấm OK ở hộp thoại của trang', 'Press OK in the page’s dialog') : '';
  if (tool === 'click' && (!target || GRAVE.test(target))) return L(`Bấm ${shown}`, `Click ${shown}`);
  if (tool === 'drag') return L('Kéo và thả trên trang', 'Drag and drop on the page');
  const enters = args.submit || (tool === 'type' && /[\r\n]/.test(args.text)) || (tool === 'press' && /enter|return|space|^ $/i.test([args.key].flat().join()));
  if (enters && !SEARCH.test(target)) return L(`Nhấn Enter ${shown}`, `Press Enter ${shown}`).trim() + (args.text || args.value ? `: ${args.text || args.value}` : '');
  return '';
}

// Before a call: the site it touches (asked about once) and whether it must be asked about on its own.
export async function inspectCall(name, args, signal) {
  const tool = name.slice('browse_'.length);
  if (!OFFERED.includes(tool)) throw new Error(`Unknown tool: ${name}`);
  let url;
  if (args.url && (tool === 'navigate' || (tool === 'tabs' && args.action === 'new'))) {
    url = webAddress(args.url);
    args.url = url.href;
  } else if (args.tab !== undefined && !['tabs', 'handoff'].includes(tool)) {
    // Asked for each time: a page can move to another site by itself.
    const listed = JSON.parse(textOf(await rpc('tools/call', { name: 'tabs', arguments: { action: 'list' } }, signal)));
    const tab = (listed.tabs || listed).find((t) => String(t.tab) === String(args.tab) || (t.id !== undefined && t.id === args.tab));
    if (!tab) throw new Error(`There is no tab ${args.tab}`);
    if (/^https?:/.test(tab.url)) url = new URL(tab.url);
  }
  // This page holds the buttons that give permission: the agent must never press them.
  if (url?.host === location.host) throw new Error('The OpenCode page itself cannot be used as a tool.');
  return { site: url?.host || '', grave: graveAction(tool, args, seen.get(String(args.tab))), reading: READING.has(tool) };
}

export async function callBrowse(name, args, signal) {
  const tool = name.slice('browse_'.length);
  delete args.path;
  const result = await rpc('tools/call', { name: tool, arguments: args }, signal);
  let text = textOf(result);
  if (result.isError) throw new Error(text || 'The call failed');
  // A partial snapshot adds to what is known of the tab; moving on clears it.
  if (tool === 'snapshot') seen.set(String(args.tab), args.diff || args.delta || args.within || args.find ? `${text}\n${seen.get(String(args.tab)) || ''}` : text);
  if (tool === 'navigate') seen.delete(String(args.tab));
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n\n(Output truncated. Use snapshot's find or within to read a part.)`;
  const images = result.content.filter((c) => c.type === 'image').map((c, i) => ({ name: `screenshot-${i + 1}`, url: `data:${c.mimeType};base64,${c.data}` }));
  return { output: text || 'Done.', ...(images.length ? { attachments: images } : {}) };
}

const LABELS = {
  status: L('Trạng thái trình duyệt', 'Browser status'), tabs: L('Tab trình duyệt', 'Browser tabs'), handoff: L('Nhờ bạn làm', 'Handed to you'), navigate: L('Mở trang', 'Open page'),
  snapshot: L('Đọc trang', 'Read page'), click: L('Bấm', 'Click'), fill: L('Điền', 'Fill'), type: L('Gõ', 'Type'), press: L('Nhấn phím', 'Press key'), select: L('Chọn', 'Select'), hover: L('Rê chuột', 'Hover'),
  drag: L('Kéo thả', 'Drag'), scroll: L('Cuộn', 'Scroll'), wait_for: L('Chờ trang', 'Wait for page'), dialog: L('Hộp thoại', 'Dialog'), screenshot: L('Chụp màn hình', 'Screenshot'), eval: L('Chạy mã trên trang', 'Run code in page'), console: 'Console',
};
export function browseLabel(name, args) {
  const label = name.startsWith('browse_') && LABELS[name.slice('browse_'.length)];
  return label && [label, String(args.url || args.message || args.text || [args.key || []].flat().join(' ') || args.ref || args.selector || '')];
}
