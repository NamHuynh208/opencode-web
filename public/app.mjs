import { makeTools, openFile as fileAt, writeText, readText, readContent, isImagePath, restore, listDir, listAllFiles, patchPaths } from './tools.mjs';
import { $, el, icon } from './dom.mjs';
import { renderMarkdown, iconSvg, hydrateMermaid } from './markdown.mjs';
import { highlightLines } from './highlight.mjs';
import { chooseIconName, ICON_FILES } from './oc/file-icons.mjs';
import { LANG, L, translatePage, settings, saveSettings, parseTokens, notify, comboOf, combosOf, formatCombo } from './settings.mjs';
import { initSettings, openSettings } from './settings-ui.mjs';
import { newUsage, addUsage, formatTokens, formatCost, formatDuration } from './usage.mjs';
import { snapshot, exportData, parseExport, findInSession } from './transfer.mjs';
import { makeSync } from './sync.mjs';
import { RUN_DIR, platform, scripts, terminalLine } from './shell.mjs';
import { account, ownName, loginLink, showLogin, forgetAccount, watchAccount } from './login.mjs';
import { browse, browseLabel, callBrowse, connectBrowse, forgetBrowse, inspectCall } from './browse.mjs';
import { loadProjectConfig, BUILTIN_PRIMARY, BUILTIN_SUBAGENTS, skillOutput, expandRules, evaluate, permissionTargets, permissionKey } from './project.mjs';

const COMPACT_AT = 0.85; // share of the context window that triggers compaction whatever settings.autoCompact says
const MAX_STEPS = 500;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const EDIT_TOOLS = new Set(['patch', 'edit', 'write', 'image']);

// ---- Storage: conversations are kept on the server only (sync.mjs). This browser keeps what cannot go there: each session's
// folder handle and private folder, the file contents that undo puts back, and work under way. ----
const dbReady = new Promise((resolve, reject) => {
  const req = indexedDB.open(ownName('opencode-web'), 1);
  req.onupgradeneeded = () => req.result.createObjectStore('sessions', { keyPath: 'id' });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function withStore(mode, use) {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sessions', mode);
    const req = use(tx.objectStore('sessions'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
  });
}
const localPart = (s) => ({
  id: s.id, folder: s.folder, scratch: s.scratch, stamps: s.stamps, inbox: s.inbox, pending: s.pending, busy: s.busy,
  turns: (s.turns || []).map(({ started, changes }) => ({ started, changes })),
});
// Signing out leaves nothing of the account in this browser but the files of conversations without a folder.
async function forgetLocal() {
  await sync.sync();
  (await dbReady).close();
  await new Promise((done) => Object.assign(indexedDB.deleteDatabase(ownName('opencode-web')), { onsuccess: done, onerror: done, onblocked: done }));
  for (const key of ['tabs', 'deleted-sessions']) localStorage.removeItem(ownName(key));
}
const db = {
  all: () => withStore('readonly', (s) => s.getAll()),
  get: (id) => withStore('readonly', (s) => s.get(id)),
  put: (value) => withStore('readwrite', (s) => s.put(localPart(value))),
  remove: (id) => withStore('readwrite', (s) => s.delete(id)),
};

// ---- State ----
let config = { models: [], info: [], default: '', contextLimit: 200000, commands: [] };
let sessions = [];
let session = null;
let root = null; // folder handle with permission granted, for the open session
let instructions = '';
let customCommands = []; // from .opencode/command(s)/*.md in the folder
let fileList = null; // cached paths for @ and search, per folder
let running = null; // AbortController while the agent works
let openTabs = JSON.parse(localStorage.getItem(ownName('tabs')) || '[]'); // session ids shown as title bar tabs
const closedTabs = []; // ids closed in this page, the last one first to come back
const expanded = new Set(); // which tool groups, tools, diffs and folders are open (view state only)
let pendingTools = []; // tool names the model is still writing, while a reply streams
let thinkingSince = 0; // when the thought the model is writing began, 0 when it is not thinking
let attachments = []; // images waiting in the composer: { name, url }
// Side panel: its tabs, the one shown, whether the file tree is out, the tree's filter, the file under review, and whether all its lines show.
const narrow = () => innerWidth <= 760; // the width style.css switches at: the tree and the file take turns there
const newPanel = () => ({ open: false, tabs: [], active: null, tree: !narrow(), filter: '', diff: null, allLines: false });
let panel = newPanel();
let page = 'session'; // what the main area shows: 'home', 'session' or 'settings'
let pageBehind = 'home'; // where leaving Settings goes
let homeProject = ''; // the project Home is narrowed to
let popup = null; // composer popup: { kind: 'command' | 'file', items, index, start }
const approvals = new Set(); // permission keys answered "Cho phép luôn" in this page
// The opened folder's opencode setup (project.mjs): agents, skills, commands, permission rules, instructions.
const emptyProject = () => ({ primary: BUILTIN_PRIMARY, subagents: BUILTIN_SUBAGENTS, commands: [], skills: [], instructions: [], mcp: {}, permission: undefined, errors: [] });
let project = emptyProject();
const childRuns = new Map(); // child session id -> AbortController, for subagents running in the background
// Set on a shared page (/share/<id>): one session, read-only, with no password and nothing stored.
const SHARE = location.pathname.match(/^\/share\/([\w-]+)$/)?.[1];
let comments = []; // line comments on diffs waiting to go with the next message: { path, side, line, code, text }
let draft = null; // the line comment being written: a comment plus `view`, the diff it was opened in

// What a run works on. Subagents keep the folder they started in when another session is opened meanwhile.
const workspace = () => ({ root, project, instructions });
// opencode names models "provider/model"; the server lists its own provider's models without the prefix.
const resolveModel = (name) => typeof name === 'string' ? [name, name.slice(name.indexOf('/') + 1)].find((id) => config.models.includes(id)) : undefined;
const primaryAgent = (id = session.agent) => project.primary.find((a) => a.id === id) || project.primary[0];
let diffStyle = localStorage.getItem('diff-style') || 'split'; // opencode's Hợp nhất / Tách ra, in the review tab
let justOpened = null; // the collapsible the user just opened, animated once
let renderedCount = 0; // log items already shown, so only new ones animate in

const modelInfo = (id = session.model) => config.info?.find((m) => m.id === id);
const contextLimit = () => modelInfo()?.context || config.contextLimit;

function newSession(from) {
  return {
    id: crypto.randomUUID(),
    title: '',
    created: Date.now(),
    updated: Date.now(),
    model: from?.model || config.default,
    agent: from?.agent || 'build',
    effort: from?.effort,
    usedPlan: false,
    folder: from?.folder || null,
    folderName: from?.folderName || '',
    messages: [], // what the model sees
    log: [], // what the user sees
    todos: [],
    turns: [], // per user request: { changes: { path: contentBefore | null } } for undo
    redo: [], // undone requests that can be brought back
    epoch: 0, // bumped by compaction; older message indexes no longer apply
    usage: null,
  };
}

async function save() {
  session.updated = Date.now();
  // A brand-new empty session is not stored; once stored, every change is (an undo can empty it).
  if (session.log.length || session.persisted) {
    session.persisted = true;
    await sync.put(session);
  }
  renderSessions();
  renderTabs();
}

// For a session that is not necessarily the open one, without touching its place in the list.
async function store(target) {
  if (target.log.length || target.persisted) {
    target.persisted = true;
    await sync.put(target);
  }
}

// ---- Server ----
async function api(path, body, signal) {
  return (await request(path, body, signal)).json();
}

// Returns the response once it is known to be OK, for JSON and streams alike.
async function request(path, body, signal, method) {
  const signedOut = () => Object.assign(new Error(L('Cần đăng nhập lại.', 'Sign in again.')), { unauthorized: true });
  if (!account || $('login')) throw signedOut();
  const res = await fetch(path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + account.token, 'X-Lang': LANG },
    body: body && JSON.stringify(body),
    signal,
  });
  if (res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    forgetAccount();
    showLogin();
    throw signedOut();
  }
  throw Object.assign(new Error(data.error || L('Lỗi server ', 'Server error ') + res.status), { status: res.status });
}

async function loadConfig() {
  config = await api('/api/models');
  config.at = Date.now();
}

// The project's skills, then the user's own and those of plugins that are on; a project skill wins over one of the same name.
const skillsOf = (project) => [...project.skills, ...(config.skills || []).filter((s) => s.enabled && !project.skills.some((p) => p.id === s.id))];

const subagentsOf = (project) => [...project.subagents, ...(config.agents || [])];
// The text of a plugin's skill comes from the server the first time it is used.
async function loadSkill(skill) {
  if (skill.body === undefined) Object.assign(skill, await api(`/api/plugins?skill=${encodeURIComponent(skill.id)}`));
  return skill;
}

const disabledTools = (agent) => Object.entries(agent?.tools || {}).filter(([, on]) => on === false).map(([name]) => name);

// `agent` is a project agent spec for subagents; the session's primary agent otherwise.
function chatBody(extra, target = session, agent = primaryAgent(target.agent), { project, instructions } = workspace()) {
  return {
    messages: target.messages,
    model: target.model,
    agent: target.agent === 'plan' ? 'plan' : 'build',
    effort: target.effort,
    leftPlan: target.usedPlan && target.agent !== 'plan',
    folder: target.folderName,
    noFolder: !target.folder,
    os: platform(),
    instructions,
    agentPrompt: agent?.builtin ? '' : agent?.prompt || '',
    disabledTools: disabledTools(agent),
    skills: skillsOf(project).filter((s) => !s.manual).map(({ id, name, description }) => ({ id, name, description })),
    browserTools: browse.tools,
    browserSetup: !/Windows/.test(navigator.userAgent) ? 'unsupported' : browse.paired() ? 'bridge' : 'install',
    subagents: subagentsOf(project).filter((a) => !a.builtin).map(({ id, description }) => ({ id, description })),
    ...extra,
  };
}

// A model call's tokens: the target's context size, and the sum of each request (turn) the call belongs to.
// `answering`: the model that answered, when the server had to use another than the session's.
function recordUsage(target, usage, answering, ...turns) {
  if (!usage) return;
  target.usage = usage;
  for (const turn of turns) if (turn) addUsage((turn.usage ??= newUsage()), usage, modelInfo(answering || target.model)?.cost);
}

// Says once per request that the chosen model's allowance is used up and another one answers.
function noteFallback(target, answering) {
  const turn = target.turns.at(-1);
  if (!answering || !turn || turn.fallback === answering) return;
  turn.fallback = answering;
  const [from, to] = [target.model, answering].map((id) => modelInfo(id)?.name || id);
  target.log.push({ type: 'notice', text: L(`${from} đã hết lượt, chuyển sang ${to} (max)`, `${from} has used up its allowance, switched to ${to} (max)`) });
  renderFor(target);
}

async function callModel(compact) {
  const data = await api('/api/chat', chatBody({ compact }), running.signal);
  noteFallback(session, data.answering);
  recordUsage(session, data.usage, data.answering, session.turns.at(-1));
  renderContext();
  return data.message;
}

// Streams one model reply (OpenAI chat-completions SSE): text goes to onText as it grows,
// tool calls are assembled from their fragments and reported by name through onTools.
async function streamModel({ onText, onTools, onThinking }) {
  const res = await request('/api/chat', chatBody({ stream: true }), running.signal);
  const message = { role: 'assistant', content: '', tool_calls: [] };
  let usage; // some providers repeat a growing total, so only the last one counts
  let answering;
  let firstAt = 0; // when the model began to write, for its tokens per second
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      const chunk = JSON.parse(data);
      if (chunk.error) throw new Error(chunk.error.message || L('Lỗi từ model', 'Error from the model'));
      if (chunk.answering) noteFallback(session, (answering = chunk.answering));
      if (chunk.usage) {
        usage = session.usage = chunk.usage;
        renderContext();
      }
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      firstAt ||= Date.now();
      onThinking(Boolean(delta.reasoning_content || delta.reasoning), Boolean(delta.content || delta.tool_calls));
      if (delta.content) {
        message.content += delta.content;
        onText(message.content);
      }
      for (const part of delta.tool_calls || []) {
        const call = (message.tool_calls[part.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.function.name += part.function.name;
        if (part.function?.arguments) call.function.arguments += part.function.arguments;
      }
      if (delta.tool_calls) onTools(message.tool_calls.map((c) => c.function.name));
    }
  }
  const turn = session.turns.at(-1);
  if (turn && firstAt && usage) {
    turn.writing = (turn.writing || 0) + Date.now() - firstAt;
    turn.written = (turn.written || 0) + (usage.completion_tokens || 0);
  }
  recordUsage(session, usage, answering, turn);
  return { content: message.content || null, tool_calls: message.tool_calls.filter(Boolean) };
}

// ---- Sessions on the server ----
let syncFailed = false;
const sync = makeSync({
  deletedKey: ownName('deleted-sessions'),
  call: async (method, query, body) => (await request(`/api/sessions${query}`, body, undefined, method)).json(),
  db,
  page: {
    list: () => sessions,
    idle: (s) => !(running && s === session) && !childRuns.has(s.id) && !s.busy,
    add(s) {
      sessions.unshift(s);
      renderSessions();
    },
    drop: (s) => dropSessions([s]),
    changed(s) {
      if (s === session) {
        renderedCount = s.log.length;
        renderAll();
      } else {
        renderSessions();
        renderTabs();
      }
    },
    copyTitle: (title) => L(`${title || 'Phiên'} (bản từ máy khác)`, `${title || 'Session'} (from another device)`),
    failed(e) {
      if (e && !syncFailed) toast(L(`Chưa lưu được chat lên server, sẽ tự thử lại: ${e.message}`, `The chat is not saved to the server yet, trying again: ${e.message}`));
      syncFailed = Boolean(e);
    },
  },
});

// ---- Folder ----
const NO_PICKER = L('Trình duyệt này không mở được thư mục trên máy. Hãy dùng Chrome hoặc Edge trên máy tính.', 'This browser cannot open folders. Use Chrome or Edge on a computer.');
const NO_FOLDER = L('Không có thư mục', 'No folder');

async function hasPermission(handle, ask) {
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  return ask && (await handle.requestPermission(opts)) === 'granted';
}

// The folder's opencode setup: instruction files, opencode.json, agents, skills and commands (project.mjs).
async function loadProject() {
  fileList = null;
  try {
    project = await loadProjectConfig(root);
  } catch (e) {
    project = { ...emptyProject(), errors: [e.message] };
  }
  instructions = project.instructions.map((i) => (project.instructions.length > 1 ? `## ${i.path}\n${i.text}` : i.text)).join('\n\n');
  customCommands = project.commands;
  if (!project.primary.some((a) => a.id === session.agent)) session.agent = project.primary[0].id;
  // opencode.json "model" (or the agent's own) is the default for a fresh session.
  if (!session.log.length) session.model = resolveModel(primaryAgent().model) || resolveModel(project.model) || session.model;
}

async function getFileList() {
  if (!root) return [];
  fileList ??= await listAllFiles(root);
  return fileList;
}

// A session without a folder works in one of its own, in the browser's private storage: `scratch` names it.
// Forks and subagents share it, as they would share a folder.
async function scratchFolder(id) {
  const all = await (await navigator.storage.getDirectory()).getDirectoryHandle('no-folder', { create: true });
  return id ? all.getDirectoryHandle(id, { create: true }) : all;
}

async function pickFolder() {
  if (!window.showDirectoryPicker) return toast(NO_PICKER);
  const handle = await showDirectoryPicker({ mode: 'readwrite' });
  // A session belongs to one folder: a different folder mid-conversation starts a new session.
  if (session.log.length && (session.folder ? !(await session.folder.isSameEntry(handle)) : !session.folderName)) {
    session = newSession(session);
    sessions.unshift(session);
  }
  session.folder = handle;
  session.folderName = handle.name || L('thư mục', 'folder');
  root = handle;
  await loadProject();
  showTab(session);
  await save();
  renderAll();
}

// Needs a user gesture when the browser must ask again (after a reload).
async function ensureFolder() {
  if (root) return true;
  if (session.folder && (await hasPermission(session.folder, true))) {
    root = session.folder;
    await loadProject();
    renderHeader();
    return true;
  }
  // A session from another device: its folder has to be chosen on this one, where the browser can.
  if (!session.folder && session.folderName && window.showDirectoryPicker) {
    toast(L(`Phiên này dùng thư mục "${session.folderName}". Hãy chọn thư mục đó trên máy này.`, `This session uses the folder "${session.folderName}". Choose it on this computer.`));
    await pickFolder().catch((e) => e.name !== 'AbortError' && showError(e.message));
    return Boolean(session.folder);
  }
  if (!session.folder) {
    try {
      session.scratch ??= session.id;
      root = await scratchFolder(session.scratch);
      await loadProject();
      return true;
    } catch (e) {
      showError(L('Trình duyệt không cho lưu tệp tạm: ', 'The browser does not allow temporary files: ') + e.message);
      return false;
    }
  }
  showError(L('Trình duyệt chưa cho phép truy cập thư mục. Bấm Gửi lần nữa và chọn "Cho phép".', 'The browser has not allowed access to the folder. Press Send again and choose "Allow".'));
  return false;
}

// ---- Agent loop ----
// Tokens of context that start a compaction: the user's choice (/autocompact), but never past 85% of the model's window.
const compactAt = () => Math.min(settings.autoCompact || Infinity, contextLimit() * COMPACT_AT);

function overLimit() {
  const used = session.usage?.total_tokens ?? session.usage?.prompt_tokens ?? 0;
  return used > compactAt();
}

// After a stop or an error, answer every tool call left open so the next request stays valid.
function repairHistory({ messages } = session) {
  const index = messages.findLastIndex((m) => m.role === 'assistant');
  const assistant = messages[index];
  if (!assistant?.tool_calls) return;
  const answered = new Set(messages.slice(index + 1).map((m) => m.tool_call_id));
  for (const call of assistant.tool_calls) {
    if (!answered.has(call.id)) messages.push({ role: 'tool', tool_call_id: call.id, content: 'Error: interrupted by the user' });
  }
}

// Titles from opencode's Vietnamese locale (packages/ui/src/i18n/vi.ts).
function toolLabel(name, args) {
  const where = args.path ? L(` trong ${args.path}`, ` in ${args.path}`) : '';
  const labels = {
    read: [L('Đọc', 'Read'), dirAndName(args.path || '.')[1] || args.path],
    patch: [L('Bản vá', 'Patch'), ''],
    edit: [L('Sửa', 'Edit'), args.path],
    write: [L('Ghi', 'Write'), args.path],
    image: [args.images?.length ? L('Sửa ảnh', 'Edit image') : L('Tạo ảnh', 'Create image'), args.path],
    glob: ['Glob', `${args.pattern}${where}`],
    grep: ['Grep', `${args.pattern}${where}`],
    todowrite: [L('Việc cần làm', 'To-dos'), L(`${args.todos?.length ?? 0} việc`, `${args.todos?.length ?? 0} items`)],
    bash: ['Shell', args.description || args.command || ''],
    question: [L('Câu hỏi', 'Questions'), L(`${args.questions?.length ?? 0} câu`, `${args.questions?.length ?? 0} asked`)],
    webfetch: ['Webfetch', args.url || ''],
    websearch: [L('Tìm kiếm trên web', 'Web search'), args.query || ''],
    skill: ['Skill', args.id || ''],
    design_search: [L('Tra cứu thiết kế', 'Design search'), args.query || ''],
    subagent: [L(`Tác nhân ${args.agent === 'explore' ? 'Explore' : args.agent === 'general' ? 'General' : args.agent || ''}`, `Agent ${args.agent === 'explore' ? 'Explore' : args.agent === 'general' ? 'General' : args.agent || ''}`).trim(), args.description || ''],
  };
  // Any other tool comes from an MCP server: opencode's GenericTool label.
  const subtitle = ['description', 'query', 'url', 'path', 'pattern', 'name'].map((key) => args[key]).find((v) => typeof v === 'string' && v);
  return labels[name] || browseLabel(name, args) || [L(`Đã gọi \`${name}\``, `Called \`${name}\``), subtitle || ''];
}

const LOCAL_TOOLS = new Set(['read', 'patch', 'edit', 'write', 'image', 'glob', 'grep', 'todowrite']);

class Rejected extends Error {}

// One prompt at a time above the composer: subagents running side by side wait their turn to ask.
// `build(resolve, reject)` returns the prompt's element; stopping the run that asked withdraws it.
let prompts = Promise.resolve();
function dockPrompt(signal, alert, build) {
  const shown = prompts.then(() => new Promise((resolve, reject) => {
    const box = $('permission');
    const settle = (done) => (value) => {
      signal.removeEventListener('abort', stop);
      const answered = box.contains(document.activeElement);
      box.hidden = true;
      box.textContent = '';
      $('composer').hidden = false;
      $('working')?.replaceWith(workingLane());
      if (answered) $('input').focus();
      done(value);
    };
    const stop = () => settle(reject)(new DOMException('Stopped', 'AbortError'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop);
    box.replaceChildren(build(settle(resolve), settle(reject)));
    box.hidden = false;
    $('working')?.replaceWith(workingLane());
    // As in opencode, the prompt stands where the composer was; what was typed there stays.
    const typing = document.activeElement === $('input');
    $('composer').hidden = true;
    if (typing || document.activeElement === document.body) box.querySelector('[data-slot="question-option"]')?.focus();
    notify(alert, session.title);
  }));
  prompts = shown.catch(() => {});
  return shown;
}

// The permission prompt (opencode's dock prompt), for any tool a rule says to ask about.
function askPermission(name, args, targets, target, { always = true, why } = {}) {
  const key = permissionKey(name);
  // opencode's words for each kind of tool (settings.permissions.tool.*).
  const description = {
    edit: L('Sửa đổi tệp, bao gồm chỉnh sửa, ghi và vá lỗi', 'Modify files, including edits, writes, and patches'),
    read: L('Đọc một tệp (khớp với đường dẫn tệp)', 'Reading a file (matches the file path)'),
    webfetch: L('Tìm nạp nội dung từ URL', 'Fetch content from a URL'),
    websearch: L('Tìm kiếm trên web', 'Search the web'),
    subagent: L('Khởi chạy tác nhân phụ', 'Launch sub-agents'),
    skill: L('Tải một kỹ năng theo tên', 'Load a skill by name'),
  }[key] || why || toolLabel(name, args)[0];
  // A connector's tool has no path or URL to show: show what would be sent.
  const shown = targets.join() === '*' && Object.keys(args).length ? [JSON.stringify(args, null, 2).slice(0, 4000)] : targets;
  const row = (...content) => el('div', { 'data-slot': 'permission-row' }, el('span', { 'data-slot': 'permission-spacer' }), ...content);
  return dockPrompt(target.signal, 'permissions', (done) => {
    const button = (label, answer, variant) => el('button', { type: 'button', class: `button ${variant}`, onclick: () => done(answer) }, label);
    return el('div', { 'data-component': 'dock-prompt', 'data-kind': 'permission', role: 'group', 'aria-label': L('Cần có sự cho phép', 'Permission required') },
      el('div', { 'data-slot': 'permission-body' },
        el('div', { 'data-slot': 'permission-header' }, el('div', { 'data-slot': 'permission-row', 'data-variant': 'header' },
          el('span', { 'data-slot': 'permission-icon', html: iconSvg('warning') }), el('div', { 'data-slot': 'permission-header-title' }, L('Cần có sự cho phép', 'Permission required')))),
        el('div', { 'data-slot': 'permission-content' },
          row(el('div', { 'data-slot': 'permission-hint' }, description)),
          target.kind === 'main' ? null : row(el('div', { 'data-slot': 'permission-hint' }, L(`Tác nhân ${target.agent.name}: ${target.session.title}`, `Agent ${target.agent.name}: ${target.session.title}`))),
          el('div', { 'data-slot': 'permission-row', 'data-variant': 'patterns' }, el('span', { 'data-slot': 'permission-spacer' }),
            el('div', { 'data-slot': 'permission-patterns' }, ...shown.map((p) => el('code', {}, p)))))),
      el('div', { 'data-slot': 'permission-footer' }, el('div'),
        el('div', { 'data-slot': 'permission-footer-actions' },
          button(L('Từ chối', 'Deny'), 'deny', 'ghost'), always ? button(L('Cho phép luôn', 'Allow always'), 'always', '') : null, button(L('Cho phép một lần', 'Allow once'), 'once', 'primary'))));
  });
}

// What the image tool needs from the page: the pictures the user attached, and the server's image model.
const imageSource = (target, signal) => ({
  attached: (n) => target.log.findLast((i) => i.type === 'user' && i.images?.length)?.images[n - 1]?.url,
  async generate(body) {
    const data = await api('/api/image', body, signal);
    if (data.error) throw new Error(data.error);
    return data.image;
  },
});

// Runs one tool call and logs it in target.log; returns { content, rejected } for the caller to answer the model.
async function runTool(tools, call, target) {
  const item = { type: 'tool', name: call.function.name, label: [call.function.name, ''], status: 'running', at: Date.now() };
  const { root, project } = target.workspace;
  target.log.push(item);
  try {
    const args = JSON.parse(call.function.arguments || '{}');
    item.label = toolLabel(item.name, args);
    renderFor(target.session);
    if (EDIT_TOOLS.has(item.name) && target.kind === 'main' && target.session.agent === 'plan') {
      throw new Error(`Cannot use ${item.name} to modify files in Plan mode. The user must switch to the Build agent first.`);
    }
    // Rules, in the order opencode layers them: defaults, opencode.json, the agent's own, then this app's setting.
    const targets = permissionTargets(item.name, args, patchPaths);
    let action = evaluate([expandRules(project.permission), expandRules(target.agent?.permission)], item.name, targets);
    // Without a folder there is nothing of the user's to change.
    if (action === 'allow' && settings.ask && target.session.folder && permissionKey(item.name) === 'edit') action = 'ask';
    // The user's choice for a connector's tool (Settings, Plugins) only ever makes it stricter.
    const rule = config.toolRules?.[item.name];
    if (rule === 'deny' || (rule === 'ask' && action === 'allow')) action = rule;
    if (action === 'ask' && approvals.has(permissionKey(item.name))) action = 'allow';
    if (action === 'deny') {
      throw new Error(`The user has specified a rule which prevents you from using this specific tool call (${permissionKey(item.name)}: ${targets.join(', ')}).`);
    }
    if (action === 'ask') {
      const answer = await askPermission(item.name, args, targets, target);
      if (answer === 'always') approvals.add(permissionKey(item.name));
      if (answer === 'deny') throw new Rejected('The user rejected permission to use this tool.');
    }
    let result;
    const browsing = item.name.startsWith('browse_');
    if (browsing) {
      const { site, grave, reading } = await inspectCall(item.name, args, target.signal);
      if (!reading && target.kind === 'main' && target.session.agent === 'plan') throw new Error(`Cannot use ${item.name} in Plan mode: only reading pages is allowed. The user must switch to the Build agent first.`);
      const ask = async (shown, options) => {
        const answer = await askPermission(item.name, args, shown, target, options);
        if (answer === 'deny') throw new Rejected('The user rejected permission to use this tool.');
        return answer;
      };
      if (site && !approvals.has(`site:${site}`)) {
        // Allowed once means for this call only; "always" lasts until the page is closed.
        if (await ask([site], { why: L('Cho AI dùng trang này trong Chrome của bạn, với tài khoản bạn đang đăng nhập', 'Let the agent use this site in your Chrome, signed in as you') }) === 'always') approvals.add(`site:${site}`);
      }
      if (grave) await ask([site, grave.slice(0, 4000)].filter(Boolean), { always: false, why: L('Việc này có thể gửi đi, mua, đăng, xóa hoặc chạy mã', 'This may send, buy, publish, delete or run code') });
      result = await callBrowse(item.name, args, target.signal);
    } else if (item.name === 'subagent') {
      if (target.kind !== 'main') throw new Error('Subagents cannot start subagents.');
      result = await startSubagent(args, item, target);
    } else if (item.name === 'skill') {
      const all = skillsOf(project);
      const skill = all.find((s) => s.id === args.id || s.name === args.id);
      const [id, ...path] = String(args.id).split('/');
      const owner = !skill && all.find((s) => s.id === id);
      const file = owner && (await loadSkill(owner)).files?.[path.join('/')];
      if (!skill && typeof file !== 'string') throw new Error(`Unable to load skill ${args.id}`);
      result = { output: skill ? await skillOutput(root, await loadSkill(skill)) : file };
    } else if (item.name === 'bash') {
      if (target.kind !== 'main') throw new Error('Subagents cannot run commands: report the command that should run instead.');
      if (target.session.agent === 'plan') throw new Error('Cannot run commands in Plan mode. The user must switch to the Build agent first.');
      if (!target.session.folder) throw new Error('No folder is open, so there is nowhere to run it. Tell the user the command to run in their own terminal instead.');
      result = await runCommand(args, target);
    } else if (item.name === 'question') {
      if (target.kind !== 'main') throw new Error('Subagents cannot ask the user questions.');
      result = await askQuestions(args.questions || [], item, target.signal);
    } else if (LOCAL_TOOLS.has(item.name)) {
      if (target.kind === 'explore' && !['read', 'glob', 'grep'].includes(item.name)) throw new Error(`The explore agent cannot use ${item.name}.`);
      result = await tools[item.name](args);
    } else {
      const data = await api('/api/tool', { name: item.name, args }, target.signal);
      if (data.error) throw new Error(data.error);
      result = { output: data.output };
    }
    item.status = 'done';
    item.output = result.output;
    item.diffs = result.diffs;
    if (item.name === 'patch' && result.diffs) item.label = [L('Bản vá', 'Patch'), result.diffs.map((d) => d.path).join(', ')];
    if (item.name === 'image') item.label = [item.label[0], result.path];
    if (result.diffs || item.name === 'image') fileList = null;
    if (result.attachments) item.images = result.attachments;
    return { content: result.output, attachments: result.attachments };
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    item.status = 'failed';
    item.output = 'Error: ' + e.message;
    return { content: item.output, rejected: e instanceof Rejected };
  }
}

// Runs a response's tool calls: subagents next to each other run in parallel, everything else in order.
async function runToolCalls(tools, calls, target) {
  const results = [];
  for (let i = 0; i < calls.length;) {
    if (target.signal.aborted) throw new DOMException('Stopped', 'AbortError');
    let j = i + 1;
    if (calls[i].function.name === 'subagent') while (j < calls.length && calls[j].function.name === 'subagent') j++;
    results.push(...(await Promise.all(calls.slice(i, j).map((call) => runTool(tools, call, target)))));
    i = j;
    renderFor(target.session);
    if (panel.active === 'review' && target.session === session) renderPanel();
  }
  calls.forEach((call, k) => target.messages.push({ role: 'tool', tool_call_id: call.id, content: results[k].content }));
  // Tool results are text only in chat completions, so images a tool read follow as a user message.
  const images = results.flatMap((r) => r.attachments || []);
  if (images.length) {
    target.messages.push({
      role: 'user',
      content: [
        { type: 'text', text: `Attached by the tools above: ${images.map((i) => i.name).join(', ')}` },
        ...images.map((image) => ({ type: 'image_url', image_url: { url: image.url } })),
      ],
    });
  }
  if (results.some((r) => r.rejected)) throw new Rejected('The user rejected permission to use this tool.');
}

// The bash tool: the user starts the script it writes, and this waits for the file that says it ended.
async function runCommand({ command, description }, target) {
  if (typeof command !== 'string' || !command.trim()) throw new Error('command must be a non-empty string');
  const os = platform();
  const id = `${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 6)}`;
  const folder = root;
  await writeText(folder, `${RUN_DIR}/.gitignore`, '*\n');
  const files = scripts(id, command, os);
  for (const [name, text] of Object.entries(files)) await writeText(folder, `${RUN_DIR}/${name}`, text);
  const read = (end) => readText(folder, `${RUN_DIR}/${id}.${end}`).catch(() => null);
  const line = terminalLine(id, os);
  const outcome = await dockPrompt(target.signal, 'permissions', (resolve) => {
    let over = false;
    const done = (value) => {
      if (over) return;
      over = true;
      clearInterval(timer);
      resolve(value);
    };
    const timer = setInterval(async () => {
      const code = await read('done');
      if (code !== null) done({ code: code.trim() });
    }, 1000);
    target.signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    const row = (...content) => el('div', { 'data-slot': 'permission-row' }, el('span', { 'data-slot': 'permission-spacer' }), ...content);
    const copy = el('button', { type: 'button', class: 'button ghost', onclick: async () => {
      await navigator.clipboard.writeText(line);
      copy.textContent = L('Đã sao chép', 'Copied');
    } }, L('Sao chép', 'Copy'));
    const how = os === 'windows'
      ? L(`Mở thư mục dự án, bấm đúp tệp .opencode\\run\\${id}.cmd. Hoặc chạy dòng dưới trong terminal mở tại thư mục dự án.`, `Open the project folder and double-click .opencode\\run\\${id}.cmd, or run the line below in a terminal opened in the project folder.`)
      : L('Chạy dòng dưới trong terminal mở tại thư mục dự án.', 'Run the line below in a terminal opened in the project folder.');
    return el('div', { 'data-component': 'dock-prompt', 'data-kind': 'permission', role: 'group', 'aria-label': L('Chạy lệnh', 'Run a command') },
      el('div', { 'data-slot': 'permission-body' },
        el('div', { 'data-slot': 'permission-header' }, el('div', { 'data-slot': 'permission-row', 'data-variant': 'header' },
          el('span', { 'data-slot': 'permission-icon', html: iconSvg('terminal') }), el('div', { 'data-slot': 'permission-header-title' }, L('AI muốn chạy lệnh trên máy bạn', 'The agent wants to run a command on your computer')))),
        el('div', { 'data-slot': 'permission-content' },
          row(el('div', { 'data-slot': 'permission-hint' }, String(description || ''))),
          el('div', { 'data-slot': 'permission-row', 'data-variant': 'patterns' }, el('span', { 'data-slot': 'permission-spacer' }),
            el('div', { 'data-slot': 'permission-patterns' }, el('code', {}, command))),
          row(el('div', { 'data-slot': 'permission-hint' }, how)),
          row(el('div', { class: 'run-line' }, el('code', {}, line), copy)),
          row(el('div', { 'data-slot': 'permission-hint' }, L('Chỉ chạy khi bạn hiểu lệnh này làm gì. Kết quả tự gửi lại cho AI khi lệnh chạy xong.', 'Run it only if you understand what it does. The output goes back to the agent when it ends.'))))),
      el('div', { 'data-slot': 'permission-footer' }, el('div'),
        el('div', { 'data-slot': 'permission-footer-actions' },
          el('button', { type: 'button', class: 'button ghost', onclick: () => done('declined') }, L('Không chạy', 'Don\'t run')),
          el('button', { type: 'button', class: 'button', onclick: () => done('stopped') }, L('Không chờ nữa', 'Stop waiting')))));
  });
  if (outcome === 'declined') throw new Rejected('The user chose not to run this command.');
  const log = ((await read('log')) || '').replace(/^\uFEFF/, '').trim();
  const tail = log.length > 30000 ? `...(${log.length - 30000} characters cut)\n${log.slice(-30000)}` : log;
  return { output: outcome === 'stopped' ? `The user stopped waiting before the command ended. Output so far:\n${tail || '(none)'}` : `Exit code: ${outcome.code}\n${tail || '(no output)'}` };
}

// opencode's question tool: one question at a time, its options plus "Type your own answer"; the answers go back as text.
async function askQuestions(questions, item, signal) {
  if (!Array.isArray(questions) || !questions.length) throw new Error('questions must be a non-empty array');
  return dockPrompt(signal, 'questions', (resolve, reject) => {
    const form = el('form', { 'data-component': 'dock-prompt', 'data-kind': 'question', 'aria-label': L('Câu hỏi', 'Questions') });
    const picks = questions.map(() => ({ options: new Set(), own: false, text: '' }));
    const answerOf = (pick) => [...pick.options, ...(pick.own && pick.text.trim() ? [pick.text.trim()] : [])];
    let at = 0;
    let folded = false;
    const submit = () => {
      const answers = picks.map(answerOf);
      item.answers = questions.map((q, i) => ({ question: q.question, answer: answers[i] }));
      const formatted = questions.map((q, i) => `"${q.question}"="${answers[i].length ? answers[i].join(', ') : 'Unanswered'}"`).join(', ');
      resolve({ output: `User has answered your questions: ${formatted}. You can now continue with the user's answers in mind.` });
    };
    const go = (next) => {
      at = next;
      draw();
      form.querySelector('[data-slot="question-option"]')?.focus();
    };
    const pickOption = (index) => {
      const { options = [], multiple } = questions[at];
      const pick = picks[at];
      const label = index < options.length ? String(options[index].label) : null;
      if (label === null) pick.own = multiple ? !pick.own : true;
      else if (multiple && pick.options.has(label)) pick.options.delete(label);
      else {
        if (!multiple) pick.options.clear();
        pick.options.add(label);
      }
      if (!multiple && label === null) pick.options.clear();
      if (!multiple && label !== null) pick.own = false;
      draw();
      (label === null && pick.own ? form.querySelector('textarea') : form.querySelectorAll('[data-slot="question-option"]')[index])?.focus();
    };
    const draw = () => {
      const { question, options = [], multiple } = questions[at];
      const pick = picks[at];
      const last = at === questions.length - 1;
      const role = multiple ? 'checkbox' : 'radio';
      const box = (picked) => el('span', { 'data-slot': 'question-option-box', 'data-type': role, 'data-picked': String(picked) }, multiple ? icon('check') : el('span', { 'data-slot': 'question-option-radio-dot' }));
      const badge = (n) => (n > 9 ? null : el('span', { 'data-slot': 'question-option-shortcut', 'data-component': 'keybind-v2', 'data-variant': 'neutral' }, el('span', { 'data-slot': 'keybind-v2-key' }, el('span', { 'data-slot': 'keybind-v2-label' }, String(n)))));
      const own = el('textarea', { rows: 1, 'data-slot': 'question-custom-input', placeholder: L('Nhập câu trả lời của riêng bạn…', 'Type your own answer…'), 'aria-label': L('Câu trả lời của bạn', 'Your answer') });
      own.value = pick.text;
      own.onfocus = () => !pick.own && pickOption(options.length);
      own.oninput = () => (pick.text = own.value);
      const fold = L(folded ? 'Mở rộng câu hỏi' : 'Giảm thiểu câu hỏi', folded ? 'Expand question' : 'Minimize question');
      form.replaceChildren(
        el('div', { 'data-slot': 'question-body' },
          el('div', { 'data-slot': 'question-header' },
            el('div', { 'data-slot': 'question-header-top' },
              el('div', { 'data-slot': 'question-header-title' }, L(`${at + 1} trong số ${questions.length} câu hỏi`, `${at + 1} of ${questions.length} questions`)),
              el('div', { 'data-slot': 'question-header-actions' },
                questions.length > 1 ? el('div', { 'data-slot': 'question-progress' }, ...questions.map((q, i) => el('button', { type: 'button', 'data-slot': 'question-progress-segment', 'data-active': String(i === at), 'data-answered': String(answerOf(picks[i]).length > 0), 'aria-label': L(`Câu hỏi ${i + 1}`, `Question ${i + 1}`), onclick: () => go(i) }, el('span', { 'data-slot': 'question-progress-bar' })))) : null,
                el('button', { type: 'button', class: 'icon-button small', 'aria-label': fold, title: fold, 'aria-expanded': String(!folded), html: iconSvg(folded ? 'chevron-right' : 'chevron-down'), onclick: () => {
                  folded = !folded;
                  draw();
                } }))),
            el('div', { 'data-slot': 'question-details' }, el('div', { 'data-slot': 'question-text' }, String(question || '')),
              folded ? null : el('div', { 'data-slot': 'question-hint' }, multiple ? L('Chọn tất cả các câu trả lời phù hợp', 'Select all answers that apply') : L('Chọn một câu trả lời', 'Select one answer')))),
          folded ? null : el('div', { 'data-slot': 'question-content' }, el('div', { 'data-slot': 'question-options', role: multiple ? 'group' : 'radiogroup', 'aria-label': String(question || '') },
            ...options.map((option, i) => {
              const picked = pick.options.has(String(option.label));
              return el('button', { type: 'button', 'data-slot': 'question-option', 'data-picked': String(picked), role, 'aria-checked': String(picked), onclick: () => pickOption(i) },
                el('span', { 'data-slot': 'question-option-check' }, box(picked)),
                el('span', { 'data-slot': 'question-option-main' }, el('span', { 'data-slot': 'option-label' }, String(option.label)), option.description ? el('span', { 'data-slot': 'option-description' }, String(option.description)) : null),
                badge(i + 1));
            }),
            el('div', { 'data-slot': 'question-option', 'data-custom': 'true', 'data-picked': String(pick.own), 'data-editing': String(pick.own) },
              el('button', { type: 'button', 'data-slot': 'question-custom-toggle', role, 'aria-checked': String(pick.own), 'aria-label': L('Câu trả lời của bạn', 'Your answer'), onclick: () => pickOption(options.length) }, box(pick.own)),
              own, badge(options.length + 1))))),
        el('div', { 'data-slot': 'question-footer' },
          el('button', { type: 'button', class: 'button ghost', onclick: () => reject(new Error('The user dismissed this question')) }, L('Bỏ qua', 'Dismiss')),
          el('div', { 'data-slot': 'question-footer-actions' },
            at ? el('button', { type: 'button', class: 'button', onclick: () => go(at - 1) }, L('Quay lại', 'Back')) : null,
            el('button', { type: 'submit', class: `button ${last ? 'primary' : ''}` }, last ? L('Gửi', 'Submit') : L('Tiếp theo', 'Next')))));
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      if (at === questions.length - 1) submit();
      else go(at + 1);
    };
    form.onkeydown = (e) => {
      const typing = e.target.matches('textarea');
      if (typing && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
      const count = (questions[at].options || []).length + 1;
      if (!typing && !folded && !e.ctrlKey && !e.altKey && !e.metaKey && e.key >= '1' && e.key <= String(Math.min(9, count))) {
        e.preventDefault();
        pickOption(Number(e.key) - 1);
      }
      const rows = [...form.querySelectorAll('button[data-slot="question-option"]')];
      const from = rows.indexOf(document.activeElement);
      if (from >= 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        rows[(from + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus();
      }
    };
    draw();
    return form;
  });
}

const childrenOf = (parent) => sessions.filter((s) => s.parentId === parent.id);
const childrenRunning = (parent) => childrenOf(parent).some((c) => childRuns.has(c.id));

// Stop stops the session's own run and the subagents it started (or, in a child session, that child).
function stopAll() {
  running?.abort();
  for (const s of [session, ...childrenOf(session)]) childRuns.get(s.id)?.abort();
}

// Re-renders when the session that changed is the one on screen.
function renderFor(target) {
  if (target !== session && target.parentId !== session.id) return renderSessions();
  const follow = nearBottom();
  renderTimeline(false);
  if (follow) $('timeline').scrollTop = $('timeline').scrollHeight;
}

// ---- Subagents in the background (opencode tool/plugin/subagent.ts) ----
// A child is a real session under its parent. The call returns at once; when the child goes idle its last message
// goes back to the parent as a <background-result>, delivered into the parent's run or starting a new one.
async function startSubagent(args, item, { session: parent, workspace }) {
  const spec = subagentsOf(workspace.project).find((a) => a.id === args.agent);
  if (!spec) throw new Error(`Unknown agent: ${args.agent}`);
  if (!args.prompt) throw new Error('A prompt is required');
  let child;
  if (args.sessionID) {
    child = sessions.find((s) => s.id === args.sessionID);
    if (!child) throw new Error(`Subagent session not found: ${args.sessionID}`);
    if (child.parentId !== parent.id) throw new Error(`Session ${child.id} is not a child of the current session`);
  } else {
    child = newSession(parent);
    Object.assign(child, { parentId: parent.id, scratch: parent.scratch, title: args.description || spec.name, agent: 'build', model: resolveModel(spec.model) || parent.model, named: true, persisted: true });
    sessions.unshift(child);
  }
  child.subagent = spec.id;
  const turn = child.turns.length;
  child.turns.push({ changes: {}, usage: newUsage(), started: Date.now() });
  child.log.push({ type: 'user', text: args.prompt, turn, epoch: child.epoch, model: child.model, agent: spec.name, steer: true });
  // Delivered by the child's loop before its next model call, so the order of messages stays right.
  (child.pending ??= []).push(args.prompt);
  item.childId = child.id;
  // A follow-up to a running child joins its current run at its next step.
  if (!childRuns.has(child.id)) {
    const controller = new AbortController();
    childRuns.set(child.id, controller);
    child.busy = true; // still set after a reload: the run was cut off (see reportInterrupted)
    runChild(child, spec, parent, controller.signal, workspace).finally(() => renderHeader());
  }
  await sync.put(child);
  renderSessions();
  return {
    output: [
      `The subagent is working in the background (sessionID: ${child.id}). You will receive a <background-result kind="subagent"> message when it goes idle, and again after each later round of work.`,
      "DO NOT sleep, poll, proactively check on its progress, or duplicate this subagent's work.",
      'Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.',
      'To send it follow-ups or change its instructions while it runs, call subagent again with this sessionID.',
    ].join('\n'),
  };
}

async function runChild(child, spec, parent, signal, workspace) {
  const kind = spec.builtin ? spec.id : 'custom';
  const parentTurn = parent.turns.at(-1);
  const tools = makeTools(workspace.root, {
    recordChange(path, before) {
      // Also in the parent's request, so undoing that request undoes what its subagents did.
      for (const { changes } of [child.turns.at(-1), parentTurn]) if (!(path in changes)) changes[path] = before;
    },
    setTodos() {},
    stamps: (child.stamps ??= {}),
    ...imageSource(child, signal),
  });
  let status = 'completed';
  let report = '';
  try {
    for (let step = 0; step < 100; step++) {
      while (child.pending?.length) child.messages.push({ role: 'user', content: child.pending.shift() });
      const data = await api('/api/chat', chatBody({ kind }, child, spec, workspace), signal);
      noteFallback(child, data.answering);
      recordUsage(child, data.usage, data.answering, child.turns.at(-1), parentTurn);
      const message = { role: 'assistant', content: data.message.content ?? null };
      if (data.message.tool_calls?.length) message.tool_calls = data.message.tool_calls;
      child.messages.push(message);
      if (message.content) {
        child.log.push({ type: 'assistant', text: message.content });
        report = message.content;
      }
      renderFor(child);
      if (!message.tool_calls) {
        // A follow-up that arrived during the last step is still unanswered: keep going.
        if (!child.pending?.length) break;
      } else {
        await runToolCalls(tools, message.tool_calls, { log: child.log, messages: child.messages, kind, session: child, agent: spec, signal, workspace });
      }
      await sync.put(child);
    }
  } catch (e) {
    status = e.name === 'AbortError' ? 'cancelled' : 'error';
    report = e.name === 'AbortError' ? 'The subagent was stopped.' : `Error: ${e.message}`;
    child.log.push(e.name === 'AbortError' ? { type: 'notice', text: L('Đã dừng', 'Stopped') } : { type: 'error', text: e.message });
    for (const item of child.log) if (item.status === 'running') item.status = 'failed';
    repairHistory(child);
  }
  child.updated = Date.now();
  child.turns.at(-1).ended = Date.now();
  child.busy = false;
  childRuns.delete(child.id);
  // Deleted while it ran: nothing to store or report.
  if (!sessions.includes(child)) return;
  await sync.put(child);
  renderFor(child);
  if (status !== 'cancelled') deliverBackground(parent, backgroundResult(child, spec, status, report));
}

function backgroundResult(child, agent, status, report) {
  return {
    text: `<background-result kind="subagent" sessionID="${child.id}" agent="${agent.id}" status="${status}">\n${report || '(The subagent finished without a report.)'}\n</background-result>`,
    child: child.id, agent: agent.name, title: child.title, status, report,
  };
}

// Subagents cut off by a reload or a closed tab: tell the user and the parent instead of leaving them "running".
async function reportInterrupted() {
  for (const child of sessions.filter((s) => s.busy)) {
    child.busy = false;
    child.pending = [];
    child.log.push({ type: 'notice', text: L('Bị ngắt vì trang đã đóng hoặc tải lại', 'Interrupted because the page was closed or reloaded') });
    repairHistory(child);
    await sync.put(child);
    const parent = sessions.find((s) => s.id === child.parentId);
    if (!parent) continue;
    (parent.inbox ??= []).push(backgroundResult(child, { id: child.subagent, name: child.subagent }, 'error', 'Error: the browser tab was closed or reloaded before the subagent finished. Continue it with its sessionID if its work is still needed.'));
    await sync.put(parent);
  }
}

// Into the parent's running turn if it is the one running, else as a new turn once it is idle and on screen.
function deliverBackground(parent, entry) {
  if (running && session === parent) {
    queued.push({ text: entry.text, images: [], background: entry });
    renderTimeline(false);
    return;
  }
  if (!sessions.includes(parent)) return;
  (parent.inbox ??= []).push(entry);
  if (session === parent) flushInbox();
  else {
    sync.put(parent);
    renderSessions();
  }
}

// Waits for the folder: without it the run could not start and the results would be lost.
function flushInbox() {
  if (!session.inbox?.length || running || !root) return;
  const entries = session.inbox.splice(0);
  send(entries.map((e) => e.text).join('\n\n'), [], { background: entries });
}

async function compact(midTurn) {
  const notice = { type: 'notice', compacting: true, text: L('Đang nén phiên…', 'Compacting the session…') };
  session.log.push(notice);
  renderTimeline();
  const message = await callModel(true);
  session.messages = [{ role: 'user', content: `<conversation-checkpoint>\n${message.content || ''}\n</conversation-checkpoint>` }];
  if (midTurn) session.messages.push({ role: 'user', content: 'Continue working on the task from the checkpoint above.' });
  session.epoch++;
  session.usage = null;
  delete notice.compacting;
  notice.text = L('Đã nén phiên', 'Session compacted');
  await save();
  renderAll();
}

// What the model receives for a request: command templates expanded, @files inlined, images attached.
async function buildUserContent(text, images, notes = []) {
  let body = text;
  const command = text.match(/^\/(\S+)\s*([\s\S]*)$/);
  const template = command && [...config.commands, ...customCommands].find((c) => c.name === command[1]);
  // "/skill-id …" invokes a skill directly: its <skill_content> block goes in, as opencode does.
  const skill = command && !template && skillsOf(project).find((s) => s.id === command[1]);
  if (skill) {
    const args = command[2].trim();
    const content = await skillOutput(root, await loadSkill(skill));
    body = content.includes('$ARGUMENTS') ? content.replaceAll('$ARGUMENTS', () => args) : [content, args].filter(Boolean).join('\n\n');
  }
  if (template) {
    // A project command may name the agent and model it runs with.
    if (project.primary.some((a) => a.id === template.agent)) session.agent = template.agent;
    session.model = resolveModel(template.model) || session.model;
    const args = command[2].trim();
    body = template.template.includes('$ARGUMENTS')
      ? template.template.replaceAll('$ARGUMENTS', () => args)
      : [template.template, args].filter(Boolean).join('\n\n');
  }
  const files = [];
  for (const match of text.matchAll(/(?:^|\s)@([^\s@]+)/g)) {
    const path = match[1].replace(/[),.;:!?]+$/, '');
    if (files.some((f) => f.path === path) || isImagePath(path)) continue; // the model opens a picture by its path
    try {
      files.push({ path, text: await readText(root, path) });
    } catch {
      // Not a file in the folder: leave the text as written.
    }
  }
  for (const file of files) {
    body += `\n\nCalled the Read tool with the following input: {"path":"${file.path}"}\n<file path="${file.path}">\n${file.text}\n</file>`;
  }
  // Comments the user left on diff lines, in opencode's wording (composer/comment-note.ts), with the line quoted.
  for (const n of notes) {
    body += `\n\nThe user made the following comment regarding line ${n.line}${n.side === 'old' ? ' (before the change)' : ''} of ${n.path}: ${n.text}\n> ${n.code}`;
  }
  const content = images.length
    ? [{ type: 'text', text: body }, ...images.map((image) => ({ type: 'image_url', image_url: { url: image.url } }))]
    : body;
  return { content, files: files.map((f) => f.path) };
}

// Messages typed while the agent works: delivered into the running turn at the next step, as opencode steers.
let queued = [];

async function deliverQueued() {
  while (queued.length) {
    const next = queued.shift();
    if (next.background) {
      session.log.push({ type: 'background', entries: [next.background] });
      session.messages.push({ role: 'user', content: next.text });
      continue;
    }
    const { content, files } = await buildUserContent(next.text, next.images, next.comments);
    session.log.push({ type: 'user', text: next.text, images: next.images, files, comments: next.comments, steer: true, model: session.model, agent: primaryAgent().name });
    session.messages.push({ role: 'user', content });
  }
}

function takeAttachments() {
  const images = attachments;
  attachments = [];
  renderAttachments();
  return images;
}

function takeComments() {
  const notes = comments;
  comments = [];
  draft = null;
  renderAttachments();
  return notes;
}

// `opts.background`: entries from subagents that finished while this session was idle.
async function send(text, images = takeAttachments(), opts = {}) {
  if (running || !(await ensureFolder())) return;
  running = new AbortController();
  let stopped = false;
  let failed = false;
  if (!browse.tools.length) await connectBrowse(); // the bridge may have been started since
  const notes = opts.background ? [] : opts.comments || takeComments();
  renderAll();
  try {
    if (overLimit()) await compact(false);
    const { content, files } = opts.background ? { content: text, files: [] } : await buildUserContent(text, images, notes);
    const turn = session.turns.length;
    session.turns.push({ changes: {}, usage: newUsage(), started: Date.now() });
    session.redo = [];
    if (session.agent === 'plan') session.usedPlan = true;
    const agentName = primaryAgent().name;
    session.log.push(opts.background
      ? { type: 'background', entries: opts.background, turn, msgIndex: session.messages.length, epoch: session.epoch }
      : { type: 'user', text, images, files, comments: notes, turn, msgIndex: session.messages.length, epoch: session.epoch, model: session.model, agent: agentName });
    session.messages.push({ role: 'user', content });
    if (!session.title && !opts.background) session.title = text.slice(0, 80);
    session.archived = null;
    if (!sessions.includes(session)) sessions.unshift(session); // the draft behind Home: only listed sessions reach the server
    showTab(session);
    await save();
    renderAll();

    const tools = makeTools(root, {
      recordChange(path, before) {
        const changes = session.turns[turn].changes;
        if (!(path in changes)) changes[path] = before;
      },
      setTodos(todos) {
        session.todos = todos;
        renderTodos();
      },
      stamps: (session.stamps ??= {}),
      ...imageSource(session, running.signal),
    });

    for (let step = 0; step < MAX_STEPS; step++) {
      if (step > 0 && queued.length) {
        await deliverQueued();
        renderTimeline();
      }
      const live = { type: 'assistant', text: '', streaming: true };
      const reply = await streamModel({
        onText(textSoFar) {
          if (!live.text) session.log.push(live);
          live.text = textSoFar;
          scheduleStreamRender();
        },
        onTools(names) {
          pendingTools = names;
          scheduleStreamRender();
        },
        onThinking(thinks, writes) {
          const since = writes ? 0 : thinkingSince || (thinks ? Date.now() : 0);
          if (since === thinkingSince) return;
          thinkingSince = since;
          scheduleStreamRender();
        },
      });
      live.streaming = false;
      pendingTools = [];
      thinkingSince = 0;
      const message = { role: 'assistant', content: reply.content };
      if (reply.tool_calls.length) message.tool_calls = reply.tool_calls;
      session.messages.push(message);
      if (!message.tool_calls) break;
      renderTimeline();
      await runToolCalls(tools, message.tool_calls, { log: session.log, messages: session.messages, kind: 'main', session, agent: primaryAgent(), signal: running.signal, workspace: workspace() });
      await save();
      if (overLimit()) await compact(true);
    }
  } catch (e) {
    repairHistory();
    stopped = e.name === 'AbortError';
    // A stop also cancels what was queued: typed messages go back to the composer, subagent results into the history.
    if (stopped && queued.length) {
      const back = queued.filter((q) => !q.background);
      queued = queued.filter((q) => q.background);
      await deliverQueued();
      $('input').value = [...back.map((q) => q.text), $('input').value].filter(Boolean).join('\n\n');
      attachments.push(...back.flatMap((q) => q.images));
      comments.push(...back.flatMap((q) => q.comments));
      renderAttachments();
    }
    if (stopped) session.log.push({ type: 'notice', text: L('Đã dừng', 'Stopped') });
    else if (e instanceof Rejected) session.log.push({ type: 'notice', text: L('Bạn đã từ chối quyền', 'You denied permission') });
    else {
      failed = true;
      session.log.push({ type: 'error', text: e.message });
      notify('errors', e.message);
    }
  } finally {
    for (const item of session.log.flatMap((i) => [i, ...(i.child?.log || [])])) {
      if (item.status === 'running') item.status = 'failed';
      delete item.streaming;
    }
    pendingTools = [];
    thinkingSince = 0;
    running = null;
    const turn = session.turns.at(-1);
    if (turn?.started) turn.ended ??= Date.now();
    await save();
    renderAll();
  }
  nameSession(session);
  publishShare(session).catch(() => {}); // a missed update is made up by the next one
  // What is still queued after the turn becomes the next request, as one message; subagent results follow it.
  const rest = queued.splice(0);
  (session.inbox ??= []).push(...rest.filter((q) => q.background).map((q) => q.background));
  const typed = rest.filter((q) => !q.background);
  if (typed.length) {
    await send(typed.map((q) => q.text).join('\n\n'), typed.flatMap((q) => q.images), { comments: typed.flatMap((q) => q.comments) });
  } else if (session.inbox.length) {
    flushInbox();
  } else if (!stopped && !failed && !childrenRunning(session)) {
    notify('agent', session.title);
  }
}

async function nameSession(target) {
  const users = target.log.filter((item) => item.type === 'user');
  if (target.named || target.renamed || users.length !== 1) return;
  target.named = true;
  try {
    const data = await api('/api/chat', { kind: 'title', model: target.model, messages: [{ role: 'user', content: users[0].text }] });
    const title = String(data.message.content || '').split('\n')[0].replace(/^["'“”]+|["'“”.]+$/g, '').trim().slice(0, 80);
    if (!title || target.renamed) return;
    target.title = title;
    if (target === session) {
      await save();
      renderHeader();
    } else {
      await sync.put(target);
      renderSessions();
      renderTabs();
    }
  } catch {
    // Keep the title taken from the first message.
  }
}

// ---- Undo / redo / fork ----
// Undo a request: restore every file changed by it and later requests, and drop them from the conversation.
async function undo(index, { ask = true } = {}) {
  const item = session.log[index];
  if (running || !item) return;
  if (childrenRunning(session)) return showError(L('Tác nhân con đang chạy. Dừng nó (Esc) rồi hoàn nguyên.', 'A subagent is running. Stop it (Esc), then revert.'));
  if (ask && !confirm(L('Hoàn nguyên tin nhắn này? Các tệp bị sửa từ tin nhắn này trở đi sẽ được khôi phục như cũ.', 'Revert this message? Files changed from this message on go back to how they were.'))) return;
  if (!(await ensureFolder())) return;
  const after = {}; // file contents now, so redo can put them back
  try {
    for (let t = session.turns.length - 1; t >= item.turn; t--) {
      for (const [path, before] of Object.entries(session.turns[t].changes)) {
        if (!(path in after)) after[path] = await readContent(root, path).catch(() => null);
        await restore(root, path, before);
      }
    }
  } catch (e) {
    showError(L('Không khôi phục được hết tệp: ', 'Could not restore every file: ') + e.message);
    return;
  }
  const sameEpoch = item.epoch === session.epoch;
  session.redo.push({
    log: session.log.slice(index),
    turns: session.turns.slice(item.turn),
    messages: sameEpoch ? session.messages.slice(item.msgIndex) : null,
    files: after,
  });
  session.turns.length = item.turn;
  if (sameEpoch) {
    session.messages.length = item.msgIndex;
  } else {
    session.messages.push({
      role: 'user',
      content: `<system-update>The user undid the request "${item.text.slice(0, 300)}" and everything after it. Files are restored to their state before that request.</system-update>`,
    });
  }
  session.log.length = index;
  $('input').value = item.text;
  attachments = [...(item.images || [])];
  comments = [...(item.comments || [])];
  renderAttachments();
  fileList = null;
  await save();
  renderAll();
  $('input').focus();
}

async function undoLast() {
  // Steered messages belong to the request they joined.
  const index = session.log.findLastIndex((item) => item.type === 'user' && !item.steer);
  if (index >= 0) await undo(index, { ask: false });
}

async function redo() {
  const entry = session.redo.pop();
  if (running || !entry || !(await ensureFolder())) return;
  for (const [path, content] of Object.entries(entry.files)) await restore(root, path, content);
  session.log.push(...entry.log);
  session.turns.push(...entry.turns);
  if (entry.messages) session.messages.push(...entry.messages);
  $('input').value = '';
  fileList = null;
  await save();
  renderAll();
}

// A new session with the conversation up to (not including) this message. Files are not touched.
async function fork(index) {
  const item = session.log[index];
  if (running || !item) return;
  const copy = newSession(session);
  copy.title = L(`${session.title || L('Phiên', 'Sessions')} (nhánh)`, `${session.title || 'Session'} (fork)`);
  copy.log = structuredClone(session.log.slice(0, index));
  copy.messages = item.epoch === session.epoch ? structuredClone(session.messages.slice(0, item.msgIndex)) : structuredClone(session.messages);
  copy.turns = session.turns.slice(0, item.turn).map(() => ({ changes: {} }));
  copy.epoch = session.epoch;
  copy.usedPlan = session.usedPlan;
  copy.scratch = session.scratch;
  sessions.unshift(copy);
  await openSession(copy);
  session.persisted = true;
  await save();
  $('input').value = item.text;
  $('input').focus();
}

function download(blob, name) {
  const link = el('a', { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function exportSession(target = session) {
  download(new Blob([JSON.stringify(exportData(target, sessions), null, 2)], { type: 'application/json' }), `${target.title || 'session'}.json`);
}

// The imported conversation continues in the folder that is open now.
async function importSession(file) {
  if (running || !file) return;
  let data;
  try {
    data = parseExport(await file.text());
  } catch {
    return showError(L(`${file.name} không phải tệp phiên đã xuất từ đây.`, `${file.name} is not a session exported from here.`));
  }
  const imported = { ...newSession(session), ...data, named: true, persisted: true };
  repairHistory(imported);
  sessions.unshift(imported);
  await sync.put(imported);
  await openSession(imported);
}

async function togglePin(target) {
  target.pinned = !target.pinned;
  await store(target);
  renderSessions();
}

async function toggleArchive(target) {
  if (running) return;
  target.archived = target.archived ? null : Date.now();
  if (target.archived) target.pinned = false;
  await store(target);
  if (target.archived) await closeTab(target.id);
  renderAll();
}

// ---- Sharing: a public read-only page, updated after each request until it is taken down ----
async function publishShare(target) {
  if (!target.share) return;
  await api('/api/share', { id: target.share, ...snapshot(target, sessions) });
}

async function openShare(target = session) {
  if (!target.log.length) return showError(L('Phiên chưa có tin nhắn nào để chia sẻ.', 'This session has no messages to share yet.'));
  const draw = (error = '') => {
    const url = `${location.origin}/share/${target.share}`;
    const act = (label, action, primary) => {
      const button = el('button', { type: 'button', class: primary ? 'button primary' : 'button' }, label);
      button.onclick = async () => {
        button.disabled = true;
        try {
          draw((await action()) || '');
        } catch (e) {
          draw(e.message);
        }
      };
      return button;
    };
    $('share-body').replaceChildren(...[
      el('p', { class: 'setting-desc' }, L(
        'Ai có liên kết cũng xem được toàn bộ phiên này mà không cần mật khẩu, gồm cả nội dung tệp AI đã đọc và đã sửa. Tin nhắn mới sẽ tự thêm vào cho đến khi bạn hủy chia sẻ.',
        'Anyone with the link can read this whole session without a password, including the contents of files the agent read and changed. New messages are added until you stop sharing.')),
      target.share ? el('div', { class: 'share-link' }, el('input', { value: url, readonly: true, 'aria-label': L('Liên kết chia sẻ', 'Share link'), onfocus: (e) => e.target.select() })) : null,
      error ? el('div', { class: 'error-row' }, error) : null,
      el('div', { class: 'comment-actions' }, ...(target.share
        ? [act(L('Hủy chia sẻ', 'Stop sharing'), async () => {
          await request(`/api/share?id=${target.share}`, undefined, undefined, 'DELETE');
          target.share = null;
          await store(target);
        }), act(L('Sao chép liên kết', 'Copy link'), () => navigator.clipboard.writeText(url), true)]
        : [act(L('Tạo liên kết', 'Create link'), async () => {
          target.share = (await api('/api/share', snapshot(target, sessions))).id;
          await store(target);
        }, true)])),
    ].filter(Boolean));
  };
  draw();
  $('share-dialog').showModal();
}

async function showShared() {
  document.body.classList.add('shared');
  const res = await fetch(`/share/${SHARE}.json`);
  if (!res.ok) {
    session.log = [{ type: 'notice', text: L('Liên kết này không tồn tại hoặc đã bị hủy chia sẻ', 'This link does not exist or is no longer shared') }];
  } else {
    Object.assign(session, await res.json());
    document.title = `${session.title} · OpenCode`;
  }
  renderedCount = session.log.length;
  renderAll();
  $('timeline').scrollTop = 0;
}

async function renameSession() {
  const input = $('session-title-input');
  input.value = session.title || '';
  input.hidden = false;
  $('session-title').hidden = true;
  input.focus();
  input.select();
}

async function finishRename(commit) {
  const input = $('session-title-input');
  if (input.hidden) return;
  if (commit && input.value.trim() && input.value.trim() !== session.title) {
    session.title = input.value.trim().slice(0, 120);
    session.renamed = true;
  }
  input.hidden = true;
  $('session-title').hidden = false;
  session.persisted = session.persisted || Boolean(session.log.length);
  await save();
  renderHeader();
}

// ---- Rendering helpers ----
function fileIcon(path, kind = 'file', open = false) {
  const name = chooseIconName(path, kind === 'directory' ? 'directory' : 'file', open);
  return el('img', { class: 'file-icon', src: `/oc/file-types/${ICON_FILES[name] || 'document'}.svg`, alt: '', width: 16, height: 16 });
}

const avatar = (name) => (name ? letterAvatar(name) : icon('comment'));
const letterAvatar = (name) => el('span', { 'data-component': 'project-avatar-v2', 'aria-hidden': 'true' }, el('span', { 'data-slot': 'project-avatar-surface' }, name.slice(0, 1)));

// A shortcut as opencode's badges, one per key.
function keybind(combo) {
  if (!combo) return null;
  return el('span', { 'data-component': 'keybind-v2', 'data-variant': 'neutral' },
    ...combo.split('+').map((key) => el('span', { 'data-slot': 'keybind-v2-key' }, el('span', { 'data-slot': 'keybind-v2-label' }, formatCombo(key)))));
}

function age(ts) {
  const minutes = Math.floor((Date.now() - ts) / 60000);
  if (minutes < 1) return L('vừa xong', 'now');
  if (minutes < 60) return L(`${minutes} phút`, `${minutes}m`);
  if (minutes < 1440) return L(`${Math.floor(minutes / 60)} giờ`, `${Math.floor(minutes / 60)}h`);
  return L(`${Math.floor(minutes / 1440)} ngày`, `${Math.floor(minutes / 1440)}d`);
}

function toggle(key, render = () => renderTimeline(false)) {
  if (expanded.has(key)) expanded.delete(key);
  else expanded.add(key);
  justOpened = expanded.has(key) ? key : null;
  render();
  justOpened = null;
}

function showError(text) {
  session.log.push({ type: 'error', text });
  renderTimeline();
}

async function copyText(text, button) {
  await navigator.clipboard.writeText(text);
  if (!button) return;
  button.innerHTML = iconSvg('check');
  setTimeout(() => (button.innerHTML = iconSvg('copy')), 1500);
}

// A dropdown menu anchored to a button. Items: [label, action, { danger, checked, keys }], a string for a heading, null for a divider.
// `start` lines the menu up with the button's left edge. When any item has `checked`, all get room for the check.
function openMenu(anchor, items, start = false) {
  const menu = $('menu');
  menu.textContent = '';
  const checks = items.some((item) => item?.[2]?.checked !== undefined);
  for (const item of items) {
    if (!item) menu.append(el('div', { 'data-slot': 'menu-v2-separator', role: 'separator' }));
    else if (typeof item === 'string') menu.append(el('div', { 'data-slot': 'menu-v2-group-label' }, item));
    else {
      const [label, action, { danger, checked, keys } = {}] = item;
      const button = el('button', { type: 'button', role: checks ? 'menuitemradio' : 'menuitem', 'aria-checked': checks ? String(Boolean(checked)) : undefined, 'data-component': 'menu-v2-item', 'data-variant': danger ? 'critical' : undefined },
        el('span', { 'data-slot': 'menu-v2-item-content' }, el('span', { class: 'menu-label' }, label)),
        keys ? el('span', { 'data-slot': 'menu-v2-item-shortcut' }, keys) : null,
        checks ? el('span', { 'data-slot': 'menu-v2-item-indicator', 'data-checked': Boolean(checked), html: iconSvg('check') }) : null);
      button.onclick = () => {
        closeMenu();
        action();
      };
      menu.append(button);
    }
  }
  menuAnchor = anchor;
  menu.hidden = false;
  const rect = anchor.getBoundingClientRect();
  const below = rect.bottom + 4 + menu.offsetHeight <= innerHeight - 8;
  menu.style.top = `${below ? rect.bottom + 4 : Math.max(8, rect.top - 4 - menu.offsetHeight)}px`;
  menu.style.left = `${Math.max(8, Math.min(start ? rect.left : rect.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
  (menu.querySelector('[aria-checked="true"]') || menu.querySelector('button'))?.focus();
}

let menuAnchor = null;
function closeMenu() {
  if ($('menu').contains(document.activeElement)) menuAnchor?.focus();
  $('menu').hidden = true;
}

$('menu').onkeydown = (e) => {
  if (e.key === 'Tab') closeMenu();
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const buttons = [...$('menu').querySelectorAll('button')];
  buttons[(buttons.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
};

// ---- Pages: Home, the open session, or Settings over either ----
function showPage(next) {
  if (next === 'settings' && page !== 'settings') pageBehind = page;
  page = next;
  if (next !== 'settings') sessionStorage.setItem('page', next); // a reload comes back here
  // Settings is a window over the page it was opened from.
  const behind = page === 'settings' ? pageBehind : page;
  $('home').hidden = behind !== 'home';
  $('session-body').hidden = behind !== 'session';
  $('settings').hidden = page !== 'settings';
  for (const id of ['titlebar', 'sidebar', 'home', 'session-body']) $(id).inert = page === 'settings';
  closeMenu();
  renderTabs();
  renderSessions();
}

// ---- Session tabs: across the title bar, or down the side ----
const isDraft = (s) => !s.log.length && !s.persisted;
const sessionName = (s) => s.title || (isDraft(s) ? L('Phiên', 'Session') : L('Phiên mới', 'New session'));

function showTab(target) {
  if (!openTabs.includes(target.id)) openTabs.push(target.id);
  localStorage.setItem(ownName('tabs'), JSON.stringify(openTabs));
}

async function closeTab(id) {
  const at = openTabs.indexOf(id);
  if (at < 0) return;
  const open = id === session.id;
  if (open && running) return toast(L('AI đang làm việc trong phiên này', 'The agent is working in this session'));
  openTabs.splice(at, 1);
  localStorage.setItem(ownName('tabs'), JSON.stringify(openTabs));
  const target = sessions.find((s) => s.id === id);
  if (target && isDraft(target)) sessions = sessions.filter((s) => s !== target);
  else closedTabs.push(id);
  if (open) await leaveSession(at);
  else renderTabs();
}

// After the open session's tab went away: the tab that took its place, or Home.
async function leaveSession(at) {
  const next = page === 'session' && sessions.find((s) => s.id === (openTabs[at] ?? openTabs[at - 1]));
  if (next) return openSession(next);
  await openSession(newSession(session), false);
}

async function reopenTab() {
  if (running) return;
  const target = sessions.find((s) => s.id === closedTabs.pop());
  if (target) await openSession(target);
}

function renderTabs() {
  openTabs = openTabs.filter((id) => sessions.some((s) => s.id === id));
  const side = settings.layout === 'side';
  document.body.dataset.layout = side ? 'side' : 'top';
  $('tabs').textContent = $('sessions').textContent = '';
  for (const button of [$('open-home'), $('side-home')]) button.setAttribute('aria-pressed', String(page === 'home'));
  for (const id of openTabs) {
    const s = sessions.find((x) => x.id === id);
    const active = s === session && page === 'session';
    const status = childRuns.has(id) || (s === session && running) ? 'busy' : s.inbox?.length ? 'unread' : undefined;
    const close = el('button', { class: 'icon-button close', type: 'button', 'aria-label': L(`Đóng tab ${sessionName(s)}`, `Close tab ${sessionName(s)}`), html: iconSvg('close') });
    close.onclick = () => closeTab(id);
    const open = el('button', { class: 'open', type: 'button', disabled: Boolean(running) && s !== session, 'aria-current': active ? 'page' : undefined },
      isDraft(s) ? icon('edit') : avatar(s.folderName), el('span', { class: 'label' }, sessionName(s)));
    open.onclick = () => openSession(s);
    const tab = el('div', { class: 'tab', 'data-active': active, 'data-status': status }, open, status ? el('span', { class: 'status-dot' }) : null, close);
    tab.onauxclick = (e) => e.button === 1 && closeTab(id);
    $(side ? 'sessions' : 'tabs').append(tab);
  }
  $('tabs').querySelector('[data-active]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// The session's actions, from its row on Home or the open session's header.
function sessionMenu(target, anchor) {
  openMenu(anchor, [
    [L('Đổi tên', 'Rename'), async () => {
      if (target !== session || page !== 'session') await openSession(target);
      renameSession();
    }],
    [target.pinned ? L('Bỏ ghim', 'Unpin') : L('Ghim', 'Pin'), () => togglePin(target)],
    target === session && page === 'session' ? [L('Nén phiên', 'Compact'), compactNow] : undefined,
    [L('Chia sẻ…', 'Share…'), () => openShare(target)],
    [L('Xuất…', 'Export…'), () => exportSession(target)],
    [target.archived ? L('Bỏ lưu trữ', 'Unarchive') : L('Lưu trữ', 'Archive'), () => toggleArchive(target)],
    null,
    [L('Xóa…', 'Delete…'), () => deleteSession(target), { danger: true }],
  ].filter((item) => item !== undefined), true);
}

// ---- Home: projects on the left, sessions by day on the right ----
function dayOf(ts) {
  const today = new Date().setHours(0, 0, 0, 0);
  if (ts >= today) return L('Hôm nay', 'Today');
  return ts >= today - 864e5 ? L('Hôm qua', 'Yesterday') : L('Cũ hơn', 'Older');
}

function renderSessions() {
  if (page !== 'home') return;
  // Subagents' sessions open from their parent; one whose parent is gone shows here.
  const ids = new Set(sessions.map((s) => s.id));
  const all = sessions.filter((s) => !isDraft(s) && (!s.parentId || !ids.has(s.parentId))).sort((a, b) => b.updated - a.updated);
  const projects = new Map(all.filter((s) => s.folderName).map((s) => [s.folderName, s]).reverse());
  if (!projects.has(homeProject)) homeProject = '';
  $('projects').replaceChildren(...[...projects].reverse().map(([name, latest]) => {
    const row = el('button', { type: 'button', class: 'nav-row', 'aria-pressed': String(name === homeProject) }, avatar(name), el('span', { class: 'label' }, name));
    row.onclick = () => {
      homeProject = name === homeProject ? '' : name;
      renderSessions();
    };
    const add = el('button', { type: 'button', class: 'icon-button small', title: L(`Phiên mới trong ${name}`, `New session in ${name}`), 'aria-label': L(`Phiên mới trong ${name}`, `New session in ${name}`), html: iconSvg('plus'), disabled: Boolean(running) });
    add.onclick = () => startNewSession(latest);
    return el('div', { class: 'project-row' }, row, add);
  }));
  if (!projects.size) $('projects').append(el('button', { type: 'button', class: 'nav-row', onclick: addProject }, icon('folder-add-left'), L('Thêm dự án', 'Add project')));

  const query = $('home-search').value.trim().toLowerCase();
  const groups = new Map();
  const put = (group, entry) => groups.set(group, [...(groups.get(group) || []), entry]);
  const pinned = L('Đã ghim', 'Pinned');
  const archived = L('Đã lưu trữ', 'Archived');
  for (const s of [...all.filter((x) => x.pinned && !x.archived), ...all.filter((x) => !x.pinned && !x.archived), ...all.filter((x) => x.archived)]) {
    if (homeProject && s.folderName !== homeProject) continue;
    const hit = query && !`${s.title} ${s.folderName}`.toLowerCase().includes(query) ? findInSession(s, query) : undefined;
    if (hit !== null) put(s.archived ? archived : s.pinned ? pinned : dayOf(s.updated), { s, hit });
  }
  const row = ({ s, hit }) => {
    const busy = childRuns.has(s.id) || (s === session && running);
    const open = el('button', { type: 'button', class: 'open', disabled: Boolean(running) && s !== session }, avatar(s.folderName), el('span', { class: 'title' }, sessionName(s)), el('span', { class: 'project' }, hit?.snippet || s.folderName || NO_FOLDER));
    open.onclick = () => (hit ? openAt(s, hit.index) : openSession(s));
    const more = el('button', { type: 'button', class: 'icon-button small', 'aria-label': L(`Tuỳ chọn phiên ${sessionName(s)}`, `Options for ${sessionName(s)}`), 'aria-haspopup': 'menu', html: iconSvg('outline-dots'), disabled: Boolean(running) });
    more.onclick = () => sessionMenu(s, more);
    return el('div', { class: 'home-row' }, open, busy || s.inbox?.length ? el('span', { class: 'status-dot', 'data-busy': busy, title: busy ? L('Đang chạy', 'Running') : L('Có kết quả nền mới', 'New background results') }) : el('span', { class: 'age' }, age(s.updated)), more);
  };
  const list = $('home-list');
  list.textContent = '';
  for (const [name, entries] of groups) {
    if (name !== archived) {
      list.append(el('h3', {}, name), ...entries.map(row));
      continue;
    }
    const open = Boolean(query) || expanded.has('archived');
    list.append(el('h3', {}, el('button', { type: 'button', 'aria-expanded': String(open), onclick: () => toggle('archived', renderSessions) }, `${name} ${entries.length}`, icon(open ? 'chevron-down' : 'chevron-right'))), ...(open ? entries.map(row) : []));
  }
  if (groups.size) return;
  list.append(query
    ? el('div', { class: 'home-empty' }, L(`Không tìm thấy phiên nào cho “${$('home-search').value.trim()}”`, `No sessions found for “${$('home-search').value.trim()}”`))
    : el('div', { class: 'home-empty' }, el('strong', {}, L('Chưa có gì ở đây', 'Nothing here yet')), L('Tạo một phiên để bắt đầu', 'Create a session to get started')));
}

// ---- The open session's header and composer ----
const contextUsed = () => session.usage?.total_tokens ?? session.usage?.prompt_tokens ?? 0;

function sessionUsage() {
  const total = newUsage();
  for (const { usage } of session.turns) {
    if (!usage) continue;
    for (const key of ['input', 'cached', 'output', 'cost']) total[key] += usage[key];
    total.priced &&= usage.priced;
  }
  return total;
}

const contextShare = () => Math.min(1, contextUsed() / contextLimit());

function contextRing() {
  const length = 2 * Math.PI * 6.25;
  return el('span', { class: 'icon context-ring', html: `<svg width="16" height="16" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="6.25" stroke-width="1.5"/><circle cx="7" cy="7" r="6.25" stroke-width="1.5" stroke-dasharray="${length}" stroke-dashoffset="${length * (1 - contextShare())}"/></svg>` });
}

function renderContext() {
  const used = contextUsed();
  const share = contextShare();
  $('context').replaceChildren(contextRing());
  if (used) $('context').append(formatTokens(used));
  $('context').setAttribute('aria-label', L('Ngữ cảnh đã dùng', 'Context used'));
  $('context').title = used ? L(`Ngữ cảnh: ${Math.round(share * 100)}% của ${formatTokens(contextLimit())}`, `Context: ${Math.round(share * 100)}% of ${formatTokens(contextLimit())}`) : L('Ngữ cảnh đã dùng', 'Context used');
  if (panel.open && panel.active === 'context') renderPanel();
}

// "45k in · 1.2k out · $0.12"; ≥ when some of it came from a model without a known price.
function usageText(u) {
  const cost = u.cost || u.priced ? (u.priced ? '' : '≥ ') + formatCost(u.cost) : '';
  return [L(`${formatTokens(u.input)} vào`, `${formatTokens(u.input)} in`), L(`${formatTokens(u.output)} ra`, `${formatTokens(u.output)} out`), cost].filter(Boolean).join(' · ');
}

// Beside the copy button of a finished request: agent, model, time and speed; tokens and cost in the tooltip.
function turnMeta(turn, item) {
  if (!turn) return null;
  const { usage } = turn;
  const parts = [agentName(item?.agent), [item?.model, turn.fallback].filter(Boolean).map((id) => modelInfo(id)?.name || id).join(' → '), turn.ended && formatDuration(turn.ended - turn.started),
    turn.written && turn.writing > 200 && `${(turn.written / turn.writing * 1000).toLocaleString(LANG, { maximumFractionDigits: 1 })} tok/s`].filter(Boolean);
  return el('div', {
    'data-slot': 'text-part-meta',
    title: usage?.input ? `${usageText(usage)}\n` + L(
      `${formatTokens(usage.cached)} token đầu vào lấy từ bộ nhớ đệm. Gồm cả tác nhân con. Chi phí ước tính theo giá niêm yết trên models.dev.`,
      `${formatTokens(usage.cached)} input tokens came from the cache. Subagents included. Cost is an estimate from the list prices on models.dev.`) : undefined,
  }, parts.join(' · '));
}

// Older sessions stored the agent's id; newer ones its name.
const agentName = (agent) => ({ build: 'Build', plan: 'Plan' }[agent] || agent || 'Build');

function renderHeader() {
  const parent = sessions.find((s) => s.id === session.parentId);
  $('session-avatar').replaceChildren(avatar(session.folderName));
  $('session-project').replaceChildren(session.folderName || NO_FOLDER);
  if (parent) $('session-project').append(el('span', { class: 'slash' }, '/'), el('button', { type: 'button', disabled: Boolean(running), onclick: () => openSession(parent) }, sessionName(parent)));
  $('session-project').title = session.folder && !root ? L('Trình duyệt sẽ hỏi lại quyền mở thư mục khi bạn gửi', 'The browser asks for access to the folder again when you send') : '';
  $('session-title').textContent = session.title || L('Phiên mới', 'New session');
  if (!config.models.includes(session.model)) session.model = config.default;
  const info = modelInfo();
  $('model-provider').replaceChildren(...(info?.provider ? [info.provider, el('span', { class: 'slash' }, '/')] : []));
  $('model-name').textContent = info?.name || session.model;
  $('model').disabled = Boolean(running);
  const efforts = info?.efforts || [];
  if (session.effort && !efforts.includes(session.effort)) session.effort = undefined;
  $('effort').hidden = !efforts.length;
  $('effort-name').textContent = effortName(session.effort);
  $('effort').disabled = Boolean(running);
  $('agent-name').textContent = primaryAgent().name;
  $('agent').title = `${primaryAgent().description || ''}\n${L('Chuyển tác nhân', 'Switch agent')} (Tab)`.trim();
  $('stop').hidden = !running && !childrenRunning(session);
  renderSend();
  $('input').placeholder = running
    ? L('Gửi thêm chỉ dẫn, / để dùng lệnh, @ để thêm ngữ cảnh…', 'Add follow-up, / for commands, @ for context…')
    : L('Hỏi bất cứ điều gì, / để dùng lệnh, @ để thêm ngữ cảnh…', 'Ask anything, / for commands, @ for context…');
  $('toggle-panel').hidden = panel.open;
  $('session-details').toggleAttribute('data-warn', project.errors.length > 0);
  // The folder is chosen under the composer until the first message; after that the session belongs to it.
  $('conversation').toggleAttribute('data-draft', !session.log.length && !SHARE);
  $('pick-folder').replaceChildren(session.folderName ? avatar(session.folderName) : icon('folder-add-left'), el('span', { class: 'text' }, session.folderName || NO_FOLDER), icon('chevron-down'));
  $('draft-note').textContent = project.instructions.map((i) => i.path).join(', ') || (session.folder ? '' : window.showDirectoryPicker ? L('Chat và tạo tệp ngay, hoặc chọn thư mục để AI sửa tệp trên máy', 'Chat and make files right away, or choose a folder to work on your own files') : L('Chat và tạo tệp ngay, rồi tải về máy', 'Chat and make files right away, then download them'));
  renderContext();
}

const effortName = (effort) => (effort ? effort[0].toUpperCase() + effort.slice(1) : L('Mặc định', 'Default'));

// Sending takes the stop button's place as soon as there is something to send.
function renderSend() {
  const empty = !$('input').value.trim() && !attachments.length && !comments.length;
  $('send').hidden = !$('stop').hidden && empty;
  $('send').disabled = empty;
}

function useSkill(id) {
  $('input').value = `/${id} `;
  $('input').focus();
  renderSend();
}

// What the folder and the server add to this session: MCP servers, skills, instruction files.
function openDetails() {
  openMenu($('session-details'), [
    ...project.errors.flatMap((error) => [[`⚠ ${error}`, () => toast(error), { danger: true }]]),
    ...(account?.owner ? [[L('Plugin', 'Plugins'), () => openSettings('plugins')]] : []),
    ...(project.instructions.length ? [null, L('Hướng dẫn', 'Instructions'), ...project.instructions.map((i) => [i.path, () => openFile(i.path)])] : []),
    ...(skillsOf(project).length ? [null, `${L('Kỹ năng', 'Skills')} ${skillsOf(project).length}`, ...skillsOf(project).map((s) => [s.id, () => useSkill(s.id)])] : []),
  ]);
}

function openAddMenu() {
  const type = (text) => () => {
    insertAtCaret(text);
    updatePopup();
  };
  openMenu($('add'), [
    [L('Hình ảnh', 'Images'), () => $('file-input').click(), { keys: keysOf(COMMANDS.find((c) => c.id === 'file.attach')) }],
    [L('Lệnh', 'Commands'), () => ($('input').value ? openPalette() : type('/')()), { keys: '/' }],
    [L('Ngữ cảnh', 'Context'), type(/\S$/.test($('input').value.slice(0, $('input').selectionStart)) ? ' @' : '@'), { keys: '@' }],
  ], true);
}

function renderTodos() {
  const box = $('todos');
  const open = session.todos.filter((t) => t.status !== 'completed' && t.status !== 'cancelled');
  box.hidden = !open.length;
  box.textContent = '';
  box.append(el('div', { class: 'todo-title' }, L(`Việc cần làm · ${session.todos.length - open.length}/${session.todos.length}`, `To-dos · ${session.todos.length - open.length}/${session.todos.length}`)));
  const marks = { completed: 'circle-check', in_progress: 'status-active', cancelled: 'circle-x', pending: 'status' };
  for (const todo of session.todos) {
    box.append(el('div', { class: `todo ${todo.status}` }, icon(marks[todo.status] || 'status', 14), el('span', {}, todo.content)));
  }
}

function renderAttachments() {
  renderSend();
  const box = $('attachments');
  box.textContent = '';
  box.hidden = !attachments.length && !comments.length;
  comments.forEach((c) => {
    const remove = el('button', { type: 'button', class: 'icon-button small', 'aria-label': L('Bỏ bình luận', 'Remove comment'), html: iconSvg('close', 12) });
    remove.onclick = () => removeComment(c);
    box.append(commentChip(c, remove));
  });
  attachments.forEach((image, i) => {
    const remove = el('button', { type: 'button', class: 'attachment-remove', 'aria-label': L(`Bỏ ${image.name}`, `Remove ${image.name}`), html: iconSvg('close', 12) });
    remove.onclick = () => {
      attachments.splice(i, 1);
      renderAttachments();
    };
    box.append(el('div', { class: 'attachment' }, el('img', { src: image.url, alt: image.name }), remove));
  });
}

// ---- Comments on diff lines (opencode's line comments) ----
const sameLine = (a, b) => a.path === b.path && a.side === b.side && a.line === b.line;

const commentChip = (c, ...extra) => el('div', { class: 'comment-chip', title: c.code.trim() || undefined },
  fileIcon(c.path), el('span', { class: 'comment-where' }, `${c.path.split('/').at(-1)}:${c.line}`), el('span', { class: 'comment-text' }, c.text), ...extra);

function removeComment(comment) {
  comments = comments.filter((c) => c !== comment);
  renderAttachments();
  renderDiffViews();
}

// A line number: a button that opens the comment box under its line.
function lineNumber(diff, side, line, view) {
  if (!line || SHARE) return el('span', { class: 'no' }, line ? String(line.no) : '');
  const at = { path: diff.path, side, line: line.no, code: line.text, text: '', view };
  const button = el('button', { type: 'button', class: 'no', 'aria-label': L(`Bình luận dòng ${line.no}`, `Comment on line ${line.no}`) }, String(line.no));
  button.onclick = () => {
    draft = draft && sameLine(draft, at) && draft.view === view ? null : at;
    renderDiffViews();
    document.querySelector('.comment-editor textarea')?.focus();
  };
  return button;
}

// What sits under a diff line: the comments waiting on it, and the box while one is being written there.
function lineComments(diff, view, ...sides) {
  const at = sides.filter(([, line]) => line).map(([side, line]) => ({ path: diff.path, side, line: line.no }));
  const nodes = comments.filter((c) => at.some((a) => sameLine(a, c))).map((c) => {
    const remove = el('button', { type: 'button', class: 'icon-button small', 'aria-label': L('Bỏ bình luận', 'Remove comment'), html: iconSvg('close', 12) });
    remove.onclick = () => removeComment(c);
    return el('div', { class: 'line-comment' }, el('span', { class: 'comment-text' }, c.text), remove);
  });
  if (draft?.view === view && at.some((a) => sameLine(a, draft))) nodes.push(commentEditor());
  return nodes;
}

function commentEditor() {
  const input = el('textarea', { rows: 2, placeholder: L('Viết bình luận cho AI…', 'Write a comment for the agent…'), 'aria-label': L(`Bình luận dòng ${draft.line}`, `Comment on line ${draft.line}`) });
  input.value = draft.text;
  input.oninput = () => (draft.text = input.value);
  const close = () => {
    draft = null;
    renderDiffViews();
  };
  const add = () => {
    if (!draft.text.trim()) return;
    const { view, ...comment } = draft;
    comments.push({ ...comment, text: draft.text.trim() });
    close();
    renderAttachments();
    $('input').focus();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      add();
    }
  };
  return el('div', { class: 'comment-editor' }, input,
    el('div', { class: 'comment-actions' },
      el('button', { type: 'button', class: 'button', onclick: close }, L('Hủy', 'Cancel')),
      el('button', { type: 'button', class: 'button primary', onclick: add }, L('Bình luận', 'Comment'))));
}

// Redraws a view without losing the caret in the comment being written.
function keepCommentFocus(render) {
  const input = document.activeElement?.closest?.('.comment-editor textarea');
  const caret = input && [input.selectionStart, input.selectionEnd];
  render();
  const next = input && !input.isConnected && document.querySelector('.comment-editor textarea');
  if (next) {
    next.focus({ preventScroll: true });
    next.setSelectionRange(...caret);
  }
}

// ---- Timeline (DOM shapes from opencode's session-ui so its CSS applies) ----
function diffLines(diff, context = 3) {
  return Diff.structuredPatch(diff.path, diff.path, diff.before ?? '', diff.after ?? '', '', '', { context });
}

function countChanges(diffs) {
  let add = 0;
  let del = 0;
  for (const diff of diffs) {
    for (const hunk of diffLines(diff).hunks) {
      for (const line of hunk.lines) {
        if (line[0] === '+') add++;
        if (line[0] === '-') del++;
      }
    }
  }
  return { add, del };
}

function changeCounts(diffs, appearance) {
  const { add, del } = countChanges(diffs);
  return el('span', { 'data-component': 'diff-changes', 'data-appearance': appearance }, el('span', { 'data-slot': 'diff-changes-additions' }, `+${add}`), el('span', { 'data-slot': 'diff-changes-deletions' }, `-${del}`));
}

// "src/lib/" and "a.ts"
const dirAndName = (path) => [path.slice(0, path.lastIndexOf('/') + 1), path.slice(path.lastIndexOf('/') + 1)];

// The highlighter knows languages by file extension, and "dockerfile" and "makefile" by name.
const languageOf = (path) => path.split('/').at(-1).split('.').at(-1);

// Changed files as opencode's patch tool lists them: one row each, opening to its diff.
function diffList(diffs, key) {
  return el('div', { 'data-component': 'accordion', 'data-scope': 'apply-patch' }, ...diffs.map((diff, i) => {
    const id = `${key}/${i}`;
    const open = expanded.has(id);
    const [dir, name] = dirAndName(diff.path);
    const state = diff.before === null ? ['added', L('Mới', 'Added')] : diff.after === null ? ['removed', L('Đã xóa', 'Deleted')] : null;
    const trigger = el('button', { 'data-slot': 'accordion-trigger', type: 'button', 'aria-expanded': String(open), onclick: () => toggle(id) },
      el('div', { 'data-slot': 'apply-patch-trigger-content' },
        el('div', { 'data-slot': 'apply-patch-file-info' }, fileIcon(diff.path),
          el('div', { 'data-slot': 'apply-patch-file-name-container' }, dir ? el('span', { 'data-slot': 'apply-patch-directory' }, el('bdi', {}, dir)) : null, el('span', { 'data-slot': 'apply-patch-filename' }, name))),
        el('div', { 'data-slot': 'apply-patch-trigger-actions' }, state ? el('span', { 'data-slot': 'apply-patch-change', 'data-type': state[0] }, state[1]) : changeCounts([diff], 'standard'), icon('chevron-grabber-vertical'))));
    const item = el('div', { 'data-slot': 'accordion-item', 'data-expanded': open }, el('div', { 'data-slot': 'accordion-header' }, trigger));
    if (open) item.append(el('div', { 'data-slot': 'accordion-content', 'data-animate': justOpened === id }, unifiedDiff(diff, id)));
    return item;
  }));
}

// Each hunk as rows: context lines, and runs of removed lines paired with the added lines that replace them.
function diffRows(diff, context) {
  // Whole files are highlighted, so a hunk that starts inside a comment or string is coloured right.
  const [oldHtml, newHtml] = [diff.before, diff.after].map((text) => highlightLines(text ?? '', languageOf(diff.path)));
  let end = 1; // the old file's first line not shown yet
  return diffLines(diff, context).hunks.map((hunk) => {
    const rows = [];
    const skipped = Math.max(0, hunk.oldStart - end);
    end = hunk.oldStart + hunk.oldLines;
    let oldNo = hunk.oldStart;
    let newNo = hunk.newStart;
    let removed = [];
    let added = [];
    const flush = () => {
      for (let i = 0; i < Math.max(removed.length, added.length); i++) {
        const words = removed[i] && added[i] ? wordChanges(removed[i].text, added[i].text) : null;
        rows.push({ kind: 'change', old: removed[i] && { ...removed[i], marks: words?.old }, new: added[i] && { ...added[i], marks: words?.new } });
      }
      removed = [];
      added = [];
    };
    for (const line of hunk.lines) {
      const sign = line[0];
      if (sign === '\\') continue;
      const text = line.slice(1);
      const before = () => ({ text, html: oldHtml[oldNo - 1], no: oldNo++ });
      const after = () => ({ text, html: newHtml[newNo - 1], no: newNo++ });
      if (sign === '-') removed.push(before());
      else if (sign === '+') added.push(after());
      else {
        flush();
        rows.push({ kind: 'context', old: before(), new: after() });
      }
    }
    flush();
    return { rows, separator: skipped ? el('div', { class: 'hunk' }, L(`${skipped} dòng không đổi`, `${skipped} unmodified ${skipped === 1 ? 'line' : 'lines'}`)) : '' };
  });
}

// Character ranges that changed between a removed line and its replacement, when the two lines are alike enough.
function wordChanges(before, after) {
  const parts = Diff.diffWordsWithSpace(before, after);
  const same = parts.filter((p) => !p.added && !p.removed).reduce((n, p) => n + p.value.length, 0);
  if (same < Math.max(before.length, after.length) * 0.35) return null;
  const old = [];
  const now = [];
  let o = 0;
  let n = 0;
  for (const part of parts) {
    const len = part.value.length;
    if (part.removed) old.push([o, o + len]);
    if (part.added) now.push([n, n + len]);
    if (!part.added) o += len;
    if (!part.removed) n += len;
  }
  return { old, new: now };
}

// Wraps character ranges of an element's text in <mark>, across the spans syntax highlighting made.
function markRanges(root, ranges, className) {
  if (!ranges?.length) return root;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let pos = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node, start: pos, end: pos + node.data.length });
    pos += node.data.length;
  }
  for (const { node, start, end } of nodes) {
    // Right to left, so splitting a text node keeps the earlier offsets valid.
    const parts = ranges.filter(([s, e]) => s < end && e > start).map(([s, e]) => [Math.max(s, start) - start, Math.min(e, end) - start]).reverse();
    for (const [s, e] of parts) {
      const middle = node.splitText(s);
      middle.splitText(e - s);
      const mark = document.createElement('mark');
      mark.className = className;
      middle.replaceWith(mark);
      mark.append(middle);
    }
  }
  return root;
}

const codeCell = (side, cls) => (side ? markRanges(el('code', { html: side.html || ' ' }), side.marks, cls) : el('code'));

function unifiedDiff(diff, view, context) {
  const body = el('div', { class: 'diff-body' });
  for (const hunk of diffRows(diff, context)) {
    body.append(hunk.separator);
    const removedLines = [];
    const addedLines = [];
    const line = (cls, side, at, markClass) => [el('div', { class: `line ${cls}` }, lineNumber(diff, side, at, view), codeCell(at, markClass)), ...lineComments(diff, view, [side, at])];
    const flush = () => {
      body.append(...removedLines.splice(0), ...addedLines.splice(0));
    };
    for (const row of hunk.rows) {
      if (row.kind === 'context') {
        flush();
        body.append(...line('', 'new', row.new));
        continue;
      }
      if (row.old) removedLines.push(...line('minus', 'old', row.old, 'word-del'));
      if (row.new) addedLines.push(...line('plus', 'new', row.new, 'word-add'));
    }
    flush();
  }
  return body;
}

function splitDiff(diff, view, context) {
  const body = el('div', { class: 'diff-body' });
  for (const hunk of diffRows(diff, context)) {
    body.append(hunk.separator);
    for (const row of hunk.rows) {
      const half = (side, cls, markClass) => el('div', { class: `line ${!row[side] ? 'empty' : row.kind === 'change' ? cls : ''}` }, lineNumber(diff, side, row[side], view), codeCell(row[side], markClass));
      body.append(el('div', { class: 'split-row' }, half('old', 'minus', 'word-del'), half('new', 'plus', 'word-add')), ...lineComments(diff, view, ['old', row.old], ['new', row.new]));
    }
  }
  return body;
}

const renderDiffViews = () => {
  renderTimeline(false);
  renderPanel();
};

// The review's two pairs of icon buttons: how much of the file shows, and unified or split.
function segmented(label, options, value, choose) {
  return el('div', { 'data-component': 'segmented-control-v2', 'data-slot': 'segmented-control-v2', class: 'session-review-v2-segmented-control session-review-v2-segmented-control--icon', role: 'group', 'aria-label': label },
    ...options.map(([id, iconName, name]) => el('button', { type: 'button', 'data-slot': 'segmented-control-v2-item', 'data-pressed': id === value, 'aria-pressed': String(id === value), 'aria-label': name, title: name, onclick: () => {
      choose(id);
      renderPanel();
    } }, el('span', { 'data-slot': 'segmented-control-v2-item-label' }, icon(iconName)))));
}

function diffControls() {
  return el('div', { 'data-slot': 'session-review-v2-toolbar-group', class: 'session-review-v2-toolbar-group--segments' },
    segmented(L('Mở rộng hoặc thu gọn diff', 'Expand or collapse diff'), [[true, 'expand', L('Hiện tất cả các dòng', 'Show all lines')], [false, 'collapse', L('Ẩn các dòng không thay đổi', 'Hide non-diff lines')]], panel.allLines, (all) => (panel.allLines = all)),
    segmented(L('Chế độ xem diff', 'Diff view'), [['unified', 'unified', L('Diff hợp nhất', 'Unified diff')], ['split', 'split', L('Diff tách đôi', 'Split diff')]], diffStyle, (style) => {
      diffStyle = style;
      localStorage.setItem('diff-style', style);
    }));
}

// A collapsible tool row, shaped like opencode's BasicTool. `info` takes the place of the title and subtitle.
function basicTool({ title, subtitle, info, key, pending, body, startsOpen = false }) {
  const open = Boolean(body) && startsOpen !== expanded.has(key);
  info ??= el('div', { 'data-slot': 'basic-tool-tool-info-structured' },
    el('div', { 'data-slot': 'basic-tool-tool-info-main' },
      el('span', { 'data-slot': 'basic-tool-tool-title' }, title),
      subtitle ? el('span', { 'data-slot': 'basic-tool-tool-subtitle' }, subtitle) : null));
  const trigger = el(body ? 'button' : 'div', { type: body ? 'button' : undefined, 'data-slot': 'collapsible-trigger', 'data-expanded': open, 'aria-expanded': body ? String(open) : undefined }, el('div', { 'data-component': 'tool-trigger' },
    el('div', { 'data-slot': 'basic-tool-tool-trigger-content' }, el('div', { 'data-slot': 'basic-tool-tool-info' }, info)),
    body ? el('div', { 'data-slot': 'collapsible-arrow' }, el('span', { 'data-slot': 'collapsible-arrow-icon', html: iconSvg('fill-triangle-down') })) : null));
  if (body) trigger.onclick = () => toggle(key);
  const box = el('div', { 'data-component': 'collapsible', 'data-variant': 'normal', class: 'tool-collapsible', 'data-compact': 'true', 'data-expanded': open, 'data-pending': pending }, trigger);
  if (open) box.append(el('div', { 'data-slot': 'collapsible-content', 'data-expanded': true, 'data-animate': justOpened === key }, body()));
  return box;
}

// What was asked and answered, open to begin with.
const questionAnswers = (item, key) => basicTool({
  title: toolLabel('question', {})[0], subtitle: L(`${item.answers.length} đã trả lời`, `${item.answers.length} answered`), key, startsOpen: true,
  body: () => el('div', { 'data-component': 'question-answers' }, ...item.answers.map(({ question, answer }) => el('div', { 'data-slot': 'question-answer-item' },
    el('div', { 'data-slot': 'question-text' }, question), el('div', { 'data-slot': 'answer-text' }, answer.join(', ') || L('(không có câu trả lời)', '(no answer)'))))),
});

// "Used 3 Read, Patch": how many calls, and each tool's name once (opencode's context-group-label.ts).
function toolGroup(tools, key) {
  const pending = tools.some((t) => t.status === 'running');
  const failed = tools.filter((t) => t.status === 'failed').length;
  const names = [...new Set(tools.map((t) => (t.name === 'image' ? t.label[0] : toolLabel(t.name, {})[0])))].join(', ');
  const info = el('div', { 'data-component': 'context-tool-group-trigger' }, el('span', { 'data-slot': 'context-tool-group-title' },
    el('span', { 'data-slot': 'context-tool-group-usage' }, el('span', { 'data-slot': 'context-tool-group-prefix' }, L('Đã sử dụng', 'Used')), el('span', { 'data-slot': 'context-tool-group-count' }, String(tools.length))),
    el('span', { 'data-slot': 'basic-tool-tool-title' }, names),
    failed ? el('span', { class: 'group-failed' }, L(`${failed} lỗi`, `${failed} failed`)) : null));
  const item = (tool) => {
    const toolKey = `${key}/${tool.index}`;
    if (tool.diffs?.length) return el('div', { 'data-component': 'apply-patch-tool' }, diffList(tool.diffs, toolKey));
    const body = tool.images?.length ? () => el('div', { class: 'tool-images' }, ...tool.images.map((image) => el('img', { src: image.url, alt: image.name })))
      : tool.output ? () => el('pre', { class: 'tool-output' }, tool.output.length > 20000 ? tool.output.slice(0, 20000) + '\n…' : tool.output) : null;
    const reason = tool.status === 'failed' ? (tool.output || L('Lỗi', 'Error')).replace(/^Error: /, '').split('\n')[0].slice(0, 90) : '';
    return basicTool({ title: tool.label[0], subtitle: [tool.label[1], reason && '⚠ ' + reason].filter(Boolean).join(' — '), key: toolKey, pending: tool.status === 'running', body });
  };
  return el('div', { 'data-component': 'collapsed-tool-group' }, basicTool({
    info, key, pending,
    body: () => el('div', { 'data-component': 'context-tool-group-list' }, ...tools.map((tool) => el('div', { 'data-slot': 'context-tool-group-item' }, item(tool)))),
  }));
}

// A subagent's card reads its child session: live while it runs in the background, with a way to open it.
function subagentCard(item, index) {
  const key = `sa${index}`;
  const child = sessions.find((s) => s.id === item.childId);
  const childLog = child?.log || item.child?.log || [];
  const pending = item.status === 'running' || Boolean(child && childRuns.has(child.id));
  const steps = childLog.filter((c) => c.type === 'tool').length;
  const state = !child ? '' : childRuns.has(child.id) ? L('đang chạy nền', 'running in the background') : { error: L('lỗi', 'error'), notice: L('đã dừng', 'stopped') }[childLog.at(-1)?.type] || L('xong', 'done');
  const subtitle = [item.label[1], steps ? L(`${steps} bước`, `${steps} ${steps === 1 ? 'step' : 'steps'}`) : '', state, item.status === 'failed' ? '⚠ ' + (item.output || '').replace(/^Error: /, '').slice(0, 90) : ''].filter(Boolean).join(' · ');
  return basicTool({
    title: item.label[0],
    subtitle,
    key,
    pending,
    body: () => {
      const box = el('div', { class: 'subagent-body' });
      let run = [];
      const flush = () => {
        if (run.length) box.append(toolGroup(run, `${key}/g${run[0].index}`));
        run = [];
      };
      childLog.forEach((c, i) => {
        if (c.type === 'tool') return run.push({ ...c, index: i });
        flush();
        if (c.type === 'assistant') box.append(textPart(c.text));
        if (c.type === 'error') box.append(el('div', { class: 'error-row' }, c.text));
      });
      flush();
      if (!childLog.length && item.output) box.append(el('pre', { class: 'tool-output' }, item.output));
      if (child) {
        const open = el('button', { type: 'button', class: 'ghost-button bordered', disabled: Boolean(running) }, icon('arrow-up-right', 14), L('Mở phiên con', 'Open child session'));
        open.onclick = () => openSession(child);
        box.append(el('div', {}, open));
      }
      return box;
    },
  });
}

// A subagent's result arriving in its parent: opencode's <background-result>, shown as a card.
function backgroundCard(item, index) {
  return el('div', { class: 'background-results' }, ...item.entries.map((entry, i) => basicTool({
    title: L(`Kết quả nền · ${entry.agent}`, `Background result · ${entry.agent}`),
    subtitle: [entry.title, entry.status === 'error' ? L('⚠ lỗi', '⚠ error') : ''].filter(Boolean).join(' · '),
    key: `bg${index}/${i}`,
    body: () => el('div', { class: 'subagent-body' }, textPart(entry.report || '')),
  })));
}

function userMessage(item, index) {
  const menuButton = running || item.steer || SHARE ? null : el('button', { type: 'button', class: 'icon-button small', 'aria-label': L('Tuỳ chọn tin nhắn', 'Message options'), 'aria-haspopup': 'menu', html: iconSvg('outline-dots') });
  if (menuButton) {
    menuButton.onclick = () => openMenu(menuButton, [
      [L('Sao chép tin nhắn', 'Copy message'), () => copyText(item.text)],
      [L('Tách sang phiên mới', 'Fork to a new session'), () => fork(index)],
      [L('Hoàn nguyên tin nhắn', 'Revert message'), () => undo(index)],
    ]);
  }
  return el('div', { 'data-component': 'user-message' },
    item.images?.length ? el('div', { 'data-slot': 'user-message-attachments' },
      ...item.images.map((image) => el('div', { 'data-slot': 'user-message-attachment' }, el('img', { 'data-slot': 'user-message-attachment-image', src: image.url, alt: image.name })))) : null,
    item.comments?.length ? el('div', { class: 'message-comments' }, ...item.comments.map((c) => commentChip(c))) : null,
    el('div', { 'data-slot': 'user-message-body' },
      el('div', { 'data-slot': 'user-message-text', dir: 'auto' }, ...mentionText(item.text, item.files || []))),
    el('div', { 'data-slot': 'user-message-copy-wrapper' }, menuButton));
}

// User text with each attached @file shown as a mention.
function mentionText(text, files) {
  if (!files.length) return [text];
  const parts = [];
  let rest = text;
  for (const file of files) {
    const at = rest.indexOf('@' + file);
    if (at < 0) continue;
    parts.push(rest.slice(0, at), el('span', { class: 'mention' }, el('span', { 'data-slot': 'user-message-mention-prefix' }, '@'), file));
    rest = rest.slice(at + file.length + 1);
  }
  parts.push(rest);
  return parts;
}

// `done`: the last text of a request carries the copy button, and `meta` beside it.
function textPart(text, { streaming = false, done = false, meta = null } = {}) {
  const markdown = el('div', { 'data-component': 'markdown', id: streaming ? 'streaming-text' : undefined, html: renderMarkdown(text) });
  const copy = !done ? null : el('button', { type: 'button', class: 'icon-button small', 'aria-label': L('Sao chép phản hồi', 'Copy response'), title: L('Sao chép phản hồi', 'Copy response'), html: iconSvg('copy') });
  if (copy) copy.onclick = () => copyText(text, copy);
  return el('div', { 'data-component': 'text-part' },
    el('div', { 'data-slot': 'text-part-body' }, markdown),
    copy ? el('div', { 'data-slot': 'text-part-copy-wrapper', 'data-keep-copy-visible': true }, copy, meta) : null);
}

// Every file this session changed: from the first content before to the last content after.
function sessionDiffs(tools) {
  const byPath = new Map();
  for (const tool of tools) {
    for (const d of tool.diffs || []) {
      const first = byPath.get(d.path);
      byPath.set(d.path, { path: d.path, before: first ? first.before : d.before, after: d.after });
    }
  }
  return [...byPath.values()].filter((d) => d.before !== d.after);
}

// "N files changed" at the end of a request; off unless the setting asks for it, as in opencode.
function turnDiffs(tools, key) {
  const diffs = settings.turnDiffs ? sessionDiffs(tools) : [];
  if (!diffs.length) return null;
  return el('div', { class: 'turn-diffs' },
    el('div', { class: 'turn-diffs-head' }, filesChanged(diffs.length), changeCounts(diffs, 'standard')),
    diffList(diffs, key));
}

const filesChanged = (n) => L(`${n} tệp đã thay đổi`, `${n} ${n === 1 ? 'file' : 'files'} changed`);

// opencode's wordmark (app/src/new-session/wordmark.tsx): each letter's counter, then its stem.
const WORDMARK = [
  ['M18 30H6V18H18V30Z', 'M18 12H6V30H18V12ZM24 36H0V6H24V36Z'],
  ['M48 30H36V18H48V30Z', 'M36 30H48V12H36V30ZM54 36H36V42H30V6H54V36Z'],
  ['M84 24V30H66V24H84Z', 'M84 24H66V30H84V36H60V6H84V24ZM66 18H78V12H66V18Z'],
  ['M108 36H96V18H108V36Z', 'M108 12H96V36H90V6H108V12ZM114 36H108V12H114V36Z'],
  ['M144 30H126V18H144V30Z', 'M144 12H126V30H144V36H120V6H144V12Z'],
  ['M168 30H156V18H168V30Z', 'M168 12H156V30H168V12ZM174 36H150V6H174V36Z'],
  ['M198 30H186V18H198V30Z', 'M198 12H186V30H198V12ZM204 36H180V6H198V0H204V36Z'],
  ['M234 24V30H216V24H234Z', 'M216 12V18H228V12H216ZM234 24H216V30H234V36H210V6H234V24Z'],
];
$('wordmark').innerHTML = `<svg viewBox="0 0 234 42" fill="none">${WORDMARK.map(([weak, stem], i) => `<g opacity=".16"><path d="${weak}" fill="var(--icon-weak-base)"/><path d="${stem}" fill="var(--icon-${i < 4 ? '' : 'strong-'}base)"/></g>`).join('')}</svg>`;

// Every tool call of the session and of the subagents it started, in the order they ran.
const sessionTools = (target) => [target, ...childrenOf(target)].flatMap((s) => s.log.filter((i) => i.type === 'tool')).sort((a, b) => (a.at || 0) - (b.at || 0));

function renderTimeline(scroll = true) {
  keepCommentFocus(() => drawTimeline(scroll));
}

function drawTimeline(scroll) {
  const box = $('turns');
  box.textContent = '';
  let turn = el('div', { class: 'turn', 'data-timeline-row': 'AssistantPart' });
  let turnTools = [];
  let run = [];
  const flushRun = () => {
    if (run.length) turn.append(toolGroup(run, `g${run[0].index}`));
    run = [];
  };
  let turnNo; // a message steered into a request has no number of its own and stays in that request
  const flushTurn = (key, next) => {
    flushRun();
    if (!running || key !== 'last') turn.append(turnDiffs(turnTools, `t${key}`) ?? '');
    turnNo = next;
    if (turn.childNodes.length) box.append(turn);
    turn = el('div', { class: 'turn', 'data-timeline-row': 'AssistantPart' });
    turnTools = [];
  };
  const firstNew = renderedCount;
  session.log.forEach((item, index) => {
    const last = turn.lastChild;
    renderItem(item, index);
    if (index >= firstNew && turn.lastChild && turn.lastChild !== last) turn.lastChild.dataset.enter = '';
    if (item.type !== 'tool' && turn.lastChild) turn.lastChild.dataset.index = index;
  });
  function renderItem(item, index) {
    if (item.type === 'tool') {
      const tool = { ...item, index };
      turnTools.push(tool);
      if (item.name === 'subagent') {
        flushRun();
        turn.append(subagentCard(item, index));
        return;
      }
      if (item.name === 'question' && item.status === 'running') return; // the dock shows it
      if (item.answers) {
        flushRun();
        turn.append(questionAnswers(item, `q${index}`));
        return;
      }
      run.push(tool);
      if (item.name === 'image' && item.images?.length) {
        flushRun();
        const [{ name, url }] = item.images;
        const picture = el('img', { src: url, alt: name });
        turn.append(SHARE ? el('div', { class: 'made-image' }, picture) : el('button', { type: 'button', class: 'made-image', title: L(`Mở ${name}`, `Open ${name}`), onclick: () => openFile(name) }, picture));
      }
      return;
    }
    if (item.type === 'user') {
      flushTurn(index, item.turn ?? turnNo);
      turn.append(userMessage(item, index));
      return;
    }
    if (item.type === 'background') {
      flushTurn(index, item.turn ?? turnNo);
      turn.append(backgroundCard(item, index));
      return;
    }
    flushRun();
    if (item.type === 'assistant') {
      const next = session.log.slice(index + 1).find((i) => ['assistant', 'tool', 'user', 'background'].includes(i.type));
      const done = !item.streaming && (next ? next.type === 'user' || next.type === 'background' : !running);
      const asked = session.log.slice(0, index).findLast((i) => i.type === 'user' && i.turn === turnNo);
      turn.append(textPart(item.text, { streaming: item.streaming, done, meta: done && turnMeta(session.turns[turnNo], asked) }));
    }
    else if (item.type === 'error') turn.append(el('div', { class: 'error-row' }, item.text));
    else turn.append(el('div', { class: 'notice-row' }, item.text));
  }
  flushRun();
  flushTurn('last');
  if (!SHARE) box.append(workingLane());
  // Queued messages wait at the end, as opencode shows them: pending, and removable until delivered.
  if (running && queued.length) {
    const waiting = el('div', { class: 'turn' });
    queued.forEach((q, i) => {
      const remove = el('button', { type: 'button', class: 'icon-button small', 'aria-label': L('Bỏ tin nhắn đang chờ', 'Remove queued message'), title: L('Bỏ tin nhắn đang chờ', 'Remove queued message'), html: iconSvg('close', 12) });
      remove.onclick = () => {
        queued.splice(i, 1);
        renderTimeline(false);
      };
      waiting.append(el('div', { 'data-component': 'user-message', 'data-pending': 'true' },
        el('div', { 'data-slot': 'user-message-body' }, el('div', { 'data-slot': 'user-message-text', dir: 'auto' }, q.text || L('(ảnh)', '(image)'))),
        el('div', { 'data-slot': 'user-message-copy-wrapper' },
          el('span', { 'data-slot': 'user-message-meta-wrap' }, el('span', { 'data-slot': 'user-message-meta' }, el('span', { 'data-slot': 'user-message-pending' }, L('Đang chờ', 'Queued')))),
          remove)));
    });
    box.append(waiting);
  }
  renderedCount = session.log.length;
  if (scroll) $('timeline').scrollTop = $('timeline').scrollHeight;
  hydrateMermaid(box);
}

// opencode's live line under the turn: [what it says, the tools being written]. Empty while something else on the
// screen shows the work: text being written, a running subagent's card, a question, or the compaction notice.
function workingStatus() {
  if (!running && !childRuns.has(session.id)) return [];
  if (thinkingSince) return [L('Đang suy nghĩ', 'Thinking')];
  const last = session.log.at(-1);
  if (last?.compacting || !$('permission').hidden) return [];
  if (last?.streaming && !pendingTools.length) return [];
  if (session.log.some((item) => item.name === 'subagent' && item.status === 'running')) return [];
  return [L('Đang làm việc', 'Working'), [...new Set(pendingTools.map((name) => toolLabel(name, {})[0]))].join(', ')];
}

// It keeps its height while empty, so that the status coming and going does not move the rows around it.
function workingLane() {
  const [label, names] = workingStatus();
  const lane = el('div', { id: 'working', role: 'status', 'data-status': workingStatus().join() });
  if (!label) return lane;
  const part = (slot, ...content) => el('span', { 'data-slot': `text-shimmer-${slot}` }, ...content);
  const sweep = part('char-shimmer', label, part('sweep', part('sweep-text', label)));
  sweep.dataset.run = 'true';
  sweep.ariaHidden = 'true';
  const shimmer = el('span', { 'data-component': 'text-shimmer', 'data-active': 'true', 'aria-label': label }, part('char', part('char-base', label), sweep));
  shimmer.style.setProperty('--text-shimmer-index', (performance.now() % 1200) / 45); // goes on where the last render left it
  lane.append(shimmer, el('span', { id: 'working-detail', 'aria-hidden': String(Boolean(thinkingSince)) }, thinkingSince ? thinkingTime() : names));
  return lane;
}
const thinkingTime = () => `${Math.floor((Date.now() - thinkingSince) / 1000)}s`;
setInterval(() => thinkingSince && $('working-detail') && ($('working-detail').textContent = thinkingTime()), 1000);

// Keeps the view at the bottom while text streams, unless the user scrolled up to read.
function nearBottom() {
  const box = $('timeline');
  return box.scrollHeight - box.scrollTop - box.clientHeight < 120;
}

// The same when the dock grows or the window changes size.
let following = true;
$('timeline').addEventListener('scroll', () => (following = nearBottom()), { passive: true });
new ResizeObserver(() => following && ($('timeline').scrollTop = $('timeline').scrollHeight)).observe($('timeline'));

// While a reply streams, re-render at most once per frame and only the text being written when possible.
let streamFrame = 0;
function scheduleStreamRender() {
  if (streamFrame) return;
  streamFrame = requestAnimationFrame(() => {
    streamFrame = 0;
    const follow = nearBottom();
    const live = session.log.findLast((item) => item.streaming);
    const node = $('streaming-text');
    if (live && node && workingStatus().join() === $('working').dataset.status) node.innerHTML = renderMarkdown(live.text);
    else renderTimeline(false);
    if (follow) $('timeline').scrollTop = $('timeline').scrollHeight;
  });
}

// ---- Side panel: opencode's tabs beside the conversation. Tab ids: 'new', 'review', 'context', 'files', or 'file:<path>' ----
function openPanel(id) {
  if (page !== 'session') showPage('session');
  if (panel.open && panel.active === id) panel.open = false;
  else showPanelTab(id);
  renderPanel();
  renderHeader();
}

// "New tab" and "Open file" give their place to what is chosen in them.
function showPanelTab(id) {
  if (!panel.tabs.includes(id)) {
    const at = panel.tabs.indexOf(panel.active);
    if (at >= 0 && ['new', 'files'].includes(panel.active)) panel.tabs[at] = id;
    else panel.tabs.push(id);
  }
  if (narrow()) panel.tree = id === 'files';
  panel.active = id;
  panel.open = true;
}

const togglePanel = () => openPanel(panel.active || (SHARE ? 'review' : 'new'));

function openFile(path) {
  if (page !== 'session') showPage('session');
  showPanelTab(`file:${path}`);
  renderPanel();
  renderHeader();
}

function closePanelTab(id) {
  const at = panel.tabs.indexOf(id);
  panel.tabs.splice(at, 1);
  if (panel.active === id) panel.active = panel.tabs[at] ?? panel.tabs[at - 1] ?? null;
  if (!panel.active) panel.open = false;
  renderPanel();
  renderHeader();
}

function renderPanel() {
  keepCommentFocus(drawPanel);
}

function panelTabLabel(id, diffs) {
  if (id === 'new') return [icon('plus'), L('Tab mới', 'New tab')];
  if (id === 'review') return [icon('review'), L('Tệp đã thay đổi', 'Files Changed'), diffs.length ? el('span', { class: 'count' }, String(diffs.length)) : null];
  if (id === 'context') return [contextRing(), L('Ngữ cảnh', 'Context')];
  if (id === 'files') return [icon('folder'), L('Mở tệp', 'Open file')];
  return [fileIcon(id.slice(5)), dirAndName(id.slice(5))[1]];
}

function drawPanel() {
  const box = $('panel');
  box.hidden = !panel.open;
  if (!panel.open) return;
  const diffs = sessionDiffs(sessionTools(session));
  const button = (iconName, label, onclick) => el('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, html: iconSvg(iconName), onclick });
  box.querySelector('.panel-tabs').replaceChildren(
    ...panel.tabs.map((id) => {
      const active = id === panel.active;
      return el('div', { class: 'panel-tab', 'data-active': active },
        el('button', { type: 'button', role: 'tab', class: 'open', 'aria-selected': String(active), onclick: () => !active && openPanel(id) }, ...panelTabLabel(id, diffs)),
        el('button', { type: 'button', class: 'icon-button small close', 'aria-label': L('Đóng tab', 'Close tab'), html: iconSvg('close'), onclick: () => closePanelTab(id) }));
    }),
    ...(SHARE ? [] : [button('plus', L('Thêm tab', 'Add tab'), () => panel.active !== 'new' && openPanel('new'))]),
    el('span', { class: 'spacer' }),
    button('layout-right', L('Ẩn bảng bên', 'Hide side panel'), togglePanel));

  // A fresh container per render: a slower async render from before writes into a detached node.
  const body = el('div', { class: 'panel-content' });
  const scrolled = [...$('panel-body').querySelectorAll('[data-scroll]')].map((node) => [node.dataset.scroll, node.scrollTop]);
  $('panel-body').replaceChildren(body);
  const restoreScroll = () => {
    for (const [name, top] of scrolled) body.querySelector(`[data-scroll="${CSS.escape(name)}"]`)?.scrollTo(0, top);
  };
  if (panel.active === 'new') drawNewTab(body, diffs);
  else if (panel.active === 'review') drawReview(body, diffs);
  else if (panel.active === 'context') drawContext(body);
  else drawFiles(body, panel.active.slice(5)).then(restoreScroll);
  restoreScroll();
}

function drawNewTab(body, diffs) {
  const card = (id, iconName, label, hint, command) => el('button', { type: 'button', class: 'new-tab-card', onclick: () => openPanel(id) },
    icon(iconName), el('span', {}, label), hint ? el('span', { class: 'hint' }, hint) : null, el('span', { class: 'spacer' }), command ? keybind(combosOf(command, COMMANDS.find((c) => c.id === command).keys)[0]) : null);
  body.append(el('div', { class: 'new-tab-cards' },
    card('review', 'review', L('Xem lại', 'Review'), diffs.length ? filesChanged(diffs.length) : '', 'review.toggle'),
    card('files', 'folder', L('Mở tệp', 'Open file'), '', 'fileTree.toggle'),
    card('context', 'status', L('Ngữ cảnh', 'Context'), contextUsed() ? L(`${formatTokens(contextUsed())} token`, `${formatTokens(contextUsed())} tokens`) : '')));
}

// The frame opencode gives its review and file tabs: a tree on the left that folds away, the content on the right.
// `tree(rows, query)` fills in the rows.
function reviewFrame(body, title, extra, tree, preview) {
  const label = L('Cây tệp', 'File tree');
  const toggleTree = el('button', { type: 'button', class: 'icon-button wide', 'aria-expanded': String(panel.tree), 'aria-pressed': String(panel.tree), 'aria-label': label, title: label, html: iconSvg('filetree'), onclick: () => {
    panel.tree = !panel.tree;
    renderPanel();
  } });
  const viewport = el('div', { 'data-slot': 'session-review-v2-sidebar-viewport', 'data-scroll': 'tree' });
  let latest = 0; // a slow listing for an older filter is dropped
  const drawTree = async () => {
    const mine = ++latest;
    const rows = el('div', { class: 'tree' });
    await tree(rows, panel.filter.trim());
    if (mine === latest) viewport.replaceChildren(rows);
  };
  const filter = el('input', { type: 'search', placeholder: L('Lọc tệp', 'Filter files'), 'aria-label': L('Lọc tệp', 'Filter files'), autocomplete: 'off', oninput: () => {
    panel.filter = filter.value;
    drawTree();
  } });
  filter.value = panel.filter;
  body.append(el('div', { 'data-component': 'session-review-v2', 'data-sidebar-toggle': true, 'data-sidebar-toggle-gap': '10', 'data-sidebar-collapsed': !panel.tree },
    el('div', { 'data-slot': 'session-review-v2-sidebar-toggle' }, toggleTree),
    el('div', { 'data-slot': 'session-review-v2-body' },
      panel.tree ? el('div', { 'data-component': 'session-review-v2-sidebar-root' }, el('aside', { 'data-slot': 'session-review-v2-sidebar', style: '--session-review-v2-sidebar-width:240px' },
        el('div', { 'data-slot': 'session-review-v2-sidebar-header' }, el('div', { 'data-slot': 'session-review-v2-sidebar-title' }, title), extra),
        el('div', { 'data-slot': 'session-review-v2-sidebar-filter' }, el('label', { class: 'search-box' }, icon('magnifying-glass'), filter)),
        el('div', { 'data-slot': 'session-review-v2-sidebar-tree' }, viewport))) : null,
      el('div', { 'data-slot': 'session-review-v2-preview' }, ...preview))));
  return panel.tree ? drawTree() : Promise.resolve();
}

const emptyPreview = (iconName, title, text) => el('div', { 'data-slot': 'session-review-v2-empty-changes' }, icon(iconName, 20),
  el('div', { 'data-slot': 'session-review-v2-empty-changes-title' }, title), el('div', { 'data-slot': 'session-review-v2-empty-changes-description' }, text));

const fileTitle = (path, status) => {
  const [dir, name] = dirAndName(path);
  return el('div', { 'data-slot': 'session-review-v2-file-title' }, status, fileIcon(path), el('span', { 'data-slot': 'session-review-v2-file-name' }, name), el('span', { 'data-slot': 'session-review-v2-file-path' }, dir));
};

function fileStatus(diff) {
  const type = diff.before === null ? 'added' : diff.after === null ? 'deleted' : 'modified';
  return el('span', { 'data-slot': 'session-review-v2-file-status', 'data-type': type }, type[0]);
}

function drawReview(body, files) {
  const diffs = files.sort((a, b) => (a.path < b.path ? -1 : 1)); // folder by folder, as the tree shows them
  if (!diffs.length) return body.append(emptyPreview('review', L('Chưa có thay đổi nào', 'No changes yet'), L('Tệp AI sửa trong phiên này hiện ở đây', 'Files the agent edits show here')));
  const at = Math.max(0, diffs.findIndex((d) => d.path === panel.diff));
  const diff = diffs[at];
  const select = (path) => {
    panel.diff = path;
    if (narrow()) panel.tree = false;
    renderPanel();
  };
  const step = (by, iconName, label) => el('button', { type: 'button', class: 'icon-button wide', 'aria-label': label, title: label, disabled: !diffs[at + by], html: iconSvg(iconName), onclick: () => select(diffs[at + by].path) });
  reviewFrame(body, L('Thay đổi của phiên', 'Session changes'), changeCounts(diffs),
    (rows, query) => {
      let folder = '';
      for (const d of diffs.filter((x) => score(x.path, query) > 0)) {
        const [dir, name] = dirAndName(d.path);
        if (dir && dir !== folder) rows.append(el('div', { class: 'tree-row folder' }, icon('chevron-down'), el('span', { class: 'tree-name' }, dir.slice(0, -1))));
        folder = dir;
        rows.append(el('button', { type: 'button', class: 'tree-row', style: `--depth:${dir ? 1 : 0}`, 'aria-current': d === diff ? 'true' : undefined, onclick: () => select(d.path) }, fileIcon(d.path), el('span', { class: 'tree-name' }, name), fileStatus(d)));
      }
    },
    [
      el('div', { 'data-slot': 'session-review-v2-toolbar' },
        el('div', { 'data-slot': 'session-review-v2-toolbar-group' }, step(-1, 'arrow-left', L('Tệp trước', 'Previous file')), step(1, 'arrow-right', L('Tệp tiếp theo', 'Next file'))),
        diffControls()),
      el('div', { 'data-slot': 'session-review-v2-file-header' }, fileTitle(diff.path, fileStatus(diff)), el('div', { 'data-slot': 'session-review-v2-file-diff' }, changeCounts([diff]))),
      el('div', { 'data-slot': 'session-review-v2-diff-scroll', 'data-scroll': diff.path }, (diffStyle === 'split' && !narrow() ? splitDiff : unifiedDiff)(diff, `review/${diff.path}`, panel.allLines ? Infinity : 3)),
    ]);
}

// What opencode's Context tab lists about the session.
function drawContext(body) {
  const total = sessionUsage();
  const info = modelInfo();
  const used = contextUsed();
  const number = (n) => n.toLocaleString(LANG);
  const when = (ts) => new Date(ts).toLocaleString(LANG, { dateStyle: 'medium', timeStyle: 'short' });
  const count = (type) => session.log.filter((i) => i.type === type).length;
  const stats = [
    [L('Phiên', 'Session'), session.title || L('Phiên mới', 'New session')],
    [L('Tin nhắn', 'Messages'), number(count('user') + count('assistant'))],
    [L('Nhà cung cấp', 'Provider'), info?.provider || '—'],
    [L('Mô hình', 'Model'), info?.name || session.model || '—'],
    [L('Giới hạn ngữ cảnh', 'Context limit'), number(contextLimit())],
    [L('Ngữ cảnh đang dùng', 'Context used'), number(used)],
    [L('Mức sử dụng', 'Usage'), `${Math.round((used / contextLimit()) * 100)}%`],
    [L('Token đầu vào', 'Input tokens'), number(total.input)],
    [L('Token đầu ra', 'Output tokens'), number(total.output)],
    [L('Token bộ nhớ đệm', 'Cached tokens'), number(total.cached)],
    [L('Tin nhắn người dùng', 'User messages'), number(count('user'))],
    [L('Tin nhắn trợ lý', 'Assistant messages'), number(count('assistant'))],
    [L('Tổng chi phí', 'Total cost'), total.cost || total.priced ? (total.priced ? '' : '≥ ') + formatCost(total.cost) : '—'],
    [L('Phiên được tạo', 'Session created'), when(session.created)],
    [L('Hoạt động gần nhất', 'Last activity'), when(session.updated)],
  ];
  body.append(el('div', { class: 'context-page', 'data-scroll': 'context' },
    el('dl', {}, ...stats.map(([label, value]) => el('div', {}, el('dt', {}, label), el('dd', {}, value)))),
    session.messages?.length ? el('h3', {}, L('Tin nhắn thô', 'Raw messages')) : null,
    ...(session.messages || []).map((message, i) => {
      const key = `raw/${session.id}/${i}`;
      const open = expanded.has(key);
      return el('div', { class: 'raw-message' },
        el('button', { type: 'button', 'aria-expanded': String(open), onclick: () => toggle(key, renderPanel) }, message.role, el('span', { class: 'hint' }, `#${i + 1}`), el('span', { class: 'spacer' }), icon(open ? 'chevron-down' : 'chevron-right')),
        open ? el('pre', { class: 'tool-output' }, JSON.stringify(message, null, 2).slice(0, 20000)) : null);
    }),
    SHARE ? null : el('div', {}, el('button', { type: 'button', class: 'button', onclick: () => exportSession() }, L('Xuất phiên', 'Export session')))));
}

// The folder's tree beside one file, or beside an invitation to pick one.
async function drawFiles(body, path) {
  if (!root) return body.append(emptyPreview('folder', NO_FOLDER, session.folder ? L('Cho phép mở thư mục để xem tệp', 'Allow access to the folder to see its files') : L('Tệp AI tạo sẽ hiện ở đây', 'Files the agent makes show here')));
  const name = session.folderName || L('Tệp của phiên', 'Session files');
  const tree = async (rows, query) => {
    if (!query) return renderTree(rows, '', 0, path);
    const found = (await getFileList()).map((file) => ({ file, rank: score(file, query) })).filter((f) => f.rank > 0).sort((a, b) => b.rank - a.rank).slice(0, 100);
    rows.append(...found.map(({ file }) => {
      const [dir, name] = dirAndName(file);
      return el('button', { type: 'button', class: 'tree-row', 'aria-current': file === path ? 'true' : undefined, onclick: () => openFile(file) }, fileIcon(file), el('span', { class: 'tree-name' }, name), el('span', { class: 'hint' }, dir.slice(0, -1)));
    }));
  };
  if (!path) return reviewFrame(body, name, null, tree, [emptyPreview('folder', L('Mở tệp', 'Open file'), L('Chọn một tệp để mở', 'Select a file to open'))]);
  const view = el('div', { class: 'file-view', 'data-scroll': path });
  const mention = el('button', { type: 'button', class: 'button', onclick: () => insertAtCaret(`@${path} `) }, L('Thêm vào ngữ cảnh', 'Add to context'));
  const save = el('button', { type: 'button', class: 'button', onclick: () => fileAt(root, path).then((file) => download(file, file.name), (e) => toast(e.message)) }, L('Tải về', 'Download'));
  await Promise.all([
    reviewFrame(body, name, null, tree, [el('div', { 'data-slot': 'session-review-v2-toolbar' }, fileTitle(path), save, mention), view]),
    renderFileView(view, path),
  ]);
}

async function renderTree(container, path, depth, current) {
  let entries;
  try {
    entries = await listDir(root, path);
  } catch (e) {
    container.append(el('div', { class: 'panel-empty' }, e.message));
    return;
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path ? `${path}/${entry.name}` : entry.name;
    const key = `tree/${full}`;
    const folder = entry.kind === 'directory';
    const open = expanded.has(key);
    container.append(el('button', { type: 'button', class: 'tree-row', style: `--depth:${depth}`, 'aria-expanded': folder ? String(open) : undefined, 'aria-current': full === current ? 'true' : undefined, onclick: () => (folder ? toggle(key, renderPanel) : openFile(full)) },
      folder ? icon(open ? 'chevron-down' : 'chevron-right') : fileIcon(full), el('span', { class: 'tree-name' }, entry.name)));
    if (folder && open) await renderTree(container, full, depth + 1, current);
  }
}

async function renderFileView(container, path) {
  let text;
  try {
    if (isImagePath(path)) {
      const url = URL.createObjectURL(await readContent(root, path));
      const free = () => URL.revokeObjectURL(url);
      container.append(el('img', { class: 'file-image', src: url, alt: path, onload: free, onerror: free }));
      return;
    }
    text = await readText(root, path);
  } catch (e) {
    container.append(el('div', { class: 'panel-empty' }, e.message));
    return;
  }
  if (text.slice(0, 8000).includes('\u0000')) {
    container.append(el('div', { class: 'panel-empty' }, L('Tệp nhị phân, không hiển thị được', 'Binary file, cannot be shown')));
    return;
  }
  const code = el('div', { class: 'file-code' });
  highlightLines(text.slice(0, 400000), languageOf(path)).forEach((line, i) => code.append(el('div', { class: 'line' }, el('span', { class: 'no' }, String(i + 1)), el('code', { html: line || ' ' }))));
  container.append(code);
}

// ---- Composer: / commands, @ files, images, agent ----
// Everything the app can be told to do: `name` makes it a slash command, `keys` is its default shortcut. Ids and keys
// are opencode's, except where the browser keeps the key for itself (Ctrl+T, Ctrl+N) or the key is too useful (Ctrl+R).
const COMMANDS = [
  { id: 'home.open', keys: 'mod+shift+h', icon: 'sessions-stack', description: L('Trang chủ', 'Home'), run: () => showPage('home') },
  { id: 'command.palette', keys: 'mod+k', icon: 'magnifying-glass', description: L('Tìm kiếm tệp, lệnh và phiên', 'Search files, commands and sessions'), run: () => openPalette() },
  { id: 'session.new', name: 'new', keys: 'alt+n', icon: 'new-session', description: L('Phiên mới', 'New session'), run: () => startNewSession() },
  { id: 'session.compact', name: 'compact', description: L('Tóm tắt phiên để giảm kích thước ngữ cảnh', 'Summarize the session to reduce context size'), run: () => compactNow() },
  { id: 'session.autocompact', name: 'autocompact', args: true, description: L('Đặt mức tự nén ngữ cảnh, vd: /autocompact 400k, /autocompact off', 'Set when the context is compacted, e.g. /autocompact 400k, /autocompact off'), run: (arg) => setAutoCompact(arg) },
  { id: 'session.undo', name: 'undo', description: L('Hoàn tác tin nhắn cuối cùng', 'Undo the last message'), run: () => undoLast() },
  { id: 'session.redo', name: 'redo', description: L('Làm lại tin nhắn đã hoàn tác gần đây nhất', 'Redo the last undone message'), run: () => redo() },
  { id: 'session.export', name: 'export', description: L('Xuất toàn bộ bản ghi phiên dưới dạng JSON', 'Export the whole session as JSON'), run: () => exportSession() },
  { id: 'session.import', name: 'import', description: L('Nhập phiên từ tệp JSON đã xuất', 'Import a session from an exported JSON file'), run: () => $('import-input').click() },
  { id: 'session.share', name: 'share', description: L('Chia sẻ phiên bằng liên kết công khai', 'Share the session with a public link'), run: () => openShare() },
  { id: 'session.rename', name: 'rename', keys: 'f2', description: L('Đổi tên phiên', 'Rename the session'), run: () => renameSession() },
  { id: 'session.archive', name: 'archive', keys: 'mod+shift+s', icon: 'archive', description: L('Lưu trữ phiên', 'Archive the session'), run: () => toggleArchive(session) },
  { id: 'sessions.search', name: 'sessions', keys: 'mod+shift+f', icon: 'magnifying-glass', description: L('Tìm kiếm phiên', 'Search sessions'), run: () => openPalette('sessions') },
  { id: 'session.previous', keys: 'alt+arrowup', description: L('Phiên trước', 'Previous session'), run: () => stepSession(-1) },
  { id: 'session.next', keys: 'alt+arrowdown', description: L('Phiên tiếp theo', 'Next session'), run: () => stepSession(1) },
  { id: 'tab.closeSession', keys: 'mod+alt+w', description: L('Đóng tab', 'Close tab'), run: () => closeTab(session.id) },
  { id: 'tab.reopenClosed', keys: 'alt+shift+t', description: L('Mở lại tab đã đóng', 'Reopen closed tab'), run: () => reopenTab() },
  { id: 'message.previous', keys: 'mod+alt+[', description: L('Tin nhắn trước', 'Previous message'), run: () => stepMessage(-1) },
  { id: 'message.next', keys: 'mod+alt+]', description: L('Tin nhắn tiếp theo', 'Next message'), run: () => stepMessage(1) },
  { id: 'model.choose', name: 'models', keys: "mod+'", icon: 'models', description: L('Chọn một mô hình khác', 'Choose another model'), run: () => openModelDialog() },
  { id: 'model.variant.cycle', name: 'variants', keys: 'mod+shift+d', icon: 'brain', description: L('Chuyển sang mức nỗ lực tiếp theo', 'Switch to the next effort level'), run: () => cycleEffort() },
  { id: 'agent.cycle', name: 'agent', keys: 'mod+.', description: L('Chuyển sang tác nhân tiếp theo', 'Switch to the next agent'), run: () => cycleAgent() },
  { id: 'agent.cycle.reverse', keys: 'mod+shift+.', description: L('Chuyển về tác nhân trước', 'Switch to the previous agent'), run: () => cycleAgent(-1) },
  { id: 'file.attach', keys: 'mod+u', icon: 'paperclip', description: L('Đính kèm ảnh', 'Attach images'), run: () => $('file-input').click() },
  { id: 'input.focus', keys: 'ctrl+l', description: L('Đến ô nhập', 'Focus the input'), run: () => $('input').focus() },
  { id: 'prompt.stop', keys: 'escape,ctrl+g', icon: 'stop', description: L('Dừng AI', 'Stop the agent'), run: () => stopAll() },
  { id: 'project.open', keys: 'mod+o', icon: 'folder', description: L('Mở thư mục', 'Open folder'), run: () => changeFolder() },
  { id: 'project.add', icon: 'folder-add-left', description: L('Thêm dự án', 'Add project'), run: () => addProject() },
  { id: 'file.open', keys: 'mod+p', icon: 'open-file', description: L('Tìm và mở tệp', 'Find and open a file'), run: () => openPalette('files') },
  { id: 'panel.toggle', keys: 'mod+alt+b', icon: 'layout-right', description: L('Bật/tắt bảng bên', 'Toggle the side panel'), run: () => togglePanel() },
  { id: 'review.toggle', keys: 'mod+alt+r', icon: 'review', description: L('Xem lại thay đổi', 'Review changes'), run: () => openPanel('review') },
  { id: 'fileTree.toggle', keys: 'mod+alt+p,mod+\\', icon: 'filetree', description: L('Mở tệp từ cây thư mục', 'Open a file from the tree'), run: () => openPanel('files') },
  { id: 'permissions.autoaccept', keys: 'mod+shift+a', icon: 'shield', description: L('Bật/tắt hỏi trước khi sửa tệp', 'Toggle asking before file edits'), run: () => toggleAsk() },
  { id: 'mcp.toggle', name: 'mcp', keys: 'mod+;', icon: 'mcp', description: L('Plugin: kết nối MCP và kỹ năng', 'Plugins: MCP connectors and skills'), run: () => openSettings('plugins') },
  { id: 'provider.connect', icon: 'providers', description: L('Kết nối nhà cung cấp', 'Connect a provider'), run: () => openSettings('providers') },
  { id: 'settings.open', keys: 'mod+comma', icon: 'settings-gear', description: L('Cài đặt', 'Settings'), run: () => openSettings() },
].filter((c) => account?.owner || !['mcp.toggle', 'provider.connect'].includes(c.id)); // only the owner has these pages
const BUILTIN_COMMANDS = COMMANDS.filter((c) => c.name);

// Away from a session, only what does not act on the one left open behind.
const ANYWHERE = new Set(['home.open', 'command.palette', 'session.new', 'session.import', 'sessions.search', 'session.previous', 'session.next', 'tab.reopenClosed', 'prompt.stop', 'project.open', 'project.add', 'permissions.autoaccept', 'mcp.toggle', 'provider.connect', 'settings.open']);
const available = (command) => page === 'session' || ANYWHERE.has(command.id);

const keysOf = (command) => combosOf(command.id, command.keys).map(formatCombo).join(', ');

// Buttons that run a command say so, with its current shortcut.
function labelButtons() {
  const buttons = {
    'open-home': 'home.open', 'search-sessions': 'sessions.search', 'new-tab': 'session.new', 'add-project': 'project.add', model: 'model.choose', effort: 'model.variant.cycle',
    stop: 'prompt.stop', 'pick-folder': 'project.open', 'toggle-panel': 'panel.toggle',
  };
  for (const [button, id] of Object.entries(buttons)) {
    const command = COMMANDS.find((c) => c.id === id);
    const keys = keysOf(command);
    $(button).title = command.description + (keys ? ` (${keys})` : '');
    if (!$(button).textContent.trim()) $(button).setAttribute('aria-label', command.description);
  }
}

// Claude Code's /autocompact: with a number of tokens (or off) it sets the threshold, alone it tells what it is.
function setAutoCompact(arg) {
  const describe = () => (settings.autoCompact
    ? L(`Tự nén khi ngữ cảnh vượt ${formatTokens(compactAt())} token.`, `Compacts when the context passes ${formatTokens(compactAt())} tokens.`)
    : L(`Tự nén đã tắt: chỉ nén khi ngữ cảnh gần đầy (${formatTokens(compactAt())} token).`, `Auto-compact is off: compacts only when the context is nearly full (${formatTokens(compactAt())} tokens).`));
  if (arg !== undefined) {
    const tokens = parseTokens(arg);
    if (tokens === null) return toast(L('Dùng: /autocompact 400k, /autocompact 250000 hoặc /autocompact off (ít nhất 10k).', 'Use: /autocompact 400k, /autocompact 250000 or /autocompact off (10k at least).'));
    settings.autoCompact = tokens;
    saveSettings();
  }
  toast(describe());
}

function toggleAsk() {
  settings.ask = !settings.ask;
  saveSettings();
  approvals.clear();
  toast(settings.ask ? L('AI sẽ hỏi trước khi sửa tệp', 'The agent asks before editing files') : L('AI sửa tệp không cần hỏi', 'The agent edits files without asking'));
}

let toastTimer = 0;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 2500);
}

// Along the tabs.
async function stepSession(step) {
  const next = sessions.find((s) => s.id === openTabs[openTabs.indexOf(session.id) + step]);
  if (next) await openSession(next);
}

function stepMessage(step) {
  const box = $('timeline');
  const top = box.getBoundingClientRect().top;
  const offsets = [...document.querySelectorAll('#turns [data-component="user-message"]')].map((node) => node.getBoundingClientRect().top - top - 16);
  const target = step > 0 ? offsets.find((y) => y > 4) : offsets.findLast((y) => y < -4);
  if (target !== undefined) box.scrollBy({ top: target, behavior: 'smooth' });
}

function allCommands() {
  return [
    ...BUILTIN_COMMANDS,
    ...config.commands.map((c) => ({ ...c, template: true })),
    ...customCommands.map((c) => ({ ...c, template: true, custom: true })),
    ...skillsOf(project).map((s) => ({ name: s.id, description: s.description, template: true, skill: true })),
  ];
}

// Fuzzy match: every query character in order; earlier and basename matches rank first.
function score(text, query) {
  if (!query) return 1;
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  const at = t.indexOf(q);
  if (at >= 0) return 1000 - at - (t.split('/').at(-1).startsWith(q) ? 0 : 100);
  let i = 0;
  for (const ch of t) if (ch === q[i]) i++;
  return i === q.length ? 100 - t.length / 100 : 0;
}

async function updatePopup() {
  const input = $('input');
  const before = input.value.slice(0, input.selectionStart);
  const slash = input.value.match(/^\/(\S*)$/);
  const at = before.match(/(?:^|\s)@([^\s@]*)$/);
  if (slash) {
    const items = allCommands().map((c) => ({ ...c, rank: score(c.name, slash[1]) })).filter((c) => c.rank > 0).sort((a, b) => b.rank - a.rank);
    popup = { kind: 'command', items, index: 0 };
  } else if (at) {
    const query = at[1];
    const items = (await getFileList()).map((path) => ({ path, rank: score(path, query) })).filter((f) => f.rank > 0).sort((a, b) => b.rank - a.rank).slice(0, 50);
    popup = { kind: 'file', items, index: 0, start: input.selectionStart - query.length - 1 };
  } else {
    popup = null;
  }
  renderPopup();
}

function renderPopup() {
  const box = $('popup');
  box.textContent = '';
  box.hidden = !popup;
  if (!popup) return;
  if (!popup.items.length) {
    box.append(el('div', { class: 'popup-empty' }, popup.kind === 'command' ? L('Không có lệnh phù hợp', 'No matching commands') : L('Không tìm thấy tệp', 'No files found')));
    return;
  }
  popup.items.forEach((item, i) => {
    const row = popup.kind === 'command'
      ? el('div', { class: 'popup-row', role: 'option', 'aria-selected': String(i === popup.index) },
        el('span', { class: 'popup-name' }, '/' + item.name), el('span', { class: 'popup-desc' }, item.description || ''), el('span', { class: 'spacer' }),
        item.skill ? el('span', { class: 'popup-badge' }, L('kỹ năng', 'skill')) : item.custom ? el('span', { class: 'popup-badge' }, L('dự án', 'project')) : item.id ? keybind(combosOf(item.id, item.keys)[0]) : null)
      : el('div', { class: 'popup-row', role: 'option', 'aria-selected': String(i === popup.index) },
        fileIcon(item.path), el('span', { class: 'popup-dir' }, dirAndName(item.path)[0]), el('span', { class: 'popup-name' }, dirAndName(item.path)[1]));
    row.onmousedown = (e) => {
      e.preventDefault();
      popup.index = i;
      choosePopup();
    };
    box.append(row);
  });
  box.children[popup.index]?.scrollIntoView({ block: 'nearest' });
}

function choosePopup() {
  const item = popup?.items[popup.index];
  if (!item) return;
  const input = $('input');
  if (popup.kind === 'command') {
    popup = null;
    renderPopup();
    input.value = item.run ? '' : `/${item.name} `;
    renderSend();
    if (item.run) item.run();
    else input.focus();
    return;
  }
  const end = input.selectionStart;
  input.value = `${input.value.slice(0, popup.start)}@${item.path} ${input.value.slice(end)}`;
  const caret = popup.start + item.path.length + 2;
  input.setSelectionRange(caret, caret);
  popup = null;
  renderPopup();
  input.focus();
}

function insertAtCaret(text) {
  const input = $('input');
  const start = input.selectionStart ?? input.value.length;
  input.value = input.value.slice(0, start) + text + input.value.slice(input.selectionEnd ?? start);
  input.focus();
  input.setSelectionRange(start + text.length, start + text.length);
  renderSend();
}

async function addImages(files) {
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    if (file.size > MAX_IMAGE_BYTES) {
      showError(L(`Ảnh ${file.name} lớn hơn 5 MB`, `Image ${file.name} is larger than 5 MB`));
      continue;
    }
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    attachments.push({ name: file.name || L('ảnh', 'image'), url });
  }
  renderAttachments();
}

// Tab cycles the primary agents: Build, Plan, then the project's own.
function cycleAgent(step = 1) {
  const ids = project.primary.map((a) => a.id);
  return chooseAgent(ids[(ids.indexOf(session.agent) + step + ids.length) % ids.length]);
}

async function chooseAgent(id) {
  session.agent = id;
  session.model = resolveModel(primaryAgent().model) || session.model;
  await save();
  renderHeader();
}

// ---- Search palette ----
let paletteItems = [];
let paletteIndex = 0;
let paletteScope = 'all'; // or 'sessions', 'files'

async function openPalette(scope = 'all') {
  paletteScope = scope;
  paletteIndex = 0;
  $('palette-input').value = '';
  $('palette-input').placeholder = {
    all: L('Tìm kiếm tệp, lệnh và phiên', 'Search files, commands and sessions'),
    sessions: L('Tìm theo tên hoặc nội dung phiên', 'Search sessions by title or content'),
    files: L('Tìm tệp', 'Search files'),
  }[scope];
  $('palette').showModal();
  await renderPalette();
}

async function renderPalette() {
  const query = $('palette-input').value.trim();
  const commands = COMMANDS.filter((c) => c.id !== 'command.palette' && available(c))
    .map((c) => ({ group: L('Lệnh', 'Commands'), label: c.description, hint: c.name && '/' + c.name, combo: combosOf(c.id, c.keys)[0], run: c.run }));
  const all = paletteScope === 'all';
  const recent = [...sessions].sort((a, b) => b.updated - a.updated);
  const sessionItems = recent.filter((s) => s.title).map((s) => ({ group: L('Phiên', 'Sessions'), label: s.title, hint: s.folderName, session: s, run: () => openSession(s) }));
  const files = (query && all) || paletteScope === 'files' ? (await getFileList()).map((path) => ({ group: L('Tệp', 'Files'), label: path, file: path, run: () => openFile(path) })) : [];
  const best = (items) => items
    .map((item) => ({ ...item, rank: score(item.label + ' ' + (item.hint || ''), query) }))
    .filter((item) => item.rank > 0)
    .sort((a, b) => (query ? b.rank - a.rank : 0))
    .slice(0, query && all ? 15 : 60);
  // What was said in each session, for a query long enough to mean something.
  const found = query.length < 2 || paletteScope === 'files' ? [] : recent.map((s) => ({ s, hit: findInSession(s, query) })).filter(({ hit }) => hit).slice(0, 30)
    .map(({ s, hit }) => ({ group: L('Nội dung phiên', 'Session content'), label: hit.snippet, hint: s.title, session: s, run: () => openAt(s, hit.index) }));
  paletteItems = [...(all ? best(commands) : []), ...(paletteScope === 'files' ? [] : best(sessionItems)), ...best(files), ...found];
  paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
  const list = $('palette-list');
  list.textContent = '';
  if (!paletteItems.length) list.append(el('div', { class: 'popup-empty' }, L('Không tìm thấy kết quả nào', 'No results found')));
  let group = '';
  paletteItems.forEach((item, i) => {
    if (item.group !== group) {
      group = item.group;
      list.append(el('div', { class: 'palette-group' }, group));
    }
    const row = el('div', { class: 'popup-row', role: 'option', 'aria-selected': String(i === paletteIndex) },
      item.file ? fileIcon(item.file) : item.session ? avatar(item.session.folderName) : null, el('span', { class: 'popup-name' }, item.label), el('span', { class: 'popup-desc' }, item.hint || ''), el('span', { class: 'spacer' }),
      item.session ? el('span', { class: 'age' }, age(item.session.updated)) : keybind(item.combo));
    row.onclick = () => runPalette(i);
    list.append(row);
  });
  list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}

// Opens a session at one of its messages.
async function openAt(target, index) {
  if (target !== session || page !== 'session') await openSession(target);
  const node = document.querySelector(`#turns [data-index="${index}"]`);
  node?.scrollIntoView({ block: 'center' });
  node?.classList.add('found');
  setTimeout(() => node?.classList.remove('found'), 1600);
}

function runPalette(i) {
  const item = paletteItems[i];
  $('palette').close();
  item?.run();
}

// ---- Model picker (opencode's "Choose a model" dialog) and reasoning effort ----
let modelItems = [];
let modelIndex = 0;

function openModelDialog() {
  if (running) return;
  $('model-search').value = '';
  modelIndex = Math.max(0, config.info.findIndex((m) => m.id === session.model));
  $('model-dialog').showModal();
  renderModelList();
  // A tab open for long still has the models of when it opened: the server asks the providers again every 5 minutes.
  if (Date.now() - config.at > 5 * 60_000) loadConfig().then(() => $('model-dialog').open && renderModelList(), () => {});
}

const formatContext = (tokens) => (tokens >= 1e6 ? `${+(tokens / 1e6).toFixed(1)}M` : `${Math.round(tokens / 1000)}K`);

function renderModelList() {
  const query = $('model-search').value.trim();
  // Providers stay together, in the server's order; a search ranks the models inside each.
  const order = [...new Set(config.info.map((m) => m.provider))];
  modelItems = config.info
    .map((m) => ({ ...m, rank: score(`${m.name} ${m.id}`, query) }))
    .filter((m) => m.rank > 0)
    .sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider) || (query ? b.rank - a.rank : 0));
  modelIndex = Math.min(modelIndex, Math.max(0, modelItems.length - 1));
  const list = $('model-list');
  list.textContent = '';
  if (!modelItems.length) {
    list.append(el('div', { class: 'popup-empty' }, L('Không có kết quả mô hình', 'No model results')));
    return;
  }
  modelItems.forEach((m, i) => {
    if (m.provider !== modelItems[i - 1]?.provider) list.append(el('div', { class: 'palette-group' }, m.provider));
    const row = el('div', { class: 'popup-row model-row', role: 'option', 'aria-selected': String(i === modelIndex) },
      el('span', { class: 'model-check', html: m.id === session.model ? iconSvg('check') : '' }),
      el('span', { class: 'popup-name' }, m.name), el('span', { class: 'spacer' }),
      m.images ? el('span', { class: 'hint', title: L('Nhận ảnh', 'Accepts images'), html: iconSvg('outline-photo', 14) }) : null,
      m.efforts.length ? el('span', { class: 'hint', title: L('Mức suy luận: ', 'Reasoning effort: ') + m.efforts.join(', '), html: iconSvg('outline-brain', 14) }) : null,
      el('span', { class: 'hint' }, formatContext(m.context)));
    row.onclick = () => chooseModel(m.id);
    list.append(row);
  });
  list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}

async function chooseModel(id) {
  $('model-dialog').close();
  session.model = id;
  await save();
  renderHeader();
  $('input').focus();
}

// undefined is the model's own default.
const effortChoices = () => [undefined, ...(modelInfo()?.efforts || [])];

function cycleEffort() {
  const choices = effortChoices();
  if (choices.length > 1 && !running) return chooseEffort(choices[(choices.indexOf(session.effort) + 1) % choices.length]);
}

async function chooseEffort(effort) {
  session.effort = effort;
  await save();
  renderHeader();
}

// ---- Sessions ----

function addSession(from) {
  const fresh = newSession(from);
  sessions.unshift(fresh);
  return fresh;
}

// `show` false keeps Home in front, with `target` standing in for a session no tab has.
async function openSession(target, show = true) {
  if (target === session && show) showPage('session');
  if (running) return;
  session = target;
  session.redo ??= [];
  session.agent ??= 'build';
  root = null;
  project = emptyProject();
  instructions = '';
  customCommands = [];
  fileList = null;
  comments = [];
  draft = null;
  renderAttachments();
  panel = newPanel();
  renderedCount = session.log.length;
  sessionStorage.setItem('session', session.id);
  if (show) showTab(session);
  showPage(show ? 'session' : 'home');
  if (session.folder) root = (await hasPermission(session.folder, false)) ? session.folder : null;
  else if (session.scratch) root = await scratchFolder(session.scratch).catch(() => null);
  if (root) await loadProject();
  renderAll();
  flushInbox();
}

async function deleteSession(target) {
  const children = childrenOf(target);
  const onlyHere = target.scratch && !sessions.some((s) => s.scratch === target.scratch && s !== target && !children.includes(s));
  const extra = children.length ? L(` và ${children.length} phiên con`, ` and ${children.length} child session(s)`) : '';
  if (running || !confirm(L(`Xóa phiên "${target.title || L('Phiên mới', 'New session')}"${extra}? Phiên bị xóa khỏi server và mọi máy. ${onlyHere ? 'Các tệp AI tạo trong phiên không có thư mục này cũng bị xóa.' : 'Tệp trong thư mục không bị ảnh hưởng.'}`, `Delete the session "${target.title || 'New session'}"${extra}? It is deleted from the server and every device. ${onlyHere ? 'The files made in this session without a folder are deleted too.' : 'Files in the folder are not affected.'}`))) return;
  for (const s of [target, ...children]) {
    childRuns.get(s.id)?.abort();
    await sync.remove(s.id);
  }
  await dropSessions([target, ...children]);
  for (const s of [target, ...children]) if (s.share) await request(`/api/share?id=${s.share}`, undefined, undefined, 'DELETE').catch((e) => alert(L(`Chưa hủy được liên kết chia sẻ: ${e.message}`, `The share link is still up: ${e.message}`)));
  await sync.sync();
  if (sync.waiting()) toast(L('Đã xóa trên máy này. Server sẽ xóa khi kết nối lại.', 'Deleted here. The server deletes it once it can be reached.'));
}

// Takes sessions off the screen and out of this browser, with the files of those that had no folder.
async function dropSessions(targets) {
  const at = openTabs.indexOf(session.id);
  sessions = sessions.filter((s) => !targets.includes(s));
  openTabs = openTabs.filter((id) => sessions.some((s) => s.id === id));
  for (const s of targets) {
    await db.remove(s.id);
    if (s.scratch && !sessions.some((other) => other.scratch === s.scratch)) await (await scratchFolder()).removeEntry(s.scratch, { recursive: true }).catch(() => {});
  }
  if (targets.includes(session)) await leaveSession(at);
  else renderAll();
}

async function startNewSession(from = session) {
  if (running) return;
  await openSession(addSession(from));
  $('input').focus();
}

// A folder chosen on Home opens in a session of its own.
async function addProject() {
  if (running) return;
  if (!window.showDirectoryPicker) return toast(NO_PICKER);
  let folder;
  try {
    folder = await showDirectoryPicker({ mode: 'readwrite' });
  } catch (e) {
    return e.name === 'AbortError' ? undefined : toast(e.message);
  }
  await startNewSession({ ...session, folder, folderName: folder.name || L('thư mục', 'folder') });
}

async function compactNow() {
  if (running || !session.messages.length) return;
  running = new AbortController();
  renderAll();
  try {
    await compact(false);
  } catch (e) {
    session.log.push(e.name === 'AbortError' ? { type: 'notice', text: L('Đã dừng', 'Stopped') } : { type: 'error', text: e.message });
  } finally {
    running = null;
    await save();
    renderAll();
  }
}

function renderAll() {
  renderTabs();
  renderSessions();
  renderHeader();
  renderTodos();
  renderTimeline();
  renderPanel();
}

// ---- Tooltips (opencode's tooltip-v2): a title attribute becomes a styled tooltip ----
let tooltipTimer = 0;
let tooltipTarget = null;

function showTooltip(target) {
  const tip = $('tooltip');
  const host = target.closest('dialog') || document.body;
  if (tip.parentNode !== host) host.append(tip);
  tip.textContent = target.dataset.tooltip;
  tip.hidden = false;
  const r = target.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  const top = r.top - t.height - 6 < 4 ? r.bottom + 6 : r.top - t.height - 6;
  tip.style.top = `${top}px`;
  tip.style.left = `${Math.min(Math.max(4, r.left + r.width / 2 - t.width / 2), innerWidth - t.width - 4)}px`;
}

function hideTooltip() {
  clearTimeout(tooltipTimer);
  tooltipTarget = null;
  $('tooltip').hidden = true;
}

function armTooltip(target, delay) {
  if (target === tooltipTarget) return;
  hideTooltip();
  if (!target) return;
  if (target.title) {
    // Keep the accessible name the title gave, then stop the browser's own tooltip.
    if (!target.getAttribute('aria-label') && !target.textContent.trim()) target.setAttribute('aria-label', target.title);
    target.dataset.tooltip = target.title;
    target.removeAttribute('title');
  }
  tooltipTarget = target;
  tooltipTimer = setTimeout(() => showTooltip(target), delay);
}

document.addEventListener('pointerover', (e) => armTooltip(e.target.closest?.('[title], [data-tooltip]'), 450));
document.addEventListener('pointerout', (e) => {
  if (tooltipTarget && !tooltipTarget.contains(e.relatedTarget)) hideTooltip();
});
document.addEventListener('focusin', (e) => {
  if (e.target.matches?.(':focus-visible')) armTooltip(e.target.closest('[title], [data-tooltip]'), 300);
});
document.addEventListener('focusout', hideTooltip);
document.addEventListener('pointerdown', hideTooltip);
document.addEventListener('scroll', hideTooltip, true);

// ---- Events ----
translatePage();
for (const node of document.querySelectorAll('[data-icon]')) node.outerHTML = iconSvg(node.dataset.icon);
labelButtons();
initSettings({
  api,
  forgetLocal,
  request,
  commands: COMMANDS,
  openMenu,
  project: () => (root && session.folder ? { folder: session.folderName, servers: { mcp: project.mcp }, skills: project.skills } : null),
  openFolder: () => (session.folder && !root ? ensureFolder() : addProject()),
  openFile: (path) => {
    showPage('session');
    openFile(path);
  },
  browser: { state: browse, connect: connectBrowse, forget: forgetBrowse },
  useSkill: (id) => {
    showPage('session');
    useSkill(id);
  },
  busy: () => Boolean(running) || childRuns.size > 0,
  askChanged: () => approvals.clear(),
  pluginsChanged: () => loadConfig().then(() => approvals.clear(), (e) => toast(e.message)),
  modelsChanged: () => loadConfig().then(renderHeader, (e) => toast(e.message)),
  layoutChanged: renderTabs,
  timelineChanged: () => renderTimeline(false),
  openPage: () => showPage('settings'),
  shortcutsChanged: labelButtons,
});
const changeFolder = () => (page !== 'session' ? addProject() : !running && pickFolder()).catch((e) => e.name !== 'AbortError' && showError(e.message));

$('open-home').onclick = $('side-home').onclick = () => showPage('home');
$('search-sessions').onclick = $('side-search').onclick = () => openPalette('sessions');
$('new-session').onclick = $('new-tab').onclick = () => startNewSession();
$('add-project').onclick = () => addProject();
$('home-search').oninput = renderSessions;
$('pick-folder').onclick = () => {
  if (!session.folder) return changeFolder();
  openMenu($('pick-folder'), [
    [L('Chọn thư mục khác…', 'Choose another folder…'), changeFolder],
    [L('Không dùng thư mục', 'Work without a folder'), () => {
      Object.assign(session, { folder: null, folderName: '' });
      return openSession(session);
    }],
  ], true);
};
$('context').onclick = () => openPanel('context');
$('session-details').onclick = openDetails;
$('toggle-panel').onclick = togglePanel;
$('add').onclick = openAddMenu;
$('agent').onclick = () => openMenu($('agent'), project.primary.map((a) => [a.name, () => chooseAgent(a.id), { checked: a.id === session.agent }]), true);
$('file-input').onchange = (e) => {
  addImages([...e.target.files]);
  e.target.value = '';
};
$('open-settings').onclick = $('side-settings').onclick = () => openSettings();
$('close-settings').onclick = () => showPage(pageBehind);
$('settings').onmousedown = (e) => e.target === $('settings') && showPage(pageBehind);
$('composer').addEventListener('mousedown', (e) => {
  // The whole box is the text field, as far as a click is concerned.
  if (e.target.closest('button, textarea, #attachments')) return;
  e.preventDefault();
  $('input').focus();
});

// Dragging the gap between the conversation and the side panel; the width is kept.
const setPanelWidth = (px) => document.body.style.setProperty('--conversation-width', `${px}px`);
if (Number(localStorage.getItem('conversation-width'))) setPanelWidth(Number(localStorage.getItem('conversation-width')));
$('panel-resize').onpointerdown = (e) => {
  e.preventDefault();
  $('panel-resize').setPointerCapture(e.pointerId);
  const { left, width } = $('session-body').getBoundingClientRect();
  $('panel-resize').onpointermove = (move) => {
    const px = Math.round(Math.max(360, Math.min(move.clientX - left - 4, width - 360)));
    setPanelWidth(px);
    localStorage.setItem('conversation-width', px);
  };
  $('panel-resize').onlostpointercapture = () => ($('panel-resize').onpointermove = null);
};

$('session-title').ondblclick = renameSession;
$('session-title-input').onkeydown = (e) => {
  if (e.key === 'Enter') finishRename(true);
  if (e.key === 'Escape') {
    e.stopPropagation(); // not "stop the agent"
    finishRename(false);
  }
};
$('session-title-input').onblur = () => finishRename(true);
$('session-menu-button').onclick = () => sessionMenu(session, $('session-menu-button'));
$('import-input').onchange = (e) => {
  importSession(e.target.files[0]);
  e.target.value = '';
};
$('share-dialog').addEventListener('click', (e) => {
  if (e.target === $('share-dialog') || e.target.closest('[data-close]')) $('share-dialog').close();
});

$('model').onclick = openModelDialog;
$('effort').onclick = () => openMenu($('effort'), effortChoices().map((effort) => [effortName(effort), () => chooseEffort(effort), { checked: effort === session.effort }]), true);

$('stop').onclick = stopAll;

$('composer').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('input').value.trim();
  if (!text && !attachments.length && !comments.length) return;
  const command = text.match(/^\/(\S+)(?:\s+(\S[\s\S]*))?$/);
  const builtin = command && BUILTIN_COMMANDS.find((c) => c.name === command[1] && (c.args || !command[2]));
  const request = text || (attachments.length ? L('Xem ảnh đính kèm.', 'See the attached images.') : L('Xem các bình luận của tôi.', 'See my comments.'));
  if (running) {
    if (builtin) return;
    queued.push({ text: request, images: takeAttachments(), comments: takeComments() });
    $('input').value = '';
    renderSend();
    renderTimeline();
    return;
  }
  $('input').value = '';
  renderSend();
  popup = null;
  renderPopup();
  if (builtin) return builtin.run(command[2]);
  // A subagent that is running takes the message at its next step, like a follow-up from its parent.
  if (childRuns.has(session.id)) {
    const target = session;
    const images = takeAttachments();
    const notes = takeComments();
    const { content, files } = await buildUserContent(request, images, notes);
    if (!childRuns.has(target.id)) return send(request, images, { comments: notes }); // it finished meanwhile
    target.log.push({ type: 'user', text: request, images, files, comments: notes, steer: true, model: target.model, agent: target.subagent });
    target.pending.push(content);
    return renderTimeline();
  }
  send(request);
};

$('input').addEventListener('input', updatePopup);
$('input').addEventListener('input', renderSend);
$('input').addEventListener('click', updatePopup);
$('input').addEventListener('blur', () => setTimeout(() => {
  popup = null;
  renderPopup();
}, 150));

$('input').onkeydown = (e) => {
  if (popup?.items.length) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      popup.index = (popup.index + (e.key === 'ArrowDown' ? 1 : -1) + popup.items.length) % popup.items.length;
      renderPopup();
      return;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      choosePopup();
      return;
    }
  }
  if (popup && e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    popup = null;
    renderPopup();
    return;
  }
  if (e.key === 'Tab' && !e.shiftKey && !$('input').value) {
    e.preventDefault();
    cycleAgent();
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('composer').requestSubmit();
  }
};

$('input').addEventListener('paste', (e) => {
  const images = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
  if (images.length) {
    e.preventDefault();
    addImages(images);
  }
});
$('composer').addEventListener('dragover', (e) => e.preventDefault());
$('composer').addEventListener('drop', (e) => {
  e.preventDefault();
  addImages([...e.dataTransfer.files]);
});

$('palette-input').addEventListener('input', () => {
  paletteIndex = 0;
  renderPalette();
});
$('palette-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    paletteIndex = (paletteIndex + (e.key === 'ArrowDown' ? 1 : -1) + paletteItems.length) % Math.max(1, paletteItems.length);
    renderPalette();
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    runPalette(paletteIndex);
  }
});
$('palette').addEventListener('click', (e) => {
  if (e.target === $('palette')) $('palette').close();
});

$('model-search').addEventListener('input', () => {
  modelIndex = 0;
  renderModelList();
});
$('model-search').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    modelIndex = (modelIndex + (e.key === 'ArrowDown' ? 1 : -1) + modelItems.length) % Math.max(1, modelItems.length);
    renderModelList();
  }
  if (e.key === 'Enter' && modelItems[modelIndex]) {
    e.preventDefault();
    chooseModel(modelItems[modelIndex].id);
  }
});
$('model-dialog').addEventListener('click', (e) => {
  if (e.target === $('model-dialog')) $('model-dialog').close();
});


document.addEventListener('click', (e) => {
  if (!$('menu').hidden && !e.target.closest('#menu') && !e.target.closest('[aria-haspopup="menu"]')) closeMenu();
});

document.addEventListener('keydown', (e) => {
  if (SHARE || $('login') || e.defaultPrevented || e.isComposing) return;
  if (e.key === 'Escape' && !$('menu').hidden) return closeMenu();
  const combo = comboOf(e);
  const command = combo && COMMANDS.find((c) => combosOf(c.id, c.keys).includes(combo));
  if (!command) return;
  if (combo !== 'escape') e.preventDefault(); // Escape also closes dialogs
  const dialog = document.querySelector('dialog[open]');
  if (!dialog && combo === 'escape' && page === 'settings') return showPage(pageBehind);
  if (!dialog && available(command)) command.run();
  else if (dialog === $('palette') && command.id === 'command.palette') dialog.close();
});

// ---- Start ----
(async () => {
  session = newSession();
  if (SHARE) return showShared();
  watchAccount();
  if (loginLink || !account) {
    renderAll();
    return showLogin(loginLink);
  }
  try {
    await loadConfig();
  } catch (e) {
    renderAll();
    showError(e.message);
    return;
  }
  connectBrowse().then((on) => on && browse.justPaired && toast(L('Đã nối với Chrome của bạn qua OpenCode Browse', 'Connected to your Chrome through OpenCode Browse')));
  // Copies from before conversations were kept on the server only: one round of sync first, which sends the server
  // what it lacks, as it always did. Only then do they shrink to what stays here.
  const before = (await db.all()).filter((s) => s.log);
  sessions = before;
  await sync.sync();
  for (const old of before) {
    const live = sessions.find((s) => s.id === old.id);
    if (!(live ? live.dirty : !old.rev)) await db.put(live || old);
  }
  await reportInterrupted();
  // A visit starts on Home; a reload comes back to the session that was open.
  const last = sessionStorage.getItem('page') === 'session' && sessions.find((s) => s.id === sessionStorage.getItem('session'));
  await openSession(last || session, Boolean(last));
  if (last) $('input').focus();
  // Again when the page comes back or goes away, and now and then for what other devices did.
  const resync = () => !$('login') && sync.sync();
  // A change the server does not have yet exists only in this page.
  addEventListener('beforeunload', (e) => sessions.some((s) => s.dirty || s.sending) && e.preventDefault());
  document.addEventListener('visibilitychange', resync);
  addEventListener('online', resync);
  setInterval(() => document.visibilityState === 'visible' && resync(), 60_000);
  resync();
})();
