// Conversations live on the server; this browser keeps a copy, to open them at once and to work through a lost connection.
// A session's `rev` names the server's version its copy came from, and `dirty` marks changes the server does not have yet.

// What stays in this browser: the folder, or the private one that stands in for it, and the old contents of its files (for undo), and work under way.
const LOCAL = ['folder', 'scratch', 'redo', 'stamps', 'inbox', 'pending', 'busy', 'rev', 'dirty', 'sending'];

export function outgoing(session) {
  const copy = { ...session, turns: session.turns.map(({ changes, ...turn }) => turn) };
  for (const key of LOCAL) delete copy[key];
  return copy;
}

// Puts the server's version into `session`, the object the page holds, keeping what only this browser has.
export function adopt(session, remote) {
  const changes = new Map((session.turns || []).filter((t) => t.started).map((t) => [t.started, t.changes]));
  if (session.log?.length !== remote.log.length) session.redo = [];
  for (const key of Object.keys(session)) if (!LOCAL.includes(key)) delete session[key];
  for (const [key, value] of Object.entries(remote)) if (!LOCAL.includes(key)) session[key] = value;
  session.turns = remote.turns.map((t) => ({ ...t, changes: changes.get(t.started) || {} }));
  session.folder ??= null;
  if (session.folder) session.folderName = session.folder.name || session.folderName;
  return session;
}

// call(method, query, body): the server's JSON, or an error with its `status`.
// page: { list(), idle(session), add(session), drop(session), changed(session), failed(error), copyTitle(title) }.
export function makeSync({ call, db, page, storage = localStorage, deletedKey = 'deleted-sessions', delay = 1000, lock = (work) => (navigator.locks ? navigator.locks.request('session-sync', work) : work()) }) {
  const touched = new WeakSet(); // changed in this page, not just read as dirty from the browser's storage
  const removed = new Set(); // in this page: a run that is still stopping must not bring its session back
  const deletions = () => JSON.parse(storage.getItem(deletedKey) || '[]');
  const setDeletions = (ids) => storage.setItem(deletedKey, JSON.stringify(ids));
  let timer = null;
  let active = null;
  let again = false;

  function schedule(wait = delay) {
    clearTimeout(timer);
    timer = setTimeout(() => sync(), wait);
  }

  async function pull(id, rev) {
    const find = () => page.list().find((s) => s.id === id);
    let mine = find();
    if (mine && mine.sending === rev) Object.assign(mine, { rev, sending: undefined }); // ours: only the answer got lost
    if (mine?.rev === rev || (mine && !page.idle(mine))) return;
    // Another tab of this browser may have it already, with its folder.
    const stored = await db.get(id);
    const whole = stored?.rev === rev;
    const remote = whole ? stored : await call('GET', `?id=${id}&rev=${rev}`).catch((e) => {
      if (e.status !== 409) throw e;
      again = true; // replaced since it was listed
    });
    if (!remote) return;
    mine = find();
    if (deletions().includes(id) || (mine && !page.idle(mine))) return;
    if (mine?.dirty && !(whole && !touched.has(mine))) {
      // Changed here and elsewhere: both stay, the other one as a session of its own.
      const other = adopt({ redo: [] }, { ...outgoing(remote), id: crypto.randomUUID(), title: page.copyTitle(remote.title) });
      delete other.share; // the link belongs to the original
      other.dirty = true;
      await db.put(other);
      page.add(other);
      mine.rev = rev;
      return db.put(mine);
    }
    const session = mine || { redo: [], ...stored }; // with what this browser kept of it: its folder, undo
    if (whole) {
      for (const key of Object.keys(session)) delete session[key];
      Object.assign(session, stored);
    }
    else adopt(session, remote);
    Object.assign(session, { rev, dirty: false, sending: undefined });
    if (!whole) await db.put(session);
    if (mine) page.changed(mine);
    else if (!find()) page.add(session);
  }

  async function push(session) {
    const rev = crypto.randomUUID();
    Object.assign(session, { dirty: true, sending: rev });
    await db.put(session);
    if (removed.has(session.id)) return db.remove(session.id);
    const base = session.rev || '';
    const body = outgoing(session);
    session.dirty = false; // a change from here on sets it again
    touched.delete(session);
    try {
      await call('PUT', `?id=${session.id}&rev=${rev}&base=${base}`, body);
      Object.assign(session, { rev, sending: undefined });
    } catch (e) {
      session.dirty = true;
      if (e.status === 410) return page.drop(session);
      if (e.status !== 409) throw e;
      again = true;
    }
    if (!removed.has(session.id)) await db.put(session);
  }

  async function round() {
    for (const id of deletions()) {
      await call('DELETE', `?id=${id}`);
      setDeletions(deletions().filter((other) => other !== id));
    }
    const { revs, deleted } = await call('GET', '');
    const gone = new Set(deleted);
    for (const session of [...page.list()]) if (gone.has(session.id) && page.idle(session)) await page.drop(session);
    // A server that lost its data gets it back from here.
    for (const session of page.list()) if (session.rev && !revs[session.id] && !gone.has(session.id)) session.rev = undefined;
    for (const [id, rev] of Object.entries(revs)) if (!deletions().includes(id)) await pull(id, rev);
    let error;
    for (const session of [...page.list()]) {
      if (!session.persisted || !(session.dirty || !session.rev) || gone.has(session.id)) continue;
      if (!page.idle(session)) schedule(5 * delay);
      else await push(session).catch((e) => (error = e)); // one that is refused must not hold up the others
    }
    if (error) throw error;
  }

  function sync() {
    if (active) {
      again = true;
      return active;
    }
    active = (async () => {
      try {
        do {
          again = false;
          await lock(round);
        } while (again);
        page.failed(null);
      } catch (e) {
        page.failed(e);
        if (!e.unauthorized) schedule(30 * delay);
      } finally {
        active = null;
      }
    })();
    return active;
  }

  return {
    sync,
    async put(session) {
      if (removed.has(session.id)) return;
      session.dirty = true;
      touched.add(session);
      await db.put(session);
      schedule();
    },
    // Kept until the server has done it, so that a deletion made offline is not forgotten.
    async remove(id) {
      removed.add(id);
      setDeletions([...new Set([...deletions(), id])]);
      await db.remove(id);
    },
    waiting: () => deletions().length,
  };
}
