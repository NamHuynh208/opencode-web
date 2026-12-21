// The user's conversations, one file each: <id>.<rev>.json. A deleted one leaves only an empty <id>.deleted, so that a
// browser that still has a copy removes it instead of sending it back.
import fs from 'node:fs';
import path from 'node:path';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isId = (id) => UUID.test(id);

export class Sessions {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  index() {
    const revs = {};
    const deleted = [];
    for (const name of fs.readdirSync(this.dir)) {
      const [id, rev, end] = name.split('.');
      if (rev === 'deleted') deleted.push(id);
      else if (end === 'json' && name.endsWith('.json')) {
        // Two files for one session: the server stopped between writing the new one and removing the old.
        const older = revs[id] && fs.statSync(this.file(id, revs[id])).mtimeMs > fs.statSync(this.file(id, rev)).mtimeMs;
        if (!older) revs[id] = rev;
      }
    }
    for (const id of deleted) delete revs[id];
    return { revs, deleted };
  }

  file(id, rev) {
    return path.join(this.dir, `${id}.${rev}.json`);
  }

  // `base` is the rev the browser's copy came from. Returns what stands in the way: 'deleted', 'conflict' or nothing.
  put(id, rev, base, session) {
    const { revs, deleted } = this.index();
    if (deleted.includes(id)) return 'deleted';
    if ((revs[id] || '') !== base) return 'conflict';
    const file = this.file(id, rev);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(session), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
    this.clear(id, path.basename(file));
  }

  remove(id) {
    fs.writeFileSync(path.join(this.dir, `${id}.deleted`), '', { mode: 0o600 });
    this.clear(id, `${id}.deleted`);
  }

  clear(id, keep) {
    for (const name of fs.readdirSync(this.dir)) if (name.startsWith(`${id}.`) && name !== keep) fs.rmSync(path.join(this.dir, name), { force: true });
  }
}
