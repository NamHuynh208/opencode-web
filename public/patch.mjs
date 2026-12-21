// Port of opencode packages/util/src/patch.ts (MIT, see prompts/LICENSE-opencode) without the effect dependency.
// parse() returns hunks or throws; derive() applies update chunks to a file's text.

const BOM = '﻿';

export function parse(patchText) {
  const lines = stripHeredoc(patchText.trim())
    .split('\n')
    .map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (lines[0]?.trim() !== '*** Begin Patch') throw new Error("The first line of the patch must be '*** Begin Patch'");
  const end = lines.at(-1)?.trim() === '*** End Patch' ? lines.length - 1 : -1;
  if (end <= 0) throw new Error("The last line of the patch must be '*** End Patch'");

  const hunks = [];
  let index = 1;
  while (index < end) {
    const header = lines[index].trim();
    if (header.startsWith('*** Add File: ')) {
      const path = header.slice('*** Add File: '.length).trim();
      const parsed = parseAdd(lines, index + 1, end, path);
      hunks.push({ type: 'add', path, contents: parsed.content });
      index = parsed.next;
      continue;
    }
    if (header.startsWith('*** Delete File: ')) {
      const path = header.slice('*** Delete File: '.length).trim();
      const next = lines[index + 1]?.trim();
      if (index + 1 < end && next !== undefined && !isBoundary(next)) {
        throw new Error(`Invalid hunk at line ${index + 2}: Delete hunks do not contain body lines ('${next}')`);
      }
      hunks.push({ type: 'delete', path });
      index++;
      continue;
    }
    if (header.startsWith('*** Update File: ')) {
      const path = header.slice('*** Update File: '.length).trim();
      let next = index + 1;
      let movePath;
      while (lines[next]?.trimEnd() === '*** End of File') next++;
      const move = lines[next]?.trimEnd();
      if (move === '*** Move to:' || move?.startsWith('*** Move to: ')) {
        movePath = move.slice('*** Move to: '.length).trim();
        if (!movePath) throw new Error(`Invalid hunk at line ${next + 1}: Move destination for '${path}' must not be empty`);
        next++;
      }
      const parsed = parseUpdate(lines, next, end, path, index);
      hunks.push({ type: 'update', path, movePath, chunks: parsed.chunks });
      index = parsed.next;
      continue;
    }
    throw new Error(
      `Invalid hunk at line ${index + 1}: '${header}' is not a valid hunk header. Valid hunk headers: '*** Add File: {path}', '*** Delete File: {path}', '*** Update File: {path}'`,
    );
  }
  return hunks;
}

export function derive(path, chunks, original) {
  const bom = original.startsWith(BOM);
  const lines = (bom ? original.slice(1) : original).split('\n');
  if (lines.at(-1) === '') lines.pop();
  const replacements = computeReplacements(lines, path, chunks);
  for (const [start, remove, insert] of replacements.reverse()) lines.splice(start, remove, ...insert);
  // The split removed the file's terminating newline, so restore exactly one and keep any trailing blank line.
  lines.push('');
  return (bom ? BOM : '') + lines.join('\n');
}

function parseAdd(lines, start, end, path) {
  const content = [];
  let index = start;
  while (index < end && !isBoundary(lines[index].trim())) {
    if (!lines[index].startsWith('+')) {
      throw new Error(`Invalid Add File line for '${path}' at line ${index + 1}: expected a line starting with '+', got '${lines[index].trim()}'`);
    }
    content.push(`${lines[index].slice(1)}\n`);
    index++;
  }
  return { content: content.join(''), next: index };
}

function parseUpdate(lines, start, end, path, hunk) {
  const chunks = [];
  let index = start;
  let afterEndOfFile = false;
  const unexpected = (line, at) =>
    new Error(`Invalid hunk at line ${at + 1}: Unexpected line found in update hunk: '${line}'. Every line should start with ' ' (context line), '+' (added line), or '-' (removed line)`);
  while (index < end) {
    const line = lines[index];
    const updateLine = line.trimEnd();
    if (afterEndOfFile) {
      if (updateLine === '') { index++; continue; }
      if (updateLine === '@@' || updateLine.startsWith('@@ ')) afterEndOfFile = false;
      else if (isBoundary(updateLine)) break;
      else throw new Error(`Invalid hunk at line ${index + 1}: Expected update hunk to start with a @@ context marker, got: '${line}'`);
    }
    if (updateLine === '*** End of File') {
      const chunk = chunks.at(-1);
      if (chunk && chunk.oldLines.length === 0 && chunk.newLines.length === 0) {
        throw new Error(`Invalid hunk at line ${index + 1}: Update hunk does not contain any lines`);
      }
      if (chunk) {
        chunk.endOfFile = true;
        afterEndOfFile = true;
      }
      index++;
      continue;
    }
    if (isBoundary(updateLine)) break;
    if (updateLine === '@@' || updateLine.startsWith('@@ ')) {
      const previous = chunks.at(-1);
      if (previous && previous.oldLines.length === 0 && previous.newLines.length === 0) throw unexpected(line, index);
      chunks.push({ oldLines: [], newLines: [], changeContext: updateLine === '@@' ? undefined : updateLine.slice(3) });
      index++;
      continue;
    }
    if (chunks.length === 0) chunks.push({ oldLines: [], newLines: [] });
    const chunk = chunks.at(-1);
    if (line === '') {
      chunk.oldLines.push('');
      chunk.newLines.push('');
    } else if (line.startsWith(' ')) {
      chunk.oldLines.push(line.slice(1));
      chunk.newLines.push(line.slice(1));
    } else if (line.startsWith('-')) {
      chunk.oldLines.push(line.slice(1));
    } else if (line.startsWith('+')) {
      chunk.newLines.push(line.slice(1));
    } else {
      if (chunk.oldLines.length > 0 || chunk.newLines.length > 0) {
        throw new Error(`Invalid hunk at line ${index + 1}: Expected update hunk to start with a @@ context marker, got: '${line}'`);
      }
      throw unexpected(line, index);
    }
    index++;
  }
  if (chunks.length === 0) throw new Error(`Invalid hunk at line ${hunk + 1}: Update file hunk for path '${path}' is empty`);
  const last = chunks.at(-1);
  if (last.oldLines.length === 0 && last.newLines.length === 0) throw unexpected(lines[index]?.trim() ?? '', index);
  return { chunks, next: index };
}

function isBoundary(line) {
  return (
    line === '*** End Patch' ||
    line.startsWith('*** Add File: ') ||
    line.startsWith('*** Delete File: ') ||
    line.startsWith('*** Update File: ')
  );
}

function computeReplacements(lines, path, chunks) {
  const replacements = [];
  let lineIndex = 0;
  for (const chunk of chunks) {
    if (chunk.changeContext) {
      const context = seek(lines, [chunk.changeContext], lineIndex);
      if (context === -1) throw new Error(`Failed to find context '${chunk.changeContext}' in ${path}`);
      lineIndex = context + 1;
    }
    if (chunk.oldLines.length === 0) {
      replacements.push([lines.length, 0, chunk.newLines]);
      continue;
    }
    let oldLines = chunk.oldLines;
    let newLines = chunk.newLines;
    let found = seek(lines, oldLines, lineIndex, chunk.endOfFile);
    if (found === -1 && oldLines.at(-1) === '') {
      oldLines = oldLines.slice(0, -1);
      if (newLines.at(-1) === '') newLines = newLines.slice(0, -1);
      found = seek(lines, oldLines, lineIndex, chunk.endOfFile);
    }
    if (found === -1) throw new Error(`Failed to find expected lines in ${path}:\n${chunk.oldLines.join('\n')}`);
    replacements.push([found, oldLines.length, newLines]);
    lineIndex = found + oldLines.length;
  }
  return replacements.sort((left, right) => left[0] - right[0]);
}

function seek(lines, pattern, start, eof = false) {
  if (pattern.length === 0) return -1;
  if (eof) {
    const offset = lines.length - pattern.length;
    if (offset < start) return -1;
    for (const compare of [exact, rstrip, trim, normalized]) {
      if (matches(lines, pattern, offset, compare)) return offset;
    }
    return -1;
  }
  for (const compare of [exact, rstrip, trim, normalized]) {
    for (let offset = start; offset <= lines.length - pattern.length; offset++) {
      if (matches(lines, pattern, offset, compare)) return offset;
    }
  }
  return -1;
}

const matches = (lines, pattern, offset, compare) => pattern.every((line, index) => compare(lines[offset + index], line));
const exact = (left, right) => left === right;
const rstrip = (left, right) => left.trimEnd() === right.trimEnd();
const trim = (left, right) => left.trim() === right.trim();
const normalized = (left, right) => normalize(left.trim()) === normalize(right.trim());
const normalize = (value) =>
  value
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/[  -   　]/g, ' ');
const stripHeredoc = (input) => input.match(/^(?:cat\s+)?<<(['"]?)(\w+)\1\s*\n([\s\S]*?)\n\2\s*$/)?.[3] ?? input;
