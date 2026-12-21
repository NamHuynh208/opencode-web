// Who may sign in, and how: a mail with an 8-digit code and a link, then a token that this browser keeps.
// The file holds the invited addresses and only hashes of the tokens. Codes and links live in memory.
import crypto from 'node:crypto';
import fs from 'node:fs';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CODE_LIFE = 10 * MINUTE;
const TOKEN_LIFE = 60 * DAY; // since it was last used
const TRIES = 5;
const ASKS = { ip: 20, email: 10 }; // mails an hour

const random = () => crypto.randomBytes(32).toString('base64url');
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
export const cleanEmail = (email) => {
  const text = String(email ?? '').trim().toLowerCase();
  return text.length <= 254 && /^[^\s@<>"(),;:\\[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(text) ? text : null;
};
export const folderOf = (email) => hash(email);

export class Accounts {
  // mail({ to, code, link }): a promise; `link` is the secret part of the address.
  constructor({ file, owner, mail, now = Date.now }) {
    Object.assign(this, { file, owner, mail, now, flows: new Map(), asks: new Map() });
    this.data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { emails: [], tokens: {} };
  }

  save() {
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }

  allowed(email) {
    return email === this.owner || this.data.emails.includes(email);
  }

  // Sends the mail and returns the ticket that its code goes with. An address that is not invited gets a ticket as well,
  // and the mail is not waited for: nobody can find out here who is invited. Null: too many mails this hour.
  ask(email, ip) {
    const now = this.now();
    for (const [key, flow] of this.flows) if (flow.until < now) this.flows.delete(key);
    for (const [key, count] of this.asks) if (count.until < now) this.asks.delete(key);
    const counts = [['ip', ip], ['email', email]].map(([kind, value]) => {
      const key = `${kind} ${value}`;
      if (!this.asks.has(key)) this.asks.set(key, { kind, n: 0, until: now + 60 * MINUTE });
      return this.asks.get(key);
    });
    if (counts.some(({ kind, n }) => n >= ASKS[kind])) return null;
    for (const count of counts) count.n++;

    const ticket = random();
    if (this.allowed(email)) {
      const link = random();
      const code = String(crypto.randomInt(1e8)).padStart(8, '0');
      const flow = { email, code, tries: 0, until: now + CODE_LIFE, keys: [`ticket ${ticket}`, `link ${link}`] };
      for (const key of flow.keys) this.flows.set(key, flow);
      Promise.resolve(this.mail({ to: email, code, link })).catch((e) => console.error('Sign-in mail failed:', e.message));
    }
    return ticket;
  }

  // With the link, or with the ticket and the code. Either works once, and uses up the other.
  finish({ link, ticket, code }) {
    const flow = this.flows.get(link ? `link ${link}` : `ticket ${ticket}`);
    if (!flow) return null;
    const right = flow.until >= this.now() && this.allowed(flow.email) && (link || flow.code === String(code ?? '').replace(/\s/g, ''));
    if (right || ++flow.tries >= TRIES) for (const key of flow.keys) this.flows.delete(key);
    if (!right) return null;
    const token = random();
    for (const [key, { used }] of Object.entries(this.data.tokens)) if (used + TOKEN_LIFE < this.now()) delete this.data.tokens[key];
    this.data.tokens[hash(token)] = { email: flow.email, used: this.now() };
    this.save();
    return { token, email: flow.email, owner: flow.email === this.owner };
  }

  user(token) {
    const entry = this.data.tokens[hash(token)];
    if (!entry || entry.used + TOKEN_LIFE < this.now() || !this.allowed(entry.email)) return null;
    if (entry.used + DAY < this.now()) {
      entry.used = this.now();
      this.save();
    }
    return { email: entry.email, owner: entry.email === this.owner };
  }

  signOut(token) {
    delete this.data.tokens[hash(token)];
    this.save();
  }

  list() {
    return { owner: this.owner, emails: this.data.emails };
  }

  add(email) {
    if (!this.allowed(email)) this.data.emails.push(email);
    this.save();
  }

  // Signed out everywhere at once. The conversations stay, for when the address is invited again.
  remove(email) {
    this.data.emails = this.data.emails.filter((other) => other !== email);
    if (email !== this.owner) for (const [key, entry] of Object.entries(this.data.tokens)) if (entry.email === email) delete this.data.tokens[key];
    this.save();
  }
}

// Sends through Resend; without a key (on a developer's machine) the code and link go to the console.
export function mailer({ key, from, url, api = 'https://api.resend.com/emails' }) {
  return async ({ to, code, link }) => {
    const address = `${url}/#login=${link}`;
    if (!key) return console.log(`Sign-in for ${to}: ${code}  ${address}`);
    const res = await fetch(api, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [to],
        subject: `${code} là mã đăng nhập OpenCode`,
        text: `Mã đăng nhập OpenCode của bạn: ${code}\n\nHoặc mở liên kết này để đăng nhập:\n${address}\n\nMã và liên kết dùng được một lần, trong 10 phút. Nếu không phải bạn yêu cầu, hãy bỏ qua email này và đừng đưa mã cho ai.`,
        html: `<div style="font:15px/1.6 system-ui,sans-serif;max-width:440px;margin:0 auto;padding:24px"><p style="margin:0">Mã đăng nhập OpenCode của bạn:</p>
<p style="font:600 30px/1.4 ui-monospace,monospace;letter-spacing:4px;margin:12px 0 20px">${code}</p>
<p><a href="${address}" style="display:inline-block;padding:10px 18px;border-radius:6px;background:#1a1a1a;color:#fff;text-decoration:none">Đăng nhập bằng liên kết</a></p>
<p style="color:#666;font-size:13px">Mã và liên kết dùng được một lần, trong 10 phút. Nếu không phải bạn yêu cầu, hãy bỏ qua email này và đừng đưa mã cho ai.</p></div>`,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Resend HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  };
}
