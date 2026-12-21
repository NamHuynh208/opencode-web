// Settings → Plugins, after Claude's own page: connectors (MCP servers), skills and plugins (bundles of both) in one list,
// with a filter, a directory to add from, a menu per row, and a page per plugin where each tool is allowed, asked about or blocked.
import { el, icon } from './dom.mjs';
import { renderMarkdown } from './markdown.mjs';
import { L } from './settings.mjs';
import { LOGOS, LOGO_OF } from './logos.mjs';
import { POPULAR, parseMcp, readServers, fillVariables, variablesOf, addHeader } from './mcp-config.mjs';
import { parseFrontmatter } from './project.mjs';
import { unzip } from './zip.mjs';

const signedIn = new BroadcastChannel('mcp'); // the sign-in window says here that it is done
const sameUrl = (a, b) => a.replace(/\/$/, '') === b.replace(/\/$/, '');
// Connectors the page knows by address: our own list, then those the marketplaces' plugins use.
let directory = POPULAR;
const known = (url) => directory.find((p) => sameUrl(p.url, url));
function fromIndex({ access, ...connector }) {
  const ask = {
    key: { headers: { Authorization: 'Bearer ${API_KEY}' }, help: () => L(`Kết nối này cần khóa API. Tạo khóa trong tài khoản ${connector.by} của bạn.`, `This connector needs an API key. Create one in your ${connector.by} account.`) },
    client: {
      oauth: { clientId: '${CLIENT_ID}', clientSecret: '${CLIENT_SECRET}' },
      help: (redirect) => L(`${connector.title} cần một OAuth client của riêng bạn. Tạo trong trang nhà phát triển của họ với địa chỉ chuyển hướng ${redirect}, rồi dán ID và secret vào đây.`, `${connector.title} needs an OAuth client of your own. Create one on their developer site with the redirect address ${redirect}, then paste its ID and secret here.`),
    },
  }[Object.keys(connector.headers).length ? '' : access];
  return { ...readServers({ [connector.name]: connector }).servers[0], title: connector.title, by: connector.by, description: connector.description, ...ask };
}
const CATEGORIES = {
  development: L('Lập trình', 'Development'), productivity: L('Năng suất', 'Productivity'), database: L('Dữ liệu', 'Data'), monitoring: L('Giám sát', 'Monitoring'), security: L('Bảo mật', 'Security'),
  design: L('Thiết kế', 'Design'), deployment: L('Triển khai', 'Deployment'), finance: L('Tài chính', 'Finance'), automation: L('Tự động hóa', 'Automation'), learning: L('Học tập', 'Learning'), testing: L('Kiểm thử', 'Testing'),
};
const BROWSE_FIRST = 6; // of each kind, until the user asks for that kind or searches
const byTitle = (a, b) => a.title.localeCompare(b.title);

const button = (label, onclick, kind = '') => el('button', { type: 'button', class: `button ${kind}`, onclick }, label);
const iconButton = (name, label, onclick, attrs = {}) => el('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, onclick, ...attrs }, icon(name));
const logo = (id, fallback = 'blocks', name = LOGO_OF[id] || id) => (LOGOS[name] ? el('span', { class: 'plugin-logo', 'aria-hidden': 'true', html: LOGOS[name] }) : el('span', { class: 'plugin-logo plain' }, icon(fallback)));
const verified = ({ by, kind }) => {
  const text = kind !== 'connectors' ? L('Có trong danh mục plugin của Anthropic', 'Listed in Anthropic’s plugin marketplaces') : L(`Địa chỉ chính thức của ${by}`, `Official address of ${by}`);
  return el('span', { class: 'plugin-verified', role: 'img', 'aria-label': text, title: text }, icon('circle-check', 14));
};
const dots = (...parts) => parts.filter(Boolean).flatMap((part, i) => (i ? [el('span', { 'aria-hidden': 'true' }, '·'), part] : [part]));

// A dialog with a form. Resolves to its values once `submit(values)` goes through, or to null when closed.
function ask(title, content, label, submit) {
  return new Promise((resolve) => {
    let values = null;
    const error = el('div', { class: 'error-row', role: 'alert', hidden: true });
    const send = el('button', { type: 'submit', class: 'button primary' }, label);
    const form = el('form', { class: 'plugin-form' }, ...content, error,
      el('div', { class: 'plugin-form-actions' }, button(L('Hủy', 'Cancel'), () => dialog.close(), 'ghost'), send));
    const dialog = el('dialog', { class: 'plugin-dialog', 'aria-label': title },
      el('div', { class: 'dialog-head' }, el('h2', {}, title), iconButton('close', L('Đóng', 'Close'), () => dialog.close())), form);
    form.onsubmit = async (e) => {
      e.preventDefault();
      send.disabled = true;
      error.hidden = true;
      try {
        const entered = Object.fromEntries(new FormData(form));
        await submit?.(entered);
        values = entered;
        dialog.close();
      } catch (problem) {
        error.textContent = problem.message;
        error.hidden = false;
      }
      send.disabled = false;
    };
    dialog.onclose = () => {
      dialog.remove();
      resolve(values);
    };
    document.body.append(dialog);
    dialog.showModal();
    form.querySelector('input, textarea')?.focus();
  });
}

function field(label, name, { value = '', ...attrs } = {}, tag = 'input') {
  const node = el(tag, { name, autocomplete: 'off', ...attrs });
  node.value = value;
  return el('label', { class: 'plugin-field' }, el('span', {}, label), node);
}

// ---- Skill files ----
const skillId = (name) => String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);

// A SKILL.md, or a .zip/.skill that holds one with the files beside it. Only text is kept: nothing here can run programs.
async function readSkill(file) {
  let text;
  const files = {};
  if (/\.(zip|skill)$/i.test(file.name)) {
    const all = await unzip(await file.arrayBuffer());
    const main = Object.keys(all).filter((path) => /(^|\/)SKILL\.md$/i.test(path) && !path.startsWith('__MACOSX')).sort((a, b) => a.length - b.length)[0];
    if (!main) throw new Error(L('Trong tệp nén không có SKILL.md', 'There is no SKILL.md in the archive'));
    const base = main.slice(0, -'SKILL.md'.length);
    text = new TextDecoder().decode(all[main]);
    for (const [path, bytes] of Object.entries(all)) {
      if (path !== main && path.startsWith(base) && !bytes.includes(0)) files[path.slice(base.length)] = new TextDecoder().decode(bytes);
    }
  } else {
    text = await file.text();
  }
  const { data, body } = parseFrontmatter(text);
  if (typeof data.description !== 'string' || !data.name) throw new Error(L('SKILL.md cần có name và description (trên một dòng) ở đầu tệp', 'SKILL.md needs a name and a one-line description at its top'));
  return { id: skillId(data.name), description: data.description, body: body.trim(), files };
}

function downloadSkill(skill) {
  const text = `---\nname: ${skill.id}\ndescription: ${skill.description.replace(/\s+/g, ' ')}\n---\n\n${skill.body}\n`;
  const link = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), download: 'SKILL.md' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// ---- The page ----
export function plugins(body, app) {
  let servers = null; // null until the first answer
  let skills = [];
  let bundles = []; // installed plugins
  let offers = []; // plugins of the marketplaces
  let looked = null; // the one of them whose page shows, once loaded
  let open = null; // the plugin whose own page shows: 'connector:<name>', 'skill:<id>', 'plugin:<id>' or 'offer:<id>'
  const view = { text: '', kind: 'all', status: 'all', sort: 'name' };
  const error = el('div', { class: 'error-row', role: 'alert', hidden: true });
  const content = el('div', { class: 'plugin-content' });

  // Runs a change; what goes wrong shows on top, and the page is drawn as things really are.
  async function run(work) {
    error.hidden = true;
    body.setAttribute('aria-busy', 'true');
    try {
      await work();
      return true;
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
      return false;
    } finally {
      body.removeAttribute('aria-busy');
      draw();
    }
  }
  async function changeServers(request) {
    servers = (await request).servers;
    await app.pluginsChanged();
  }
  async function changeSkills(request) {
    skills = (await request).skills;
    await app.pluginsChanged();
  }
  async function changeBundles(request) {
    bundles = (await request).installed;
    await app.pluginsChanged();
  }
  const actBundle = (id, action) => run(() => changeBundles(app.api('/api/plugins', { id, action })));
  const installing = new Set();
  async function install(id) {
    const from = open;
    installing.add(id);
    draw();
    const done = await run(() => changeBundles(app.api('/api/plugins', { id, action: 'install' })).finally(() => installing.delete(id)));
    if (done && open === from) show(`plugin:${id}`);
  }
  const remove = (path) => app.request(path, undefined, undefined, 'DELETE').then((res) => res.json());
  const act = (name, action, more) => run(() => changeServers(app.api('/api/mcp', { name, action, ...more })));
  const saveSkill = (skill, replace) => changeSkills(app.api('/api/skills', { ...skill, replace }));

  // The window opens before the request: browsers only allow it right after a click.
  function signIn(name) {
    const popup = window.open('', '_blank', 'width=600,height=760');
    return run(async () => {
      if (!popup) throw new Error(L('Trình duyệt chặn cửa sổ đăng nhập. Bấm “Đăng nhập” ở kết nối đó.', 'The browser blocked the sign-in window. Press “Sign in” on that connector.'));
      try {
        const { url } = await app.api('/api/mcp', { name, action: 'sign-in' });
        popup.opener = null; // the sign-in site gets no hold on this page
        popup.location = url;
      } catch (e) {
        popup.close();
        throw e;
      }
    });
  }

  async function add(found) {
    const used = new Set(servers.map((s) => s.name));
    for (const server of found) {
      const same = servers.find((s) => sameUrl(s.url, server.url));
      if (same) throw new Error(L(`Kết nối này đã có, tên là “${same.name}”`, `This connector is already added as “${same.name}”`));
      const { name } = server;
      for (let n = 2; used.has(server.name); n++) server.name = `${name.slice(0, 29)}-${n}`;
      used.add(server.name);
    }
    for (const server of found) await changeServers(app.api('/api/mcp', server));
  }
  // One new connector that wants a sign-in: go straight to it.
  const signInIfNeeded = (found) => found.length === 1 && servers.find((s) => s.name === found[0].name)?.needsAuth && signIn(found[0].name);

  // Values only the user has (a token, a client ID) are asked for first. Null when the user gave up.
  async function fill(server) {
    const names = variablesOf(server);
    if (!names.length) return fillVariables(server);
    const title = server.title || server.name;
    const values = await ask(L(`Kết nối ${title}`, `Connect ${title}`), [
      server.help ? el('p', { class: 'plugin-help' }, server.help(`${location.origin}/oauth/callback`)) : null,
      ...names.map((name) => field(name, name, { required: true, ...(/client_?id|host|url/i.test(name) ? {} : { type: 'password', autocomplete: 'new-password' }) })),
    ].filter(Boolean), L('Tiếp tục', 'Continue'));
    return values && fillVariables(server, (name) => values[name]);
  }

  async function connect(server) {
    const filled = await fill(server);
    if (filled && await run(() => add([filled]))) signInIfNeeded([filled]);
  }

  async function addCustom() {
    let found;
    const done = await ask(L('Thêm kết nối tùy chỉnh', 'Add custom connector'), [
      field(L('Địa chỉ, lệnh “claude mcp add …” hoặc JSON', 'Address, “claude mcp add …” command or JSON'), 'paste', { rows: 4, required: true, spellcheck: 'false', placeholder: 'https://mcp.example.com/mcp' }, 'textarea'),
      el('details', {}, el('summary', {}, L('Cài đặt nâng cao', 'Advanced settings')),
        field(L('Tên (tự đặt nếu để trống)', 'Name (chosen for you if empty)'), 'name', { pattern: '[a-zA-Z0-9_\\-]{1,32}' }),
        field('Header', 'header', { placeholder: 'Authorization: Bearer …' }),
        field('OAuth client ID', 'clientId'),
        field('OAuth client secret', 'clientSecret', { type: 'password', autocomplete: 'new-password' })),
      el('p', { class: 'plugin-help' }, L('Chỉ thêm kết nối bạn tin tưởng: AI đọc những gì nó trả về và gửi cho nó những gì cần.', 'Only add connectors you trust: the agent reads what they return and sends them what they need.')),
    ], L('Thêm', 'Add'), async ({ paste, name, header, clientId, clientSecret }) => {
      const parsed = parseMcp(paste);
      if (parsed.length > 1 && (name || header || clientId)) throw new Error(L('Cài đặt nâng cao chỉ dùng khi thêm một kết nối', 'Advanced settings only work for one connector at a time'));
      if (name) parsed[0].name = name;
      if (header.trim()) addHeader(parsed[0].headers, header);
      if (clientId.trim()) parsed[0].oauth = { clientId, clientSecret };
      found = [];
      for (const server of parsed) {
        const filled = await fill(server);
        if (!filled) throw new Error(L(`Chưa thêm “${server.name}”: còn thiếu giá trị`, `“${server.name}” was not added: values are missing`));
        found.push(filled);
      }
      await add(found);
    });
    draw();
    if (done) signInIfNeeded(found);
  }

  async function writeSkill(skill) {
    await ask(skill ? L('Sửa kỹ năng', 'Edit skill') : L('Viết kỹ năng', 'Write a skill'), [
      field(L('Tên', 'Name'), 'id', { value: skill?.id, readonly: Boolean(skill), required: true, maxlength: 64, pattern: '[a-z0-9][a-z0-9\\-]*', placeholder: L('bao-cao-tuan', 'weekly-report'), title: L('Chữ thường, số và dấu -', 'Lowercase letters, digits and -') }),
      field(L('Mô tả: khi nào AI nên dùng', 'Description: when the agent should use it'), 'description', { value: skill?.description, required: true, rows: 2, maxlength: 1000 }, 'textarea'),
      field(L('Hướng dẫn', 'Instructions'), 'body', { value: skill?.body, required: true, rows: 10 }, 'textarea'),
    ], L('Lưu', 'Save'), (values) => saveSkill({ ...skill, ...values }, Boolean(skill)));
    draw();
  }

  function uploadSkill() {
    const input = el('input', { type: 'file', accept: '.md,.zip,.skill' });
    input.onchange = () => run(async () => {
      const skill = await readSkill(input.files[0]);
      const replace = skills.some((s) => s.id === skill.id);
      if (replace && !confirm(L(`Đã có kỹ năng "${skill.id}". Thay bằng tệp này?`, `There is already a skill named "${skill.id}". Replace it with this file?`))) return;
      await saveSkill(skill, replace);
    });
    input.click();
  }

  // ---- What each plugin is called, says and offers ----
  function connector(server, order) {
    const entry = known(server.url);
    const id = `connector:${server.name}`;
    const state = !server.enabled ? 'off' : server.needsAuth ? 'auth' : server.error ? 'failed' : 'connected';
    const hasKey = server.headers.some((h) => h.toLowerCase() === 'authorization');
    return {
      id, kind: 'connectors', title: entry?.name === server.name ? entry.title : server.name, by: entry?.by, server, state, order,
      logo: () => logo(entry?.name),
      about: () => dots(
        entry ? L('Kết nối', 'Connector') : el('span', { class: 'plugin-pill' }, L('Tùy chỉnh', 'Custom')),
        entry ? L(`Của ${entry.by}`, `By ${entry.by}`) : L(`Máy chủ MCP ${new URL(server.url).host}`, `MCP server ${new URL(server.url).host}`),
        state === 'auth' && el('span', { class: 'plugin-warn' }, L('Cần đăng nhập', 'Needs sign-in')),
        state === 'failed' && el('span', { class: 'plugin-bad' }, L('Không kết nối được', 'Could not connect'))),
      menu: () => [
        ...(open ? [] : [[L('Xem chi tiết', 'View details'), () => show(id)]]),
        ...(server.enabled && !server.signedIn && !hasKey ? [[L('Đăng nhập', 'Sign in'), () => signIn(server.name)]] : []),
        ...(server.enabled ? [[L('Kết nối lại', 'Reconnect'), () => act(server.name, 'reconnect')]] : []),
        server.enabled ? [L('Tắt', 'Turn off'), () => act(server.name, 'disable')] : [L('Bật', 'Turn on'), () => act(server.name, 'enable')],
        ...(server.signedIn ? [[L('Đăng xuất', 'Sign out'), () => act(server.name, 'sign-out')]] : []),
        null,
        [L('Xóa', 'Remove'), () => confirm(L(`Xóa kết nối "${server.name}"?`, `Remove the connector "${server.name}"?`))
          && run(() => changeServers(remove(`/api/mcp?name=${encodeURIComponent(server.name)}`))), { danger: true }],
      ],
    };
  }

  const use = (skill) => [L('Dùng trong phiên', 'Use in the session'), () => app.useSkill(skill.id)];
  function ownSkill(skill) {
    const id = `skill:${skill.id}`;
    return {
      id, kind: 'skills', title: skill.id, skill, state: skill.enabled ? 'connected' : 'off', order: skill.added,
      logo: () => logo('', 'post-skill'),
      about: () => dots(L('Kỹ năng', 'Skill'), L('Của bạn', 'By you')),
      menu: () => [
        ...(open ? [] : [[L('Xem chi tiết', 'View details'), () => show(id)]]),
        ...(skill.enabled ? [use(skill)] : []),
        [L('Sửa', 'Edit'), () => writeSkill(skill)],
        [L('Tải SKILL.md', 'Download SKILL.md'), () => downloadSkill(skill)],
        [skill.enabled ? L('Tắt', 'Turn off') : L('Bật', 'Turn on'), () => run(() => saveSkill({ ...skill, enabled: !skill.enabled }, true))],
        null,
        [L('Xóa', 'Delete'), () => confirm(L(`Xóa kỹ năng "${skill.id}"? Không khôi phục được.`, `Delete the skill "${skill.id}"? This cannot be undone.`))
          && run(() => changeSkills(remove(`/api/skills?id=${encodeURIComponent(skill.id)}`))), { danger: true }],
      ],
    };
  }
  const projectSkill = (skill) => ({
    kind: 'skills', title: skill.id,
    logo: () => logo('', 'post-skill'),
    about: () => dots(L('Kỹ năng', 'Skill'), `${skill.dir}/SKILL.md`),
    menu: () => [use(skill), [L('Mở tệp', 'Open file'), () => app.openFile(`${skill.dir}/SKILL.md`)]],
  });
  const counts = ([skills, agents, connectors]) => [
    skills && L(`${skills} kỹ năng`, `${skills} skill${skills > 1 ? 's' : ''}`), agents && `${agents} agent${agents > 1 ? L('', 's') : ''}`, connectors && L(`${connectors} kết nối`, `${connectors} connector${connectors > 1 ? 's' : ''}`),
  ].filter(Boolean).join(', ');
  const aboutBundle = (p, holds) => dots(L('Plugin', 'Plugin'), L(`Của ${p.by}`, `By ${p.by}`), holds && counts(holds));
  function bundle(p) {
    const id = `plugin:${p.id}`;
    return {
      id, kind: 'plugins', title: p.title, by: p.by, bundle: p, state: p.enabled ? 'connected' : 'off', order: p.added,
      logo: () => logo(p.id),
      about: () => aboutBundle(p, [p.skills.length, p.agents.length, Object.keys(p.mcp).length]),
      menu: () => [
        ...(open ? [] : [[L('Xem chi tiết', 'View details'), () => show(id)]]),
        [L('Cập nhật', 'Update'), () => actBundle(p.id, 'install')],
        p.enabled ? [L('Tắt', 'Turn off'), () => actBundle(p.id, 'disable')] : [L('Bật', 'Turn on'), () => actBundle(p.id, 'enable')],
        [L('Trang chủ', 'Homepage'), () => window.open(p.homepage, '_blank', 'noopener')],
        null,
        [L('Gỡ cài đặt', 'Uninstall'), () => confirm(L(`Gỡ plugin "${p.title}"? Kết nối đã thêm từ nó vẫn còn.`, `Uninstall the plugin "${p.title}"? Connectors added from it stay.`))
          && run(() => changeBundles(remove(`/api/plugins?id=${encodeURIComponent(p.id)}`))), { danger: true }],
      ],
    };
  }
  const bundleOffer = (p) => ({
    id: `offer:${p.id}`, kind: 'plugins', title: p.title, by: p.by, offer: p, category: p.category, description: p.description,
    logo: () => logo(p.id),
    about: () => [...aboutBundle(p, p.holds), el('span', { class: 'plugin-text' }, p.description)],
    connect: () => install(p.id),
  });
  // Chrome on this computer, through OpenCode Browse. It belongs to this browser, not to the server.
  const chrome = app.browser;
  const command = `irm ${location.origin}/browse.ps1 | iex`;
  const check = () => run(async () => {
    if (!await chrome.connect()) throw new Error(L('Chưa thấy cầu nối trên máy này. Chạy lệnh rồi thử lại; nếu Chrome hỏi quyền truy cập mạng cục bộ, bấm Cho phép.', 'The bridge was not found on this computer. Run the command and try again; if Chrome asks about local network access, allow it.'));
  });
  function chromePlugin() {
    const on = chrome.state.tools.length > 0;
    return {
      id: 'browser', kind: 'connectors', title: 'OpenCode Browse', by: 'Anomaly', chrome: true, state: on ? 'connected' : chrome.state.paired() ? 'failed' : undefined, order: 0,
      description: L('Điều khiển Chrome trình duyệt web', 'Control Chrome browser web'),
      logo: () => logo('', 'globe'),
      about: () => dots(el('span', { class: 'plugin-pill' }, L('Trên máy này', 'This computer')), L('Cho AI dùng Chrome của bạn', 'Lets the agent use your Chrome'),
        !on && chrome.state.paired() && el('span', { class: 'plugin-warn' }, L('Cầu nối chưa chạy', 'Bridge not running'))),
      menu: () => [
        ...(open ? [] : [[L('Xem chi tiết', 'View details'), () => show('browser')]]),
        [L('Kiểm tra kết nối', 'Check connection'), check],
        ...(chrome.state.paired() ? [null, [L('Ngắt khỏi trang này', 'Disconnect from this page'), () => { chrome.forget(); draw(); }, { danger: true }]] : []),
      ],
    };
  }
  function chromePage() {
    const step = (...content) => el('li', {}, ...content);
    const copy = button(L('Sao chép', 'Copy'), async () => {
      await navigator.clipboard.writeText(command);
      copy.textContent = L('Đã chép', 'Copied');
    });
    return [
      el('p', {}, L('AI mở tab, đọc trang, bấm, gõ và chụp màn hình trong Chrome bạn đang dùng, với các tài khoản đã đăng nhập.', 'The agent opens tabs, reads pages, clicks, types and takes screenshots in the Chrome you use, with the accounts you are signed in to.')),
      chrome.state.tools.length ? el('p', { class: 'plugin-good' }, L(`Đang nối: ${chrome.state.tools.length} công cụ`, `Connected: ${chrome.state.tools.length} tools`)) : null,
      el('section', {}, el('h3', {}, L('Cách nối (Windows)', 'How to connect (Windows)')), el('ol', { class: 'plugin-steps' },
        step(L('Cài tiện ích ', 'Install the '), el('a', { href: 'https://opencode.ai/product/browse', target: '_blank', rel: 'noopener noreferrer' }, 'OpenCode Browse'), L(' và chương trình đi kèm. Chỉ làm một lần trên mỗi máy.', ' extension and its program. Once per computer.')),
        step(L('Mở PowerShell, dán lệnh này và để cửa sổ đó mở khi dùng:', 'Open PowerShell, paste this command and keep that window open while you use it:'), el('div', { class: 'plugin-command' }, el('code', {}, command), copy)),
        step(L('Trang này tự mở lại và nối. Nếu Chrome hỏi quyền truy cập mạng cục bộ, bấm Cho phép.', 'This page opens again and connects. If Chrome asks about local network access, allow it.')))),
      el('section', {}, el('h3', {}, L('Quyền', 'Permissions')), el('p', { class: 'plugin-help' }, L('AI hỏi bạn khi dùng một trang web lần đầu, và hỏi lại trước khi bấm nút trông như gửi, mua, đăng, xóa. Việc nhận ra các nút đó dựa vào chữ trên nút nên có thể sót: hãy để mắt khi dùng với trang quan trọng. Đóng cửa sổ PowerShell để dừng hẳn.', 'You are asked when a site is used for the first time, and again before a button that looks like send, buy, publish or delete. Such buttons are recognised by their words, so some may be missed: keep an eye on it on sites that matter. Close the PowerShell window to stop it all.'))),
    ];
  }

  // A connector not added yet: from the list of known ones, or named by the open folder.
  const offer = (server) => ({
    kind: 'connectors', title: server.title || server.name, by: server.by, description: server.description, connect: () => connect(server),
    logo: () => logo(known(server.url)?.name),
    about: () => dots(L('Kết nối', 'Connector'), ...(server.by ? [L(`Của ${server.by}`, `By ${server.by}`), server.description.length <= 60 && server.description] : [server.url]))
      .concat(server.by && server.description.length > 60 ? el('span', { class: 'plugin-text' }, server.description) : []),
  });

  function row(plugin) {
    const text = [el('span', { class: 'plugin-title' }, plugin.title, plugin.by ? verified(plugin) : null), el('span', { class: 'plugin-about' }, ...plugin.about())];
    return el('li', { class: 'plugin-row' }, plugin.logo(), el('div', { class: 'plugin-line' },
      plugin.id ? el('button', { type: 'button', class: 'plugin-copy', onclick: () => show(plugin.id) }, ...text) : el('div', { class: 'plugin-copy' }, ...text),
      plugin.state === 'auth' ? button(L('Đăng nhập', 'Sign in'), () => signIn(plugin.server.name)) : null,
      installing.has(plugin.offer?.id) ? el('span', { class: 'plugin-empty', role: 'status' }, L('Đang cài…', 'Installing…')) : plugin.connect ? iconButton('plus', plugin.offer ? L(`Cài ${plugin.title}`, `Install ${plugin.title}`) : L(`Kết nối ${plugin.title}`, `Connect ${plugin.title}`), plugin.connect) : null,
      plugin.menu ? menuButton(plugin) : null));
  }
  function menuButton(plugin) {
    const node = iconButton('outline-dots', L(`Tùy chọn cho ${plugin.title}`, `Options for ${plugin.title}`), () => app.openMenu(node, plugin.menu()), { 'aria-haspopup': 'menu' });
    return node;
  }

  // ---- The list ----
  const filterLabel = L('Lọc plugin của bạn', 'Filter your plugins');
  const filter = el('input', { type: 'search', placeholder: filterLabel, 'aria-label': filterLabel, autocomplete: 'off' });
  const change = (key, value) => {
    view[key] = value;
    drawList();
  };
  filter.oninput = () => change('text', filter.value.trim().toLowerCase());
  const KINDS = [['connectors', L('Kết nối', 'Connectors')], ['skills', L('Kỹ năng', 'Skills')], ['plugins', L('Gói', 'Plugins')]];
  const kinds = el('div', { class: 'plugin-kinds', role: 'group', 'aria-label': L('Loại plugin', 'Kind of plugin') },
    ...[['all', L('Tất cả', 'All')], ...KINDS].map(([id, label]) => el('button', { type: 'button', 'data-kind': id, onclick: () => change('kind', id) }, label)));
  const choice = (key, id, label) => [label, () => change(key, id), { checked: view[key] === id }];
  const sort = iconButton('filter-lines', L('Lọc và sắp xếp', 'Filter and sort'), () => app.openMenu(sort, [
    L('Trạng thái', 'Status'), choice('status', 'all', L('Tất cả', 'All')), choice('status', 'on', L('Đang bật', 'On')), choice('status', 'attention', L('Cần xử lý', 'Needs attention')), choice('status', 'off', L('Đã tắt', 'Off')),
    null, L('Sắp xếp', 'Sort by'), choice('sort', 'name', L('Tên', 'Name')), choice('sort', 'added', L('Mới thêm', 'Recently added')),
  ]), { 'aria-haspopup': 'menu', class: 'icon-button plugin-sort' });
  const plus = iconButton('plus', L('Thêm plugin', 'Add plugin'), () => app.openMenu(plus, [
    [L('Thêm kết nối tùy chỉnh', 'Add custom connector'), addCustom], null,
    [L('Viết kỹ năng', 'Write a skill'), () => writeSkill()], [L('Tải kỹ năng lên', 'Upload a skill'), uploadSkill],
  ]), { 'aria-haspopup': 'menu' });
  const toolbar = el('div', { class: 'plugin-toolbar' }, el('label', { class: 'search-box' }, icon('magnifying-glass'), filter), kinds, sort, plus);
  const sections = el('div', { class: 'plugin-sections' });

  const matches = (plugin) => (view.kind === 'all' || view.kind === plugin.kind) && `${plugin.title} ${plugin.by || ''} ${plugin.description || ''}`.toLowerCase().includes(view.text);
  const ofStatus = ({ state }) => ({ all: true, on: state !== 'off', off: state === 'off', attention: state === 'auth' || state === 'failed' })[view.status];
  const grouped = (items) => KINDS.flatMap(([kind, label]) => {
    const some = items.filter((p) => p.kind === kind);
    return some.length ? [el('h4', {}, label), el('ul', { class: 'plugin-list' }, ...some.map(row))] : [];
  });

  // The directory: a taste of each kind, all of it for the kind picked or what a search finds.
  function browse() {
    const left = [
      ...(chrome.state.paired() ? [] : [{ ...chromePlugin(), menu: null, connect: () => show('browser') }]),
      ...directory.filter((p) => !servers.some((s) => sameUrl(s.url, p.url))).map(offer),
      ...offers.filter((p) => !bundles.some((b) => b.id === p.id)).map(bundleOffer),
    ];
    // Skills come in plugins, so those that hold some are what there is to find under Skills.
    const items = view.kind === 'skills' ? left.filter((p) => p.offer?.holds?.[0]).map((p) => ({ ...p, kind: 'skills' })).filter(matches) : left.filter(matches);
    if (!items.length) return null;
    const list = (title, some, more) => [el('h4', {}, title), el('ul', { class: 'plugin-list' }, ...some.map(row)), more].filter(Boolean);
    let parts;
    if (view.kind === 'plugins' || view.kind === 'skills') {
      const groups = Map.groupBy(items, (p) => CATEGORIES[p.category] || L('Khác', 'Other'));
      parts = [...groups].sort((a, b) => b[1].length - a[1].length).flatMap(([title, some]) => list(`${title} (${some.length})`, some));
    } else {
      parts = KINDS.flatMap(([kind, label]) => {
        const some = items.filter((p) => p.kind === kind);
        if (!some.length) return [];
        const all = view.kind === kind || view.text || some.length <= BROWSE_FIRST;
        const more = () => {
          change('kind', kind);
          kinds.querySelector(`[data-kind="${kind}"]`).focus({ preventScroll: true });
          sections.lastElementChild.scrollIntoView();
        };
        return list(label, all ? some : some.slice(0, BROWSE_FIRST), all ? null : button(L(`Xem tất cả ${some.length}`, `See all ${some.length}`), more, 'plugin-more'));
      });
    }
    return el('section', {}, el('h3', {}, L('Khám phá', 'Browse')), ...parts);
  }
  // Skills of installed plugins, listed one by one only where skills are asked for.
  const skillsOfBundles = () => (view.kind === 'skills' ? bundles.flatMap((p) => p.skills.map((s) => ({
    kind: 'skills', title: s.id.slice(p.id.length + 1), description: s.description, state: p.enabled ? 'connected' : 'off', order: p.added,
    logo: () => logo('', 'post-skill'), about: () => dots(L('Kỹ năng', 'Skill'), L(`Từ ${p.title}`, `From ${p.title}`)),
    menu: () => [...(p.enabled ? [use(s)] : []), [L('Xem plugin', 'View plugin'), () => show(`plugin:${p.id}`)]],
  }))) : []);

  function projectSection() {
    const project = app.project();
    const items = project ? [
      ...readServers(project.servers).servers.filter((s) => !servers.some((have) => sameUrl(have.url, s.url))).map(offer),
      ...project.skills.map(projectSkill),
    ].filter(matches).sort(byTitle) : [];
    if (view.status !== 'all' || (view.text && !items.length)) return null;
    const [title, about] = project
      ? [project.folder, L('Plugin của thư mục đang mở. Bấm để mở thư mục khác.', 'Plugins of the open folder. Click to open another one.')]
      : [L('Mở thư mục…', 'Open folder…'), L('Chọn thư mục bạn đang làm việc để xem plugin của nó.', 'Choose the folder you’re working in to see its plugins.')];
    const pick = () => app.openFolder().finally(app.reopen);
    return el('section', {}, el('h3', {}, L('Trong dự án này', 'In this project')), el('ul', { class: 'plugin-list' },
      el('li', { class: 'plugin-row' }, logo('', 'folder'), el('div', { class: 'plugin-line' },
        el('button', { type: 'button', class: 'plugin-copy', onclick: pick }, el('span', { class: 'plugin-title' }, title), el('span', { class: 'plugin-about' }, about)))),
      ...items.map(row)));
  }

  function drawList() {
    if (!content.contains(toolbar)) content.replaceChildren(toolbar, sections);
    for (const node of kinds.children) node.setAttribute('aria-pressed', String(node.dataset.kind === view.kind));
    sort.toggleAttribute('data-active', view.status !== 'all');
    const note = (text) => el('p', { class: 'plugin-empty' }, text);
    if (!servers) return sections.replaceChildren(note(error.hidden ? L('Đang tải…', 'Loading…') : ''));
    const mine = [...servers.map(connector), ...(chrome.state.paired() ? [chromePlugin()] : []), ...skills.map(ownSkill), ...bundles.map(bundle), ...skillsOfBundles()].filter((p) => matches(p) && ofStatus(p)).sort(view.sort === 'name' ? byTitle : (a, b) => b.order - a.order);
    const active = mine.filter((p) => p.state !== 'off');
    const off = mine.filter((p) => p.state === 'off');
    const section = (title, items) => (items.length ? el('section', {}, el('h3', {}, title), ...grouped(items)) : null);
    const parts = [
      projectSection(),
      servers.length || skills.length || bundles.length || chrome.state.paired() ? section(L('Đang bật', 'Active'), active)
        : el('section', {}, el('h3', {}, L('Đang bật', 'Active')), note(L('Chưa có plugin nào. Bấm + ở mục Khám phá để kết nối.', 'No plugins yet. Press + under Browse to connect one.'))),
      section(L('Đã tắt', 'Inactive'), off),
      view.status === 'all' ? browse() : null,
    ].filter(Boolean);
    sections.replaceChildren(...(parts.length ? parts : [note(L('Không có plugin nào khớp.', 'No plugins match.'))]));
  }

  // ---- One plugin ----
  const CHOICES = [['allow', 'circle-check', L('Luôn cho phép', 'Always allow')], ['ask', 'help', L('Hỏi trước', 'Needs approval')], ['deny', 'circle-ban-sign', L('Chặn', 'Blocked')]];
  const choices = (label, value, pick) => el('div', { class: 'plugin-choices', role: 'group', 'aria-label': label }, ...CHOICES.map(([id, iconName, name]) =>
    iconButton(iconName, name, () => pick(id), { 'aria-pressed': String(id === value), 'data-choice': id })));

  function toolGroup(server, title, tools) {
    if (!tools.length) return null;
    const set = (some) => (permission) => act(server.name, 'permissions', { permissions: Object.fromEntries(some.map((t) => [t.name, permission])) });
    const shared = tools.every((t) => t.permission === tools[0].permission) ? tools[0].permission : '';
    return el('section', {}, el('div', { class: 'plugin-tools-head' }, el('h4', {}, `${title} `, el('span', { class: 'plugin-pill' }, String(tools.length))), choices(title, shared, set(tools))),
      el('ul', { class: 'plugin-tools' }, ...tools.map((tool) => el('li', {},
        el('details', {}, el('summary', {}, tool.title), el('p', {}, tool.description || L('Không có mô tả.', 'No description.'))),
        choices(tool.title, tool.permission, set([tool]))))));
  }

  function connectorPage(server) {
    const { tools } = server;
    return [
      el('p', { class: 'plugin-help' }, server.url, server.headers.length ? ` · Header: ${server.headers.join(', ')}` : ''),
      server.enabled && server.error && !server.needsAuth ? el('div', { class: 'error-row' }, server.error) : null,
      tools.length ? el('section', {}, el('h3', {}, L('Quyền của công cụ', 'Tool permissions')), el('p', { class: 'plugin-help' }, L('Chọn khi nào AI được dùng từng công cụ.', 'Choose when the agent may use each tool.'))) : null,
      toolGroup(server, L('Chỉ đọc', 'Read-only tools'), tools.filter((t) => t.readOnly)),
      toolGroup(server, L('Ghi, xóa và khác', 'Write, delete and other tools'), tools.filter((t) => !t.readOnly)),
    ];
  }

  function skillPage(skill) {
    const files = Object.keys(skill.files);
    return [
      el('section', {}, el('h3', {}, L('Mô tả', 'Description')), el('p', {}, skill.description)),
      el('section', {}, el('h3', {}, L('Hướng dẫn', 'Instructions')), el('div', { class: 'plugin-skill', 'data-component': 'markdown', html: renderMarkdown(skill.body) })),
      files.length ? el('section', {}, el('h3', {}, L('Tệp đi kèm', 'Files')), el('ul', { class: 'plugin-files' }, ...files.map((path) => el('li', {}, path)))) : null,
    ];
  }

  const UNUSABLE = { hooks: L('hook', 'hooks'), lsp: L('máy chủ ngôn ngữ (LSP)', 'language servers (LSP)'), 'local-mcp': L('máy chủ MCP chạy trên máy', 'local MCP servers') };
  function bundlePage(p, installed) {
    const texts = (title, items) => (items.length ? el('section', {}, el('h3', {}, `${title} (${items.length})`), el('ul', { class: 'plugin-parts' }, ...items.map((s) => el('li', {}, el('strong', {}, s.id.slice(p.id.length + 1)), el('p', {}, s.description))))) : null);
    const found = readServers(p.mcp).servers;
    return [
      el('p', {}, p.description),
      el('p', { class: 'plugin-help' }, el('a', { href: p.homepage, target: '_blank', rel: 'noopener noreferrer' }, p.homepage)),
      installed ? null : el('p', { class: 'plugin-help' }, L('Plugin đưa hướng dẫn của người viết nó cho AI. Chỉ cài plugin bạn tin tưởng.', 'A plugin gives the agent its author’s instructions. Only install plugins you trust.')),
      p.unusable.length ? el('p', { class: 'plugin-warn' }, L('Không chạy được trên web: ', 'Does not work on the web: ') + p.unusable.map((u) => UNUSABLE[u]).join(', ')) : null,
      found.length ? el('section', {}, el('h3', {}, `${L('Kết nối', 'Connectors')} (${found.length})`), el('ul', { class: 'plugin-list' }, ...found.map((s) => {
        const have = servers.find((server) => sameUrl(server.url, s.url));
        return row(have ? connector(have) : offer(known(s.url) || s));
      }))) : null,
      texts(L('Kỹ năng', 'Skills'), p.skills), texts('Agent', p.agents),
    ];
  }

  function drawPlugin(plugin) {
    const { server, skill } = plugin;
    const main = plugin.chrome ? button(L('Kiểm tra kết nối', 'Check connection'), check, 'primary') : plugin.offer ? (installing.has(plugin.offer.id) ? el('span', { class: 'plugin-empty', role: 'status' }, L('Đang cài…', 'Installing…')) : button(L('Cài đặt', 'Install'), plugin.connect, 'primary'))
      : plugin.bundle ? (plugin.bundle.enabled ? null : button(L('Bật', 'Turn on'), () => actBundle(plugin.bundle.id, 'enable'), 'primary'))
      : skill ? button(L('Sửa', 'Edit'), () => writeSkill(skill))
      : server.needsAuth ? button(L('Đăng nhập', 'Sign in'), () => signIn(server.name), 'primary')
        : server.enabled ? null : button(L('Bật', 'Turn on'), () => act(server.name, 'enable'), 'primary');
    content.replaceChildren(...[
      el('button', { type: 'button', class: 'nav-row plugin-back', onclick: () => show(null) }, icon('arrow-left'), L('Plugin', 'Plugins')),
      el('div', { class: 'plugin-head' }, plugin.logo(),
        el('div', { class: 'plugin-copy' }, el('h3', { class: 'plugin-title' }, plugin.title, plugin.by ? verified(plugin) : null), el('span', { class: 'plugin-about' }, ...plugin.about())),
        main, plugin.menu ? menuButton(plugin) : null),
      ...(plugin.chrome ? chromePage() : plugin.bundle ? bundlePage(plugin.bundle, true) : plugin.offer ? (looked ? bundlePage(looked, false) : [el('p', {}, plugin.offer.description), el('p', { class: 'plugin-empty' }, error.hidden ? L('Đang tải nội dung…', 'Loading its contents…') : '')])
        : skill ? skillPage(skill) : connectorPage(server)),
    ].filter(Boolean));
  }

  function show(id) {
    open = id;
    error.hidden = true;
    looked = null;
    draw();
    if (id?.startsWith('offer:')) run(async () => {
      const found = await app.api(`/api/plugins?id=${encodeURIComponent(id.slice('offer:'.length))}`);
      if (open === id) looked = found;
    });
    body.parentNode.scrollTop = 0;
    (id ? content.querySelector('.plugin-back') : filter).focus({ preventScroll: true });
  }

  function draw() {
    const plugin = open && servers && [chromePlugin(), ...servers.map(connector), ...skills.map(ownSkill), ...bundles.map(bundle), ...offers.map(bundleOffer)].find((p) => p.id === open);
    if (!plugin) {
      open = null;
      return drawList();
    }
    // Redrawn after each choice: keep the keyboard where it was, and the descriptions that were open.
    const focused = [...content.querySelectorAll('button')].indexOf(document.activeElement);
    const unfolded = [...content.querySelectorAll('details[open] summary')].map((node) => node.textContent);
    drawPlugin(plugin);
    for (const node of content.querySelectorAll('summary')) node.parentNode.open = unfolded.includes(node.textContent);
    if (focused >= 0) content.querySelectorAll('button')[focused]?.focus({ preventScroll: true });
  }

  const load = () => run(async () => {
    const [mcp, own, plugins] = await Promise.all([app.api('/api/mcp'), app.api('/api/skills'), app.api('/api/plugins')]);
    servers = mcp.servers;
    skills = own.skills;
    bundles = plugins.installed;
    offers = plugins.offers.sort(byTitle);
    directory = [...POPULAR, ...plugins.connectors.filter((c) => !POPULAR.some((p) => sameUrl(p.url, c.url) || p.name === c.name)).map(fromIndex)];
    if (plugins.error) throw new Error(plugins.error);
  });
  signedIn.onmessage = () => body.isConnected && load();
  body.append(error, content);
  draw();
  load();
}
