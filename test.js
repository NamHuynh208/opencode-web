// Run: npm test   (fake model provider and an in-memory folder, no real key or browser needed)
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

// settings.mjs reads it on load.
globalThis.localStorage ??= { getItem: () => null, setItem() {} };

// ---- In-memory stand-in for the browser's FileSystemDirectoryHandle ----
const fail = (name) => Object.assign(new Error(name), { name });
let clock = 1;
class FileHandle {
  constructor(content) { this.kind = 'file'; this.content = content; this.mtime = clock++; }
  async getFile() { const c = this.content; return c instanceof Blob ? c : { size: c.length, lastModified: this.mtime, text: async () => c }; }
  async createWritable() {
    let buffer = '';
    return { write: async (d) => { buffer = d instanceof Blob ? d : buffer + d; }, close: async () => { this.content = buffer; this.mtime = clock++; } };
  }
}
class DirHandle {
  constructor(tree = {}) {
    this.kind = 'directory';
    this.children = new Map();
    for (const [name, value] of Object.entries(tree)) {
      this.children.set(name, typeof value === 'string' ? new FileHandle(value) : new DirHandle(value));
    }
  }
  async getDirectoryHandle(name, { create } = {}) {
    const child = this.children.get(name);
    if (child?.kind === 'directory') return child;
    if (child) throw fail('TypeMismatchError');
    if (!create) throw fail('NotFoundError');
    const dir = new DirHandle();
    this.children.set(name, dir);
    return dir;
  }
  async getFileHandle(name, { create } = {}) {
    const child = this.children.get(name);
    if (child?.kind === 'file') return child;
    if (child) throw fail('TypeMismatchError');
    if (!create) throw fail('NotFoundError');
    const file = new FileHandle('');
    this.children.set(name, file);
    return file;
  }
  async removeEntry(name) { if (!this.children.delete(name)) throw fail('NotFoundError'); }
  async *entries() { yield* this.children.entries(); }
}

test('patch parser applies update, add, delete and move like opencode', async () => {
  const Patch = await import('./public/patch.mjs');
  const hunks = Patch.parse(`*** Begin Patch
*** Add File: hello.txt
+Hello world
*** Update File: src/app.py
*** Move to: src/main.py
@@ def greet():
-print("Hi")
+print("Hello, world!")
*** Delete File: obsolete.txt
*** End Patch`);
  assert.deepEqual(hunks.map((h) => h.type), ['add', 'update', 'delete']);
  assert.equal(hunks[0].contents, 'Hello world\n');
  assert.equal(hunks[1].movePath, 'src/main.py');
  const updated = Patch.derive('src/app.py', hunks[1].chunks, 'def greet():\n    print("Hi")\n');
  assert.equal(updated, 'def greet():\nprint("Hello, world!")\n');
  assert.throws(() => Patch.parse('nope'), /Begin Patch/);
});

test('tools read, patch, grep, glob and undo work on a folder', async () => {
  const { makeTools, restore, globToRegExp } = await import('./public/tools.mjs');
  const root = new DirHandle({
    'README.md': '# Demo\n',
    src: { 'app.js': 'const a = 1;\nconsole.log(a);\n', 'util.ts': 'export const b = 2;\n' },
    node_modules: { 'x.js': 'const a = 1;\n' },
  });
  const changes = {};
  let todos = null;
  const tools = makeTools(root, {
    recordChange: (path, before) => { if (!(path in changes)) changes[path] = before; },
    setTodos: (list) => { todos = list; },
  });

  assert.equal((await tools.read({ path: 'src/app.js' })).output, '1: const a = 1;\n2: console.log(a);');
  assert.equal((await tools.read({ path: '' })).output, 'README.md\nnode_modules/\nsrc/');
  await assert.rejects(tools.read({ path: '../etc/passwd' }), /inside the opened folder/);

  assert.equal((await tools.glob({ pattern: '*.{js,ts}' })).output, 'src/app.js\nsrc/util.ts');
  assert.equal((await tools.glob({ pattern: 'src/**/*.ts' })).output, 'src/util.ts');
  assert.ok(globToRegExp('**/*.js').test('a/b/c.js') && globToRegExp('**/*.js').test('c.js'));

  assert.equal((await tools.grep({ pattern: 'const a' })).output, 'src/app.js:1: const a = 1;');
  assert.equal((await tools.grep({ pattern: 'CONST', caseSensitive: false, include: '*.ts' })).output, 'src/util.ts:1: export const b = 2;');

  const result = await tools.patch({ patchText: `*** Begin Patch
*** Update File: src/app.js
@@
-const a = 1;
+const a = 42;
*** Add File: new.txt
+fresh
*** End Patch` });
  assert.match(result.output, /M src\/app.js\nA new.txt/);
  assert.equal((await root.getDirectoryHandle('src')).children.get('app.js').content, 'const a = 42;\nconsole.log(a);\n');
  assert.deepEqual(changes, { 'src/app.js': 'const a = 1;\nconsole.log(a);\n', 'new.txt': null });

  // A bad hunk must change nothing.
  await assert.rejects(tools.patch({ patchText: '*** Begin Patch\n*** Update File: README.md\n@@\n-missing line\n+x\n*** End Patch' }), /Failed to find/);
  assert.equal(root.children.get('README.md').content, '# Demo\n');

  await tools.edit({ path: 'README.md', oldString: '# Demo', newString: '# Title' });
  assert.equal(root.children.get('README.md').content, '# Title\n');

  for (const [path, before] of Object.entries(changes)) await restore(root, path, before);
  assert.equal((await root.getDirectoryHandle('src')).children.get('app.js').content, 'const a = 1;\nconsole.log(a);\n');
  assert.equal(root.children.has('new.txt'), false);
  assert.equal(root.children.get('README.md').content, '# Demo\n');

  // A file changed outside since it was read cannot be edited; overwriting an unread file needs a read first.
  await tools.read({ path: 'README.md' });
  const readme = root.children.get('README.md');
  readme.content = '# Changed by the user\n';
  readme.mtime = clock++;
  await assert.rejects(tools.edit({ path: 'README.md', oldString: '# Changed', newString: '# X' }), /modified since it was last read/);
  await assert.rejects(tools.write({ path: 'src/util.ts', content: 'x' }), /must read the file src\/util\.ts/);
  await tools.read({ path: 'src/util.ts' });
  await tools.write({ path: 'src/util.ts', content: 'export const b = 3;\n' });
  await tools.edit({ path: 'src/util.ts', oldString: '3', newString: '4' }); // own writes keep the stamp current

  await tools.todowrite({ todos: [{ content: 'x', status: 'pending' }] });
  assert.deepEqual(todos, [{ content: 'x', status: 'pending' }]);
});

test('image tool: saves under a free name, sends the pictures it is given, undo and redo keep the bytes', async () => {
  const { makeTools, readContent, restore } = await import('./public/tools.mjs');
  const stubs = {
    FileReader: class { async readAsDataURL(b) { this.result = `data:${b.type};base64,${Buffer.from(await b.arrayBuffer()).toString('base64')}`; this.onload(); } },
    createImageBitmap: async () => ({ width: 2000, height: 1000 }),
    OffscreenCanvas: class { constructor(w, h) { this.size = [w, h]; } getContext() { return { drawImage() {} }; } async convertToBlob({ type }) { return new Blob([this.size.join('x')], { type }); } },
  };
  Object.assign(globalThis, stubs);
  try {
    const root = new DirHandle({ 'notes.txt': 'x' });
    root.children.set('cat.png', new FileHandle(new Blob([Uint8Array.of(255, 0, 1)])));
    const changes = {};
    const sent = [];
    const tools = makeTools(root, {
      recordChange: (path, before) => { changes[path] = before; }, setTodos() {},
      attached: (n) => ['data:image/jpeg;base64,QQ==', 'data:image/gif;base64,QQ=='][n - 1],
      generate: async (body) => { sent.push(body); return Buffer.from([255, 254, 0]).toString('base64'); },
    });
    const result = await tools.image({ prompt: 'p', path: 'cat.jpg', images: ['cat.png', 'attached:1'], shape: 'square' });
    assert.equal(result.path, 'cat-2.png', 'an existing picture is never replaced');
    assert.deepEqual(changes, { 'cat-2.png': null });
    assert.deepEqual(sent[0], { prompt: 'p', shape: 'square', images: ['data:image/png;base64,/wAB', 'data:image/jpeg;base64,QQ=='] });
    assert.equal(Buffer.from(result.attachments[0].url.split(',')[1], 'base64').toString(), '1024x512', 'the conversation gets a small copy');
    const kept = await readContent(root, 'cat-2.png');
    await restore(root, 'cat-2.png', null);
    assert.equal(root.children.has('cat-2.png'), false);
    await restore(root, 'cat-2.png', kept);
    assert.deepEqual([...new Uint8Array(await root.children.get('cat-2.png').content.arrayBuffer())], [255, 254, 0]);
    for (const [images, error] of [[['notes.txt'], /not a picture/], [['attached:3'], /no attached picture 3/], [['attached:2'], /only png, jpg and webp/], [['gone.png'], /not found/i]]) await assert.rejects(tools.image({ prompt: 'p', path: 'a.png', images }), error);
    assert.equal(sent.length, 1, 'nothing is asked for when a picture is missing');
  } finally {
    for (const name of Object.keys(stubs)) delete globalThis[name];
  }
});

test('glob, grep and file lists honour .gitignore files', async () => {
  const { makeTools, listAllFiles, parseIgnore, isIgnored } = await import('./public/tools.mjs');
  const root = new DirHandle({
    '.gitignore': 'dist/\n*.log\n!keep.log\n/top.txt\n',
    'keep.log': 'k', 'x.log': 'x', 'top.txt': 't',
    dist: { 'out.js': 'o' },
    src: { '.gitignore': 'gen.ts\n', 'gen.ts': 'g', 'app.ts': 'a', 'top.txt': 'nested is not anchored-ignored' },
  });
  const tools = makeTools(root, { recordChange() {}, setTodos() {} });
  assert.equal((await tools.glob({ pattern: '**/*' })).output, 'keep.log\nsrc/app.ts\nsrc/top.txt');
  assert.equal((await tools.glob({ pattern: '*', path: 'src' })).output, 'src/app.ts\nsrc/top.txt');
  assert.equal((await tools.grep({ pattern: '.' })).output.split('\n').map((l) => l.split(':')[0]).join(','), 'keep.log,src/app.ts,src/top.txt');
  assert.deepEqual(await listAllFiles(root), ['keep.log', 'src/app.ts', 'src/top.txt']);
  const rules = parseIgnore('build/\n**/tmp\n', 'pkg');
  assert.equal(isIgnored(rules, 'pkg/build', true), true);
  assert.equal(isIgnored(rules, 'pkg/build', false), false, 'dir-only rule');
  assert.equal(isIgnored(rules, 'pkg/a/b/tmp', true), true);
  assert.equal(isIgnored(rules, 'other/build', true), false, 'rule applies under its own folder only');
});

test('marketplace: entries, archives and what a plugin holds', async () => {
  const { readEntry, readPlugin, untar, Marketplace } = await import('./lib/marketplace.mjs');
  assert.deepEqual(readEntry({ name: 'a', source: './plugins/a' }, 'skills').from, { repo: 'anthropics/skills', ref: 'main', path: 'plugins/a' });
  const entry = readEntry({ name: 'kit', source: { source: 'git-subdir', url: 'https://github.com/o/r.git', path: 'src', sha: 'abc' } }, 'skills');
  assert.deepEqual([entry.from, entry.title, entry.by], [{ repo: 'o/r', ref: 'abc', path: 'src' }, 'Kit', 'o']);
  for (const url of ['https://evil.example/o/r', 'https://github.com/../x', 'https://github.com/o/r/../../x']) assert.equal(readEntry({ name: 'x', source: { source: 'url', url } }, 'skills'), undefined);
  assert.equal(readEntry({ name: '../x', source: './x' }, 'skills'), undefined);

  const tarFile = (name, data, type = '0') => {
    const head = Buffer.alloc(512);
    head.write(name, 0);
    head.write(Buffer.byteLength(data).toString(8).padStart(11, '0'), 124);
    head.write(type, 156);
    const body = Buffer.alloc(Math.ceil(Buffer.byteLength(data) / 512) * 512);
    body.write(data);
    return Buffer.concat([head, body]);
  };
  const long = `top/${'d'.repeat(120)}/SKILL.md`;
  const record = ` path=${long}\n`;
  const tar = Buffer.concat([tarFile('top/a.md', 'A'), tarFile('top/pic.png', 'a\0b'), tarFile('top/skip.js', 'x'.repeat(600)), tarFile('p', `${record.length + 3}${record}`, 'x'), tarFile('short', 'Long'), tarFile('top/../../up.md', 'no'), Buffer.alloc(1024)]);
  const pieces = [];
  for (let i = 0; i < tar.length; i += 333) pieces.push(tar.subarray(i, i + 333));
  assert.deepEqual(await untar(pieces, (p) => !p.endsWith('.js')), { 'a.md': 'A', [long.slice(4)]: 'Long' });
  await assert.rejects(untar([tar.subarray(0, 700)], () => true), { code: 'damaged' });

  const files = {
    '.claude-plugin/plugin.json': '{"agents":"./more/agent.md","mcpServers":{"local":{"command":"x"}}}',
    '.mcp.json': '{"mcpServers":{"api":{"type":"http","url":"https://a.example/mcp","oauth":{"clientId":"claude"}}}}',
    'skills/pdf/SKILL.md': '---\nname: pdf\ndescription: >-\n  Reads: PDFs\n  and more\n---\nSteps', 'skills/pdf/ref/a.md': 'REF',
    'commands/go.md': '---\ndescription: Go\ndisable-model-invocation: true\n---\nDo $ARGUMENTS', 'commands/README.md': 'no',
    'more/agent.md': '---\ndescription: Looks\ntools: Read, Grep\n---\nYou look.', 'hooks/hooks.json': '{}',
  };
  const plugin = readPlugin(entry, files);
  assert.deepEqual(plugin.skills.map((s) => [s.id, s.description, s.files, s.manual]), [['kit:pdf', 'Reads: PDFs and more', { 'ref/a.md': 'REF' }, false], ['kit:go', 'Go', {}, true]]);
  assert.deepEqual(plugin.agents.map((a) => [a.id, a.tools.edit]), [['kit:agent', false]]);
  assert.deepEqual([plugin.mcp, plugin.unusable], [{ api: { type: 'http', url: 'https://a.example/mcp' } }, ['hooks', 'local-mcp']]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocw-plugins-'));
  const market = new Marketplace({ dir, cacheFile: path.join(dir, 'catalog'), index: { plugins: { empty: [0, 0, 0] } } });
  Object.assign(market, { known: [entry, { ...entry, id: 'empty' }], knownAt: Date.now() });
  assert.deepEqual((await market.offers()).map((p) => p.id), ['kit']);
  market.opened.set('kit abc', { at: Date.now(), plugin: Promise.resolve(plugin) });
  await market.install('kit');
  assert.deepEqual(market.active().skills.map((s) => [s.id, s.body]), [['kit:pdf', undefined], ['kit:go', undefined]]);
  assert.equal(market.skill('kit:pdf').files['ref/a.md'], 'REF');
  market.enable('kit', false);
  await market.install('kit');
  assert.deepEqual(market.active().skills, [], 'an update leaves it off');
  assert.throws(() => market.remove('../x'), { code: 'unknown' });
  market.remove('kit');
  assert.deepEqual(market.installed(), []);
  fs.rmSync(dir, { recursive: true });
});

test('browser tools: addresses, and what is asked about every time', async () => {
  const { webAddress, graveAction } = await import('./public/browse.mjs');
  assert.deepEqual(['example.com/a', 'localhost:3000', ':3000/x', 'http://a.b'].map((u) => webAddress(u).href), ['https://example.com/a', 'http://localhost:3000/', 'http://localhost:3000/x', 'http://a.b/']);
  for (const url of ['file:///C:/x', 'javascript:alert(1)', 'view-source:https://a.b', 'data:text/html,x', 'chrome://settings']) assert.throws(() => webAddress(url), /Only http/);
  const page = '- button "Next page" [ref=e1]\n- button "Gửi đơn" [ref=e12]\n- searchbox "Search" [ref=e3]\n- textbox "Message" [ref=e4]\n- link "Postgres" [ref=e5]\n- button "Place order" [ref=e6]';
  const grave = (tool, args) => Boolean(graveAction(tool, args, page));
  assert.deepEqual(['e1', 'e12', 'e5', 'e6', 'e99'].map((ref) => grave('click', { ref })), [false, true, false, true, true], 'an unknown target counts as grave');
  assert.ok(grave('click', { selector: '#x' }) && grave('click', { x: 1, y: 2 }) && grave('eval', { expression: '1' }) && grave('dialog', { action: 'accept' }));
  assert.deepEqual([grave('fill', { ref: 'e3', value: 'a', submit: true }), grave('fill', { ref: 'e4', value: 'a', submit: true }), grave('fill', { ref: 'e4', value: 'a' }), grave('type', { ref: 'e4', text: 'a\n' }), grave('press', { key: 'Control+Enter' }), grave('press', { key: 'Escape' })], [false, true, false, true, true, false]);
});

test('project config: opencode.json, agents, skills, commands and permission rules', async () => {
  const { loadProjectConfig, parseJsonc, parseFrontmatter, skillOutput, expandRules, evaluate, permissionTargets } = await import('./public/project.mjs');
  const { patchPaths } = await import('./public/tools.mjs');

  assert.deepEqual(parseJsonc('{ // note\n "a": "x,} // kept", /* b */ "c": [1, 2, ], }'), { a: 'x,} // kept', c: [1, 2] });
  const front = parseFrontmatter('---\ndescription: "Reviews: code"\ntools:\n  edit: false\npermission:\n  read:\n    "*.key": deny\ntags:\n  - a\n  - b\n---\nBody\n');
  assert.deepEqual(front, { data: { description: 'Reviews: code', tools: { edit: false }, permission: { read: { '*.key': 'deny' } }, tags: ['a', 'b'] }, body: 'Body\n' });

  const root = new DirHandle({
    'AGENTS.md': 'Use tabs.',
    'opencode.jsonc': '{ "model": "apigpt/gpt-x", "instructions": ["docs/*.md"], "permission": { "edit": { "*": "allow", "src/*": "ask", "*.lock": "deny" }, "demo_*": "ask" }, "agent": { "plan": { "disable": true }, "docs": { "mode": "subagent", "description": "Writes docs", "prompt": "Write." } }, "command": { "ship": { "template": "Ship $ARGUMENTS", "agent": "review" } } }',
    docs: { 'style.md': 'Short sentences.' },
    '.opencode': {
      agent: { 'review.md': '---\ndescription: Reviews code\nmode: primary\ntools:\n  edit: false\n---\nReview only.\n' },
      command: { 'hi.md': '---\ndescription: Greets\n---\nSay hi\n' },
      skill: { pdf: { 'SKILL.md': '---\nname: pdf\ndescription: Handles PDFs\n---\nSteps.\n', scripts: { 'x.py': 'x' } } },
    },
  });
  const project = await loadProjectConfig(root);
  assert.deepEqual(project.instructions.map((i) => i.path), ['AGENTS.md', 'docs/style.md']);
  assert.deepEqual(project.primary.map((a) => a.id), ['build', 'review'], 'plan is disabled, review added');
  assert.deepEqual(project.subagents.map((a) => a.id), ['general', 'explore', 'docs']);
  assert.equal(project.primary[1].prompt, 'Review only.');
  assert.deepEqual(project.commands.map((c) => c.name), ['hi', 'ship']);
  assert.equal(project.model, 'apigpt/gpt-x');
  assert.match(await skillOutput(root, project.skills[0]), /# Skill: pdf\n\nSteps\.[\s\S]*<file>scripts\/x\.py<\/file>/);

  const rules = [expandRules(project.permission)];
  assert.equal(evaluate(rules, 'patch', ['README.md']), 'allow');
  assert.equal(evaluate(rules, 'write', ['src/a.js']), 'ask');
  assert.equal(evaluate(rules, 'edit', ['README.md', 'yarn.lock']), 'deny', 'the strictest target wins');
  assert.equal(evaluate(rules, 'demo_echo', ['*']), 'ask');
  assert.equal(evaluate([], 'read', ['config/.env']), 'ask');
  assert.equal(evaluate([], 'read', ['.env.example']), 'allow');
  assert.deepEqual(permissionTargets('patch', { patchText: '*** Begin Patch\n*** Delete File: a.txt\n*** End Patch' }, patchPaths), ['a.txt']);

  assert.match((await loadProjectConfig(new DirHandle({ 'opencode.json': '{ nope' }))).errors[0], /^opencode\.json/);
});

test('highlight: opencode colours, one balanced line at a time', async () => {
  const { highlightLines } = await import('./public/highlight.mjs');
  const lines = highlightLines('/* <a>\nb */ const x = 1;\n', 'mjs');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^<span style="color:var\(--syntax-comment\)">\/\* &lt;a&gt;<\/span>$/);
  assert.match(lines[1], /syntax-comment.*syntax-keyword.*const.*syntax-constant.*1/);
  assert.deepEqual(highlightLines('a < b\n', 'no-such-language'), ['a &lt; b', '']);
});

test('usage: tokens add up and long prompts use the higher price', async () => {
  const { newUsage, addUsage, formatTokens, formatCost } = await import('./public/usage.mjs');
  const cost = { input: 2, output: 10, cached: 0.1, tiers: [{ over: 272000, input: 4, output: 15, cached: 0.2 }] };
  const total = newUsage();
  addUsage(total, { prompt_tokens: 100000, completion_tokens: 1000, prompt_tokens_details: { cached_tokens: 50000 } }, cost);
  assert.equal(+total.cost.toFixed(6), 0.115); // 50k × $2 + 50k × $0.1 + 1k × $10, per million
  addUsage(total, { prompt_tokens: 300000, completion_tokens: 0 }, cost);
  assert.equal(+total.cost.toFixed(6), 1.315);
  assert.deepEqual([total.input, total.cached, total.output, total.priced], [400000, 50000, 1000, true]);
  addUsage(total, { prompt_tokens: 5 }, undefined);
  assert.equal(total.priced, false, 'a model without a price makes the sum partial');
  assert.deepEqual([999, 1234, 45678, 1200000].map(formatTokens), ['999', '1.2k', '46k', '1.2M']);
  assert.deepEqual([0, 0.0031, 1.5].map(formatCost), ['$0', '$0.0031', '$1.50']);
});

test('sessions: export, checked import, content search', async () => {
  const { exportData, parseExport, findInSession } = await import('./public/transfer.mjs');
  const child = { id: 'c', log: [{ type: 'assistant', text: 'found it' }] };
  const session = {
    title: 'T', model: 'm', agent: 'plan', created: 5, messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Deploy to Oracle' }],
    log: [
      { type: 'user', text: 'hi', turn: 0, msgIndex: 0, epoch: 0, images: [{ name: 'a', url: 'data:image/png;base64,AA' }, { name: 'b', url: 'https://evil.example/x.png' }] },
      { type: 'tool', name: 'subagent', label: ['Agent', 'x'], status: 'done', childId: 'c', output: 'o' },
      { type: 'assistant', text: 'Deploy to Oracle' },
    ],
  };
  const copy = parseExport(JSON.stringify(exportData(session, [session, child])));
  assert.equal(copy.agent, 'plan');
  assert.deepEqual(copy.log[0].images.map((i) => i.name), ['a'], 'remote images are dropped');
  assert.deepEqual(copy.log[1].child.log, child.log, 'the subagent log travels with its card');
  assert.equal(copy.log[1].childId, undefined);
  assert.deepEqual(copy.turns, [{ changes: {} }]);
  assert.throws(() => parseExport('{"log": 1}'), /not an exported session/);
  // Wrong types from a hand-made file become plain text instead of breaking the page.
  assert.equal(parseExport('{"messages":[{"role":"system"}],"log":[{"type":"user","text":{"a":1}},{"type":"x"},null]}').log[0].text, '[object Object]');
  assert.deepEqual(findInSession(session, 'oracle'), { index: 2, snippet: 'Deploy to Oracle' });
  assert.equal(findInSession(session, 'nothing'), null);
});

test('zip: stored and deflated files come out, junk is refused', async () => {
  const { unzip } = await import('./public/zip.mjs');
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text, method] of [['s/SKILL.md', 'hello '.repeat(50), 8], ['s/a.txt', 'plain', 0]]) {
    const data = method ? require('zlib').deflateRawSync(text) : Buffer.from(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(offset, 16);
  const files = await unzip(new Uint8Array(Buffer.concat([...parts, ...central, end])).buffer);
  assert.deepEqual(Object.entries(files).map(([k, v]) => [k, Buffer.from(v).toString()]), [['s/SKILL.md', 'hello '.repeat(50)], ['s/a.txt', 'plain']]);
  await assert.rejects(unzip(new ArrayBuffer(40)), /Not a zip/);
});

test('MCP: what people paste becomes servers', async () => {
  const { parseMcp, readServers, fillVariables, variablesOf, POPULAR } = await import('./public/mcp-config.mjs');
  const one = (text) => parseMcp(text)[0];
  assert.deepEqual(parseMcp(' https://mcp.notion.com/mcp '), [{ name: 'notion', url: 'https://mcp.notion.com/mcp', headers: {}, oauth: {} }]);
  assert.equal(one('mcp.linear.app/mcp').url, 'https://mcp.linear.app/mcp');
  assert.deepEqual(one(`claude mcp add --transport http --scope user my-api \\\n  https://x.dev/mcp --header "Authorization: Bearer a b" -H 'X-Team: 1'`),
    { name: 'my-api', url: 'https://x.dev/mcp', headers: { Authorization: 'Bearer a b', 'X-Team': '1' }, oauth: {} });
  assert.deepEqual(one('claude mcp add --transport=http --client-id abc --client-secret --callback-port 8080 slack https://mcp.slack.com/mcp'),
    { name: 'slack', url: 'https://mcp.slack.com/mcp', headers: {}, oauth: { clientId: 'abc' } });
  assert.equal(one(`claude mcp add-json -s user weather '{"type":"http","url":"https://w.dev/mcp"}'`).name, 'weather');
  assert.deepEqual(parseMcp('{"mcpServers":{"a b":{"url":"https://a.dev"},"local":{"command":"npx","args":["x"]}}}').map((s) => s.name), ['a-b']);
  assert.equal(one('"neon": { "url": "https://mcp.neon.tech/mcp", },').name, 'neon');
  assert.deepEqual(one('{"servers":{"v":{"command":"npx","args":["-y","mcp-remote@latest","https://v.dev/mcp","--header","Authorization:${T}"],"env":{"T":"Bearer k"}}}}'),
    { name: 'v', url: 'https://v.dev/mcp', headers: { Authorization: 'Bearer k' }, oauth: {} });
  assert.throws(() => one('claude mcp add fs -- npx -y server-filesystem'), /stdio/);
  assert.throws(() => one('{"mcpServers":{"fs":{"command":"npx"}}}'), /stdio/);
  assert.throws(() => one('hello'), /https/);
  assert.throws(() => one('{"a":'), /JSON/);
  assert.equal(readServers({ mcp: { p: { type: 'remote', url: 'https://${HOST:-p.dev}/mcp' } } }).servers[0].url, 'https://${HOST:-p.dev}/mcp');
  assert.deepEqual(variablesOf(POPULAR.find((s) => s.name === 'gmail')), ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']);
  const github = fillVariables(POPULAR.find((s) => s.name === 'github'), (name) => (name === 'GITHUB_TOKEN' ? ' t1 ' : ''));
  assert.equal(github.headers.Authorization, 'Bearer t1');
  assert.equal(fillVariables({ name: 'p', url: 'https://${HOST:-p.dev}/mcp', headers: {}, oauth: {} }).url, 'https://p.dev/mcp');
  assert.throws(() => fillVariables({ name: 'p', url: 'https://${HOST}/mcp', headers: {}, oauth: {} }, () => null), /HOST/);
});

// A fake MCP server behind OAuth: its own authorization server, one-use refresh tokens.
function secureMcp() {
  const state = { access: 'none', refresh: 'none', n: 0, challenge: '', calls: [], refreshes: 0 };
  const server = http.createServer((req, res) => {
    const base = 'http://127.0.0.1:' + server.address().port;
    const json = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      if (req.url === '/meta') return json({ resource: state.resource || `${base}/mcp`, authorization_servers: [state.issuer || `${base}/as`], scopes_supported: ['read'] });
      if (req.url === '/.well-known/oauth-authorization-server/as') return json({ issuer: `${base}/as`, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register` });
      if (req.url === '/register') return json({ client_id: 'c1', redirect_uris: JSON.parse(b).redirect_uris }, 201);
      if (req.url === '/token') {
        const form = new URLSearchParams(b);
        const hash = require('crypto').createHash('sha256').update(form.get('code_verifier') || '').digest('base64url');
        const good = form.get('client_id') === 'c1' && form.get('resource') === `${base}/mcp`
          && (form.get('grant_type') === 'refresh_token' ? form.get('refresh_token') === state.refresh : form.get('code') === 'good' && hash === state.challenge);
        if (!good) return json({ error: 'invalid_grant', error_description: 'bad <b>code</b>' }, 400);
        if (form.get('grant_type') === 'refresh_token') state.refreshes++;
        state.access = `a${++state.n}`;
        state.refresh = `r${state.n}`;
        return json({ access_token: state.access, refresh_token: state.refresh, expires_in: 3600, token_type: 'Bearer' });
      }
      if (req.url !== '/mcp') return json({}, 404);
      if (req.headers.authorization !== `Bearer ${state.access}`) return res.writeHead(401, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/meta"` }).end();
      const msg = JSON.parse(b);
      if (msg.id === undefined) return res.writeHead(202).end();
      json({ jsonrpc: '2.0', id: msg.id, result: msg.method === 'initialize' ? { protocolVersion: '2025-06-18' } : msg.method === 'tools/list' ? { tools: [{ name: 'secret' }] } : { content: [{ type: 'text', text: 'ok' }] } });
    });
  }).listen(0);
  return { server, state };
}

test('server: auth, models, harness per model, compaction, static files', async () => {
  const seen = [];
  const mcpCalls = [];
  const catalog = {
    openai: { id: 'openai', name: 'OpenAI', npm: '@ai-sdk/openai', models: { 'gpt-6.2-sol': { id: 'gpt-6.2-sol', tool_call: true, cost: { input: 2, output: 10, cache_read: 0.1 } } } },
    acme: {
      id: 'acme', name: 'Acme', npm: '@ai-sdk/openai-compatible', api: 'https://placeholder.invalid/v1', models: {
        'big-1': { id: 'big-1', name: 'Big One', tool_call: true, limit: { context: 50000 }, modalities: { input: ['text'] }, reasoning_options: [{ type: 'effort', values: ['low', 'high'] }] },
        'embed-1': { id: 'embed-1', name: 'Embeddings', tool_call: false },
      },
    },
    templated: { id: 'templated', name: 'T', npm: '@ai-sdk/openai-compatible', api: 'https://${ACCOUNT}.example/v1', models: {} },
  };
  const acmeRequests = [];
  const mails = [];
  const pictures = [];
  let spent = ''; // how the chosen models say that their allowance is used up
  const fake = http.createServer((req, res) => {
    if (req.url === '/mail') {
      let b = '';
      req.on('data', (c) => (b += c));
      return req.on('end', () => { mails.push(JSON.parse(b)); res.end('{}'); });
    }
    if (req.url === '/catalog') return res.end(JSON.stringify(catalog));
    if (req.url.startsWith('/acme')) {
      if (req.headers.authorization !== 'Bearer acme-key') return res.writeHead(401).end('{}');
      if (req.url === '/acme/models') return res.end(JSON.stringify({ data: [{ id: 'big-1' }, { id: 'embed-1' }] }));
      let b = '';
      req.on('data', (c) => (b += c));
      return req.on('end', () => {
        acmeRequests.push(JSON.parse(b));
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'from acme' } }] }));
      });
    }
    if (req.url === '/mcp') {
      // A tiny remote MCP server: one "echo" tool, answers over SSE like streamable HTTP servers do.
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        const msg = JSON.parse(b);
        mcpCalls.push({ method: msg.method, session: req.headers['mcp-session-id'] });
        if (msg.id === undefined) return res.end();
        const result = msg.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'demo' } }
          : msg.method === 'tools/list' ? { tools: [{ name: 'echo', description: 'Echo text back', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] }
            : { content: [{ type: 'text', text: 'echo: ' + msg.params.arguments.text }] };
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'S1' });
        res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n\n`);
      });
      return;
    }
    if (req.url.startsWith('/images/')) {
      const parts = [];
      req.on('data', (c) => parts.push(c));
      return req.on('end', () => {
        pictures.push({ url: req.url, type: req.headers['content-type'], body: Buffer.concat(parts).toString('latin1') });
        if (pictures.length === 1) return res.writeHead(502).end('<html>');
        if (pictures.at(-1).body.includes('forbidden')) return res.writeHead(400).end('{"error":{"message":"Refused by policy"}}');
        res.end('{"data":[{"b64_json":"UE5H"}]}');
      });
    }
    if (req.url === '/models') return res.end(JSON.stringify({ data: [{ id: 'gpt-image-2.6' }, { id: 'codex-auto-review' }, { id: 'gpt-6.2-sol', owned_by: 'codex-lb', metadata: { display_name: 'GPT 6.2 Sol', context_window: 1000000, input_modalities: ['text', 'image'], supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }], default_reasoning_level: 'high' } }, { id: 'claude-x' }, ...(spent ? [{ id: 'gpt-6-luna', metadata: { supported_reasoning_levels: [{ effort: 'low' }, { effort: 'max' }] } }] : [])] }));
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const request = JSON.parse(b);
      seen.push(request);
      if (spent && (request.model !== 'gpt-6-luna' || spent === 'all')) {
        const error = JSON.stringify({ error: { message: 'Limit reached', type: 'usage_limit_reached', code: spent === 'other' ? 'server_error' : 'usage_limit_reached', ...(spent === 'other' ? { type: 'server_error' } : {}) } });
        if (spent !== 'stream') return res.writeHead(spent === 'other' ? 500 : 429).end(error);
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(': keep-alive\n\n');
        return setTimeout(() => res.end(`data: ${error}\n\n`), 20);
      }
      if (request.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"Xin "}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"chào"}}]}\n\n');
        return res.end('data: [DONE]\n\n');
      }
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'hi' } }], usage: { total_tokens: 10 } }));
    });
  }).listen(0);
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:' + fake.address().port;
  process.env.MODELS_DEV_URL = process.env.OPENAI_BASE_URL + '/catalog';
  Object.assign(process.env, { OWNER_EMAIL: 'Owner@x.dev', APP_URL: 'https://site.dev/', MAIL_FROM: 'a@site.dev', RESEND_API_KEY: 're_test', RESEND_URL: process.env.OPENAI_BASE_URL + '/mail' });
  process.env.OPENAI_API_KEY = 'sk-test';
  process.env.OPENAI_MODEL = 'gpt-6.2-sol';
  const mcpFile = require('path').join(require('os').tmpdir(), `ocw-mcp-${process.pid}.json`);
  fs.writeFileSync(mcpFile, JSON.stringify({ mcp: { demo: { type: 'remote', url: `http://127.0.0.1:${fake.address().port}/mcp` } } }));
  process.env.MCP_CONFIG = mcpFile;
  const state = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'ocw-test-'));
  process.env.STATE_DIRECTORY = state;
  const app = require('./server').server.listen(0);
  try {
  const base = 'http://127.0.0.1:' + app.address().port;
  assert.equal((await fetch(base + '/%')).status, 400); // and the server is still there for what follows
  // The demo is open to anyone, cut off from this server, and opens nothing else.
  const demo = await fetch(base + '/demo');
  const [page, policy] = [await demo.text(), demo.headers.get('content-security-policy')];
  assert.equal(demo.status, 200);
  assert.match(policy, /connect-src 'none'/);
  assert.equal(policy.match(/'sha256-/g).length, page.match(/<script>/g).length, 'every inline script is allowed by its hash');
  assert.ok(page.indexOf('/demo-kit.js') < page.indexOf('/demo.js') && page.indexOf('/demo.js') < page.indexOf('<script>'), 'before any script of the app');
  assert.doesNotMatch(await (await fetch(base + '/')).text(), /demo/);
  for (const path of ['/demoX', '/demo/x', '/demo%2f..%2fapi%2fmodels']) assert.equal((await fetch(base + path)).status, 404, path);
  assert.equal((await fetch(base + '/demo/../api/models')).status, 401);
  const login = async (body) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { Origin: 'https://evil.dev' }, body: JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
  const signIn = async (email) => {
    const n = mails.length;
    const { ticket } = await login({ email });
    while (mails.length === n) await new Promise((r) => setTimeout(r, 5));
    const { token } = await login({ ticket, code: mails.at(-1).text.match(/\b\d{8}\b/)[0] });
    return { Authorization: 'Bearer ' + token };
  };
  const auth = await signIn(' owner@X.dev');
  assert.deepEqual(mails[0].to, ['owner@x.dev']);
  assert.match(mails[0].text, /\nhttps:\/\/site\.dev\/#login=[\w-]{43}\n/, 'never the address the request came from');
  assert.doesNotMatch(fs.readFileSync(state + '/accounts.json', 'utf8'), new RegExp(auth.Authorization.slice(7)), 'only hashes are stored');
  const post = (body, headers = auth) => fetch(base + '/api/chat', { method: 'POST', headers, body: JSON.stringify(body) });

  assert.equal((await post({ messages: [] }, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await post({ messages: 'x' })).status, 400);
  const info = await (await fetch(base + '/api/models', { headers: auth })).json();
  assert.deepEqual(info.models, ['gpt-6.2-sol', 'claude-x']);
  assert.equal(info.commands[0].name, 'init');
  assert.deepEqual(info.info[0], { id: 'gpt-6.2-sol', model: 'gpt-6.2-sol', name: 'GPT 6.2 Sol', provider: '127.0.0.1', context: 1000000, efforts: ['low', 'high'], defaultEffort: 'high', images: true, cost: { input: 2, output: 10, cached: 0.1 } });
  assert.equal(info.info[1].context, 200000, 'no metadata: CONTEXT_LIMIT');

  await post({ model: 'gpt-6.2-sol', effort: 'low', messages: [{ role: 'user', content: 'yo' }] });
  assert.equal(seen.at(-1).reasoning_effort, 'low');
  assert.equal(seen.at(-1).max_completion_tokens, 128000);
  await post({ model: 'gpt-6.2-sol', effort: 'bogus', messages: [{ role: 'user', content: 'yo' }] });
  assert.equal(seen.at(-1).reasoning_effort, undefined, 'unknown effort is dropped');
  assert.match(info.commands[0].template, /\$ARGUMENTS/);

  await post({ model: 'gpt-6.2-sol', agent: 'plan', messages: [{ role: 'user', content: 'yo' }] });
  assert.match(seen.at(-1).messages[0].content, /You are in Plan mode/);
  await post({ model: 'gpt-6.2-sol', leftPlan: true, messages: [{ role: 'user', content: 'yo' }] });
  assert.match(seen.at(-1).messages[0].content, /NO LONGER in Plan mode/);

  const picture = async (body, headers = auth) => { const r = await fetch(base + '/api/image', { method: 'POST', headers, body: JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
  assert.equal((await picture({ prompt: 'x' }, {})).status, 401);
  assert.deepEqual(await picture({ prompt: 'a cat', shape: 'square' }), { status: 200, image: 'UE5H' }, 'a 502 is tried once more');
  assert.equal(pictures.length, 2);
  assert.deepEqual(JSON.parse(pictures[1].body), { model: 'gpt-image-2.6', prompt: 'a cat\n\nImage format: square, 1:1 aspect ratio.', size: '1024x1024' });
  assert.equal((await picture({ prompt: 'greener', images: ['data:image/png;base64,QUJD', 'data:image/jpeg;base64,REVG'] })).image, 'UE5H');
  assert.equal(pictures.at(-1).url, '/images/edits');
  assert.match(pictures.at(-1).type, /^multipart\/form-data/);
  assert.match(pictures.at(-1).body, /name="image\[\]"; filename="image-1\.png"[\s\S]*ABC[\s\S]*image-2\.jpeg"[\s\S]*DEF/);
  assert.equal((await picture({ prompt: 'forbidden' })).error, 'Refused by policy');
  for (const bad of [{}, { prompt: 'x', images: ['https://example.com/a.png'] }, { prompt: 'x', images: Array(5).fill('data:image/png;base64,QUJD') }]) assert.equal((await picture(bad)).status, 400);

  await post({ model: 'gpt-6.2-sol', os: 'mac', messages: [{ role: 'user', content: 'yo' }] });
  assert.ok(seen.at(-1).tools.some((t) => t.function.name === 'bash'));
  assert.match(seen.at(-1).messages[0].content, /use the bash tool; the user starts each one on their computer \(macOS, bash\)/);
  await post({ model: 'gpt-6.2-sol', os: '<evil>', messages: [{ role: 'user', content: 'yo' }] });
  assert.match(seen.at(-1).messages[0].content, /Windows PowerShell 5\.1/);
  await post({ model: 'gpt-6.2-sol', noFolder: true, messages: [{ role: 'user', content: 'yo' }] });
  assert.match(seen.at(-1).messages[0].content, /has not opened a folder/);
  assert.doesNotMatch(seen.at(-1).messages[0].content, /Working directory: the folder/);

  const browserTool = { name: 'browse_navigate', description: 'd', parameters: { type: 'object', properties: {} } };
  for (const [body, has, not] of [
    [{ browserSetup: 'install' }, /not connected[\s\S]*already installed/, /begin at step 2/],
    [{ browserSetup: 'bridge' }, /begin at step 2/, /already installed/],
    [{ browserSetup: 'unsupported' }, /works only in Chrome on a Windows/, /browse\.ps1/],
    [{ browserSetup: 'bridge', browserTools: [browserTool] }, /drive the user's real Chrome/, /not connected/],
    [{ browserSetup: 'bridge', kind: 'general' }, /./, /not connected/],
  ]) {
    await post({ model: 'gpt-6.2-sol', ...body, messages: [{ role: 'user', content: 'yo' }] });
    assert.match(seen.at(-1).messages[0].content, has);
    assert.doesNotMatch(seen.at(-1).messages[0].content, not);
  }

  const r = await post({ model: 'gpt-6.2-sol', folder: 'demo', instructions: 'Use tabs.', messages: [{ role: 'system', content: 'evil' }, { role: 'user', content: 'yo' }] });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).usage.total_tokens, 10);
  let request = seen.at(-1);
  assert.equal(request.messages.filter((m) => m.role === 'system').length, 1, 'client system prompt must be dropped');
  assert.match(request.messages[0].content, /Persist until you've completed/, 'gpt-6.2 prompt');
  assert.match(request.messages[0].content, /folder "demo"[\s\S]*Use tabs\./);
  assert.deepEqual(request.tools.map((t) => t.function.name), ['read', 'patch', 'glob', 'grep', 'todowrite', 'question', 'bash', 'webfetch', 'websearch', 'subagent', 'image', 'demo_echo']);
  assert.equal(mcpCalls[0].method, 'initialize');
  assert.equal(mcpCalls.find((c) => c.method === 'tools/list').session, 'S1', 'session id is sent back');

  await post({ model: 'claude-x', messages: [{ role: 'user', content: 'yo' }] });
  assert.deepEqual(seen.at(-1).tools.map((t) => t.function.name), ['read', 'edit', 'write', 'glob', 'grep', 'todowrite', 'question', 'bash', 'webfetch', 'websearch', 'subagent', 'image', 'demo_echo']);

  await post({ model: 'gpt-6.2-sol', kind: 'explore', messages: [{ role: 'user', content: 'find x' }] });
  assert.deepEqual(seen.at(-1).tools.map((t) => t.function.name), ['read', 'glob', 'grep', 'webfetch', 'websearch']);
  assert.match(seen.at(-1).messages[0].content, /file search specialist/);
  await post({ model: 'gpt-6.2-sol', kind: 'general', messages: [{ role: 'user', content: 'do x' }] });
  assert.deepEqual(seen.at(-1).tools.map((t) => t.function.name), ['read', 'patch', 'glob', 'grep', 'webfetch', 'websearch', 'image', 'demo_echo']);
  await post({ model: 'gpt-6.2-sol', kind: 'title', messages: [{ role: 'user', content: 'fix login bug' }] });
  assert.equal(seen.at(-1).tools, undefined);
  assert.match(seen.at(-1).messages[0].content, /You name conversations/);
  assert.equal(seen.at(-1).reasoning_effort, 'low');

  await post({
    model: 'gpt-6.2-sol', agentPrompt: 'Review only.', disabledTools: ['edit', 'websearch'],
    skills: [{ id: 'pdf', name: 'pdf', description: 'Handles PDFs' }, { id: 'bad id!', name: 'x' }],
    subagents: [{ id: 'docs', description: 'Writes docs' }],
    messages: [{ role: 'user', content: 'yo' }],
  });
  request = seen.at(-1);
  assert.deepEqual(request.tools.map((t) => t.function.name), ['read', 'glob', 'grep', 'todowrite', 'question', 'bash', 'webfetch', 'skill', 'subagent', 'demo_echo'], 'edit off removes patch');
  assert.deepEqual(request.tools.find((t) => t.function.name === 'subagent').function.parameters.properties.agent.enum, ['general', 'explore', 'docs']);
  assert.match(request.messages[0].content, /# Agent instructions\nReview only\.[\s\S]*<id>pdf<\/id>/);
  assert.doesNotMatch(request.messages[0].content, /bad id/);

  const tool = (body) => fetch(base + '/api/tool', { method: 'POST', headers: auth, body: JSON.stringify(body) }).then((r) => r.json());
  assert.deepEqual(await tool({ name: 'demo_echo', args: { text: 'hi' } }), { output: 'echo: hi' });
  assert.match((await tool({ name: 'webfetch', args: { url: `http://127.0.0.1:${fake.address().port}/models` } })).error, /Blocked/);
  assert.match((await tool({ name: 'webfetch', args: { url: 'http://localhost/' } })).error, /Blocked/);
  assert.match((await tool({ name: 'webfetch', args: { url: 'file:///etc/passwd' } })).error, /http/);
  assert.match((await tool({ name: 'nope', args: {} })).error, /Unknown tool/);
  const mcpList = await (await fetch(base + '/api/mcp', { headers: auth })).json();
  assert.deepEqual(mcpList.servers[0].tools.map((t) => [t.name, t.permission]), [['echo', 'allow']]);

  // The user's own skills.
  const skill = async (body, method = 'POST', query = '') => {
    const res = await fetch(base + '/api/skills' + query, { method, headers: auth, body: body && JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const pdf = { id: 'pdf', description: 'Work with PDFs', body: 'Do it.', files: { 'ref/a.md': 'A', bad: 1 } };
  assert.deepEqual((await skill(pdf)).skills.map((s) => [s.id, s.enabled, s.files]), [['pdf', true, { 'ref/a.md': 'A' }]]);
  assert.equal((await skill(pdf)).status, 400, 'a skill is only replaced on purpose');
  assert.equal((await skill({ ...pdf, enabled: false, replace: true })).skills[0].enabled, false);
  for (const bad of [{ id: '../x' }, { body: ' ' }, { body: 'x'.repeat(1100000) }]) assert.equal((await skill({ ...pdf, ...bad, replace: true })).status, 400);
  assert.equal((await fetch(base + '/api/skills')).status, 401);
  assert.deepEqual((await skill(undefined, 'DELETE', '?id=pdf')).skills, []);

  // MCP sign-in: 401 → discovery, registration, PKCE, callback, refresh, sign-out.
  const { server: secure, state: oauth } = secureMcp();
  try {
    const mcpPost = async (body) => {
      const res = await fetch(base + '/api/mcp', { method: 'POST', headers: { ...auth, Origin: 'https://site.example', 'X-Lang': 'en' }, body: JSON.stringify(body) });
      return { status: res.status, ...(await res.json()) };
    };
    const find = (answer) => answer.servers.find((s) => s.name === 'safe');
    const signIn = async () => {
      const url = new URL((await mcpPost({ name: 'safe', action: 'sign-in' })).url);
      oauth.challenge = url.searchParams.get('code_challenge');
      return url.searchParams;
    };
    const back = (params) => fetch(`${base}/oauth/callback?${new URLSearchParams(params)}`);
    const secureUrl = `http://127.0.0.1:${secure.address().port}/mcp`;
    assert.equal(find(await mcpPost({ name: 'safe', url: secureUrl })).needsAuth, true);
    assert.equal((await mcpPost({ name: 'safe', url: secureUrl })).status, 400, 'a name is never overwritten');
    let params = await signIn();
    assert.equal(params.get('redirect_uri'), 'https://site.example/oauth/callback');
    assert.equal(params.get('scope'), 'read');
    const bad = await back({ code: 'bad', state: params.get('state') });
    assert.equal(bad.status, 400);
    assert.doesNotMatch(await bad.text(), /<b>/, 'text from the sign-in service is escaped');
    assert.equal((await back({ code: 'good', state: params.get('state') })).status, 400, 'a state works once');
    assert.equal((await back({ code: 'good', state: 'made-up' })).status, 400);
    params = await signIn();
    assert.equal((await back({ code: 'good', state: params.get('state'), iss: 'https://other.example' })).status, 400, 'another issuer is refused');
    params = await signIn();
    assert.equal((await back({ code: 'good', state: params.get('state') })).status, 200);
    const status = find(await (await fetch(base + '/api/mcp', { headers: auth })).json());
    assert.deepEqual([status.signedIn, status.needsAuth, status.tools.map((t) => t.name)], [true, false, ['secret']]);
    assert.doesNotMatch(JSON.stringify(status), /a1|r1/, 'tokens stay on the server');
    // A blocked tool is neither offered to the model nor run; "ask" reaches the page as a rule.
    const rule = async (permission) => mcpPost({ name: 'safe', action: 'permissions', permissions: { secret: permission } });
    const rules = async () => (await (await fetch(base + '/api/models', { headers: auth })).json()).toolRules;
    assert.equal(find(await rule('deny')).tools[0].permission, 'deny');
    assert.match((await tool({ name: 'safe_secret' })).error, /Unknown tool/);
    await post({ messages: [{ role: 'user', content: 'yo' }] });
    assert.ok(!seen.at(-1).tools.some((t) => t.function.name === 'safe_secret'));
    await rule('ask');
    assert.deepEqual(await rules(), { safe_secret: 'ask' });
    await rule('allow');
    assert.deepEqual(await rules(), {});
    oauth.access = 'expired-early';
    assert.deepEqual(await Promise.all([1, 2, 3].map(() => tool({ name: 'safe_secret' }))), [{ output: 'ok' }, { output: 'ok' }, { output: 'ok' }]);
    assert.equal(oauth.refreshes, 1, 'parallel calls share one refresh');
    oauth.access = oauth.refresh = 'revoked';
    assert.match((await tool({ name: 'safe_secret' })).error, /sign in again/);
    assert.equal(find(await mcpPost({ name: 'safe', action: 'reconnect' })).needsAuth, true);
    // Metadata cannot point the server at private addresses, nor ask a token for someone else.
    oauth.issuer = 'http://127.0.0.1:1/as';
    assert.match((await mcpPost({ name: 'safe', action: 'sign-in' })).error, /not https/);
    oauth.issuer = 'https://127.0.0.1:1/as';
    assert.match((await mcpPost({ name: 'safe', action: 'sign-in' })).error, /Blocked/);
    oauth.resource = 'https://bank.example/mcp';
    assert.match((await mcpPost({ name: 'safe', action: 'sign-in' })).error, /another address/);
    assert.equal(find(await mcpPost({ name: 'safe', action: 'disable' })).enabled, false);
    await fetch(base + '/api/mcp?name=safe', { method: 'DELETE', headers: auth });
  } finally {
    secure.close();
  }

  await post({ model: 'not-allowed', messages: [{ role: 'user', content: 'yo' }] });
  assert.equal(seen.at(-1).model, 'gpt-6.2-sol', 'unknown model falls back to default');

  await post({ model: 'gpt-6.2-sol', compact: true, messages: [{ role: 'user', content: 'yo' }] });
  request = seen.at(-1);
  assert.equal(request.tools, undefined);
  assert.match(request.messages.at(-1).content, /## Objective/);

  const streamed = await post({ model: 'gpt-6.2-sol', stream: true, messages: [{ role: 'user', content: 'yo' }] });
  assert.equal(streamed.headers.get('content-type'), 'text/event-stream');
  assert.match(await streamed.text(), /"Xin "[\s\S]*"chào"[\s\S]*\[DONE\]/);
  assert.deepEqual(seen.at(-1).stream_options, { include_usage: true });

  // A used up model: the same request goes to gpt-6-luna at "max", and the page is told.
  const allProviders = await require('./server').providers;
  const again = (body) => post({ model: 'gpt-6.2-sol', effort: 'low', messages: [{ role: 'user', content: 'yo' }], ...body });
  for (spent of ['429', 'stream']) {
    allProviders.listed.clear();
    const text = await (await again({ stream: true })).text();
    assert.match(text, /"answering":"gpt-6-luna"[\s\S]*"Xin "[\s\S]*\[DONE\]/);
    assert.doesNotMatch(text, /Limit reached/);
    assert.deepEqual([seen.at(-1).model, seen.at(-1).reasoning_effort, seen.at(-2).model], ['gpt-6-luna', 'max', 'gpt-6.2-sol']);
  }
  spent = '429';
  assert.equal((await (await again({})).json()).answering, 'gpt-6-luna');
  spent = 'all';
  const none = await again({ stream: true });
  assert.deepEqual([none.status, (await none.json()).error], [502, 'Limit reached']);
  spent = 'other'; // not a used up allowance: no other model
  const tries = seen.length;
  assert.equal((await again({})).status, 502);
  assert.equal(seen.length, tries + 1);
  spent = '';
  allProviders.listed.clear();

  await post({ model: 'gpt-6.2-sol', stream: true, compact: true, messages: [{ role: 'user', content: 'yo' }] });
  assert.equal(seen.at(-1).stream, undefined, 'compaction never streams');

  // Providers: connected with a key that is tried first, listed beside the built-in one, called at their own address.
  const provider = (method, body, query = '') => fetch(base + '/api/providers' + query, { method, headers: { ...auth, 'X-Lang': 'en' }, body: body && JSON.stringify(body) });
  const status = await (await provider('GET')).json();
  assert.deepEqual(status.catalog.map((p) => p.id), ['openai', 'acme'], 'only providers with an address and a usable model');
  const acme = { id: 'acme', baseURL: process.env.OPENAI_BASE_URL + '/acme', apiKey: 'wrong' };
  assert.match((await (await provider('POST', acme)).json()).error, /refused this API key/);
  const after = await (await provider('POST', { ...acme, apiKey: 'acme-key' })).json();
  assert.deepEqual(after.connected.map((p) => [p.id, p.name, p.models]), [['', '127.0.0.1', 4], ['acme', 'Acme', 1]]);
  assert.doesNotMatch(JSON.stringify(after), /acme-key|sk-test/, 'keys never come back');
  const merged = await (await fetch(base + '/api/models', { headers: auth })).json();
  assert.deepEqual(merged.models, ['gpt-6.2-sol', 'claude-x', 'acme/big-1'], 'models without tool use are left out');
  assert.equal(merged.info[2].context, 50000);
  const before = seen.length;
  assert.equal((await (await post({ model: 'acme/big-1', effort: 'high', messages: [{ role: 'user', content: 'yo' }] })).json()).message.content, 'from acme');
  assert.deepEqual([acmeRequests[0].model, acmeRequests[0].reasoning_effort, seen.length], ['big-1', 'high', before]);
  assert.equal(acmeRequests[0].max_completion_tokens, undefined, 'a provider of the user keeps its default');
  assert.equal((await provider('POST', { id: 'other', apiKey: 'k' })).status, 400, 'an unknown provider needs an address');
  await provider('DELETE', null, '?id=acme');
  assert.equal((await (await fetch(base + '/api/models', { headers: auth })).json()).models.length, 2);

  // Another person: only after the owner added them, with their own conversations, without the owner's settings and MCP servers.
  const call = async (headers, method, url, body) => { const r = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const sent = mails.length;
  assert.equal((await login({ email: 'friend@x.dev' })).status, 200, 'the same answer as for an invited address');
  assert.deepEqual((await call(auth, 'POST', '/api/accounts', { email: 'Friend@x.dev' })).body, { owner: 'owner@x.dev', emails: ['friend@x.dev'] });
  assert.equal((await call(auth, 'POST', '/api/accounts', { email: 'nonsense' })).status, 400);
  const friend = await signIn('friend@x.dev');
  assert.equal(mails.length, sent + 1, 'no mail before the invitation');
  for (const [method, url] of [['GET', '/api/accounts'], ['POST', '/api/accounts'], ['DELETE', '/api/accounts?email=owner@x.dev'], ['GET', '/api/mcp'], ['POST', '/api/mcp'], ['GET', '/api/providers'], ['DELETE', '/api/providers?id=x'], ['POST', '/api/skills'], ['POST', '/api/plugins?skill=x'], ['GET', '/api/plugins']]) {
    assert.equal((await call(friend, method, url, method === 'POST' ? { email: 'evil@x.dev' } : undefined)).status, 403, `${method} ${url}`);
  }
  const chatId = '11111111-1111-4111-8111-111111111111';
  const rev = '22222222-2222-4222-8222-222222222222';
  const mine = { id: chatId, log: [], messages: ['secret plan'], turns: [] };
  assert.equal((await call(auth, 'PUT', `/api/sessions?id=${chatId}&rev=${rev}`, mine)).status, 200);
  assert.deepEqual((await call(friend, 'GET', '/api/sessions')).body, { revs: {}, deleted: [] });
  assert.equal((await call(friend, 'GET', `/api/sessions?id=${chatId}&rev=${rev}`)).status, 409);
  await call(friend, 'DELETE', `/api/sessions?id=${chatId}`);
  assert.deepEqual((await call(auth, 'GET', `/api/sessions?id=${chatId}&rev=${rev}`)).body, mine, 'another person cannot delete it');
  await post({ model: 'gpt-6.2-sol', messages: [{ role: 'user', content: 'yo' }] });
  assert.ok(seen.at(-1).tools.some((t) => t.function.name === 'demo_echo'));
  await post({ model: 'gpt-6.2-sol', messages: [{ role: 'user', content: 'yo' }] }, friend);
  assert.ok(!seen.at(-1).tools.some((t) => t.function.name === 'demo_echo'));
  assert.equal((await call(friend, 'POST', '/api/tool', { name: 'demo_echo', args: { text: 'x' } })).status, 404);
  const ownShare = (await call(auth, 'POST', '/api/share', { title: 'mine', log: [] })).body.id;
  assert.equal((await call(friend, 'POST', '/api/share', { id: ownShare, title: 'changed', log: [] })).status, 404);
  await call(friend, 'DELETE', `/api/share?id=${ownShare}`);
  assert.deepEqual((await call({}, 'GET', `/share/${ownShare}.json`)).body, { title: 'mine', log: [] });
  await call(auth, 'DELETE', '/api/accounts?email=friend@x.dev');
  assert.equal((await call(friend, 'GET', '/api/sessions')).status, 401, 'signed out at once');
  await call(auth, 'DELETE', '/api/accounts?email=owner@x.dev');
  const elsewhere = await signIn('owner@x.dev');
  await call(elsewhere, 'POST', '/api/logout', {});
  assert.equal((await call(elsewhere, 'GET', '/api/models')).status, 401);
  assert.equal((await call(auth, 'GET', '/api/models')).status, 200, 'the owner stays, and so do other devices');

  const share = (method, body, query = '', headers = auth) => fetch(base + '/api/share' + query, { method, headers, body: body && JSON.stringify(body) });
  assert.equal((await share('POST', { log: [] }, '', {})).status, 401, 'sharing needs an account');
  const { id } = await (await share('POST', { title: 'S', log: [{ type: 'user', text: 'hi' }], messages: ['private'] })).json();
  const read = () => fetch(`${base}/share/${id}.json`);
  assert.deepEqual(await (await read()).json(), { title: 'S', log: [{ type: 'user', text: 'hi' }] }, 'readable without an account');
  assert.match(await (await fetch(`${base}/share/${id}`)).text(), /<!DOCTYPE html>/);
  await share('POST', { id, title: 'S2', log: [] });
  assert.equal((await (await read()).json()).title, 'S2');
  assert.equal((await share('POST', { id: 'A'.repeat(22), log: [] })).status, 404, 'an unknown id is not created');
  assert.equal((await share('POST', { id: '../../evil', log: [] })).status, 404);
  assert.equal((await fetch(`${base}/share/..%2Fmcp.json`)).status, 404);
  const css = await fetch(base + '/style.css?v=2');
  assert.equal(css.headers.get('cache-control'), 'private, no-cache', 'no proxy may keep old styles');
  assert.equal((await fetch(base + '/style.css', { headers: { 'If-None-Match': css.headers.get('etag') } })).status, 304);
  await share('DELETE', null, `?id=${id}`);
  assert.equal((await read()).status, 404);

  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/app.mjs')).headers.get('content-type'), 'text/javascript');
  assert.equal((await fetch(base + '/%2e%2e/server.js')).status, 404);
  } finally {
    app.close();
    fake.close();
    fs.rmSync(mcpFile, { force: true });
    fs.rmSync(state, { recursive: true, force: true });
  }
});

test('commands become scripts the user starts', async () => {
  const { scripts, platform, terminalLine } = await import('./public/shell.mjs');
  assert.equal(platform({ userAgentData: { platform: 'Windows' } }), 'windows');
  assert.equal(platform({ platform: 'MacIntel' }), 'mac');
  assert.equal(platform({ platform: 'Linux x86_64' }), 'linux');
  const win = scripts('d-1', "npm test; if ($?) { echo 'ok' }", 'windows');
  assert.deepEqual(Object.keys(win), ['d-1.ps1', 'd-1.cmd']);
  assert.ok(win['d-1.ps1'].startsWith('\ufeff'), 'PowerShell 5.1 needs the byte order mark for UTF-8');
  assert.match(win['d-1.ps1'], /Write-Host '> npm test; if \(\$\?\) \{ echo ''ok'' \}'/);
  assert.match(win['d-1.cmd'], /-File "%~dp0d-1\.ps1"/);
  assert.ok(scripts('d-2', "echo 'a'", 'linux')['d-2.sh'].includes("\n{\necho 'a'\n} 2>&1 | tee .opencode/run/d-2.log\n"));
  assert.equal(terminalLine('d-1', 'windows'), 'powershell -NoProfile -ExecutionPolicy Bypass -File .opencode\\run\\d-1.ps1');
});

test('a model codex-lb has no details for yet takes them from models.dev', async () => {
  const { Providers } = await import('./lib/providers.mjs');
  const all = new Providers({ builtin: { contextLimit: 200000 } });
  const known = { name: 'GPT-6.3 Astra', context: 1050000, images: true, efforts: ['low', 'max'] };
  const standIn = { id: 'gpt-6.3-astra', metadata: { display_name: 'gpt-6.3-astra', description: 'gpt-6.3-astra', context_window: 128000, input_modalities: ['text'], supported_reasoning_levels: [] } };
  assert.deepEqual((({ name, context, images, efforts }) => ({ name, context, images, efforts }))(all.describe({ name: 'p' }, standIn, known)), { name: 'GPT-6.3 Astra', context: 1050000, images: true, efforts: ['low', 'max'] });
  const set = { id: 'gpt-6.2-astra', metadata: { description: 'gpt-6.2-astra', context_window: 872000, supported_reasoning_levels: [{ effort: 'high' }] } };
  assert.equal(all.describe({ name: 'p' }, set, known).context, 872000, 'details set in codex-lb win');
  const gemini = { id: 'g', metadata: { description: 'g', context_window: 1048576, input_modalities: ['text'], supported_reasoning_levels: [] } };
  assert.deepEqual([all.describe({ name: 'p' }, gemini).context, all.describe({ name: 'p' }, gemini).images], [1048576, false], 'unknown to models.dev: kept');
});

test('sign-in codes: once, for ten minutes, five tries, a limit on mails', async () => {
  const { Accounts, cleanEmail } = await import('./lib/accounts.mjs');
  const file = require('path').join(require('os').tmpdir(), `ocw-accounts-${process.pid}.json`);
  let now = 1e12;
  let mail;
  const make = () => new Accounts({ file, owner: 'o@x.dev', now: () => now, mail: async (m) => { mail = m; } });
  const all = make();
  try {
    const wrong = () => (mail.code === '00000000' ? '00000001' : '00000000');
    let ticket = all.ask('o@x.dev', 'a');
    assert.equal(all.finish({ ticket: 'other', code: mail.code }), null, 'a code goes with its own request');
    const { token } = all.finish({ ticket, code: ` ${mail.code.slice(0, 4)} ${mail.code.slice(4)}` });
    assert.equal(all.finish({ ticket, code: mail.code }), null, 'once');
    assert.equal(all.finish({ link: mail.link }), null, 'the link goes with the code');
    assert.equal(all.finish({}), null);
    ticket = all.ask('o@x.dev', 'a');
    assert.equal(all.finish({ link: mail.link }).owner, true);
    ticket = all.ask('o@x.dev', 'a');
    for (let i = 0; i < 5; i++) assert.equal(all.finish({ ticket, code: wrong() }), null);
    assert.equal(all.finish({ ticket, code: mail.code }), null, 'five tries');
    ticket = all.ask('o@x.dev', 'a');
    now += 11 * 60_000;
    assert.equal(all.finish({ ticket, code: mail.code }), null, 'expired');
    for (let i = 4; i < 10; i++) assert.ok(all.ask('o@x.dev', `ip${i}`));
    assert.equal(all.ask('o@x.dev', 'b'), null, 'ten mails an hour');
    now += 61 * 60_000;
    assert.ok(all.ask('o@x.dev', 'b'));
    assert.deepEqual(make().user(token), { email: 'o@x.dev', owner: true }, 'kept over a restart');
    now += 61 * 24 * 60 * 60_000;
    assert.equal(all.user(token), null, 'unused for 60 days');
    assert.equal(all.user(''), null);
    assert.equal(cleanEmail('a@x.dev, b@x.dev'), null);
    assert.equal(cleanEmail('a@x.dev\nBcc: b@x.dev'), null);
  } finally { fs.rmSync(file, { force: true }); }
});

test('shortcuts: key events and written combinations meet in one spelling', async () => {
  const { comboOf, normalizeCombo, combosOf } = await import('./public/settings.mjs');
  const { parseTokens } = await import('./public/settings.mjs');
  assert.deepEqual(['400000', '400k', '1.5M', '250,000', 'off', '0', '5k', 'abc', '400kb'].map(parseTokens), [400000, 400000, 1500000, 250000, 0, 0, null, null, null]);
  const press = (key, code, mods = {}) => comboOf({ key, code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods }, false);
  assert.equal(press('K', 'KeyK', { ctrlKey: true, shiftKey: true }), normalizeCombo('shift+mod+k', false));
  assert.equal(press('>', 'Period', { ctrlKey: true, shiftKey: true }), normalizeCombo('mod+shift+.', false));
  assert.equal(press('l', 'KeyL', { ctrlKey: true }), normalizeCombo('ctrl+l', false), 'ctrl is mod off the Mac');
  assert.equal(press('Control', 'ControlLeft', { ctrlKey: true }), '');
  assert.deepEqual(combosOf('x', 'escape,mod+g'), ['escape', 'mod+g']);
});

test('webfetch only reaches public addresses', async () => {
  const { isPublicAddress } = await import('./lib/web.mjs');
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.13', '100.81.161.103', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('conversations: two devices, a conflict, deletion everywhere, offline deletion', async (t) => {
  t.mock.method(globalThis, 'setTimeout', () => 0); // the test says when to sync
  const { Sessions, isId } = await import('./lib/sessions.mjs');
  const { makeSync } = await import('./public/sync.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocw-sessions-'));
  const store = new Sessions(dir);
  let online = true;
  const call = async (method, query, body) => {
    if (!online) throw new Error('offline');
    const q = new URLSearchParams(query);
    const [id, rev, base] = ['id', 'rev', 'base'].map((k) => q.get(k) || '');
    if (method === 'DELETE') return store.remove(id);
    if (method === 'GET') return id ? JSON.parse(fs.readFileSync(store.file(id, rev), 'utf8')) : store.index();
    const refused = store.put(id, rev, base, body);
    if (refused) throw Object.assign(new Error(refused), { status: refused === 'deleted' ? 410 : 409 });
  };
  const device = () => {
    const kept = new Map();
    const local = new Map();
    const d = { list: [], kept, error: null };
    const db = { get: async (id) => structuredClone(kept.get(id)), put: async (s) => void kept.set(s.id, structuredClone(s)), remove: async (id) => void kept.delete(id) };
    d.sync = makeSync({
      call, db, delay: 1e6, lock: (work) => work(),
      storage: { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, v) },
      page: {
        list: () => d.list, idle: () => true, add: (s) => void d.list.push(s), changed() {}, failed: (e) => (d.error = e), copyTitle: (t) => `${t} (copy)`,
        drop: async (s) => { d.list = d.list.filter((o) => o !== s); kept.delete(s.id); },
      },
    });
    return d;
  };
  const say = (s, text) => s.log.push({ type: 'user', text });
  const [a, b] = [device(), device()];
  const s = { id: crypto.randomUUID(), title: 'Một', scratch: 'here', persisted: true, folder: { name: 'f' }, log: [], messages: [], turns: [{ started: 1, changes: { 'x.txt': 'old' } }] };
  say(s, 'hi');
  a.list.push(s);
  await a.sync.put(s);
  await a.sync.sync();
  assert.equal(a.error, null);
  assert.ok(isId(s.rev) && !s.dirty);

  await b.sync.sync();
  assert.equal(b.list[0].log[0].text, 'hi');
  assert.equal(b.list[0].folder, null);
  assert.equal(b.list[0].scratch, undefined);
  assert.ok(!fs.readFileSync(store.file(s.id, s.rev), 'utf8').includes('old')); // file contents stay on the device

  say(b.list[0], 'from b');
  await b.sync.put(b.list[0]);
  await b.sync.sync();
  await a.sync.sync();
  assert.equal(s.log.length, 2);
  assert.equal(s.folder.name, 'f');
  assert.equal(s.scratch, 'here');
  assert.equal(s.turns[0].changes['x.txt'], 'old');

  // Both change it: neither version is lost.
  say(s, 'a2');
  await a.sync.put(s);
  say(b.list[0], 'b2');
  await b.sync.put(b.list[0]);
  await a.sync.sync();
  await b.sync.sync();
  await a.sync.sync();
  for (const d of [a, b]) assert.deepEqual(d.list.map((x) => x.log.at(-1).text).sort(), ['a2', 'b2']);

  // Deleted offline on one device: gone from the server and the other device once it is back.
  online = false;
  await a.sync.remove(s.id);
  a.list = a.list.filter((x) => x !== s);
  await a.sync.sync();
  assert.equal(a.sync.waiting(), 1);
  online = true;
  await a.sync.sync();
  assert.equal(a.sync.waiting(), 0);
  const gone = b.list.find((x) => x.id === s.id);
  say(gone, 'late');
  await b.sync.put(gone);
  await b.sync.sync();
  assert.equal(b.list.length, 1);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith(s.id)), [`${s.id}.deleted`]);
  fs.rmSync(dir, { recursive: true });
});

test('design search runs the skill script and passes no option through the query', async () => {
  const { designSearch } = await import('./lib/design-search.mjs');
  assert.match(await designSearch({ query: 'keyboard focus modal', domain: 'ux' }), /Result 1/);
  assert.match(await designSearch({ query: 'coffee shop landing', designSystem: true, density: 3 }), /color/i);
  assert.match(await designSearch({ query: '--persist', domain: 'ux' }), /Query:\*\* --persist/);
  assert.throws(() => designSearch({}), /query is required/);
});

test('an always-on skill stays so when the page saves it', async () => {
  const { Skills } = await import('./lib/skills.mjs');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ocw-skills-')), 'skills.json');
  const skills = new Skills(file);
  skills.save({ id: 'lazy', description: 'd', body: 'b', always: true });
  skills.save({ id: 'lazy', description: 'd', body: 'b', enabled: false }, true);
  assert.deepEqual(skills.list().map((s) => [s.always, s.enabled]), [[true, false]]);
});

test('mcp sign-in: a call refused with an old token gets the renewed one, without a second refresh', async () => {
  const { McpAuth } = await import('./lib/mcp-oauth.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-auth-'));
  const auth = new McpAuth(path.join(dir, 'auth.json'));
  const server = { name: 's', url: 'https://mcp.example/mcp' };
  let refreshes = 0;
  auth.refresh = async () => { refreshes++; return 'a3'; };
  auth.save('s', { url: server.url, access_token: 'a2', refresh_token: 'r2' });
  assert.equal(await auth.token(server, 'a1'), 'a2');
  assert.equal(refreshes, 0);
  assert.equal(await auth.token(server, 'a2'), 'a3');
  assert.equal(await auth.token(server), 'a2');
  assert.equal(refreshes, 1);
  fs.rmSync(dir, { recursive: true });
});
