// Sessions leaving and entering this browser: export files, shared pages, and checked imports.

const TYPES = new Set(['user', 'assistant', 'tool', 'background', 'notice', 'error']);
const text = (v) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));
const list = (v) => (Array.isArray(v) ? v.filter((i) => i && typeof i === 'object') : []);

// What the user sees, self-contained: a subagent's card carries its child's log, as the child session stays behind.
export function visibleLog(session, sessions) {
  return session.log.map((item) => {
    if (!item.childId) return item;
    const { childId, ...rest } = item;
    return { ...rest, child: { log: sessions.find((s) => s.id === childId)?.log || [] } };
  });
}

export const snapshot = (session, sessions) => ({
  title: session.title, model: session.model, folderName: session.folderName, created: session.created, updated: session.updated, log: visibleLog(session, sessions),
});

export const exportData = (session, sessions) => ({ format: 'opencode-web', ...snapshot(session, sessions), agent: session.agent, messages: session.messages });

// Only embedded pictures: a remote address in someone else's file would call out when shown.
const images = (v) => list(v).filter((i) => /^data:image\/(png|jpeg|webp|gif);base64,/.test(i.url)).map((i) => ({ name: text(i.name), url: i.url }));

function cleanLog(log) {
  return list(log).filter((item) => TYPES.has(item.type)).map((item) => {
    const clean = { ...item };
    delete clean.childId;
    delete clean.streaming;
    if (item.type === 'background') clean.entries = list(item.entries).map((e) => ({ text: text(e.text), agent: text(e.agent), title: text(e.title), status: text(e.status), report: text(e.report) }));
    else if (item.type !== 'tool') clean.text = text(item.text);
    if (item.images) clean.images = images(item.images);
    if (item.files) clean.files = (Array.isArray(item.files) ? item.files : []).map(text);
    if (item.comments) clean.comments = list(item.comments).map((c) => ({ path: text(c.path), side: c.side === 'old' ? 'old' : 'new', line: Number(c.line) || 0, code: text(c.code), text: text(c.text) }));
    if (item.type === 'tool') {
      clean.name = text(item.name);
      clean.label = [text(item.label?.[0]) || clean.name, text(item.label?.[1])];
      clean.status = item.status === 'done' ? 'done' : 'failed';
      clean.output = text(item.output);
      if (item.diffs) clean.diffs = list(item.diffs).map((d) => ({ path: text(d.path), before: d.before === null ? null : text(d.before), after: d.after === null ? null : text(d.after) }));
      if (item.child) clean.child = { log: cleanLog(item.child.log) };
    }
    return clean;
  });
}

// An exported file as session fields. Undo works on the conversation only: the file's old contents are not from this folder.
export function parseExport(json) {
  const data = JSON.parse(json);
  if (!data || !Array.isArray(data.log) || !Array.isArray(data.messages)) throw new Error('not an exported session');
  const log = cleanLog(data.log);
  const messages = list(data.messages).filter((m) => ['user', 'assistant', 'tool'].includes(m.role));
  const turns = [];
  for (const item of log) {
    if (item.turn === undefined) continue;
    item.turn = turns.length;
    item.epoch = Number(item.epoch) || 0;
    item.msgIndex = Math.min(Math.max(0, Number(item.msgIndex) || 0), messages.length);
    turns.push({ changes: {} });
  }
  return {
    title: text(data.title).slice(0, 120),
    model: text(data.model),
    agent: text(data.agent) || 'build',
    created: Number(data.created) || Date.now(),
    epoch: Math.max(0, ...log.map((i) => Number(i.epoch) || 0)),
    log, messages, turns,
  };
}

// Where a query occurs in a session's conversation: the latest match, with the words around it.
export function findInSession(session, query) {
  const q = query.toLowerCase();
  for (let index = session.log.length - 1; index >= 0; index--) {
    const item = session.log[index];
    if (item.type !== 'user' && item.type !== 'assistant') continue;
    const at = item.text.toLowerCase().indexOf(q);
    if (at < 0) continue;
    const start = Math.max(0, at - 30);
    return { index, snippet: (start ? '…' : '') + item.text.slice(start, at + q.length + 60).replace(/\s+/g, ' ').trim() };
  }
  return null;
}
