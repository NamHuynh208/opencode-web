// Code colours from opencode's highlighter, @pierre/highlights 0.2.0 (vendor/highlights, Apache-2.0), with its
// palette (packages/ui/src/context/highlight-theme.tsx): each value names a CSS variable, so code follows the theme.
import { init, codeToTokens, isSupportedLanguage } from './vendor/highlights/highlighter.js';
import wasm from './vendor/highlights/highlights.wasm.mjs';

init(new WebAssembly.Module(wasm));

const THEME = {
  name: 'OpenCode',
  appearance: 'dark',
  cssVariables: { prefix: '--' },
  style: {
    'editor.background': 'color-background-stronger',
    'editor.foreground': 'text-base',
    created: 'syntax-diff-add',
    deleted: 'syntax-diff-delete',
    modified: 'syntax-diff-unknown',
    syntax: {
      attribute: 'syntax-property',
      background: 'color-background-stronger',
      boolean: 'syntax-constant',
      comment: 'syntax-comment',
      constant: 'syntax-constant',
      constructor: 'syntax-type',
      'diff.minus': 'syntax-diff-delete',
      'diff.plus': 'syntax-diff-add',
      embedded: 'text-base',
      emphasis: 'text-base',
      enum: 'syntax-type',
      foreground: 'text-base',
      function: 'syntax-primitive',
      hint: 'syntax-comment',
      keyword: 'syntax-keyword',
      'keyword.operator': 'syntax-operator',
      label: 'syntax-constant',
      link_text: 'syntax-info',
      link_uri: 'syntax-keyword',
      namespace: 'syntax-constant',
      number: 'syntax-constant',
      operator: 'syntax-operator',
      predictive: { color: 'syntax-comment', font_style: 'italic' },
      preproc: 'syntax-keyword',
      primary: 'syntax-info',
      property: 'syntax-variable',
      punctuation: 'syntax-punctuation',
      'punctuation.special': 'syntax-keyword',
      selector: 'syntax-keyword',
      'selector.class': 'syntax-property',
      'selector.id': 'syntax-primitive',
      'selector.pseudo': 'syntax-operator',
      string: 'syntax-string',
      'string.escape': 'syntax-constant',
      'string.regex': 'syntax-regexp',
      'string.special': 'syntax-constant',
      tag: 'syntax-keyword',
      'tag.component.jsx': 'syntax-type',
      text: 'text-base',
      'text.literal': 'syntax-string',
      title: { color: 'syntax-keyword', font_weight: 700 },
      type: 'syntax-type',
      variable: 'syntax-variable',
      'variable.parameter': 'text-base',
      'variable.special': 'syntax-constant',
      variant: 'syntax-constant',
    },
  },
};

export const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const MAX_CHARS = 400000; // longer texts stay plain
const cache = new Map(); // views redraw often; the same text is tokenized once

// One HTML string per line; a comment or string that spans lines keeps its colour on each.
export function highlightLines(code, language = '') {
  const name = language.trim().split(/\s+/)[0].toLowerCase();
  const lang = { console: 'bash', env: 'bash', ini: 'toml' }[name] || name;
  if (code.length > MAX_CHARS || !isSupportedLanguage(lang)) return code.split('\n').map(escapeHtml);
  const key = `${lang}\n${code}`;
  let lines = cache.get(key);
  if (!lines) {
    lines = codeToTokens(code, { lang, theme: THEME }).tokens.map((line) => line.map((t) => {
      const style = `color:${t.color}${t.fontStyle & 1 ? ';font-style:italic' : ''}${t.fontStyle & 2 ? ';font-weight:700' : ''}`;
      return `<span style="${style}">${escapeHtml(t.content)}</span>`;
    }).join(''));
    if (cache.size >= 60) cache.clear();
    cache.set(key, lines);
  }
  return lines;
}
