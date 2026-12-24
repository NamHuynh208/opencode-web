// Runs an app's real pages on sample data, entirely in the visitor's browser. Load it before the app's own scripts.
//   Demo.start({ name, seed, routes, sockets, streams, files, note, where, lift, lang, source })
//   lift: how far from the edge the note sits on phones, for apps with a bar down there
// fetch, XMLHttpRequest, WebSocket and EventSource never reach the server: what `routes` does not answer is a 501.
// The page should also carry a CSP with connect-src 'none', so that this does not rest on the code below alone.
(() => {
  const realFetch = window.fetch.bind(window);
  const realStorage = (() => { try { return window.localStorage; } catch { return null; } })();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  class DemoError extends Error {
    constructor(status, body) { super(typeof body === 'string' ? body : 'error'); this.status = status; this.body = typeof body === 'string' ? { error: body } : body; }
  }

  // The app's own storage, kept apart from what the real site saves on the same address.
  function memoryStorage() {
    const data = new Map();
    const api = {
      getItem: (k) => data.has(String(k)) ? data.get(String(k)) : null,
      setItem: (k, v) => { data.set(String(k), String(v)); },
      removeItem: (k) => { data.delete(String(k)); },
      clear: () => data.clear(),
      key: (i) => [...data.keys()][i] ?? null,
    };
    return new Proxy(api, {
      get: (t, k) => k === 'length' ? data.size : k in t ? t[k] : typeof k === 'string' ? data.get(k) : undefined,
      set: (t, k, v) => { data.set(String(k), String(v)); return true; },
      deleteProperty: (t, k) => { data.delete(String(k)); return true; },
      has: (t, k) => k in t || data.has(String(k)),
      ownKeys: () => [...data.keys()],
      getOwnPropertyDescriptor: (t, k) => data.has(String(k)) ? { value: data.get(String(k)), enumerable: true, configurable: true, writable: true } : undefined,
    });
  }

  const Demo = {
    wait,
    fail(status, body) { throw new DemoError(status, body); },
    ago: (minutes) => new Date(Date.now() - minutes * 60000),
    state: null,
    save() {},
    reset() {},
    start({ name, seed = () => ({}), routes = [], sockets = [], streams = [], files = [], note = '', where = 'bottom-left', lift = 12, lang = 'vi', source, delay = 120, errorBody, storage = {} }) {
      const key = `demo:${name}`;
      // One day, so that a returning visitor does not meet stale dates or somebody else's edits.
      const load = () => {
        try {
          const saved = JSON.parse(realStorage.getItem(key));
          if (saved && saved.until > Date.now()) return saved.state;
        } catch { /* start afresh */ }
        return seed();
      };
      Demo.state = load();
      Demo.save = () => { try { realStorage.setItem(key, JSON.stringify({ until: Date.now() + 864e5, state: Demo.state })); } catch { /* kept in memory only */ } };
      Demo.reset = () => { try { realStorage.removeItem(key); } catch { /* nothing saved */ } location.reload(); };
      addEventListener('storage', (e) => { if (e.key === key) Demo.state = load(); });

      for (const kind of ['localStorage', 'sessionStorage']) {
        const store = memoryStorage();
        if (kind === 'localStorage') for (const [k, v] of Object.entries(storage)) store.setItem(k, v);
        Object.defineProperty(window, kind, { configurable: true, value: store });
      }

      const answer = async (method, address, body, signal) => {
        const url = new URL(address, location.href);
        if (url.origin === location.origin || url.host === location.host) {
          for (const [verb, pattern, handler] of routes) {
            const match = verb === method || verb === '*' ? pattern.exec(url.pathname) : null;
            if (!match) continue;
            await wait(delay);
            signal?.throwIfAborted();
            try {
              const out = await handler({ state: Demo.state, params: match.slice(1), query: url.searchParams, body, signal, url, method });
              if (method !== 'GET') Demo.save();
              return out instanceof Response ? out : Response.json(out ?? {});
            } catch (e) {
              if (!(e instanceof DemoError)) throw e;
              return Response.json(errorBody ? errorBody(e) : e.body, { status: e.status });
            }
          }
        }
        console.warn('[demo] not simulated:', method, url.pathname);
        return Response.json(errorBody ? errorBody(new DemoError(501, 'Bản demo không có chức năng này')) : { error: lang === 'vi' ? 'Bản demo không có chức năng này' : 'Not available in the demo' }, { status: 501 });
      };

      const parse = async (raw, type) => {
        if (raw == null || raw instanceof FormData || (raw instanceof Blob && !/json|x-www-form-urlencoded/.test(type || ''))) return raw ?? undefined;
        if (raw instanceof URLSearchParams) return Object.fromEntries(raw);
        const text = typeof raw === 'string' ? raw : await new Response(raw).text();
        if (/x-www-form-urlencoded/.test(type || '')) return Object.fromEntries(new URLSearchParams(text));
        try { return JSON.parse(text); } catch { return text; }
      };

      window.fetch = async (input, init = {}) => {
        const request = input instanceof Request ? input : null;
        const url = new URL(request ? request.url : input, location.href);
        if (/^(data|blob):$/.test(url.protocol) || (url.origin === location.origin && files.some((p) => p.test(url.pathname)))) return realFetch(input, init);
        const method = (init.method || request?.method || 'GET').toUpperCase();
        const type = new Headers(init.headers || request?.headers).get('content-type');
        const raw = init.body ?? (request && method !== 'GET' && method !== 'HEAD' ? (/multipart/.test(type || '') ? await request.formData() : await request.text()) : undefined);
        return answer(method, url.href, await parse(raw, type), init.signal || request?.signal);
      };

      window.XMLHttpRequest = class extends EventTarget {
        constructor() { super(); this.readyState = 0; this.status = 0; this.responseType = ''; this.upload = new EventTarget(); this.sent = {}; }
        open(method, url) { this.method = method.toUpperCase(); this.address = url; this.readyState = 1; }
        setRequestHeader(k, v) { this.sent[k.toLowerCase()] = v; }
        getResponseHeader(k) { return this.answered?.headers.get(k) ?? null; }
        getAllResponseHeaders() { return [...(this.answered?.headers || [])].map((h) => h.join(': ')).join('\r\n'); }
        abort() { this.gone = true; }
        fire(type) { const e = new ProgressEvent(type, { lengthComputable: true, loaded: 1, total: 1 }); this[`on${type}`]?.(e); this.dispatchEvent(e); }
        async send(raw) {
          const res = await answer(this.method, this.address, await parse(raw, this.sent['content-type']));
          if (this.gone) return;
          const e = new ProgressEvent('progress', { lengthComputable: true, loaded: 1, total: 1 });
          this.upload.onprogress?.(e); this.upload.dispatchEvent(e);
          this.answered = res;
          this.status = res.status; this.statusText = res.statusText; this.responseURL = this.address;
          if (this.responseType === 'blob') this.response = await res.blob();
          else if (this.responseType === 'arraybuffer') this.response = await res.arrayBuffer();
          else { this.responseText = await res.text(); this.response = this.responseType === 'json' ? JSON.parse(this.responseText) : this.responseText; }
          this.readyState = 4;
          this.onreadystatechange?.(); this.fire('load'); this.fire('loadend');
        }
      };

      const live = (list, isSocket) => class extends EventTarget {
        static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
        CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
        constructor(address) {
          super();
          this.url = new URL(address, location.href).href; this.readyState = 0; this.binaryType = 'blob'; this.bufferedAmount = 0; this.protocol = '';
          const { pathname, searchParams } = new URL(this.url);
          const found = list.find(([pattern]) => pattern.test(pathname));
          setTimeout(() => {
            if (this.readyState === 3) return;
            if (!found) { this.emit('error', new Event('error')); return isSocket ? this.close() : undefined; }
            this.readyState = 1;
            this.emit('open', new Event('open'));
            this.peer = found[1]({ state: Demo.state, params: found[0].exec(pathname).slice(1), query: searchParams, send: (data, type = 'message') => {
              if (this.readyState !== 1) return;
              this.emit(type, new MessageEvent(type, { data: typeof data === 'string' || data instanceof ArrayBuffer || data instanceof Blob ? data : JSON.stringify(data) }));
            }, close: () => this.close() }) || {};
          }, delay);
        }
        emit(type, event) { this[`on${type}`]?.(event); this.dispatchEvent(event); }
        send(data) { if (this.readyState === 1) this.peer?.message?.(data); }
        close() { if (this.readyState === 3) return; this.readyState = 3; this.peer?.close?.(); if (isSocket) this.emit('close', new CloseEvent('close', { code: 1000, wasClean: true })); }
      };
      window.WebSocket = live(sockets, true);
      window.EventSource = live(streams, false);
      navigator.sendBeacon = () => true;
      if (navigator.serviceWorker) try { navigator.serviceWorker.register = () => new Promise(() => {}); } catch { /* read-only here */ }

      const label = () => badge({ where, lift, lang, source, note });
      if (document.body) label(); else addEventListener('DOMContentLoaded', label);
    },
  };

  function badge({ where, lift, lang, source, note }) {
    const t = lang === 'vi'
      ? { title: 'Bản demo', text: 'Dữ liệu mẫu, nằm trong trình duyệt của bạn. Cứ bấm thử thoải mái.', reset: 'Làm lại từ đầu', source: 'Mã nguồn', hide: 'Thu gọn', show: 'Mở ghi chú bản demo' }
      : { title: 'Demo', text: 'Sample data that stays in your browser. Click anything you like.', reset: 'Start over', source: 'Source code', hide: 'Collapse', show: 'Open the demo note' };
    const host = document.createElement('div');
    host.id = 'demo-note';
    const root = host.attachShadow({ mode: 'open' });
    const css = new CSSStyleSheet();
    const [v, h] = where.split('-');
    css.replaceSync(`:host{all:initial;position:fixed;z-index:2147483000;${v}:max(12px,env(safe-area-inset-${v}));${h}:12px;max-width:min(300px,calc(100vw - 24px));pointer-events:none}
      @media(max-width:820px){:host{${v}:max(${lift}px,env(safe-area-inset-${v}))}}
      div,button,a{font:500 13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;box-sizing:border-box}
      .box{pointer-events:auto;background:#17181c;color:#f4f4f5;border-radius:10px;padding:10px 12px;box-shadow:0 6px 24px #0005,0 0 0 1px #ffffff1f}
      .head{display:flex;align-items:center;justify-content:space-between;gap:12px;font-weight:650}
      .text{color:#c9cad0;font-weight:400;margin:2px 0 8px}
      .row{display:flex;gap:14px;flex-wrap:wrap}
      button,a{all:unset;font:600 13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;color:#ffd166;padding:4px 0}
      button:hover,a:hover{text-decoration:underline}
      button:focus-visible,a:focus-visible{outline:2px solid #ffd166;outline-offset:2px;border-radius:3px}
      .pill{pointer-events:auto;background:#17181c;color:#ffd166;border-radius:99px;padding:6px 12px;box-shadow:0 4px 16px #0004,0 0 0 1px #ffffff1f}
      [hidden]{display:none!important}`);
    root.adoptedStyleSheets = [css];
    const el = (tag, cls, text, on) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; if (on) n.onclick = on; if (tag === 'button') n.type = 'button'; return n; };
    const flag = 'demo:note-hidden';
    const box = el('div', 'box'), pill = el('button', 'pill', t.title, () => toggle(false));
    pill.setAttribute('aria-label', t.show);
    const toggle = (small) => { box.hidden = small; pill.hidden = !small; try { realStorage.setItem(flag, small ? '1' : ''); } catch { /* fine */ } };
    const head = el('div', 'head', t.title), row = el('div', 'row');
    head.append(el('button', '', t.hide, () => toggle(true)));
    row.append(el('button', '', t.reset, () => Demo.reset()));
    if (source) { const a = el('a', '', t.source); a.href = source; a.target = '_blank'; a.rel = 'noopener'; row.append(a); }
    box.append(head, el('div', 'text', `${t.text} ${note}`), row);
    root.append(box, pill);
    document.body.append(host);
    let small = innerWidth < 700;
    try { small ||= realStorage.getItem(flag) === '1'; } catch { /* fine */ }
    box.hidden = small; pill.hidden = !small;
  }

  window.Demo = Demo;
})();
