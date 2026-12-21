// Tools the model calls, run in the browser on a folder picked with the File System Access API.
// Each tool returns { output, diffs? }; diffs are [{ path, before, after }] with null for "file absent".
import * as Patch from './patch.mjs';

const MAX_LINES = 2000;
const MAX_LINE_CHARS = 2000;
const MAX_READ_BYTES = 50 * 1024;
const SEARCH_LIMIT = 100;
const MAX_GREP_FILE = 1024 * 1024;
// Skipped even without a .gitignore that names them.
const SKIP_DIRS = new Set(['node_modules', '.git']);
const MAX_WALK = 20000;

export function splitPath(p) {
  const parts = String(p ?? '').replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  if (parts.includes('..')) throw new Error('Paths must stay inside the opened folder (".." is not allowed)');
  return parts;
}

const join = (parts) => parts.join('/');

async function getDir(root, parts, create = false) {
  let dir = root;
  for (const name of parts) dir = await dir.getDirectoryHandle(name, { create });
  return dir;
}

// Returns { kind: 'file'|'directory', handle } or null when the path does not exist.
async function resolve(root, path) {
  const parts = splitPath(path);
  if (!parts.length) return { kind: 'directory', handle: root };
  let parent;
  try {
    parent = await getDir(root, parts.slice(0, -1));
  } catch (e) {
    if (e.name === 'NotFoundError' || e.name === 'TypeMismatchError') return null;
    throw e;
  }
  const name = parts.at(-1);
  try {
    return { kind: 'file', handle: await parent.getFileHandle(name) };
  } catch (e) {
    if (e.name !== 'TypeMismatchError' && e.name !== 'NotFoundError') throw e;
  }
  try {
    return { kind: 'directory', handle: await parent.getDirectoryHandle(name) };
  } catch (e) {
    if (e.name === 'NotFoundError' || e.name === 'TypeMismatchError') return null;
    throw e;
  }
}

export async function openFile(root, path) {
  const entry = await resolve(root, path);
  if (entry?.kind !== 'file') throw new Error(`File not found: ${path}`);
  return entry.handle.getFile();
}

export async function readText(root, path) {
  const entry = await resolve(root, path);
  if (!entry) throw new Error(`File not found: ${path}`);
  if (entry.kind !== 'file') throw new Error(`${path} is a directory`);
  return (await entry.handle.getFile()).text();
}

async function readOrNull(root, path) {
  const entry = await resolve(root, path);
  if (!entry || entry.kind !== 'file') return null;
  return (await entry.handle.getFile()).text();
}

// A file as undo keeps it: pictures as bytes, copied because the file itself may be deleted.
export async function readContent(root, path) {
  if (!isImagePath(path)) return readText(root, path);
  return new Blob([await (await openFile(root, path)).arrayBuffer()], { type: IMAGE_TYPES[extension(path)] });
}

export async function writeText(root, path, content) {
  const parts = splitPath(path);
  if (!parts.length) throw new Error('A file path is required');
  const dir = await getDir(root, parts.slice(0, -1), true);
  const writable = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
  await writable.write(content);
  await writable.close();
}

export async function removeFile(root, path) {
  const parts = splitPath(path);
  const dir = await getDir(root, parts.slice(0, -1));
  await dir.removeEntry(parts.at(-1));
}

// Restores a file to `content`, or deletes it when content is null (used by undo).
export async function restore(root, path, content) {
  if (content === null) {
    if (await readOrNull(root, path) !== null) await removeFile(root, path);
  } else {
    await writeText(root, path, content);
  }
}

const isBinary = (text) => text.slice(0, 8000).includes('\u0000');

// .gitignore rules, as ripgrep (and so opencode's glob/grep) applies them. Each rule keeps the folder it came from.
export function parseIgnore(text, base = '') {
  const rules = [];
  for (let line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    line = line.replace(/(?<!\\)\s+$/, '');
    const negate = line.startsWith('!');
    if (negate) line = line.slice(1);
    const dirOnly = line.endsWith('/');
    if (dirOnly) line = line.slice(0, -1);
    const anchored = line.includes('/');
    line = line.replace(/^\//, '');
    if (!line) continue;
    const source = globToRegExp(line).source.slice(1, -1);
    rules.push({ base, negate, dirOnly, anchored, re: new RegExp(`^${source}$`) });
  }
  return rules;
}

export function isIgnored(rules, path, isDir) {
  let ignored = false;
  const name = path.split('/').at(-1);
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) continue;
    if (rule.base && !path.startsWith(rule.base + '/')) continue;
    const rel = rule.base ? path.slice(rule.base.length + 1) : path;
    if (rule.anchored ? rule.re.test(rel) : rule.re.test(name)) ignored = !rule.negate;
  }
  return ignored;
}

async function readIgnore(dir, base) {
  try {
    return parseIgnore(await (await (await dir.getFileHandle('.gitignore')).getFile()).text(), base);
  } catch {
    return [];
  }
}

// The .gitignore files of the folders above a starting folder, so a search from a subfolder honours them too.
// Rules from the opened folder and every folder between it and the target folder (the target's own excluded).
async function ignoreRulesFor(root, parts) {
  let rules = await readIgnore(root, '');
  let dir = root;
  for (let i = 0; i < parts.length - 1; i++) {
    dir = await dir.getDirectoryHandle(parts[i]);
    rules = rules.concat(await readIgnore(dir, parts.slice(0, i + 1).join('/')));
  }
  return rules;
}

// Paths yielded are relative to `prefix`'s folder; `rules` hold paths relative to the opened folder.
async function* walk(dir, prefix, hidden, counter, rules = [], base = '') {
  const here = base ? rules.concat(await readIgnore(dir, base)) : rules;
  for await (const [name, handle] of dir.entries()) {
    if (++counter.n > MAX_WALK) return;
    if (!hidden && name.startsWith('.')) continue;
    const path = prefix ? `${prefix}/${name}` : name;
    const full = base ? `${base}/${name}` : name;
    if (SKIP_DIRS.has(name) && handle.kind === 'directory') continue;
    if (isIgnored(here, full, handle.kind === 'directory')) continue;
    if (handle.kind === 'directory') {
      yield* walk(handle, path, hidden, counter, here, full);
    } else {
      yield { path, name, handle };
    }
  }
}

// Walks from a folder given by its parts, honouring every .gitignore from the opened folder down.
async function* walkFrom(root, dirHandle, parts, hidden) {
  const rules = parts.length
    ? (await ignoreRulesFor(root, parts)).concat(await readIgnore(dirHandle, parts.join('/')))
    : await readIgnore(root, '');
  yield* walkInside(dirHandle, hidden, rules, parts.join('/'));
}

async function* walkInside(dir, hidden, rules, base) {
  const counter = { n: 0 };
  for await (const [name, handle] of dir.entries()) {
    if (++counter.n > MAX_WALK) return;
    if (!hidden && name.startsWith('.')) continue;
    const full = base ? `${base}/${name}` : name;
    if (SKIP_DIRS.has(name) && handle.kind === 'directory') continue;
    if (isIgnored(rules, full, handle.kind === 'directory')) continue;
    if (handle.kind === 'directory') yield* walk(handle, name, hidden, counter, rules, full);
    else yield { path: name, name, handle };
  }
}

// One directory for the file tree: folders first, then files, each alphabetical.
export async function listDir(root, path) {
  const entry = await resolve(root, path);
  if (!entry || entry.kind !== 'directory') throw new Error(`Directory not found: ${path}`);
  const items = [];
  for await (const [name, handle] of entry.handle.entries()) items.push({ name, kind: handle.kind });
  return items.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1));
}

// Every file path in the folder (skipping hidden files, node_modules and .git), for @-mentions and search.
export async function listAllFiles(root, limit = 5000) {
  const paths = [];
  for await (const file of walkFrom(root, root, [], false)) {
    paths.push(file.path);
    if (paths.length >= limit) break;
  }
  return paths.sort();
}

// Glob to RegExp: supports **, *, ?, {a,b} and [...] classes.
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '{') {
      const close = glob.indexOf('}', i);
      if (close === -1) {
        re += '\\{';
        continue;
      }
      const alternatives = glob.slice(i + 1, close).split(',');
      re += '(?:' + alternatives.map((alt) => globToRegExp(alt).source.slice(1, -1)).join('|') + ')';
      i = close;
    } else if (c === '[') {
      const close = glob.indexOf(']', i);
      if (close === -1) {
        re += '\\[';
        continue;
      }
      re += '[' + glob.slice(i + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']';
      i = close;
    } else {
      re += c.replace(/[.+^$()|\\]/g, '\\$&');
    }
  }
  return new RegExp('^' + re + '$');
}

// Like ripgrep globs: a pattern without "/" matches the file name at any depth.
function globMatcher(glob) {
  const re = globToRegExp(glob.replace(/^\.\//, ''));
  return glob.includes('/') ? (path, name) => re.test(path) : (path, name) => re.test(name);
}

const numberLines = (lines, start) => lines.map((line, i) => `${start + i}: ${line.length > MAX_LINE_CHARS ? line.slice(0, MAX_LINE_CHARS) + '…' : line}`);

// Paths a patch would touch, for the permission prompt (throws on a malformed patch).
export function patchPaths(patchText) {
  return Patch.parse(patchText).flatMap((hunk) => (hunk.movePath ? [hunk.path, hunk.movePath] : [hunk.path]));
}

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SENT_IMAGES = 18 * 1024 * 1024; // as data URLs, all together: the server takes 20 MB
const extension = (path) => String(path).split('.').at(-1).toLowerCase();
export const isImagePath = (path) => Object.hasOwn(IMAGE_TYPES, extension(path));

// A small copy for the conversation, which is sent to the model again with every message.
async function previewOf(blob) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { url: await dataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })), width: bitmap.width, height: bitmap.height };
}

// pdf.js loads on the first PDF read.
let pdfjs = null;
async function pdfText(file) {
  pdfjs ??= import('/vendor/pdfjs/pdf.min.mjs').then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    return lib;
  });
  const lib = await pdfjs;
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    pages.push(`--- Page ${n} ---\n${content.items.map((item) => item.str + (item.hasEOL ? '\n' : '')).join('')}`);
  }
  return pages.join('\n\n');
}

const dataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

// `stamps` maps a path to the lastModified time of the version the model last read or wrote.
// `attached(n)` is the user's nth attached picture as a data URL; `generate` asks the server for a picture, in base64.
export function makeTools(root, { recordChange, setTodos, stamps = {}, attached, generate }) {
  async function stamp(path) {
    const entry = await resolve(root, path);
    if (entry?.kind === 'file') stamps[join(splitPath(path))] = (await entry.handle.getFile()).lastModified;
  }

  async function assertCurrent(path, overwrite) {
    const key = join(splitPath(path));
    const entry = await resolve(root, path);
    if (!entry || entry.kind !== 'file') return;
    const modified = (await entry.handle.getFile()).lastModified;
    if (!(key in stamps)) {
      if (overwrite) throw new Error(`You must read the file ${key} before overwriting it. Use the read tool first.`);
      return;
    }
    if (modified !== stamps[key]) {
      throw new Error(`File ${key} has been modified since it was last read. Read it again before editing it.`);
    }
  }

  // Saves the content before the first change in this turn so undo can restore it.
  async function change(path, after) {
    const before = await readOrNull(root, path);
    recordChange(join(splitPath(path)), before);
    await restore(root, path, after);
    if (after === null) delete stamps[join(splitPath(path))];
    else await stamp(path);
    return { path: join(splitPath(path)), before, after };
  }

  return {
    async read({ path, offset = 1, limit = MAX_LINES }) {
      const entry = await resolve(root, path);
      if (!entry) throw new Error(`File not found: ${path}`);
      const start = Math.max(1, offset);
      const count = Math.min(Math.max(1, limit), MAX_LINES);
      if (entry.kind === 'directory') {
        const names = [];
        for await (const [name, handle] of entry.handle.entries()) names.push(handle.kind === 'directory' ? name + '/' : name);
        names.sort();
        const page = names.slice(start - 1, start - 1 + count);
        const more = start - 1 + count < names.length ? `\n(${names.length} entries. Use offset=${start + count} to continue.)` : '';
        return { output: (page.join('\n') || '(empty directory)') + more };
      }
      const blob = await entry.handle.getFile();
      const ext = String(path).split('.').at(-1).toLowerCase();
      stamps[join(splitPath(path))] = blob.lastModified;
      if (IMAGE_TYPES[ext]) {
        if (blob.size > MAX_IMAGE_BYTES) throw new Error('Image is larger than 5 MB');
        const url = await dataUrl(new File([blob], blob.name, { type: IMAGE_TYPES[ext] }));
        return { output: 'Image read successfully', attachments: [{ name: join(splitPath(path)), url }] };
      }
      if (ext === 'pdf') {
        const text = await pdfText(blob);
        return { output: text.length > MAX_READ_BYTES * 4 ? text.slice(0, MAX_READ_BYTES * 4) + '\n\n(PDF text truncated.)' : text || '(The PDF has no extractable text.)' };
      }
      const text = await blob.text();
      if (isBinary(text)) return { output: `${path} is a binary file and cannot be displayed.` };
      const lines = text.split('\n');
      if (lines.at(-1) === '') lines.pop();
      const page = [];
      let bytes = 0;
      for (const line of numberLines(lines.slice(start - 1, start - 1 + count), start)) {
        bytes += line.length + 1;
        if (bytes > MAX_READ_BYTES && page.length) break;
        page.push(line);
      }
      const next = start + page.length;
      const more = next <= lines.length ? `\n\n(File has ${lines.length} lines. Use offset=${next} to continue.)` : '';
      return { output: (page.join('\n') || '(empty file)') + more };
    },

    async patch({ patchText }) {
      const hunks = Patch.parse(patchText);
      // Work out every new content first, so a bad hunk changes nothing.
      const planned = [];
      for (const hunk of hunks) {
        if (hunk.type === 'add') {
          await assertCurrent(hunk.path, true);
          planned.push({ path: hunk.path, after: hunk.contents, mark: 'A' });
        } else if (hunk.type === 'delete') {
          await readText(root, hunk.path);
          await assertCurrent(hunk.path, false);
          planned.push({ path: hunk.path, after: null, mark: 'D' });
        } else {
          await assertCurrent(hunk.path, false);
          const after = Patch.derive(hunk.path, hunk.chunks, await readText(root, hunk.path));
          if (hunk.movePath) {
            planned.push({ path: hunk.movePath, after, mark: 'M' }, { path: hunk.path, after: null, mark: null });
          } else {
            planned.push({ path: hunk.path, after, mark: 'M' });
          }
        }
      }
      const diffs = [];
      for (const step of planned) diffs.push(await change(step.path, step.after));
      const summary = planned.filter((s) => s.mark).map((s) => `${s.mark} ${s.path}`);
      return { output: `Success. Updated the following files:\n${summary.join('\n')}`, diffs };
    },

    async edit({ path, oldString, newString, replaceAll = false }) {
      if (oldString === newString) throw new Error('oldString and newString must differ');
      if (oldString === '') {
        await assertCurrent(path, true);
        return { output: 'Created file.', diffs: [await change(path, newString)] };
      }
      await assertCurrent(path, false);
      const text = await readText(root, path);
      const count = text.split(oldString).length - 1;
      if (count === 0) throw new Error('oldString not found in file');
      if (count > 1 && !replaceAll) {
        throw new Error(`oldString occurs ${count} times. Add surrounding context to make it unique, or set replaceAll to true.`);
      }
      const after = replaceAll ? text.split(oldString).join(newString) : text.replace(oldString, () => newString);
      return { output: 'Edit applied successfully.', diffs: [await change(path, after)] };
    },

    async write({ path, content }) {
      await assertCurrent(path, true);
      return { output: 'Wrote file successfully.', diffs: [await change(path, content)] };
    },

    async image({ prompt, path, images = [], shape }) {
      if (!splitPath(path).length) throw new Error('A file path is required');
      if (images.length > 4) throw new Error('At most 4 pictures can be given');
      const inputs = [];
      for (const ref of images) {
        const n = /^attached:(\d+)$/.exec(ref)?.[1];
        const url = n ? attached(Number(n)) : isImagePath(ref) ? await dataUrl(await readContent(root, ref)) : null;
        if (!url) throw new Error(n ? `There is no attached picture ${n}` : `${ref} is not a picture`);
        if (!/^data:image\/(png|jpeg|webp);/.test(url)) throw new Error(`${ref}: only png, jpg and webp pictures can be changed`);
        inputs.push(url);
      }
      if (inputs.reduce((sum, url) => sum + url.length, 0) > MAX_SENT_IMAGES) throw new Error('The pictures are too large together (about 13 MB at most)');
      const data = await generate({ prompt, shape, images: inputs });
      const blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/png' });
      const base = join(splitPath(path)).replace(/\.(png|jpe?g|webp|gif)$/i, '');
      let saved = `${base}.png`;
      for (let i = 2; await resolve(root, saved); i++) saved = `${base}-${i}.png`;
      recordChange(saved, null);
      await writeText(root, saved, blob);
      const { url, width, height } = await previewOf(blob);
      return { output: `Saved ${saved} (${width}x${height}). The user sees it in the conversation.`, path: saved, attachments: [{ name: saved, url }] };
    },

    async glob({ pattern, path = '', hidden = false, limit = SEARCH_LIMIT }) {
      const entry = await resolve(root, path);
      if (!entry || entry.kind !== 'directory') throw new Error(`Directory not found: ${path}`);
      const match = globMatcher(pattern);
      const base = join(splitPath(path));
      const found = [];
      let truncated = false;
      for await (const file of walkFrom(root, entry.handle, splitPath(path), hidden)) {
        if (!match(file.path, file.name)) continue;
        if (found.length >= limit) {
          truncated = true;
          break;
        }
        found.push(base ? `${base}/${file.path}` : file.path);
      }
      if (!found.length) return { output: 'No files found' };
      return { output: found.join('\n') + (truncated ? `\n\n(Results are truncated at ${limit}. Use a more specific path or pattern.)` : '') };
    },

    async grep({ pattern, path = '', include, literal = false, caseSensitive = true, limit = SEARCH_LIMIT }) {
      const source = literal ? pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : pattern;
      const re = new RegExp(source, caseSensitive ? '' : 'i');
      const entry = await resolve(root, path);
      if (!entry) throw new Error(`Path not found: ${path}`);
      const base = join(splitPath(path));
      const files = entry.kind === 'file'
        ? [{ path: base, name: base.split('/').at(-1), handle: entry.handle, direct: true }]
        : walkFrom(root, entry.handle, splitPath(path), false);
      const filter = include ? globMatcher(include) : null;
      const out = [];
      for await (const file of files) {
        if (filter && !filter(file.path, file.name)) continue;
        const blob = await file.handle.getFile();
        if (blob.size > MAX_GREP_FILE) continue;
        const text = await blob.text();
        if (isBinary(text)) continue;
        const shown = file.direct || !base ? file.path : `${base}/${file.path}`;
        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (!re.test(lines[i])) continue;
          if (out.length >= limit) {
            return { output: out.join('\n') + `\n\n(Results are truncated at ${limit} matches. Narrow the search with path or include.)` };
          }
          out.push(`${shown}:${i + 1}: ${lines[i].trim().slice(0, 300)}`);
        }
      }
      return { output: out.length ? out.join('\n') : 'No matches found' };
    },

    async todowrite({ todos }) {
      if (!Array.isArray(todos)) throw new Error('todos must be an array');
      const list = todos.map((t) => ({ content: String(t.content ?? ''), status: String(t.status ?? 'pending') }));
      setTodos(list);
      return { output: JSON.stringify(list, null, 2) };
    },
  };
}
