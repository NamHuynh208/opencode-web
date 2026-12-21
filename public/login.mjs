// Signing in with a mailed code or link, and what this browser keeps apart for each account.
import { $, el } from './dom.mjs';
import { L, LANG } from './settings.mjs';

// Read once: a page keeps working for the account it opened with, whatever another tab signs in to.
export const account = JSON.parse(globalThis.localStorage?.getItem('account') || 'null'); // { token, email, owner }
// The owner has the names from before there were accounts, and with them the conversations already in this browser.
export const ownName = (name) => (account && !account.owner ? `${name}:${account.email}` : name);

// Like the bridge's token, the link's secret comes after the #, which no server or mail scanner's request sees.
export const loginLink = globalThis.location?.hash.match(/^#login=([\w-]{43})$/)?.[1];
if (loginLink) history.replaceState(history.state, '', location.pathname + location.search);

export function watchAccount() {
  addEventListener('storage', (e) => e.key === 'account' && location.reload());
  addEventListener('hashchange', () => location.hash.startsWith('#login=') && location.reload());
}

export function forgetAccount() {
  if (JSON.parse(localStorage.getItem('account') || 'null')?.token === account?.token) localStorage.removeItem('account');
}

async function post(body) {
  const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lang': LANG }, body: JSON.stringify(body) })
    .catch(() => { throw new Error(L('Không kết nối được với server.', 'Could not reach the server.')); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || L('Lỗi server ', 'Server error ') + res.status);
  return data;
}

async function enter(body) {
  const signedIn = await post(body);
  localStorage.removeItem('pw'); // from when there was one password
  localStorage.setItem('account', JSON.stringify(signedIn));
  location.reload();
}

// Covers the page. With a link it asks for one click: a mail scanner that opens the link must not use it up.
export function showLogin(link) {
  if ($('login')) return;
  const form = el('form', {});
  const screen = el('section', { id: 'login', 'aria-label': L('Đăng nhập', 'Sign in') }, form);
  for (const node of document.body.children) node.inert = true;
  document.body.append(screen);

  // One step: its fields, one main button, and what the button does.
  const step = (title, text, fields, label, run, ...more) => {
    const error = el('div', { class: 'error-row', role: 'alert', hidden: true });
    const button = el('button', { type: 'submit', class: 'button primary' }, label);
    form.replaceChildren(el('h1', {}, title), el('p', {}, text), ...fields, error, button, ...more);
    form.onsubmit = async (e) => {
      e.preventDefault();
      button.disabled = true;
      error.hidden = true;
      try {
        await run();
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
      }
      button.disabled = false;
    };
    (fields[0] || button).focus();
  };
  const other = (label, onclick) => el('button', { type: 'button', class: 'button ghost', onclick }, label);

  const askEmail = () => {
    const email = el('input', { type: 'email', name: 'email', required: true, autocomplete: 'email', placeholder: 'email@example.com', 'aria-label': 'Email' });
    step(L('Đăng nhập OpenCode', 'Sign in to OpenCode'), L('Nhập email để nhận mã và liên kết đăng nhập.', 'Enter your email to get a sign-in code and link.'), [email], L('Gửi mã', 'Send code'), async () => {
      const address = email.value.trim();
      askCode(address, (await post({ email: address })).ticket);
    });
  };
  const askCode = (address, ticket) => {
    const code = el('input', { name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 12, pattern: '(\\s*[0-9]){8}\\s*', title: L('8 chữ số', '8 digits'), placeholder: '00000000', 'aria-label': L('Mã đăng nhập', 'Sign-in code') });
    step(L('Kiểm tra email', 'Check your email'), L(
      `Nếu ${address} được phép đăng nhập, bạn sẽ nhận được một mã 8 số và một liên kết, dùng trong 10 phút. Nhớ xem cả mục thư rác.`,
      `If ${address} may sign in, an 8-digit code and a link are on their way, good for 10 minutes. Check the spam folder too.`), [code], L('Đăng nhập', 'Sign in'), () => enter({ ticket, code: code.value }), other(L('Gửi lại hoặc đổi email', 'Send again or change email'), askEmail));
  };
  if (link) step(L('Đăng nhập OpenCode', 'Sign in to OpenCode'), L('Bạn đã mở liên kết đăng nhập từ email.', 'You opened the sign-in link from your email.'), [], L('Đăng nhập', 'Sign in'), () => enter({ link }), other(L('Dùng email khác', 'Use another email'), askEmail));
  else askEmail();
}
