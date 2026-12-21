// The Settings window: preferences, appearance, notifications, shortcuts, providers. Its Plugins page is plugins-ui.mjs.
import { $, el, icon } from './dom.mjs';
import { iconSvg } from './markdown.mjs';
import { account, forgetAccount } from './login.mjs';
import { plugins } from './plugins-ui.mjs';
import { LANG, L, settings, saveSettings, parseTokens, ALERTS, SOUNDS, playSound, comboOf, combosOf, formatCombo } from './settings.mjs';

// opencode's themes; each file in oc/themes/ was generated from the theme of the same id.
const THEMES = {
  'oc-2': 'OpenCode', alabaster: 'Alabaster', amoled: 'AMOLED', aura: 'Aura', ayu: 'Ayu', carbonfox: 'Carbonfox', catppuccin: 'Catppuccin',
  'catppuccin-frappe': 'Catppuccin Frappe', 'catppuccin-macchiato': 'Catppuccin Macchiato', cobalt2: 'Cobalt2', cursor: 'Cursor', cyberdream: 'Cyberdream',
  dracula: 'Dracula', dune: 'Dune', eink: 'E-Ink', espresso: 'Espresso', everforest: 'Everforest', flexoki: 'Flexoki', github: 'GitHub', gruvbox: 'Gruvbox',
  kanagawa: 'Kanagawa', 'lucent-orng': 'Lucent Orng', material: 'Material', matrix: 'Matrix', mercury: 'Mercury', modus: 'Modus', monokai: 'Monokai',
  nightowl: 'Night Owl', nord: 'Nord', 'one-dark': 'One Dark', onedarkpro: 'One Dark Pro', orng: 'Orng', 'osaka-jade': 'Osaka Jade', oxocarbon: 'Oxocarbon',
  palenight: 'Palenight', poimandres: 'Poimandres', rosepine: 'Rose Pine', sakura: 'Sakura', shadesofpurple: 'Shades of Purple', solarized: 'Solarized',
  synthwave84: "Synthwave '84", tokyonight: 'Tokyonight', vercel: 'Vercel', vesper: 'Vesper', vscode: 'VS Code', witchhazel: 'Witch Hazel', zenburn: 'Zenburn',
};

let app; // { api, request, commands, project, openFolder, openFile, useSkill, openMenu, pluginsChanged, busy, askChanged, modelsChanged, shortcutsChanged, layoutChanged, timelineChanged, openPage }

const row = (title, desc, ...controls) => el('div', { class: 'setting-row' },
  el('div', { class: 'setting-copy' }, el('div', { class: 'setting-title' }, title), desc ? el('div', { class: 'setting-desc' }, desc) : null),
  el('div', { class: 'setting-controls' }, ...controls));

// A heading over a card of rows.
const section = (title, ...rows) => el('section', {}, title ? el('h3', {}, title) : null, el('div', { class: 'setting-list' }, ...rows));

function select(label, options, value, onchange) {
  const node = el('select', { 'aria-label': label }, ...options.map(([id, name]) => el('option', { value: id }, name)));
  node.value = value;
  node.onchange = () => onchange(node.value);
  return el('label', { class: 'select' }, node, icon('chevron-down'));
}

function toggle(label, checked, onchange) {
  const node = el('input', { type: 'checkbox', class: 'switch', role: 'switch', 'aria-label': label });
  node.checked = checked;
  node.onchange = () => onchange(node.checked, node);
  return node;
}

// ---- Preferences ----
// opencode's two ways to lay out the open sessions, each with a small drawing.
function layoutChoice(label) {
  const option = (id, name) => {
    const input = el('input', { type: 'radio', name: 'layout', value: id, class: 'sr-only' });
    input.checked = settings.layout === id;
    input.onchange = () => {
      settings.layout = id;
      saveSettings();
      app.layoutChanged();
    };
    return el('label', { class: 'layout-option' }, input, el('span', { class: `layout-sketch ${id}`, 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), el('span', { class: 'layout-name' }, name), el('span', { class: 'layout-check' }, icon('check', 14)));
  };
  return el('fieldset', { class: 'layout-choice' }, el('legend', { class: 'sr-only' }, label), option('top', L('Tab trên cùng', 'Top tabs')), option('side', L('Tab bên', 'Side tabs')));
}

function preferences(body) {
  const layout = L('Bố cục giao diện', 'Interface layout');
  const language = L('Ngôn ngữ', 'Language');
  const ask = L('Hỏi trước khi sửa tệp', 'Ask before editing files');
  const turnDiffs = L('Tệp đã thay đổi', 'Changed files');
  const compactLabel = L('Tự nén ngữ cảnh', 'Auto-compact');
  const compactInput = el('input', { class: 'token-input', 'aria-label': compactLabel, inputmode: 'numeric', value: settings.autoCompact ? String(settings.autoCompact) : 'off' });
  compactInput.onchange = () => {
    const tokens = parseTokens(compactInput.value);
    if (tokens !== null) {
      settings.autoCompact = tokens;
      saveSettings();
    }
    compactInput.value = settings.autoCompact ? String(settings.autoCompact) : 'off';
  };
  body.append(
    section(L('Tổng quan', 'General'),
      row(layout, L('Chọn cách chuyển giữa các phiên và theo dõi những gì đang chạy', 'Choose how you switch between sessions and keep track of what\'s running'), layoutChoice(layout)),
      row(language, L('Thay đổi ngôn ngữ hiển thị cho OpenCode. Trang sẽ tải lại.', 'Change the display language for OpenCode. The page reloads.'), select(language, [['vi', 'Tiếng Việt'], ['en', 'English']], LANG, (value) => {
        if (app.busy() && !confirm(L('AI đang làm việc. Đổi ngôn ngữ sẽ tải lại trang và ngắt việc đó. Tiếp tục?', 'The agent is working. Switching reloads the page and interrupts it. Continue?'))) return show('preferences');
        localStorage.setItem('lang', value);
        location.reload();
      })),
      row(ask, L('Hiện lời nhắc Cho phép / Từ chối trước mỗi lần AI sửa tệp', 'Show an Allow / Deny prompt before each file edit'), toggle(ask, settings.ask, (on) => {
        settings.ask = on;
        saveSettings();
        app.askChanged();
      })),
      row(compactLabel, L('Số token ngữ cảnh thì tóm tắt phiên, vd 400000 hoặc 400k; off: chỉ khi gần đầy. Không vượt 85% cửa sổ của model. Cũng đổi được bằng /autocompact.', 'Context tokens at which the session is summarized, e.g. 400000 or 400k; off: only when nearly full. Never past 85% of the model\'s window. Also /autocompact.'), compactInput)),
    section(L('Dòng thời gian', 'Timeline'),
      row(turnDiffs, L('Liệt kê các tệp đã thay đổi ở cuối mỗi lượt trả lời', 'List the files changed at the end of each response'), toggle(turnDiffs, settings.turnDiffs, (on) => {
        settings.turnDiffs = on;
        saveSettings();
        app.timelineChanged();
      }))),
    section(L('Truy cập', 'Access'),
      row(L('Tài khoản', 'Account'), L(`${account?.email}. Lịch sử chat lưu trên server, gắn với email này. Đăng xuất xóa dữ liệu của tài khoản khỏi trình duyệt này.`, `${account?.email}. Chats are kept on the server, tied to this email. Signing out removes the account's data from this browser.`), el('button', {
        type: 'button', class: 'button', onclick: async () => {
          await app.api('/api/logout', {}).catch(() => {}); // offline: at least this browser forgets it
          await app.forgetLocal();
          forgetAccount();
          location.reload();
        },
      }, L('Đăng xuất', 'Log out')))));
}

// ---- Appearance ----
function appearance(body) {
  const scheme = L('Chế độ màu', 'Color scheme');
  const theme = L('Chủ đề', 'Theme');
  body.append(section('',
    row(scheme, L('Chọn sáng, tối hoặc theo hệ thống', 'Choose light, dark or follow the system'), select(scheme,
      [['system', L('Hệ thống', 'System')], ['light', L('Sáng', 'Light')], ['dark', L('Tối', 'Dark')]],
      localStorage.getItem('theme') || 'system', (value) => {
        localStorage.setItem('theme', value);
        window.applyScheme();
      })),
    row(theme, L('Bộ màu của giao diện và code', 'Colors of the interface and code'), select(theme, Object.entries(THEMES), localStorage.getItem('theme-id') || 'oc-2', (value) => {
      localStorage.setItem('theme-id', value);
      window.applyTheme();
    }))));
}

// ---- Notifications and sounds ----
function alerts(body) {
  const permission = window.Notification?.permission;
  const allow = async () => {
    await Notification.requestPermission();
    show('alerts');
  };
  if (permission === 'default') {
    body.append(section('', row(L('Thông báo của trình duyệt', 'Browser notifications'), L('Trình duyệt cần bạn cho phép một lần', 'The browser needs your permission once'),
      el('button', { type: 'button', class: 'button primary', onclick: allow }, L('Cho phép', 'Allow')))));
  } else if (permission !== 'granted') {
    body.append(el('p', { class: 'setting-desc' }, L('Trình duyệt đang chặn thông báo của trang này. Mở lại trong phần cài đặt trang của trình duyệt.', 'The browser blocks notifications from this site. Allow them in its site settings.')));
  }
  const kinds = Object.entries(ALERTS);
  body.append(
    section(L('Thông báo hệ thống', 'System notifications'), ...kinds.map(([kind, [title, desc]]) => row(title, desc, toggle(L(`Thông báo: ${title}`, `Notify: ${title}`), settings.notifications[kind], (on) => {
      settings.notifications[kind] = on;
      saveSettings();
      if (on && window.Notification?.permission === 'default') allow();
    })))),
    section(L('Hiệu ứng âm thanh', 'Sound effects'), ...kinds.map(([kind, [title, desc]]) => row(title, desc, select(L(`Âm thanh: ${title}`, `Sound: ${title}`), [['none', L('Không có âm thanh', 'No sound')], ...SOUNDS.map((id) => [id, id])], settings.sounds[kind], (id) => {
      settings.sounds[kind] = id;
      saveSettings();
      playSound(id);
    })))));
}

// ---- Shortcuts ----
// A combination that cannot be typed by accident: with Ctrl, Cmd or Alt, or a function key.
const assignable = (combo) => /^(mod|ctrl|alt)\+/.test(combo) || /^(shift\+)?f\d+$/.test(combo);

function shortcuts(body) {
  const search = el('input', { placeholder: L('Tìm phím tắt', 'Search shortcuts'), 'aria-label': L('Tìm phím tắt', 'Search shortcuts'), autocomplete: 'off' });
  const list = el('div', { class: 'setting-list' });
  const message = el('div', { class: 'setting-desc', role: 'status' });
  const help = L('Bấm vào một phím tắt rồi nhấn tổ hợp mới. Backspace để bỏ gán, Esc để hủy.', 'Click a shortcut, then press the new keys. Backspace unassigns, Esc cancels.');
  const assign = (id, combo) => {
    settings.keybinds[id] = combo;
    saveSettings();
    app.shortcutsChanged();
  };
  const record = (command, button) => {
    button.textContent = L('Nhấn phím…', 'Press keys…');
    button.dataset.recording = '';
    const finish = (text = help) => {
      button.onkeydown = button.onblur = null;
      message.textContent = text;
      draw(command.id);
    };
    button.onblur = () => finish();
    button.onkeydown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const combo = comboOf(e);
      if (!combo) return;
      if (combo === 'escape') return finish();
      if (combo === 'backspace' || combo === 'delete') {
        assign(command.id, '');
        return finish();
      }
      if (!assignable(combo)) {
        message.textContent = L('Phím tắt cần có Ctrl, Alt hoặc là phím F1–F12.', 'A shortcut needs Ctrl, Alt or a function key.');
        return;
      }
      const taken = app.commands.find((c) => c !== command && combosOf(c.id, c.keys).includes(combo));
      if (taken) return finish(L(`${formatCombo(combo)} đang dùng cho “${taken.description}”.`, `${formatCombo(combo)} is already used for “${taken.description}”.`));
      assign(command.id, combo);
      finish();
    };
  };
  const draw = (focus) => {
    const query = search.value.trim().toLowerCase();
    list.replaceChildren(...app.commands.filter((c) => `${c.description} ${combosOf(c.id, c.keys).map(formatCombo).join(' ')}`.toLowerCase().includes(query)).map((command) => {
      const combos = combosOf(command.id, command.keys).map(formatCombo).join(', ');
      const button = el('button', { type: 'button', class: 'shortcut', 'data-command': command.id, 'aria-label': `${command.description}: ${combos || L('chưa gán', 'unassigned')}` }, combos || L('Chưa gán', 'Unassigned'));
      button.onclick = () => button.dataset.recording === undefined && record(command, button);
      return el('div', { class: 'shortcut-row' }, el('span', {}, command.description), button);
    }));
    if (focus && document.activeElement === document.body) list.querySelector(`[data-command="${focus}"]`)?.focus();
  };
  search.oninput = () => draw();
  message.textContent = help;
  const reset = el('button', { type: 'button', class: 'button' }, L('Đặt lại về mặc định', 'Reset to defaults'));
  reset.onclick = () => {
    settings.keybinds = {};
    saveSettings();
    app.shortcutsChanged();
    draw();
  };
  body.append(el('div', { class: 'shortcut-tools' }, el('label', { class: 'search-box' }, icon('magnifying-glass'), search), reset), message, list);
  draw();
}

// ---- Providers, kept on the server ----
// Shows `promise`'s result through `draw`; an error keeps the list as it was and says why.
async function load(list, promise, draw) {
  const error = list.parentNode.querySelector('.error-row');
  error.hidden = true;
  if (!list.childNodes.length) list.textContent = L('Đang kiểm tra…', 'Checking…');
  try {
    draw(await promise);
    return true;
  } catch (e) {
    if (!list.children.length) list.textContent = '';
    error.textContent = e.message;
    error.hidden = false;
    return false;
  }
}

function serverRow({ name, badge, url, status, error, iconName, remove }) {
  return el('div', { class: 'mcp-row' },
    icon(iconName),
    el('div', { class: 'mcp-info' },
      el('div', { class: 'mcp-name' }, name, badge ? el('span', { class: 'model-badge' }, badge) : null),
      el('div', { class: 'mcp-url' }, url),
      el('span', { class: error ? 'mcp-status error' : 'mcp-status' }, error ? '⚠ ' + error : status)),
    remove ? el('button', { type: 'button', class: 'icon-button', 'aria-label': L(`Xóa ${name}`, `Remove ${name}`), html: iconSvg('trash', 14), onclick: remove }) : null);
}

const remove = (path) => app.request(path, undefined, undefined, 'DELETE').then((res) => res.json());

function providers(body) {
  const list = el('div', { class: 'setting-list' });
  const field = (name, placeholder, attrs = {}) => el('input', { name, placeholder, 'aria-label': placeholder, autocomplete: 'off', ...attrs });
  const choice = el('select', { name: 'choice', 'aria-label': L('Nhà cung cấp', 'Provider') });
  const custom = el('div', { class: 'provider-custom', hidden: true },
    field('id', L('ID (vd: my-provider)', 'ID (e.g. my-provider)'), { pattern: '[a-z0-9][a-z0-9_\\-]{0,31}' }),
    field('name', L('Tên hiển thị', 'Display name')),
    field('baseURL', 'https://api.example.com/v1', { type: 'url' }));
  const submit = el('button', { type: 'submit', class: 'button primary' }, L('Kết nối', 'Connect'));
  const form = el('form', { class: 'provider-form' }, choice, custom, field('apiKey', L('Khóa API', 'API key'), { type: 'password', autocomplete: 'new-password', required: true }), submit);
  const isCustom = () => choice.value === '';
  choice.onchange = () => {
    custom.hidden = !isCustom();
    for (const input of custom.querySelectorAll('[name="id"], [name="baseURL"]')) input.required = isCustom();
  };
  const draw = ({ connected, catalog }) => {
    list.replaceChildren(...connected.map((p) => serverRow({
      name: p.name,
      badge: p.builtin ? L('Mặc định của máy chủ', 'Server default') : p.id,
      url: p.baseURL,
      status: L(`${p.models} mô hình`, `${p.models} models`),
      error: p.error,
      iconName: 'providers',
      remove: p.builtin ? null : () => confirm(L(`Ngắt kết nối ${p.name}? Khóa API đã lưu sẽ bị xóa khỏi máy chủ.`, `Disconnect ${p.name}? Its saved API key is deleted from the server.`))
        && load(list, remove(`/api/providers?id=${encodeURIComponent(p.id)}`), changed),
    })));
    if (choice.options.length) return;
    const options = (popular) => catalog.filter((p) => p.popular === popular).map((p) => el('option', { value: p.id }, p.name));
    choice.append(
      el('optgroup', { label: L('Phổ biến', 'Popular') }, ...options(true)),
      el('optgroup', { label: L('Khác', 'Other') }, el('option', { value: '' }, L('Tùy chỉnh (tương thích OpenAI)…', 'Custom (OpenAI-compatible)…')), ...options(false)));
    choice.onchange();
  };
  const changed = (status) => {
    draw(status);
    app.modelsChanged();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const { choice: id, ...values } = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    if (await load(list, app.api('/api/providers', id ? { id, apiKey: values.apiKey } : values), changed)) {
      for (const input of form.querySelectorAll('input')) input.value = '';
    }
    submit.disabled = false;
  };
  body.append(
    el('section', {}, el('h3', {}, L('Đã kết nối', 'Connected')), list, el('div', { class: 'error-row', hidden: true })),
    el('section', {}, el('h3', {}, L('Kết nối nhà cung cấp', 'Connect a provider')), form));
  load(list, app.api('/api/providers'), draw);
}

// ---- People: the addresses that may sign in, for the owner ----
function people(body) {
  const list = el('div', { class: 'setting-list' });
  const email = el('input', { type: 'email', required: true, placeholder: 'email@example.com', 'aria-label': L('Email được mời', 'Email to invite'), autocomplete: 'off' });
  const submit = el('button', { type: 'submit', class: 'button primary' }, L('Thêm', 'Add'));
  const form = el('form', { class: 'provider-form' }, email, submit);
  const draw = ({ owner, emails }) => list.replaceChildren(
    row(owner, L('Chủ trang', 'Owner')),
    ...emails.map((address) => row(address, '', el('button', {
      type: 'button', class: 'icon-button', 'aria-label': L(`Xóa ${address}`, `Remove ${address}`), html: iconSvg('trash', 14),
      onclick: () => confirm(L(`Xóa ${address}? Người này bị đăng xuất ngay trên mọi thiết bị. Lịch sử chat của họ vẫn được giữ trên server.`, `Remove ${address}? They are signed out on every device at once. Their chats stay on the server.`))
        && load(list, remove(`/api/accounts?email=${encodeURIComponent(address)}`), draw),
    }))));
  form.onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    if (await load(list, app.api('/api/accounts', { email: email.value }), draw)) email.value = '';
    submit.disabled = false;
  };
  body.append(
    el('section', {}, el('h3', {}, L('Được đăng nhập', 'May sign in')), list, el('div', { class: 'error-row', hidden: true })),
    el('section', {}, el('h3', {}, L('Thêm email', 'Add an email')), form));
  load(list, app.api('/api/accounts'), draw);
}

// ---- The window: groups of tabs on the left, one tab's page on the right ----
const TABS = [
  {
    preferences: [L('Tùy chọn', 'Preferences'), 'settings-gear', preferences, L('Tùy chỉnh cách ứng dụng hoạt động', 'Customize how the app behaves')],
    appearance: [L('Giao diện', 'Appearance'), 'appearance', appearance, L('Tùy chỉnh chủ đề và chế độ màu', 'Customize theme and color scheme')],
    alerts: [L('Thông báo', 'Notifications'), 'notifications', alerts, L('Chọn thời điểm nhận thông báo và phát âm thanh. Thông báo chỉ hiện khi bạn đang xem cửa sổ khác.', 'Choose when to get notifications and play sounds. Notifications only show while you look at another window.')],
    shortcuts: [L('Phím tắt', 'Shortcuts'), 'keyboard', shortcuts, L('Tùy chỉnh phím tắt cho các hành động thường dùng', 'Customize shortcuts for common actions')],
  },
  account?.owner ? {
    people: [L('Người dùng', 'People'), 'key', people, L('Chỉ bạn thêm và xóa được. Mỗi người có lịch sử chat riêng và dùng chung các mô hình của trang này.', 'Only you can add and remove people. Each has their own chats, and all use this site\'s models.')],
    providers: [L('Nhà cung cấp', 'Providers'), 'providers', providers, L(
      'Mô hình của mọi nhà cung cấp đã kết nối hiện chung trong ô Chọn mô hình. Khóa API lưu trên máy chủ của trang này và không gửi lại trình duyệt.',
      'Models of every connected provider show in the model picker. API keys are kept on this site\'s server and never sent back to the browser.')],
    plugins: [L('Plugin', 'Plugins'), 'plug', (body) => plugins(body, { ...app, reopen: () => openSettings('plugins') }), ''],
  } : {},
];
const PAGES = Object.assign({}, ...TABS);
let current = 'preferences';

// What the search looks through: a tab's name and text, and the titles of its settings. Lists from the server are not searched.
const searchText = {};
function textOf(id) {
  const [label, , fill, desc] = PAGES[id];
  if (!searchText[id]) {
    const body = el('div');
    if (id in TABS[0]) fill(body);
    const titles = [...body.querySelectorAll('h3, .setting-title, .shortcut-row > span')].map((node) => node.textContent);
    searchText[id] = [label, desc, id === 'plugins' ? 'mcp connectors skills kết nối kỹ năng' : '', ...titles].join(' ').toLowerCase();
  }
  return searchText[id];
}

function drawTabs() {
  const query = $('settings-search').value.trim().toLowerCase();
  const groups = TABS.map((group) => Object.keys(group).filter((id) => !query || textOf(id).includes(query))).filter((ids) => ids.length);
  $('settings-tabs').replaceChildren(...groups.map((ids) => el('div', { class: 'settings-group', role: 'presentation' }, ...ids.map((id) =>
    el('button', { type: 'button', role: 'tab', class: 'nav-row', 'aria-selected': String(id === current), onclick: () => show(id) }, icon(PAGES[id][1]), PAGES[id][0])))));
  if (!groups.length) $('settings-tabs').append(el('p', { class: 'setting-desc' }, L('Không tìm thấy.', 'Nothing found.')));
}

function show(id) {
  current = id;
  drawTabs();
  const [title, , fill, desc] = PAGES[id];
  // A fresh body per tab: a slow reply for the tab left behind draws into a detached node.
  const body = el('div', { class: 'settings-page' }, desc ? el('header', {}, el('h2', {}, title), el('p', {}, desc)) : null);
  $('settings-body').replaceChildren(body);
  $('settings-body').scrollTop = 0;
  fill(body);
}

export function initSettings(deps) {
  app = deps;
  $('settings-search').oninput = drawTabs;
  $('settings-search').onkeydown = (e) => e.key === 'Enter' && $('settings-tabs').querySelector('button')?.click();
}

export function openSettings(tab = 'preferences') {
  $('settings-search').value = '';
  show(tab);
  app.openPage();
  $('settings-tabs').querySelector('[aria-selected="true"]').focus({ preventScroll: true });
}
