// A project's own opencode setup, read from the opened folder: opencode.json(c), agents, skills, commands,
// and the permission rules opencode applies (packages/core/src/config, permission.ts, skill.ts).
import { readText, listDir, globToRegExp, listAllFiles } from './tools.mjs';

// ---- Small parsers ----
// JSONC: comments and trailing commas, as opencode.jsonc allows.
export function parseJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '}' || c === ']') out = out.replace(/,\s*$/, '');
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else {
      out += c;
    }
  }
  return JSON.parse(out);
}

const scalar = (raw) => {
  const v = raw.trim();
  if (/^".*"$/s.test(v)) return v.slice(1, -1).replace(/\\(["\\n])/g, (_, c) => (c === 'n' ? '\n' : c));
  if (/^'.*'$/s.test(v)) return v.slice(1, -1).replaceAll("''", "'");
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v !== '' && !Number.isNaN(Number(v))) return Number(v);
  return v;
};

// Markdown frontmatter: the YAML subset agent, command and skill files use (scalars, also over several lines, nested maps, - lists).
export function parseFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { data: {}, body: text };
  const data = {};
  const stack = [{ indent: -1, obj: data }];
  const lines = match[1].split(/\r?\n/);
  const indentOf = (line) => line.length - line.trimStart().length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = indentOf(line);
    while (stack.length > 1 && indent <= stack.at(-1).indent) stack.pop();
    const parent = stack.at(-1).obj;
    const item = line.trim().match(/^-\s+(.*)$/);
    if (item) {
      // "- value" lines belong to the key whose (still empty) map is on top of the stack.
      const top = stack.at(-1);
      if (top.key === undefined) continue;
      const holder = stack.at(-2).obj;
      if (!Array.isArray(holder[top.key])) holder[top.key] = [];
      holder[top.key].push(scalar(item[1]));
      continue;
    }
    const pair = line.trim().match(/^(["']?)([^"':]+)\1\s*:\s*(.*)$/);
    if (!pair) continue;
    const key = pair[2].trim();
    if (pair[3] === '') {
      parent[key] = {};
      stack.push({ indent, obj: parent[key], key });
    } else {
      // Deeper lines below a value go on with it: folded into one line, or kept as they are after "|".
      const more = [];
      while (i + 1 < lines.length && (!lines[i + 1].trim() || indentOf(lines[i + 1]) > indent)) more.push(lines[++i].trim());
      const block = pair[3].match(/^([|>])[-+\d]*$/)?.[1];
      parent[key] = block ? more.join(block === '|' ? '\n' : ' ').trim() : scalar([pair[3], ...more].join(' '));
    }
  }
  // An empty map that only had "- items" under it became a list above; one with nothing stays {}.
  return { data, body: text.slice(match[0].length) };
}

async function tryRead(root, path) {
  try {
    return await readText(root, path);
  } catch {
    return null;
  }
}

async function tryList(root, path) {
  try {
    return await listDir(root, path);
  } catch {
    return [];
  }
}

// ---- Built-in agents (opencode plugin/agent.ts, plugin/plan.ts) ----
export const BUILTIN_PRIMARY = [
  { id: 'build', name: 'Build', description: 'The default agent. Executes tools based on configured permissions.', builtin: true },
  { id: 'plan', name: 'Plan', description: 'Read-only agent for exploring the codebase and planning work before implementation.', builtin: true },
];
export const BUILTIN_SUBAGENTS = [
  { id: 'general', name: 'General', description: 'General-purpose agent for researching complex questions and executing multi-step tasks. Use this agent to execute multiple units of work in parallel.', builtin: true },
  { id: 'explore', name: 'Explore', description: 'Fast agent specialized for exploring codebases. Use this when you need to quickly find files by patterns (eg. "src/components/**/*.tsx"), search code for keywords (eg. "API endpoints"), or answer questions about the codebase (eg. "how do API endpoints work?"). When calling this agent, specify the desired thoroughness level: "quick" for basic searches, "medium" for moderate exploration, or "very thorough" for comprehensive analysis across multiple locations and naming conventions.', builtin: true },
];

const titleCase = (id) => id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function agentFrom(id, spec, body, defaultMode) {
  return {
    id,
    name: spec.name || titleCase(id),
    description: String(spec.description || ''),
    mode: ['primary', 'subagent', 'all'].includes(spec.mode) ? spec.mode : defaultMode,
    model: typeof spec.model === 'string' ? spec.model : undefined,
    prompt: String(spec.prompt || body || '').trim(),
    tools: spec.tools && typeof spec.tools === 'object' ? spec.tools : {},
    permission: spec.permission && typeof spec.permission === 'object' ? spec.permission : undefined,
    disabled: spec.disable === true || spec.disabled === true,
  };
}

// ---- Loading the project ----
export async function loadProjectConfig(root) {
  const config = {};
  for (const path of ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']) {
    const text = await tryRead(root, path);
    if (!text) continue;
    try {
      Object.assign(config, parseJsonc(text));
    } catch (e) {
      config.errors = [...(config.errors || []), `${path}: ${e.message}`];
    }
  }

  // Instruction files: AGENTS.md (or CLAUDE.md), plus the "instructions" globs in opencode.json.
  const instructions = [];
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const text = await tryRead(root, name);
    if (text) {
      instructions.push({ path: name, text });
      break;
    }
  }
  if (Array.isArray(config.instructions) && config.instructions.length) {
    const files = await listAllFiles(root);
    for (const pattern of config.instructions) {
      if (typeof pattern !== 'string' || /^https?:/.test(pattern)) continue;
      const re = globToRegExp(pattern.replace(/^\.\//, ''));
      for (const path of files.filter((f) => re.test(f)).slice(0, 20)) {
        if (instructions.some((i) => i.path === path)) continue;
        const text = await tryRead(root, path);
        if (text) instructions.push({ path, text: text.slice(0, 50000) });
      }
    }
  }

  // Agents: opencode.json "agent" entries and .opencode/{agent,agents,mode,modes}/*.md files.
  const agents = [];
  for (const [id, spec] of Object.entries(config.agent || config.mode || {})) {
    if (spec && typeof spec === 'object') agents.push(agentFrom(id, spec, '', 'all'));
  }
  for (const dir of ['.opencode/agent', '.opencode/agents', '.opencode/mode', '.opencode/modes']) {
    for (const entry of await tryList(root, dir)) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.md')) continue;
      const { data, body } = parseFrontmatter(await readText(root, `${dir}/${entry.name}`));
      const id = entry.name.slice(0, -3);
      const index = agents.findIndex((a) => a.id === id);
      const agent = agentFrom(id, data, body, dir.includes('mode') ? 'primary' : 'all');
      if (index >= 0) agents[index] = { ...agents[index], ...Object.fromEntries(Object.entries(agent).filter(([, v]) => v !== undefined && v !== '')) };
      else agents.push(agent);
    }
  }
  // Settings for built-in agents (e.g. "build": { "model": … }) adjust them instead of adding new ones.
  const builtinIds = new Set([...BUILTIN_PRIMARY, ...BUILTIN_SUBAGENTS].map((a) => a.id));
  const overrides = Object.fromEntries(agents.filter((a) => builtinIds.has(a.id)).map((a) => [a.id, a]));
  const custom = agents.filter((a) => !builtinIds.has(a.id) && !a.disabled);
  const primary = [
    ...BUILTIN_PRIMARY.filter((a) => !overrides[a.id]?.disabled).map((a) => ({ ...a, ...pick(overrides[a.id]) })),
    ...custom.filter((a) => a.mode !== 'subagent'),
  ];
  const subagents = [
    ...BUILTIN_SUBAGENTS.filter((a) => !overrides[a.id]?.disabled).map((a) => ({ ...a, ...pick(overrides[a.id]) })),
    ...custom.filter((a) => a.mode !== 'primary'),
  ];

  // Commands: .opencode/command(s)/*.md and opencode.json "command".
  const commands = [];
  for (const dir of ['.opencode/command', '.opencode/commands']) {
    for (const entry of await tryList(root, dir)) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.md')) continue;
      const { data, body } = parseFrontmatter(await readText(root, `${dir}/${entry.name}`));
      commands.push({ name: entry.name.slice(0, -3), description: String(data.description || ''), template: body, agent: data.agent, model: data.model });
    }
  }
  for (const [name, spec] of Object.entries(config.command || {})) {
    if (spec?.template) commands.push({ name, description: String(spec.description || ''), template: String(spec.template), agent: spec.agent, model: spec.model });
  }

  // Skills: <dir>/<id>/SKILL.md under .opencode/skill(s), .claude/skills and .agents/skills.
  const skills = [];
  for (const dir of ['.opencode/skill', '.opencode/skills', '.claude/skills', '.agents/skills']) {
    for (const entry of await tryList(root, dir)) {
      if (entry.kind !== 'directory' || skills.some((s) => s.id === entry.name)) continue;
      const text = await tryRead(root, `${dir}/${entry.name}/SKILL.md`);
      if (!text) continue;
      const { data, body } = parseFrontmatter(text);
      skills.push({ id: entry.name, name: String(data.name || entry.name), description: String(data.description || ''), dir: `${dir}/${entry.name}`, body });
    }
  }

  // MCP servers the project names: Claude Code's .mcp.json and opencode.json "mcp". Offered in Settings, never connected unasked.
  const mcp = { ...config.mcp };
  const mcpText = await tryRead(root, '.mcp.json');
  if (mcpText) {
    try {
      Object.assign(mcp, parseJsonc(mcpText).mcpServers);
    } catch (e) {
      config.errors = [...(config.errors || []), `.mcp.json: ${e.message}`];
    }
  }

  return {
    config,
    mcp,
    model: typeof config.model === 'string' ? config.model : undefined,
    instructions,
    primary,
    subagents,
    commands,
    skills,
    permission: config.permission,
    errors: config.errors || [],
  };
}

function pick(agent) {
  if (!agent) return {};
  const out = {};
  for (const key of ['model', 'prompt', 'tools', 'permission', 'description']) if (agent[key]) out[key] = agent[key];
  return out;
}

// What the skill tool returns, in opencode's <skill_content> shape (skill.ts toModelOutput).
export async function skillOutput(root, skill) {
  const files = Object.keys(skill.files || {});
  const walk = async (path, depth) => {
    for (const entry of await tryList(root, path)) {
      if (files.length >= 30) return;
      const full = `${path}/${entry.name}`;
      if (entry.kind === 'directory' && depth < 3) await walk(full, depth + 1);
      else if (entry.kind === 'file' && entry.name !== 'SKILL.md') files.push(full.slice(skill.dir.length + 1));
    }
  };
  if (skill.dir) await walk(skill.dir, 0);
  return [
    `<skill_content name="${skill.name}">`,
    `# Skill: ${skill.name}`,
    '',
    skill.body.trim(),
    '',
    ...(skill.dir ? [
      `Base directory for this skill: ${skill.dir}`,
      'Relative paths in this skill (e.g., scripts/, reference/) are relative to this base directory.',
      'Note: file list is sampled.',
    ] : [`This skill is not in the opened folder. To read one of its files, call the skill tool with the id "${skill.id}/<file>".`]),
    '',
    '<skill_files>',
    ...files.map((file) => `<file>${file}</file>`),
    '</skill_files>',
    '</skill_content>',
  ].join('\n');
}

// ---- Permissions (opencode permission.ts): allow / ask / deny per tool, optionally per pattern; the last match wins ----
const DEFAULT_RULES = [
  ['*', '*', 'allow'],
  ['read', '*.env', 'ask'],
  ['read', '*.env.*', 'ask'],
  ['read', '*.env.example', 'allow'],
];

// Which permission a tool asks for, and what it acts on.
export function permissionKey(tool) {
  if (tool === 'patch' || tool === 'edit' || tool === 'write' || tool === 'image') return 'edit';
  return tool;
}

const wildcard = (pattern) => new RegExp('^' + String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 's');

// opencode.json "permission" (and an agent's) as [key, pattern, action] rules.
export function expandRules(permission) {
  const rules = [];
  if (!permission) return rules;
  if (typeof permission === 'string') return [['*', '*', permission]];
  for (const [key, value] of Object.entries(permission)) {
    const keys = key === 'task' ? ['subagent'] : [key];
    for (const k of keys) {
      if (typeof value === 'string') rules.push([k, '*', value]);
      else if (value && typeof value === 'object') for (const [pattern, action] of Object.entries(value)) rules.push([k, pattern, String(action)]);
    }
  }
  return rules;
}

// The action for one tool call: each target (path, url, query…) is checked and the strictest result wins.
export function evaluate(rulesList, tool, targets) {
  const key = permissionKey(tool);
  const rules = [...DEFAULT_RULES, ...rulesList.flat()];
  const order = { allow: 0, ask: 1, deny: 2 };
  let result = 'allow';
  for (const target of targets.length ? targets : ['*']) {
    const name = String(target).split('/').at(-1);
    let action = 'allow';
    for (const [k, pattern, act] of rules) {
      if (!wildcard(k).test(key)) continue;
      const re = wildcard(pattern);
      if (pattern === '*' || re.test(target) || re.test(name)) action = act;
    }
    if ((order[action] ?? 0) > order[result]) result = action;
  }
  return result;
}

// What a call acts on, for rules and the permission prompt.
export function permissionTargets(tool, args, patchPaths) {
  switch (tool) {
    case 'patch':
      try {
        return patchPaths(args.patchText);
      } catch {
        return ['*'];
      }
    case 'edit':
    case 'write':
    case 'image':
    case 'read':
      return [args.path || '.'];
    case 'glob':
    case 'grep':
      return [args.pattern || '*'];
    case 'webfetch':
      return [args.url || '*'];
    case 'websearch':
      return [args.query || '*'];
    case 'subagent':
      return [args.agent || '*'];
    case 'skill':
      return [args.id || '*'];
    default:
      return ['*'];
  }
}
