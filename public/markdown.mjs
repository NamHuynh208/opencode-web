// Markdown to sanitized HTML in opencode's markup: code blocks are
// <div data-component="markdown-code"><pre><code>…</code></pre><div data-slot="markdown-code-toolbar">…</div></div>
// and code is coloured by highlight.mjs.
import { ICONS } from './oc/icons.mjs';
import { escapeHtml, highlightLines } from './highlight.mjs';
import { L } from './settings.mjs';

export function iconSvg(name, size = 16) {
  const icon = ICONS[name];
  if (!icon) return '';
  return `<svg data-slot="icon-svg" width="${size}" height="${size}" viewBox="${icon.viewBox}" fill="none" aria-hidden="true">${icon.body}</svg>`;
}


const SHELL = new Set(['sh', 'bash', 'zsh', 'shell', 'console', 'powershell', 'ps1', 'cmd', 'bat']);

const katexHtml = (tex, displayMode) => katex.renderToString(tex, { displayMode, throwOnError: false, output: 'htmlAndMathml' });

// $inline$ and $$block$$ math, as opencode renders with KaTeX.
marked.use({
  extensions: [
    {
      name: 'blockMath',
      level: 'block',
      start: (src) => src.indexOf('$$'),
      tokenizer(src) {
        const match = /^\$\$([\s\S]+?)\$\$(?:\n|$)/.exec(src);
        if (match) return { type: 'blockMath', raw: match[0], text: match[1].trim() };
      },
      renderer: (token) => `<div class="math-block">${katexHtml(token.text, true)}</div>`,
    },
    {
      name: 'inlineMath',
      level: 'inline',
      start: (src) => src.indexOf('$'),
      tokenizer(src) {
        // Opening $ not followed by a space, closing $ not preceded by one and not followed by a digit (keeps "$5 and $10" as text).
        const match = /^\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/.exec(src);
        if (match) return { type: 'inlineMath', raw: match[0], text: match[1] };
      },
      renderer: (token) => katexHtml(token.text, false),
    },
  ],
});

marked.use({
  gfm: true,
  renderer: {
    code({ text, lang }) {
      const language = (lang || '').trim().split(/\s+/)[0];
      if (language.toLowerCase() === 'mermaid') {
        // The source stays in <code>: DOMPurify drops attribute values containing "-->", which mermaid arrows use.
        return `<div data-component="markdown-code" data-mermaid-pending="true" data-mermaid=""><pre><code>${escapeHtml(text)}</code></pre></div>`;
      }
      const kind = SHELL.has(language.toLowerCase()) ? ' data-code-kind="shell"' : '';
      return `<div data-component="markdown-code"${kind}><pre class="highlights"><code${language ? ` class="language-${escapeHtml(language)}"` : ''}>${highlightLines(text, language).join('\n')}</code></pre>`
        + `<div data-slot="markdown-code-toolbar"><span data-slot="markdown-copy-button"><button type="button" data-copy-code aria-label="${L('Sao chép', 'Copy')}">${iconSvg('copy')}</button></span></div></div>`;
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      return `<a href="${escapeHtml(href)}"${title ? ` title="${escapeHtml(title)}"` : ''} target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
  },
});

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') node.setAttribute('rel', 'noopener noreferrer');
});

export function renderMarkdown(text) {
  return DOMPurify.sanitize(marked.parse(text), { ADD_ATTR: ['target', 'data-copy-code'] });
}

// ---- Mermaid: loaded on first use (5 MB), each diagram drawn once and cached by its source ----
const mermaidSvg = new Map();
let mermaidReady = null;
let mermaidCount = 0;

function loadMermaid() {
  mermaidReady ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/mermaid.min.js';
    script.onload = () => resolve(window.mermaid);
    script.onerror = () => reject(new Error(L('Không tải được mermaid', 'Could not load mermaid')));
    document.head.append(script);
  });
  return mermaidReady;
}

// Draws every pending mermaid block under root; a block still streaming is left as code.
export async function hydrateMermaid(root) {
  const blocks = [...root.querySelectorAll('[data-mermaid]')].filter((b) => !b.closest('#streaming-text') && !b.dataset.mermaidReady);
  if (!blocks.length) return;
  const dark = document.documentElement.dataset.colorScheme === 'dark';
  for (const block of blocks) {
    const source = block.querySelector('code')?.textContent ?? '';
    const key = `${dark}:${source}`;
    try {
      if (!mermaidSvg.has(key)) {
        const mermaid = await loadMermaid();
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default' });
        mermaidSvg.set(key, (await mermaid.render(`mermaid-${++mermaidCount}`, source)).svg);
      }
    } catch {
      // Not a valid diagram: show it as code.
      block.removeAttribute('data-mermaid-pending');
      continue;
    }
    if (!block.isConnected) continue;
    const diagram = document.createElement('div');
    diagram.setAttribute('data-component', 'markdown-mermaid');
    diagram.innerHTML = mermaidSvg.get(key); // mermaid's strict mode sanitizes its own SVG
    const maximize = document.createElement('span');
    maximize.setAttribute('data-slot', 'markdown-mermaid-maximize');
    maximize.innerHTML = `<button type="button" class="icon-button small" title="${L('Phóng to sơ đồ', 'Enlarge diagram')}" aria-label="${L('Phóng to sơ đồ', 'Enlarge diagram')}">${iconSvg('outline-maximize', 14)}</button>`;
    maximize.querySelector('button').onclick = () => openDiagram(diagram.innerHTML);
    block.removeAttribute('data-mermaid-pending');
    block.dataset.mermaidReady = 'true';
    block.append(maximize, diagram);
  }
}

function openDiagram(svg) {
  const dialog = document.createElement('dialog');
  dialog.className = 'diagram-dialog';
  dialog.innerHTML = `<div class="diagram-full">${svg}</div>`;
  dialog.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

// One listener for every code block's copy button.
document.addEventListener('click', async (event) => {
  const button = event.target.closest?.('[data-copy-code]');
  if (!button) return;
  const code = button.closest('[data-component="markdown-code"]')?.querySelector('code');
  if (!code) return;
  await navigator.clipboard.writeText(code.textContent);
  const slot = button.closest('[data-slot="markdown-copy-button"]');
  slot?.setAttribute('data-copied', 'true');
  button.innerHTML = iconSvg('check');
  setTimeout(() => {
    slot?.removeAttribute('data-copied');
    button.innerHTML = iconSvg('copy');
  }, 1500);
});
