// The user's own skills, kept on the server so every browser has them. Each is a SKILL.md and the text files beside it.
import fs from 'node:fs';

const MAX_SKILLS = 100;
const MAX_SKILL_CHARS = 1024 * 1024;

export class Skills {
  constructor(file) {
    this.file = file;
  }

  list() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      // A damaged file must not read as "none": the next save would wipe every skill.
      if (e.code === 'ENOENT') return [];
      throw e;
    }
  }

  write(skills) {
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(skills, null, 2), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }

  // Adds a skill, or replaces the one with the same id when `replace` says so. Throws { code } for the page to word.
  save({ id, description, body, files, enabled = true, always }, replace) {
    const refuse = (code) => { throw Object.assign(new Error(code), { code }); };
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) refuse('bad-id');
    if (typeof description !== 'string' || !description.trim() || typeof body !== 'string' || !body.trim()) refuse('empty');
    const texts = Object.entries(files && typeof files === 'object' ? files : {}).filter(([, text]) => typeof text === 'string');
    if (description.length + body.length + texts.reduce((sum, [path, text]) => sum + path.length + text.length, 0) > MAX_SKILL_CHARS) refuse('too-big');
    const skills = this.list();
    const at = skills.findIndex((s) => s.id === id);
    if (at >= 0 && !replace) refuse('exists');
    if (at < 0 && skills.length >= MAX_SKILLS) refuse('too-many');
    const skill = { id, name: id, description: description.trim().slice(0, 1000), body, files: Object.fromEntries(texts), enabled: enabled !== false, added: skills[at]?.added || Date.now() };
    // In the prompt of every request, not only when the model picks it. The page's form does not send it: kept.
    if (always ?? skills[at]?.always) skill.always = true;
    if (at >= 0) skills[at] = skill;
    else skills.push(skill);
    this.write(skills);
  }

  remove(id) {
    this.write(this.list().filter((s) => s.id !== id));
  }
}
