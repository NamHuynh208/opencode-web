// This browser's preferences (localStorage): language, alerts and shortcuts. Defaults follow opencode's settings/model.tsx.

// ---- Language ----
export const LANG = localStorage.getItem('lang') === 'en' ? 'en' : 'vi';
// Both texts sit where they are used; switching language reloads the page.
export const L = (vi, en) => (LANG === 'en' ? en : vi);

// index.html is written in Vietnamese; its few fixed texts get their English here.
const PAGE_EN = {
  'Phiên đang mở': 'Open sessions', 'Tìm kiếm': 'Search', 'Cài đặt': 'Settings', 'Phiên mới': 'New session', 'Các phiên': 'Sessions',
  'Trang chủ': 'Home', 'Tìm kiếm phiên': 'Search sessions', 'Dự án': 'Projects',
  'Bấm đúp để đổi tên': 'Double-click to rename', 'Tên phiên': 'Session title', 'Tuỳ chọn phiên': 'Session options', 'Tiện ích mở rộng': 'Extensions', 'Thêm': 'Add',
  'Yêu cầu': 'Request', 'Dừng': 'Stop', 'Gửi': 'Send', 'Gửi (Enter)': 'Send (Enter)', 'Chọn mô hình': 'Choose a model',
  'Đóng': 'Close', 'Tìm kiếm mô hình': 'Search models', 'Chia sẻ phiên': 'Share session',
};
export function translatePage() {
  if (LANG !== 'en') return;
  document.documentElement.lang = 'en';
  for (const node of document.body.querySelectorAll('*')) {
    for (const name of ['title', 'aria-label', 'placeholder']) if (PAGE_EN[node.getAttribute(name)]) node.setAttribute(name, PAGE_EN[node.getAttribute(name)]);
    for (const child of node.childNodes) if (child.nodeType === 3 && PAGE_EN[child.data.trim()]) child.data = PAGE_EN[child.data.trim()];
  }
}

// ---- Stored settings ----
const DEFAULTS = {
  ask: localStorage.getItem('ask-before-edit') === 'true', // the key used before settings were one object
  layout: 'top', // open sessions as tabs on top, or 'side'
  turnDiffs: false, // list changed files at the end of each response
  notifications: { agent: false, permissions: true, questions: true, errors: false },
  sounds: { agent: 'staplebops-01', permissions: 'staplebops-02', questions: 'staplebops-05', errors: 'nope-03' },
  keybinds: {},
  autoCompact: 400_000, // tokens of context that start a compaction; 0: only when the model's window is nearly full
};
const stored = JSON.parse(localStorage.getItem('settings') || '{}');
export const settings = {
  ...DEFAULTS,
  ...stored,
  notifications: { ...DEFAULTS.notifications, ...stored.notifications },
  sounds: { ...DEFAULTS.sounds, ...stored.sounds },
};
// "400000", "400k", "1.5m", "off": tokens, or 0 for off. Null when it is none of these.
export function parseTokens(text) {
  const t = String(text).trim().toLowerCase().replace(/[\s,_]/g, '');
  if (['off', 'tat', 'tắt', '0'].includes(t)) return 0;
  const m = t.match(/^(\d+(?:\.\d+)?)(k|m)?$/);
  if (!m) return null;
  const n = Math.round(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1));
  return n >= 10_000 ? n : null;
}
export const saveSettings = () => localStorage.setItem('settings', JSON.stringify(settings));

// ---- Alerts ----
export const ALERTS = {
  agent: [L('Tác nhân', 'Agent'), L('Khi AI làm xong', 'When the agent finishes')],
  permissions: [L('Quyền', 'Permissions'), L('Khi AI cần bạn cho phép', 'When a permission is needed')],
  questions: [L('Câu hỏi', 'Questions'), L('Khi AI hỏi bạn', 'When the agent asks you something')],
  errors: [L('Lỗi', 'Errors'), L('Khi có lỗi', 'When an error occurs')],
};
const TITLES = {
  agent: L('Đã sẵn sàng phản hồi', 'Response ready'),
  permissions: L('Cần có sự cho phép', 'Permission required'),
  questions: L('Câu hỏi cần được trả lời', 'Question needs an answer'),
  errors: L('Lỗi phiên', 'Session error'),
};
const range = (name, n) => Array.from({ length: n }, (_, i) => `${name}-${String(i + 1).padStart(2, '0')}`);
export const SOUNDS = [...range('alert', 10), ...range('bip-bop', 10), ...range('staplebops', 7), ...range('nope', 12), ...range('yup', 6)];

export const playSound = (id) => {
  if (SOUNDS.includes(id)) new Audio(`/oc/audio/${id}.mp3`).play().catch(() => {}); // blocked until the page is used once
};

// A sound, and a system notification when the user is looking at something else.
export function notify(kind, body) {
  playSound(settings.sounds[kind]);
  if (!settings.notifications[kind] || document.hasFocus() || window.Notification?.permission !== 'granted') return;
  const notification = new Notification(TITLES[kind], { body, tag: kind });
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
}

// ---- Shortcuts: "mod+shift+k", with alternatives separated by commas; "mod" is Ctrl, or Cmd on a Mac ----
const MAC = /Mac|iP(hone|ad)/.test(globalThis.navigator?.platform || '');
const MODIFIERS = ['mod', 'ctrl', 'alt', 'shift'];

// The combination an event stands for, or '' while only modifiers are down.
export function comboOf(e, mac = MAC) {
  let key = e.key.toLowerCase();
  if (['control', 'shift', 'alt', 'meta', 'altgraph', 'dead', 'process'].includes(key)) return '';
  // Shift and Alt change the character typed, so letters, digits and punctuation go by the physical key.
  const code = e.code || '';
  const named = { Period: '.', Comma: ',', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Slash: '/', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', Space: 'space' };
  if (e.shiftKey || e.altKey) key = named[code] || code.match(/^(?:Key|Digit)(.)$/)?.[1].toLowerCase() || key;
  if (key === ' ') key = 'space';
  if (key === ',') key = 'comma'; // a comma separates alternatives
  if (key === '+') key = 'plus';
  const down = { mod: mac ? e.metaKey : e.ctrlKey, ctrl: mac && e.ctrlKey, alt: e.altKey, shift: e.shiftKey };
  return [...MODIFIERS.filter((m) => down[m]), key].join('+');
}

// One spelling per combination, whatever order it was written in.
export function normalizeCombo(combo, mac = MAC) {
  const parts = combo.trim().toLowerCase().split('+');
  const key = parts.pop();
  const mods = new Set(parts.map((p) => (p === 'ctrl' && !mac ? 'mod' : p)));
  return [...MODIFIERS.filter((m) => mods.has(m)), key].join('+');
}

export const combosOf = (id, fallback = '') => (settings.keybinds[id] ?? fallback).split(',').filter(Boolean).map((c) => normalizeCombo(c));

export function formatCombo(combo) {
  const names = { mod: MAC ? '⌘' : 'Ctrl', ctrl: 'Ctrl', alt: MAC ? '⌥' : 'Alt', shift: MAC ? '⇧' : 'Shift', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', escape: 'Esc', comma: ',', plus: '+', space: 'Space' };
  return combo.split('+').map((p) => names[p] || (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join(MAC ? '' : '+');
}
