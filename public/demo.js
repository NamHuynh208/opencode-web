// Sample data and scripted answers for /demo. The page is the real one: its agent loop, its tools and its files (in this
// browser's private storage) all run; only the server is played, by the routes at the end.
(() => {
  const NAME = 'opencode';
  const ACCOUNT = { token: 'demo', email: 'demo@example.com', owner: true };
  const bad = (text, status = 400) => Demo.fail(status, text);
  const SIMULATED = '\n\n*Bản demo: câu trả lời này được viết sẵn, không có model nào được gọi.*';

  // ---- Kept apart from what the real site saves on this address ----
  const { open, deleteDatabase } = IDBFactory.prototype;
  IDBFactory.prototype.open = function (name, ...version) { return open.call(this, `demo:${name}`, ...version); };
  IDBFactory.prototype.deleteDatabase = function (name) { return deleteDatabase.call(this, `demo:${name}`); };
  const { getDirectory } = globalThis.StorageManager?.prototype || {};
  const realRoot = () => getDirectory.call(navigator.storage);
  if (getDirectory) StorageManager.prototype.getDirectory = async () => (await realRoot()).getDirectoryHandle('demo', { create: true });
  // Only Chromium asks for permission on a handle; the sample folders need none.
  for (const name of ['queryPermission', 'requestPermission']) if (globalThis.FileSystemHandle) FileSystemHandle.prototype[name] ??= async () => 'granted';

  // ---- The sample folders ----
  const SHOP = 'cua-hang-sach';
  const REPORT = 'bao-cao-ban-hang';
  const CART_BEFORE = `import { shippingFee } from './shipping.js';

// Mỗi dòng: { id, price, quantity }
export const subtotal = (lines) => lines.reduce((sum, line) => sum + line.price * line.quantity, 0);

export function total(lines, percentOff = 0) {
  const goods = subtotal(lines);
  return (goods + shippingFee(goods)) * (1 - percentOff / 100);
}
`;
  const CART = `import { shippingFee } from './shipping.js';

// Mỗi dòng: { id, price, quantity }
export const subtotal = (lines) => lines.reduce((sum, line) => sum + line.price * line.quantity, 0);

// Mã giảm giá chỉ trừ vào tiền sách, không trừ vào phí giao.
export function total(lines, percentOff = 0) {
  const goods = subtotal(lines);
  const discount = Math.round((goods * percentOff) / 100);
  return goods - discount + shippingFee(goods - discount);
}
`;
  const SHIPPING = `export const FREE_FROM = 300000;
export const FEE = 25000;

// Đơn từ 300.000 đ trở lên được miễn phí giao.
export function shippingFee(amount) {
  if (amount === 0) return 0;
  return amount > FREE_FROM ? 0 : FEE;
}
`;
  const CART_TEST = `import test from 'node:test';
import assert from 'node:assert';
import { subtotal, total } from '../src/cart.js';

const book = (price, quantity = 1) => ({ id: 'b1', price, quantity });

test('tạm tính cộng theo số lượng', () => {
  assert.equal(subtotal([book(90000, 2), book(45000)]), 225000);
});

test('mã giảm giá không trừ vào phí giao', () => {
  assert.equal(total([book(200000)], 10), 205000);
});

test('giỏ trống không mất phí giao', () => {
  assert.equal(total([]), 0);
});
`;
  const BOOKS = `ma,ten,tac_gia,gia,ton_kho
S01,Đi qua mùa mưa,Tác giả mẫu A,89000,12
S02,Lập trình cho người bận rộn,Tác giả mẫu B,165000,4
S03,Bếp nhỏ cuối tuần,Tác giả mẫu C,120000,0
S04,Bản đồ những dòng sông,Tác giả mẫu D,210000,7
S05,Toán học quanh ta,Tác giả mẫu E,98000,23
`;
  const ORDERS = `ngay,ma_don,kenh,so_sach,doanh_thu
03,DH-1001,Trang web,2,254000
07,DH-1002,Cửa hàng,1,89000
11,DH-1003,Trang web,3,420000
15,DH-1004,Hội sách,6,735000
19,DH-1005,Cửa hàng,2,218000
24,DH-1006,Trang web,1,165000
`;
  const REPORT_PY = `import csv
from collections import defaultdict


def by_channel(path):
    totals = defaultdict(int)
    with open(path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            totals[row["kenh"]] += int(row["doanh_thu"])
    return dict(totals)


if __name__ == "__main__":
    for channel, amount in sorted(by_channel("du-lieu/don-hang.csv").items(), key=lambda x: -x[1]):
        print(f"{channel:<12}{amount:>12,}")
`;
  const FOLDERS = {
    [SHOP]: {
      'README.md': `# Cửa hàng sách\n\nTrang bán sách nhỏ, JavaScript thuần, không cần build.\n\n- \`src/cart.js\`: tạm tính, giảm giá, tổng tiền\n- \`src/shipping.js\`: phí giao, miễn phí từ 300.000 đ\n- \`src/catalog.js\`: đọc danh sách sách từ CSV\n\nChạy kiểm tra: \`npm test\`\n`,
      'AGENTS.md': `# Hướng dẫn cho AI\n\n- Tiền là số nguyên đồng, không dùng số lẻ.\n- Sửa logic trong \`src/\` thì thêm hoặc sửa test trong \`test/\`.\n- Không thêm thư viện khi chưa hỏi.\n`,
      'package.json': `{\n  "name": "cua-hang-sach",\n  "private": true,\n  "type": "module",\n  "scripts": {\n    "test": "node --test"\n  }\n}\n`,
      'index.html': `<!doctype html>\n<html lang="vi">\n<meta charset="utf-8">\n<title>Cửa hàng sách</title>\n<link rel="stylesheet" href="styles.css">\n<main id="app"></main>\n<script type="module" src="src/app.js"></script>\n</html>\n`,
      'styles.css': `body {\n  max-width: 60rem;\n  margin: 0 auto;\n  font: 16px/1.5 system-ui;\n}\n\n.book {\n  display: flex;\n  justify-content: space-between;\n}\n`,
      'src/app.js': `import { parseBooks } from './catalog.js';\nimport { formatPrice } from './format.js';\n\nconst csv = await (await fetch('data/sach.csv')).text();\nfor (const book of parseBooks(csv)) {\n  const row = document.createElement('p');\n  row.className = 'book';\n  row.textContent = \`\${book.title}: \${formatPrice(book.price)}\`;\n  document.getElementById('app').append(row);\n}\n`,
      'src/cart.js': CART,
      'src/shipping.js': SHIPPING,
      'src/format.js': `const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });\n\nexport const formatPrice = (amount) => money.format(amount);\n`,
      'src/catalog.js': `export function parseBooks(csv) {\n  const [, ...rows] = csv.trim().split('\\n');\n  return rows.map((row) => {\n    const [id, title, author, price, stock] = row.split(',');\n    return { id, title, author, price: Number(price), stock: Number(stock) };\n  });\n}\n`,
      'data/sach.csv': BOOKS,
      'test/cart.test.js': CART_TEST,
      '.opencode/command/kiem-tra.md': `---\ndescription: Chạy bộ kiểm tra và tóm tắt lỗi\n---\nChạy test của dự án rồi tóm tắt kết quả. $ARGUMENTS\n`,
      '.opencode/skill/ghi-chu-phat-hanh/SKILL.md': `---\nname: ghi-chu-phat-hanh\ndescription: Dùng khi người dùng muốn viết ghi chú phát hành từ các thay đổi trong phiên.\n---\nLiệt kê thay đổi người dùng nhìn thấy, mỗi dòng một ý, bắt đầu bằng động từ.\n`,
    },
    [REPORT]: {
      'README.md': `# Báo cáo bán hàng\n\nCộng doanh thu theo kênh từ \`du-lieu/don-hang.csv\`: \`python tong_hop.py\`\n`,
      'tong_hop.py': REPORT_PY,
      'du-lieu/don-hang.csv': ORDERS,
    },
  };

  async function writeFile(root, path, text) {
    const parts = path.split('/');
    let dir = root;
    for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name, { create: true });
    const out = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
    await out.write(text);
    await out.close();
  }
  const sampleFolder = async (name) => (await (await navigator.storage.getDirectory()).getDirectoryHandle('folders', { create: true })).getDirectoryHandle(name, { create: true });

  // Before the page may ask for anything: the sample files, and each session's folder where the app looks for it.
  async function prepare() {
    if (!Demo.state.ready) {
      await (await realRoot()).removeEntry('demo', { recursive: true }).catch(() => {});
      for (const [name, files] of Object.entries(FOLDERS)) {
        const root = await sampleFolder(name);
        for (const [path, text] of Object.entries(files)) await writeFile(root, path, text);
      }
    }
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('opencode-web', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('sessions', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const run = (use) => new Promise((resolve, reject) => {
      const tx = db.transaction('sessions', 'readwrite');
      const req = use(tx.objectStore('sessions'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    });
    if (!Demo.state.ready) await run((s) => s.clear());
    const have = new Map((await run((s) => s.getAll())).map((s) => [s.id, s]));
    for (const { body } of Object.values(Demo.state.sessions)) {
      if (!FOLDERS[body.folderName] || have.get(body.id)?.folder) continue;
      const folder = await sampleFolder(body.folderName);
      await run((s) => s.put({ turns: body.turns.map(({ started, changes = {} }) => ({ started, changes })), ...have.get(body.id), id: body.id, folder }));
    }
    db.close();
    Demo.state.ready = true;
    Demo.save();
  }
  window.showDirectoryPicker = () => sampleFolder(SHOP); // never a real folder of the visitor's

  // ---- Pictures, drawn here so that no real one is needed ----
  function draw(width, height, paint) {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    paint(canvas.getContext('2d'));
    return canvas.toDataURL('image/png');
  }
  const box = (c, color, ...at) => { c.fillStyle = color; c.fillRect(...at); };
  const write = (c, text, x, y, font, color) => { c.fillStyle = color; c.font = `${font} system-ui, sans-serif`; c.fillText(text, x, y); };
  const checkoutShot = () => draw(420, 260, (c) => {
    box(c, '#f4f4f5', 0, 0, 420, 260); box(c, '#ffffff', 20, 20, 380, 220);
    write(c, 'Thanh toán', 40, 56, '600 20px', '#18181b');
    write(c, 'Tạm tính', 40, 96, '15px', '#52525b'); write(c, '300.000 đ', 300, 96, '15px', '#18181b');
    write(c, 'Phí giao', 40, 124, '15px', '#52525b'); write(c, '25.000 đ', 300, 124, '15px', '#dc2626');
    write(c, 'Tổng', 40, 160, '600 16px', '#18181b'); write(c, '325.000 đ', 300, 160, '600 16px', '#18181b');
    box(c, '#a1a1aa', 40, 184, 340, 36); write(c, 'Đặt hàng', 176, 208, '600 15px', '#d4d4d8');
  });
  const poster = () => draw(768, 512, (c) => {
    const sky = c.createLinearGradient(0, 0, 0, 512);
    sky.addColorStop(0, '#fde68a'); sky.addColorStop(1, '#fb923c');
    box(c, sky, 0, 0, 768, 512);
    c.fillStyle = '#fff7ed'; c.beginPath(); c.arc(590, 130, 58, 0, 7); c.fill();
    ['#7c2d12', '#9a3412', '#0f766e', '#1e3a8a', '#b91c1c', '#4d7c0f', '#6d28d9'].forEach((color, i) => {
      const height = 190 + ((i * 53) % 90);
      box(c, color, 90 + i * 62, 440 - height, 52, height); box(c, '#ffffff66', 100 + i * 62, 470 - height, 32, 6);
    });
    box(c, '#78350f', 60, 440, 648, 18);
    write(c, 'Hội sách mùa đông', 90, 100, '700 44px', '#7c2d12');
    write(c, 'Ảnh vẽ bằng mã trong bản demo', 90, 134, '20px', '#7c2d12');
  });

  // ---- Conversations as the app stores them ----
  const numbered = (text) => text.trimEnd().split('\n').map((line, i) => `${i + 1}: ${line}`).join('\n');
  const LABEL = {
    read: (a) => ['Đọc', a.path.split('/').at(-1)], edit: (a) => ['Sửa', a.path], write: (a) => ['Ghi', a.path], grep: (a) => ['Grep', a.pattern], glob: (a) => ['Glob', a.pattern],
    bash: (a) => ['Shell', a.description], websearch: (a) => ['Tìm kiếm trên web', a.query], webfetch: (a) => ['Webfetch', a.url], question: (a) => ['Câu hỏi', `${a.questions.length} câu`],
    todowrite: (a) => ['Việc cần làm', `${a.todos.length} việc`], subagent: (a) => ['Tác nhân Explore', a.description],
  };
  // A step is { say }, { notice }, { error } or { tool, args, output, diffs?, failed?, …more of the log item }.
  function conversation({ title, folderName = '', model = 'lantern-3-pro', ago, turns, ...more }) {
    const start = Demo.ago(ago).getTime();
    const s = {
      id: crypto.randomUUID(), title, created: start, updated: start, model, agent: 'build', effort: undefined, usedPlan: false, folderName,
      messages: [], log: [], todos: [], turns: [], epoch: 0, usage: null, persisted: true, named: true, ...more,
    };
    let context = 9200;
    turns.forEach(({ ask, steps, took = 24, images = [], files = [], steer }, n) => {
      const started = start + n * 6 * 60000;
      s.log.push({ type: 'user', text: ask, images, files, comments: [], turn: n, msgIndex: s.messages.length, epoch: 0, model, agent: s.agent === 'plan' ? 'Plan' : s.subagent ? 'Explore' : 'Build', ...(steer ? { steer } : {}) });
      s.messages.push({ role: 'user', content: images.length ? [{ type: 'text', text: ask }, ...images.map(({ url }) => ({ type: 'image_url', image_url: { url } }))] : ask });
      const changes = {};
      let written = 0;
      steps.forEach((step, i) => {
        if (step.say) {
          written += step.say.length / 3;
          s.log.push({ type: 'assistant', text: step.say });
          s.messages.push({ role: 'assistant', content: step.say });
        } else if (step.tool) {
          const { tool, args, output, failed, ...item } = step;
          const id = `call_${n}_${i}`;
          s.log.push({ type: 'tool', name: tool, label: LABEL[tool](args), status: failed ? 'failed' : 'done', at: started + i * 2500, output, ...item });
          s.messages.push({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: tool, arguments: JSON.stringify(args) } }] }, { role: 'tool', tool_call_id: id, content: output });
          for (const d of step.diffs || []) changes[d.path] ??= d.before;
          context += output.length / 3;
        } else s.log.push(step.error ? { type: 'error', text: step.error } : { type: 'notice', text: step.notice });
      });
      context += 900 + written;
      const input = Math.round(context * 2.4);
      s.turns.push({ started, ended: started + took * 1000, changes, writing: Math.round(took * 380), written: Math.round(written), usage: { input, cached: Math.round(input * 0.7), output: Math.round(written + 300), cost: input * 9e-7 + written * 8e-6, priced: true } });
      s.updated = started + took * 1000;
    });
    s.usage = { prompt_tokens: Math.round(context), completion_tokens: 420, total_tokens: Math.round(context) + 420 };
    return s;
  }

  const SOURCES = [
    { url: 'https://example.com/anh-bia/webp-avif', title: 'WebP hay AVIF cho ảnh bìa (trang mẫu)', published: Demo.ago(60 * 24 * 40).toISOString().slice(0, 10), content: 'AVIF nhỏ hơn WebP khoảng một phần năm ở cùng chất lượng, nhưng nén lâu hơn nhiều.' },
    { url: 'https://example.org/luu-tru/cdn-co-ban', title: 'Lưu ảnh: đĩa máy chủ, object storage, CDN (trang mẫu)', published: Demo.ago(60 * 24 * 95).toISOString().slice(0, 10), content: 'Object storage kèm CDN hợp với ảnh ít đổi. Đĩa máy chủ đơn giản nhất nhưng phải tự sao lưu.' },
    { url: 'https://example.net/so-lieu/anh-tren-web', title: 'Số liệu ảnh trên web (trang mẫu)', content: 'Ảnh chiếm hơn một nửa dung lượng của trang bán hàng thông thường.' },
  ];

  function seed() {
    const shipping = conversation({
      title: 'Sửa lỗi giảm giá trong giỏ hàng', folderName: SHOP, ago: 32, pinned: true,
      todos: [{ content: 'Tìm chỗ tính tổng tiền', status: 'completed' }, { content: 'Tách giảm giá khỏi phí giao', status: 'completed' }, { content: 'Chạy lại test', status: 'completed' }],
      turns: [{
        ask: 'Mã giảm 10% đang trừ cả vào phí giao. Đơn 200.000 đ phải ra 205.000 đ mà giỏ hàng tính 202.500 đ. Sửa giúp mình.', took: 41,
        steps: [
          { say: 'Tôi tìm chỗ tính tổng tiền trước.' },
          { tool: 'grep', args: { pattern: 'percentOff', include: '*.js' }, output: 'src/cart.js:6: export function total(lines, percentOff = 0) {\nsrc/cart.js:8: return (goods + shippingFee(goods)) * (1 - percentOff / 100);' },
          { tool: 'read', args: { path: 'src/cart.js' }, output: numbered(CART_BEFORE) },
          { tool: 'read', args: { path: 'src/shipping.js' }, output: numbered(SHIPPING) },
          { tool: 'edit', args: { path: 'src/cart.js' }, output: 'Edit applied successfully.', diffs: [{ path: 'src/cart.js', before: CART_BEFORE, after: CART }] },
          { tool: 'bash', args: { command: 'npm test', description: 'Chạy bộ kiểm tra' }, output: 'Exit code: 0\n✔ tạm tính cộng theo số lượng\n✔ mã giảm giá không trừ vào phí giao\n✔ giỏ trống không mất phí giao\nℹ tests 3\nℹ pass 3\nℹ fail 0' },
          { say: 'Đã sửa. `total()` cộng phí giao vào tiền sách rồi mới nhân phần trăm, nên phí giao cũng bị giảm theo. Giờ mã chỉ trừ vào tiền sách:\n\n```js\nconst discount = Math.round((goods * percentOff) / 100);\nreturn goods - discount + shippingFee(goods - discount);\n```\n\n- Đơn 200.000 đ với mã 10%: 180.000 + 25.000 = **205.000 đ**\n- Phí giao xét theo số tiền **sau** khi giảm, nên đơn 320.000 đ dùng mã 10% sẽ mất phí giao. Nếu bạn muốn xét theo giá trước giảm, đổi `goods - discount` thành `goods` ở dòng cuối.\n\n3 test đều qua. Mở **Xem lại** ở bảng bên để xem từng dòng đã đổi.' },
        ],
      }, {
        ask: 'Làm tròn xuống thay vì tròn gần nhất có khác gì không?', took: 9,
        steps: [{ say: 'Có, nhưng tối đa 1 đồng mỗi đơn. Ví dụ 89.005 đ giảm 10% là 8.900,5 đ:\n\n| Cách làm tròn | Tiền giảm | Khách trả |\n|---|---:|---:|\n| `Math.round` | 8.901 | 80.104 |\n| `Math.floor` | 8.900 | 80.105 |\n\nGiá sách của bạn đều tròn nghìn nên hai cách ra cùng kết quả. Tôi giữ `Math.round`.' }],
      }],
    });
    const compare = conversation({
      title: 'So sánh cách lưu ảnh bìa sách', ago: 190, model: 'lantern-3-flash',
      turns: [{
        ask: 'Tìm trên web rồi so sánh giúp mình ba cách lưu ảnh bìa cho trang bán sách khoảng 2.000 cuốn.', took: 33,
        steps: [
          { tool: 'websearch', args: { query: 'lưu ảnh bìa sách object storage CDN so sánh' }, output: JSON.stringify(SOURCES, null, 2) },
          { tool: 'webfetch', args: { url: SOURCES[1].url }, output: `# ${SOURCES[1].title}\n\n${SOURCES[1].content}` },
          { say: `Với 2.000 ảnh ít đổi, object storage kèm CDN hợp nhất.\n\n| Cách lưu | Công vận hành | Tốc độ tải | Khi nào nên dùng |\n|---|---|---|---|\n| Đĩa máy chủ | Thấp, tự sao lưu | Phụ thuộc máy chủ | Dưới vài trăm ảnh, một máy |\n| Object storage + CDN | Vừa | Nhanh ở mọi nơi | **Danh mục vài nghìn ảnh** |\n| Dịch vụ xử lý ảnh | Thấp nhất | Nhanh, tự đổi cỡ | Cần nhiều cỡ ảnh, chấp nhận phí tháng |\n\nẢnh nên lưu ở WebP, kèm một bản nhỏ cho danh sách.\n\nNguồn (trang mẫu): [so sánh nơi lưu](${SOURCES[1].url}), [WebP và AVIF](${SOURCES[0].url})` },
        ],
      }],
    });
    const attached = conversation({
      title: 'Đọc ảnh màn hình thanh toán', folderName: SHOP, ago: 60 * 5,
      turns: [{
        ask: 'Khách gửi ảnh này, bảo đơn tròn 300.000 đ vẫn bị tính phí giao. Có đúng là lỗi không?', images: [{ name: 'thanh-toan.png', url: checkoutShot() }], took: 17,
        steps: [
          { tool: 'read', args: { path: 'src/shipping.js' }, output: numbered(SHIPPING) },
          { say: 'Đúng là lỗi. Ảnh cho thấy tạm tính 300.000 đ mà vẫn có 25.000 đ phí giao, trong khi ghi chú trong `src/shipping.js` nói miễn phí **từ** 300.000 đ.\n\nDòng 7 dùng `>` nên đơn đúng 300.000 đ bị bỏ sót:\n\n```js\nreturn amount > FREE_FROM ? 0 : FEE;\n```\n\nTôi chưa sửa vì bạn mới hỏi. Nhắn “sửa lỗi phí giao” là tôi sửa và thêm test.' },
        ],
      }, {
        ask: 'Xem thêm @data/sach.csv có cuốn nào hết hàng không?', files: ['data/sach.csv'], took: 7,
        steps: [{ say: 'Có một cuốn: **S03, Bếp nhỏ cuối tuần** (120.000 đ), tồn kho bằng 0. Cuốn S02 cũng sắp hết, còn 4.' }],
      }],
    });
    const explorer = conversation({
      title: 'Tìm hiểu cấu trúc dự án', folderName: SHOP, ago: 60 * 27, subagent: 'explore',
      turns: [{
        ask: 'Mô tả các tệp trong src và chỗ nào chưa có test.', steer: true, took: 22,
        steps: [
          { tool: 'glob', args: { pattern: '**/*.js' }, output: 'src/app.js\nsrc/cart.js\nsrc/catalog.js\nsrc/format.js\nsrc/shipping.js\ntest/cart.test.js' },
          { tool: 'read', args: { path: 'src/catalog.js' }, output: numbered(FOLDERS[SHOP]['src/catalog.js']) },
          { say: 'Năm tệp trong `src`. Chỉ `cart.js` có test. `catalog.js` tách cột bằng dấu phẩy nên tên sách có dấu phẩy sẽ bị lệch cột.' },
        ],
      }],
    });
    const overview = conversation({
      title: 'Chỗ nào trong dự án chưa có test', folderName: SHOP, ago: 60 * 27,
      turns: [{
        ask: 'Cho một tác nhân đọc hết dự án rồi nói mình biết chỗ nào chưa có test.', took: 31,
        steps: [
          { tool: 'subagent', args: { agent: 'explore', description: explorer.title }, output: 'The subagent finished.', childId: explorer.id },
          { say: 'Ba việc nên làm, theo thứ tự:\n\n1. **`src/catalog.js`**: chưa có test, và tên sách có dấu phẩy sẽ làm lệch cột.\n2. **`src/shipping.js`**: chưa có test cho đơn đúng 300.000 đ.\n3. **`src/format.js`**: chỉ gọi `Intl`, có thể bỏ qua.' },
        ],
      }],
    });
    explorer.parentId = overview.id;
    const plan = conversation({
      title: 'Kế hoạch thêm phiếu quà tặng', folderName: SHOP, ago: 60 * 30, agent: 'plan', usedPlan: true, model: 'lantern-coder-2',
      todos: [{ content: 'Thêm src/voucher.js', status: 'in_progress' }, { content: 'Trừ phiếu sau mã giảm giá', status: 'pending' }, { content: 'Test: phiếu lớn hơn tổng đơn', status: 'pending' }],
      turns: [{
        ask: 'Lên kế hoạch thêm phiếu quà tặng, chưa sửa gì cả.', took: 48,
        steps: [
          { tool: 'question', args: { questions: [{}, {}] }, output: 'User has answered your questions.', answers: [{ question: 'Phiếu dùng một lần hay trừ dần?', answer: ['Trừ dần đến khi hết'] }, { question: 'Có dùng chung với mã giảm giá không?', answer: ['Có, trừ mã trước'] }] },
          { say: 'Thứ tự tính tiền:\n\n```mermaid\nflowchart LR\n  A[Tiền sách] --> B[Trừ mã giảm giá]\n  B --> C[Cộng phí giao]\n  C --> D[Trừ phiếu quà tặng]\n  D --> E[Khách trả]\n```\n\n1. `src/voucher.js` giữ số dư từng phiếu và hàm `redeem(code, amount)`.\n2. `total()` nhận thêm phiếu, trừ **sau** phí giao, không để tổng âm.\n3. Test cho phiếu hết tiền, phiếu lớn hơn tổng đơn và mã sai.\n\nChuyển sang **Build** khi bạn muốn tôi bắt đầu.' },
        ],
      }],
    });
    const revenue = conversation({
      title: 'Doanh thu theo kênh bán', folderName: REPORT, ago: 60 * 24 * 2 + 90, model: 'acme/breeze-70b',
      turns: [{
        ask: 'Cộng doanh thu theo kênh trong @du-lieu/don-hang.csv', files: ['du-lieu/don-hang.csv'], took: 14,
        steps: [{ say: '| Kênh | Số đơn | Doanh thu | Tỉ lệ |\n|---|---:|---:|---:|\n| Trang web | 3 | 839.000 đ | 45% |\n| Hội sách | 1 | 735.000 đ | 39% |\n| Cửa hàng | 2 | 307.000 đ | 16% |\n| **Tổng** | **6** | **1.881.000 đ** | 100% |\n\nHội sách chỉ có một đơn nhưng chiếm 39%, nên đừng dùng tháng này để đoán tháng sau. `tong_hop.py` cho cùng con số:\n\n```python\nfor row in csv.DictReader(f):\n    totals[row["kenh"]] += int(row["doanh_thu"])\n```' }],
      }],
    });
    const failed = conversation({
      title: 'Nhập thêm sách từ tệp Excel', folderName: SHOP, ago: 60 * 24 * 4, model: 'acme/breeze-mini',
      turns: [{
        ask: 'Nhập sách trong @data/sach-moi.xlsx vào danh mục.', took: 12,
        steps: [
          { notice: 'Breeze Mini đã hết lượt, chuyển sang Lantern 3 Flash (max)' },
          { tool: 'read', args: { path: 'data/sach-moi.xlsx' }, output: 'Error: File not found: data/sach-moi.xlsx', failed: true },
          { say: 'Không có `data/sach-moi.xlsx` trong thư mục. Bạn chép tệp vào `data/` rồi nhắn lại nhé.' },
        ],
      }, { ask: 'Mình chép vào rồi, thử lại đi.', took: 3, steps: [{ error: 'Không gọi được model: nhà cung cấp trả lỗi 503' }] }],
    });
    const math = conversation({
      title: 'Công thức lãi kép', ago: 60 * 24 * 6, model: 'lantern-3-flash',
      turns: [{
        ask: 'Gửi 10 triệu, lãi 5% một năm, ghép lãi hằng năm thì 3 năm sau được bao nhiêu?', took: 6,
        steps: [{ say: 'Công thức lãi kép:\n\n$$A = P(1 + r)^n = 10{.}000{.}000 \\times 1{,}05^3 = 11{.}576{.}250$$\n\nSau 3 năm bạn có **11.576.250 đ**, lãi 1.576.250 đ.' }],
      }],
    });
    const old = conversation({
      title: 'Đổi phông chữ trang chủ', folderName: SHOP, ago: 60 * 24 * 13, archived: Demo.ago(60 * 24 * 9).getTime(),
      turns: [{ ask: 'Phông chữ trang chủ đang là gì?', took: 5, steps: [{ tool: 'read', args: { path: 'styles.css' }, output: numbered(FOLDERS[SHOP]['styles.css']) }, { say: 'Trang dùng `system-ui`, tức phông mặc định của hệ điều hành, cỡ 16px.' }] }],
    });
    const all = [shipping, compare, attached, overview, explorer, plan, revenue, failed, math, old];
    const tool = (name, title, description, readOnly, permission = 'allow') => ({ name, title, description, readOnly, permission });
    return {
      ready: false,
      signedOut: false,
      local: { tabs: JSON.stringify([shipping.id, compare.id]) },
      session: {},
      sessions: Object.fromEntries(all.map((body) => [body.id, { rev: crypto.randomUUID(), body }])),
      deleted: [],
      emails: ['lan.nguyen@example.com', 'quang.le@example.org'],
      providers: [
        { id: 'acme', name: 'Acme AI', baseURL: 'https://api.acme.example/v1', models: 2 },
        { id: 'may-nha', name: 'Máy ở nhà', baseURL: 'https://llm.home.example/v1', models: 0, error: 'HTTP 502' },
      ],
      servers: [
        { name: 'context7', url: 'https://mcp.context7.com/mcp', enabled: true, needsAuth: false, signedIn: false, headers: [], tools: [
          tool('context7_resolve-library-id', 'Resolve library', 'Tìm mã của một thư viện theo tên.', true), tool('context7_get-library-docs', 'Get library docs', 'Lấy tài liệu của một thư viện.', true)] },
        { name: 'kho-sach', url: 'https://mcp.kho-sach.example/mcp', enabled: true, needsAuth: false, signedIn: true, headers: ['Authorization'], tools: [
          tool('kho-sach_tim_sach', 'Tìm sách', 'Tìm sách theo tên hoặc mã.', true), tool('kho-sach_ton_kho', 'Xem tồn kho', 'Số lượng còn lại của một cuốn.', true),
          tool('kho-sach_nhap_kho', 'Nhập kho', 'Cộng thêm số lượng cho một cuốn.', false, 'ask'), tool('kho-sach_xoa_sach', 'Xóa sách', 'Xóa một cuốn khỏi danh mục.', false, 'deny')] },
        { name: 'linear', url: 'https://mcp.linear.app/mcp', enabled: true, needsAuth: true, signedIn: false, headers: [], tools: [] },
        { name: 'thong-ke', url: 'https://mcp.thong-ke.example/mcp', enabled: true, needsAuth: false, signedIn: false, headers: [], tools: [], error: 'Không kết nối được: hết thời gian chờ' },
      ],
      skills: [
        { id: 'van-phong-ngan-gon', name: 'van-phong-ngan-gon', description: 'Luôn áp dụng: trả lời ngắn, nêu kết quả trước.', body: '# Văn phong\n\n- Câu đầu tiên là kết quả.\n- Không nhắc lại câu hỏi.\n- Số liệu để trong bảng.', files: {}, enabled: true, always: true, added: Demo.ago(60 * 24 * 20).getTime() },
        { id: 'bao-cao-tuan', name: 'bao-cao-tuan', description: 'Dùng khi người dùng cần báo cáo công việc hằng tuần.', body: '# Báo cáo tuần\n\n1. Việc đã xong, mỗi việc một dòng.\n2. Việc đang vướng và cần ai giúp.\n3. Kế hoạch tuần tới.', files: { 'mau.md': '## Tuần …\n\n### Đã xong\n\n### Đang vướng\n' }, enabled: true, added: Demo.ago(60 * 24 * 8).getTime() },
      ],
      plugins: [{ ...OFFERS[0], enabled: true, added: Demo.ago(60 * 24 * 5).getTime() }],
    };
  }

  const offer = (id, title, category, description, skills, agents = [], mcp = {}, unusable = []) => ({ id, title, by: 'Acme (mẫu)', category, description, homepage: `https://example.com/plugins/${id}`,
    skills: skills.map(([name, text]) => ({ id: `${id}:${name}`, description: text })), agents: agents.map(([name, text]) => ({ id: `${id}:${name}`, description: text })), mcp, unusable });
  const OFFERS = [
    offer('mau-review-code', 'Review code', 'development', 'Đọc thay đổi trong phiên và nêu lỗi theo mức độ nặng nhẹ.', [['review', 'Dùng khi người dùng muốn review thay đổi.']], [['reviewer', 'Đọc diff và báo lỗi, không sửa tệp.']]),
    offer('mau-viet-test', 'Viết test', 'testing', 'Đề xuất ca kiểm tra cho hàm vừa sửa.', [['ca-kiem-tra', 'Dùng khi cần thêm test.'], ['du-lieu-mau', 'Tạo dữ liệu mẫu cho test.']]),
    offer('mau-bang-tinh', 'Bảng tính', 'productivity', 'Đọc CSV, cộng nhóm và viết nhận xét.', [['tong-hop', 'Dùng khi người dùng đưa tệp CSV.']], [], { 'bang-tinh': { type: 'http', url: 'https://mcp.bang-tinh.example/mcp' } }),
    offer('mau-giao-dien', 'Soát giao diện', 'design', 'Kiểm tra độ tương phản, cỡ chữ và khoảng cách.', [['tuong-phan', 'Kiểm tra độ tương phản màu.']], [], {}, ['hooks']),
  ];

  // ---- Models ----
  const model = (id, name, provider, context, efforts, images, cost) => ({ id, model: id.split('/').at(-1), name, provider, context, efforts, defaultEffort: efforts[1], images, cost });
  const LEVELS = ['low', 'medium', 'high'];
  const MODELS = [
    model('lantern-3-pro', 'Lantern 3 Pro', 'api.example.com', 1000000, [...LEVELS, 'max'], true, { input: 2, output: 10, cached: 0.2 }),
    model('lantern-3-flash', 'Lantern 3 Flash', 'api.example.com', 1000000, LEVELS, true, { input: 0.3, output: 2, cached: 0.03 }),
    model('lantern-coder-2', 'Lantern Coder 2', 'api.example.com', 400000, LEVELS, false, { input: 1, output: 6, cached: 0.1 }),
    model('acme/breeze-70b', 'Breeze 70B', 'Acme AI', 128000, [], false, { input: 0.5, output: 0.8 }),
    model('acme/breeze-mini', 'Breeze Mini', 'Acme AI', 64000, [], false, { input: 0.1, output: 0.2 }),
  ];
  const SPENT = 'acme/breeze-mini'; // the model whose allowance is always used up here
  const models = (state) => [
    ...MODELS.filter((m) => !m.id.includes('/') || state.providers.some((p) => m.id.startsWith(`${p.id}/`))),
    ...state.providers.filter((p) => p.id !== 'acme' && !p.error).map((p) => model(`${p.id}/chat-mau`, 'Chat mẫu', p.name, 128000, [], false, { input: 1, output: 1 })),
  ];
  const providersOf = (state) => ({
    connected: [{ id: '', name: 'api.example.com', baseURL: 'https://api.example.com/v1', builtin: true, models: 3 }, ...state.providers],
    catalog: [['acme', 'Acme AI', true], ['sao-bien', 'Sao Biển', true], ['doi-gio', 'Đồi Gió', false]].map(([id, name, popular]) => ({ id, name, popular, baseURL: `https://api.${id}.example/v1` })),
  });

  // ---- Scripted answers. Each gets what the tools of this request answered so far, and returns the next step ----
  const call = (name, args) => ({ name, args });
  const said = (say) => ({ say: say + SIMULATED });
  const NO_PROJECT = 'Phiên này không mở dự án mẫu `cua-hang-sach`, nên tôi không có tệp để sửa. Tạo phiên mới, bấm **Không có thư mục** dưới ô nhập để mở dự án mẫu rồi nhắn lại nhé.';
  const PLAN_ONLY = 'Bạn đang ở chế độ **Plan** nên tôi chỉ bàn, không sửa tệp.\n\n1. Đọc `src/shipping.js` và `src/cart.js`.\n2. Đổi điều kiện miễn phí giao thành “từ 300.000 đ”.\n3. Thêm test cho đơn đúng 300.000 đ.\n\nChuyển sang **Build** ở ô nhập rồi nhắn lại để tôi làm.';
  const HELP = `Đây là bản demo chạy trên dữ liệu mẫu. Các công cụ đọc, tìm và sửa tệp chạy thật trên dự án mẫu trong trình duyệt của bạn; phần trả lời thì viết sẵn. Bạn thử nhắn:

| Nhắn | Sẽ thấy |
|---|---|
| Sửa lỗi phí giao | đọc tệp, sửa mã, xem diff, hoàn nguyên được |
| Thêm danh sách yêu thích | tạo tệp mới kèm test |
| Chạy test | hộp chạy lệnh trên máy |
| Tìm trên web cách nén ảnh | tìm kiếm và trích nguồn |
| So sánh các gói giao hàng | bảng |
| Vẽ sơ đồ đặt hàng | sơ đồ Mermaid |
| Tạo ảnh poster hội sách | ảnh lưu vào thư mục |
| Hỏi mình vài câu trước khi làm | câu hỏi có lựa chọn |
| Cho tác nhân con đọc dự án | tác nhân chạy nền |`;

  const SCRIPTS = {
    image: () => said('Tôi nhận được ảnh rồi, nhưng bản demo không có model nên không đọc được nội dung ảnh. Ở bản thật, ảnh được gửi kèm tin nhắn cho model có biểu tượng ảnh trong danh sách mô hình.'),
    background: (out, { text }) => said(`Tác nhân con đã báo lại:\n\n${(text.match(/status="[^"]*">\n([\s\S]*?)\n<\/background-result>/)?.[1] || '').replace(/^/gm, '> ')}\n\nBấm vào thẻ của tác nhân để xem từng bước nó đã làm.`),
    file(out, { text }) {
      const files = [...text.matchAll(/<file path="([^"]+)">\n([\s\S]*?)\n<\/file>/g)];
      return said(`Tôi đọc được ${files.length} tệp bạn gửi kèm:\n\n${files.map(([, path, body]) => `**${path}**: ${body.trimEnd().split('\n').length} dòng, mở đầu bằng\n\n\`\`\`${path.split('.').at(-1)}\n${body.split('\n').slice(0, 6).join('\n')}\n\`\`\``).join('\n\n')}`);
    },
    fix(out, { plan, noFolder }) {
      if (plan) return said(PLAN_ONLY);
      if (noFolder) return said(NO_PROJECT);
      if (!out.length) return { think: 'Tìm nơi tính phí giao trước khi sửa.', say: 'Tôi xem phần tính phí giao trước.', calls: [call('grep', { pattern: 'shippingFee', include: '*.js' })] };
      if (out.length === 1) return out[0].includes('src/shipping.js') ? { calls: [call('read', { path: 'src/shipping.js' }), call('read', { path: 'test/cart.test.js' })] } : said(NO_PROJECT);
      if (out.length === 3) {
        if (!out[1].includes('amount > FREE_FROM')) return said('`src/shipping.js` đã dùng `>=` rồi, đơn đúng 300.000 đ được miễn phí giao. Không còn gì để sửa.\n\nMuốn xem lại từ đầu, bấm **…** cạnh tin nhắn đã sửa lỗi rồi chọn **Hoàn nguyên tin nhắn**.');
        return { think: 'Ghi chú nói "từ 300.000 đ" nhưng mã dùng dấu lớn hơn.', say: 'Ghi chú nói miễn phí **từ** 300.000 đ, còn mã dùng `>` nên bỏ sót đơn đúng 300.000 đ. Tôi sửa điều kiện và thêm một test.', calls: [
          call('edit', { path: 'src/shipping.js', oldString: 'amount > FREE_FROM', newString: 'amount >= FREE_FROM' }),
          call('edit', { path: 'test/cart.test.js', oldString: "test('giỏ trống không mất phí giao'", newString: "test('đơn đúng 300.000 đ được miễn phí giao', () => {\n  assert.equal(total([book(300000)]), 300000);\n});\n\ntest('giỏ trống không mất phí giao'" }),
        ] };
      }
      const wrong = out.slice(3).find((o) => o.startsWith('Error'));
      if (wrong) return said(`Tôi chưa sửa được: ${wrong.slice(7)}`);
      return said('Đã sửa. Đơn đúng 300.000 đ giờ được miễn phí giao:\n\n```diff\n- return amount > FREE_FROM ? 0 : FEE;\n+ return amount >= FREE_FROM ? 0 : FEE;\n```\n\nTôi thêm một test cho mốc này trong `test/cart.test.js`. Mở **Xem lại** ở bảng bên để xem diff, hoặc bấm **…** cạnh tin nhắn của bạn để hoàn nguyên. Hai tệp mẫu đã đổi thật trong trình duyệt.');
    },
    add(out, { plan }) {
      if (plan) return said(PLAN_ONLY);
      if (!out.length) return { think: 'Xem dự án đã có gì để viết cho hợp.', calls: [call('glob', { pattern: '**/*.js' })] };
      if (out.length === 1) {
        if (out[0].includes('src/wishlist.js')) return said('Dự án đã có `src/wishlist.js` từ lần trước. Hoàn nguyên tin nhắn đó nếu bạn muốn xem tôi tạo lại.');
        return { say: 'Dự án viết mỗi việc một tệp nhỏ trong `src/`, nên tôi thêm `wishlist.js` theo kiểu đó, kèm test.', calls: [
          call('write', { path: 'src/wishlist.js', content: "// Danh sách yêu thích: mã sách, không trùng, cuốn mới thêm đứng đầu.\nexport const add = (list, id) => [id, ...list.filter((other) => other !== id)];\nexport const remove = (list, id) => list.filter((other) => other !== id);\nexport const has = (list, id) => list.includes(id);\n" }),
          call('write', { path: 'test/wishlist.test.js', content: "import test from 'node:test';\nimport assert from 'node:assert';\nimport { add, remove, has } from '../src/wishlist.js';\n\ntest('thêm lại một cuốn thì đưa lên đầu, không lặp', () => {\n  assert.deepEqual(add(['S01', 'S02'], 'S02'), ['S02', 'S01']);\n});\n\ntest('xóa cuốn không có thì danh sách giữ nguyên', () => {\n  assert.deepEqual(remove(['S01'], 'S09'), ['S01']);\n  assert.equal(has(['S01'], 'S09'), false);\n});\n" }),
        ] };
      }
      return said('Tôi thêm danh sách yêu thích (ví dụ mẫu của bản demo, chưa chắc đúng tính năng bạn vừa tả):\n\n- `src/wishlist.js`: `add`, `remove`, `has`, đều trả danh sách mới chứ không sửa danh sách cũ\n- `test/wishlist.test.js`: hai test\n\n```js\nlet list = add([], \'S01\');\nlist = add(list, \'S04\'); // [\'S04\', \'S01\']\n```\n\nHai tệp đã nằm trong bảng **Tệp** ở bên phải.');
    },
    run(out, { noFolder }) {
      if (noFolder) return said(NO_PROJECT);
      if (!out.length) {
        finishCommand();
        return { say: 'Tôi cần chạy test trên máy. Ở bản thật, bạn bấm chạy tệp lệnh; bản demo tự trả kết quả sau vài giây.', calls: [call('bash', { command: 'npm test', description: 'Chạy bộ kiểm tra (bản demo tự trả kết quả)' })] };
      }
      return said(out[0].startsWith('Exit code: 0') ? `Tất cả test đều qua:\n\n${out[0].match(/^✔ .+/gm).map((line) => `- ${line.slice(2)}`).join('\n')}\n\nLệnh không chạy thật: đây là kết quả mẫu.` : 'Lệnh chưa chạy xong nên tôi chưa có kết quả.');
    },
    search(out, { text }) {
      if (!out.length) return { think: 'Cần nguồn trước khi trả lời.', calls: [call('websearch', { query: text.slice(0, 80) })] };
      if (out.length === 1) return { calls: [call('webfetch', { url: SOURCES[0].url })] };
      return said(`Theo ba trang mẫu tôi tìm được:\n\n- **AVIF** nhỏ hơn WebP khoảng một phần năm nhưng nén lâu hơn ([nguồn](${SOURCES[0].url}))\n- Ảnh chiếm hơn một nửa dung lượng trang bán hàng ([nguồn](${SOURCES[2].url}))\n- Object storage kèm CDN hợp với ảnh ít đổi ([nguồn](${SOURCES[1].url}))\n\nNên lưu WebP làm bản chính, thêm AVIF cho ảnh lớn ở đầu trang. Kết quả tìm kiếm là dữ liệu mẫu, không lấy từ web.`);
    },
    table: () => said('Ba lựa chọn, theo số liệu mẫu:\n\n| | Tiết kiệm | Tiêu chuẩn | Hỏa tốc |\n|---|---:|---:|---:|\n| Phí | 18.000 đ | 25.000 đ | 55.000 đ |\n| Thời gian | 4–6 ngày | 2–3 ngày | trong ngày |\n| Đền bù khi hỏng | không | 50% | 100% |\n| Theo dõi đơn | mỗi ngày | theo giờ | trực tiếp |\n\n**Tiêu chuẩn** hợp với phần lớn đơn sách: đắt hơn gói tiết kiệm 7.000 đ nhưng nhanh gấp đôi và có đền bù. Để Hỏa tốc cho đơn quà tặng.'),
    diagram: () => said('Luồng đặt hàng của cửa hàng mẫu:\n\n```mermaid\nflowchart TD\n  A[Khách bấm Đặt hàng] --> B{Còn hàng?}\n  B -- Còn --> C[Giữ sách 15 phút]\n  B -- Hết --> D[Báo hết, gợi ý cuốn khác]\n  C --> E{Đã trả tiền?}\n  E -- Rồi --> F[Đóng gói]\n  E -- Quá giờ --> G[Trả sách về kho]\n  F --> H[Giao hàng]\n```\n\nHai chỗ dễ lỗi là giữ sách quá giờ và hai người cùng mua cuốn cuối. Nên kiểm tra tồn kho lại một lần ngay trước khi thu tiền.'),
    picture(out) {
      if (!out.length) return { say: 'Tôi vẽ một poster khổ ngang.', calls: [call('image', { prompt: 'Poster hội sách mùa đông, kệ sách nhiều màu, nền hoàng hôn', path: 'poster-hoi-sach.png', shape: 'landscape' })] };
      return said(out[0].startsWith('Error') ? `Chưa tạo được ảnh: ${out[0].slice(7)}` : 'Xong. Ảnh nằm trong thư mục của phiên; bấm vào ảnh để mở trong bảng bên hoặc tải về. Đây là hình mẫu vẽ bằng mã, bản thật gọi model tạo ảnh.');
    },
    ask(out) {
      if (!out.length) return { calls: [call('question', { questions: [
        { question: 'Bạn muốn làm phần nào trước?', header: 'Ưu tiên', options: [{ label: 'Giỏ hàng (Recommended)', description: 'Sửa phí giao, thêm mã giảm giá' }, { label: 'Danh mục sách', description: 'Lọc, tìm và sắp xếp' }, { label: 'Trang thanh toán', description: 'Biểu mẫu và kiểm tra dữ liệu' }] },
        { question: 'Cần kèm theo những gì?', header: 'Kèm theo', multiple: true, options: [{ label: 'Test', description: 'Cho phần vừa sửa' }, { label: 'Tài liệu', description: 'Cập nhật README' }] },
      ] })] };
      if (out[0].startsWith('Error')) return said('Bạn đã bỏ qua câu hỏi. Khi nào sẵn sàng thì nhắn tiếp nhé.');
      const answers = [...out[0].matchAll(/"([^"]+)"="([^"]*)"/g)];
      return said(`Tôi ghi lại lựa chọn của bạn:\n\n${answers.map(([, q, a]) => `- ${q} **${a === 'Unanswered' ? 'chưa trả lời' : a.replace(' (Recommended)', '')}**`).join('\n')}\n\nNhắn “sửa lỗi phí giao” để tôi bắt đầu với một việc có thật trong dự án mẫu.`);
    },
    agent(out) {
      if (!out.length) return { say: 'Tôi giao việc đọc dự án cho một tác nhân Explore chạy nền.', calls: [call('subagent', { agent: 'explore', description: 'Đọc cấu trúc dự án', prompt: 'Liệt kê các tệp mã nguồn và hàm chúng xuất ra.' })] };
      return said('Tác nhân đang chạy nền. Tôi sẽ nhắn lại ngay khi nó báo kết quả; bạn cứ hỏi tiếp việc khác.');
    },
    todo(out) {
      const todos = ['Đọc mã tính tiền', 'Tách phần giảm giá', 'Thêm test cho mốc 300.000 đ', 'Cập nhật README'].map((content, i) => ({ content, status: ['completed', 'in_progress', 'pending', 'pending'][i] }));
      if (!out.length) return { calls: [call('todowrite', { todos })] };
      return said('Tôi chia thành bốn việc, đang hiện phía trên ô nhập:\n\n1. Đọc mã tính tiền\n2. Tách phần giảm giá ra hàm riêng\n3. Thêm test cho mốc 300.000 đ\n4. Cập nhật README\n\nNên làm theo đúng thứ tự: việc 3 bắt lỗi của việc 2.');
    },
    explain(out, { noFolder }) {
      if (noFolder) return said(NO_PROJECT);
      if (!out.length) return { calls: [call('read', { path: 'README.md' }), call('glob', { pattern: '**/*' })] };
      return said(`Dự án đang mở có ${out[1].split('\n').length} tệp. README viết:\n\n${out[0].split('\n').map((line) => line.replace(/^\d+: ?/, '')).join('\n').replace(/^/gm, '> ')}\n\nMuốn xem tệp nào, mở bảng **Tệp** ở bên phải hoặc gõ \`@\` rồi chọn tệp.`);
    },
    init(out, { noFolder }) {
      if (noFolder) return said(NO_PROJECT);
      if (!out.length) return { calls: [call('read', { path: 'AGENTS.md' })] };
      return said('Dự án mẫu đã có `AGENTS.md` với ba quy tắc: tiền là số nguyên đồng, sửa `src/` thì sửa cả `test/`, không tự thêm thư viện. Tôi thấy vẫn đúng nên giữ nguyên.');
    },
    letter: () => said('Bạn dùng thử bản này:\n\n> Chào anh Minh,\n>\n> Em xin nghỉ thứ Sáu tuần này để lo việc gia đình. Phần báo cáo em gửi trước chiều thứ Năm, bạn Lan nhận trực thay em.\n>\n> Em cảm ơn anh.\n\nNếu cần trang trọng hơn, thêm phòng ban và số ngày phép còn lại ở câu đầu.'),
    help: () => said(HELP),
    other: (out, { text }) => said(`Bạn vừa nhắn: “${text.replace(/\s+/g, ' ').slice(0, 120)}”. Bản demo không có model nên tôi không trả lời được câu này.\n\n${HELP}`),
  };
  const KEYWORDS = [
    ['init', /^Tạo hoặc cập nhật AGENTS\.md/], ['help', /^(xin )?chào|^(hi|hello|help)\b|giúp gì|làm được gì|^demo/], ['agent', /tác nhân|subagent|agent con|explore/], ['ask', /hỏi (mình|tôi|em|lại)|câu hỏi|ask me|question/],
    ['search', /trên web|tìm kiếm|tra cứu|tin tức|search|internet|google/], ['diagram', /sơ đồ|biểu đồ|lưu đồ|mermaid|diagram|chart/], ['picture', /ảnh|poster|logo|minh họa|picture|image/],
    ['table', /so sánh|bảng|compare|table/], ['run', /chạy|npm|kiểm tra|\btest\b|run\b/], ['fix', /sửa|lỗi|bug|fix|phí giao|error/], ['todo', /kế hoạch|việc cần làm|todo|chia việc|các bước|plan/],
    ['explain', /giải thích|cấu trúc|dự án|đọc|readme|explain|project/], ['add', /thêm|viết hàm|tạo|tính năng|yêu thích|code|add\b|create|write/], ['letter', /thư|email|mail|viết|xin nghỉ/],
  ];

  // The next step for a conversation: which script its latest request asks for, and how far that one is.
  function answer(body) {
    const typed = (m) => (typeof m.content === 'string' ? m.content : m.content.find((p) => p.type === 'text')?.text || '');
    const at = body.messages.findLastIndex((m) => m.role === 'user' && !typed(m).startsWith('Attached by the tools above'));
    const message = body.messages[at];
    const whole = message ? typed(message) : '';
    const text = whole.split('\n\nCalled the Read tool')[0].split('\n\nThe user made the following comment')[0];
    const out = body.messages.slice(at + 1).filter((m) => m.role === 'tool').map((m) => m.content);
    const name = whole.startsWith('<background-result') ? 'background' : Array.isArray(message?.content) ? 'image' : whole.includes('<file path="') ? 'file'
      : KEYWORDS.find(([, words]) => words.test(text) || words.test(text.toLowerCase()))?.[0] || 'other';
    return SCRIPTS[name](out, { text: name === 'file' || name === 'background' ? whole : text, plan: body.agent === 'plan', noFolder: body.noFolder });
  }

  // What a subagent does: two looks at the folder, then its report.
  function childAnswer(body) {
    const out = body.messages.filter((m) => m.role === 'tool').map((m) => m.content);
    if (!out.length) return { calls: [call('glob', { pattern: '**/*.js' }), call('grep', { pattern: '^export', include: '*.js' })] };
    const lines = out[1].startsWith('No matches') ? [] : out[1].split('\n');
    return { say: lines.length ? `Dự án có ${out[0].split('\n').length} tệp JavaScript, xuất ra ${lines.length} hàm và hằng:\n\n${lines.map((l) => `- \`${l.split(':')[0]}\`: \`${l.replace(/^[^:]+:\d+: export (async )?(const|function) /, '').match(/^\w+/)?.[0]}\``).join('\n')}` : 'Thư mục này không có tệp JavaScript nào.' };
  }

  // The user's double-click on the script, played: the app waits for these two files.
  async function finishCommand() {
    const root = await sampleFolder(SHOP);
    for (let i = 0; i < 40; i++) {
      await Demo.wait(500);
      const dir = await root.getDirectoryHandle('.opencode').then((d) => d.getDirectoryHandle('run')).catch(() => null);
      if (!dir) continue;
      const names = [];
      for await (const name of dir.keys()) names.push(name);
      const id = names.find((n) => /\.(cmd|sh)$/.test(n) && !names.includes(n.replace(/\.\w+$/, '.done')))?.replace(/\.\w+$/, '');
      if (!id) continue;
      await Demo.wait(4500);
      const passed = [];
      for await (const file of (await root.getDirectoryHandle('test')).values()) passed.push(...(await (await file.getFile()).text()).matchAll(/^test\('([^']+)'/gm));
      await writeFile(dir, `${id}.log`, `${passed.map(([, name]) => `✔ ${name}`).join('\n')}\nℹ tests ${passed.length}\nℹ pass ${passed.length}\nℹ fail 0\n`);
      return writeFile(dir, `${id}.done`, '0');
    }
  }

  const tokens = (value) => Math.ceil(JSON.stringify(value).length / 3.6);
  const usageOf = (body, step) => {
    const input = 9000 + tokens(body.messages.map((m) => (Array.isArray(m.content) ? m.content[0] : m)));
    const output = 40 + tokens(step.say || '') + tokens(step.calls || []);
    return { prompt_tokens: input, completion_tokens: output, total_tokens: input + output, prompt_tokens_details: { cached_tokens: Math.round(input * 0.8) } };
  };
  const toolCalls = (step) => (step.calls || []).map(({ name, args }, index) => ({ index, id: `call_${crypto.randomUUID().slice(0, 8)}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }));

  // One reply as the provider streams it: thoughts, words, tool calls, the token count.
  function stream(body, signal) {
    const step = answer(body);
    const encoder = new TextEncoder();
    return new Response(new ReadableStream({
      async start(out) {
        const stop = () => { try { out.error(signal.reason); } catch { /* already ended */ } };
        signal?.addEventListener('abort', stop);
        const send = (data) => out.enqueue(encoder.encode(`data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`));
        const delta = (part) => send({ choices: [{ index: 0, delta: part }] });
        try {
          if (body.model === SPENT) send({ answering: 'lantern-3-flash' });
          for (const word of (step.think || 'Đọc yêu cầu và chọn cách làm.').split(/(?<= )/)) {
            delta({ reasoning_content: word });
            await Demo.wait(90);
          }
          for (const words of (step.say || '').match(/[\s\S]{1,9}/g) || []) {
            delta({ content: words });
            await Demo.wait(28);
          }
          if (step.calls) delta({ tool_calls: toolCalls(step) });
          send({ choices: [], usage: usageOf(body, step) });
          send('[DONE]');
          out.close();
        } catch (e) {
          if (!signal?.aborted) out.error(e);
        }
        signal?.removeEventListener('abort', stop);
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  }

  async function chat({ body, signal }) {
    if (body.stream) return stream(body, signal);
    if (body.kind === 'title') return { message: { content: body.messages[0].content.split(/[\n.!?]/)[0].trim().slice(0, 60) } };
    const step = body.compact ? { say: '## Objective\n- Tiếp tục phiên mẫu của bản demo.\n\n## Work State\n### Completed\n- Các yêu cầu trước đã xong.\n\n## Next Move\n1. Chờ yêu cầu tiếp theo.' } : childAnswer(body);
    await Demo.wait(1400);
    signal?.throwIfAborted();
    return { message: { role: 'assistant', content: step.say || null, ...(step.calls ? { tool_calls: toolCalls(step) } : {}) }, usage: usageOf(body, step) };
  }

  // ---- The server's other answers ----
  function sessions({ state, method, query, body }) {
    const [id, rev, base] = ['id', 'rev', 'base'].map((key) => query.get(key) || '');
    const stored = state.sessions[id];
    if (method === 'GET' && !id) return { revs: Object.fromEntries(Object.entries(state.sessions).map(([key, s]) => [key, s.rev])), deleted: state.deleted };
    if (method === 'GET') return stored?.rev === rev ? stored.body : bad('This version is gone', 409);
    if (method === 'DELETE') {
      delete state.sessions[id];
      state.deleted.push(id);
      return {};
    }
    if (state.deleted.includes(id)) bad('deleted', 410);
    if ((stored?.rev || '') !== base) bad('conflict', 409);
    state.sessions[id] = { rev, body };
    return {};
  }

  function mcp({ state, method, query, body }) {
    const servers = () => ({ servers: state.servers });
    if (method === 'GET') return servers();
    if (method === 'DELETE') state.servers = state.servers.filter((s) => s.name !== query.get('name'));
    else if (body.action) {
      const server = state.servers.find((s) => s.name === body.name) || bad('Không còn máy chủ này', 404);
      if (body.action === 'sign-in') bad('Bản demo không mở trang đăng nhập của dịch vụ thật.');
      if (body.action === 'permissions') for (const tool of server.tools) tool.permission = body.permissions[tool.name] || tool.permission;
      if (body.action === 'enable' || body.action === 'disable') server.enabled = body.action === 'enable';
      if (body.action === 'sign-out') Object.assign(server, { signedIn: false, needsAuth: true });
    } else {
      if (state.servers.some((s) => s.name === body.name)) bad(`Đã có máy chủ tên "${body.name}"`);
      // Only the names of the headers are kept: a visitor may have pasted a real key.
      state.servers.push({ name: body.name, url: body.url, enabled: true, needsAuth: false, signedIn: false, headers: Object.keys(body.headers || {}), tools: [{ name: `${body.name}_vi_du`, title: 'Công cụ ví dụ', description: 'Bản demo không gọi tới máy chủ này.', readOnly: true, permission: 'allow' }] });
    }
    return servers();
  }

  function skills({ state, method, query, body }) {
    if (method === 'DELETE') state.skills = state.skills.filter((s) => s.id !== query.get('id'));
    if (method === 'POST') {
      const { replace, ...skill } = body;
      const at = state.skills.findIndex((s) => s.id === skill.id);
      if (at >= 0 && !replace) bad(`Đã có kỹ năng tên "${skill.id}"`);
      const saved = { files: {}, enabled: true, added: Date.now(), ...state.skills[at], ...skill, name: skill.id };
      if (at >= 0) state.skills[at] = saved; else state.skills.push(saved);
    }
    return { skills: state.skills };
  }

  function plugins({ state, method, query, body }) {
    const offers = OFFERS.map(({ skills: s, agents, mcp: m, homepage, unusable, ...p }) => ({ ...p, holds: [s.length, agents.length, Object.keys(m).length] }));
    if (method === 'GET' && query.has('skill')) {
      const own = state.skills.find((s) => s.id === query.get('skill'));
      return own ? { body: own.body, files: own.files } : { body: 'Kỹ năng mẫu của bản demo.', files: {} };
    }
    if (method === 'GET' && query.has('id')) return OFFERS.find((p) => p.id === query.get('id')) || bad('Không có plugin này');
    if (method === 'GET') return { installed: state.plugins, offers, connectors: [] };
    const id = method === 'DELETE' ? query.get('id') : body.id;
    const installed = state.plugins.find((p) => p.id === id);
    if (method === 'DELETE') state.plugins = state.plugins.filter((p) => p !== installed);
    else if (body.action === 'install') { if (!installed) state.plugins.push({ ...OFFERS.find((p) => p.id === id), enabled: true, added: Date.now() }); }
    else installed.enabled = body.action === 'enable';
    return { installed: state.plugins };
  }

  function tool({ body: { name, args } }) {
    if (name === 'websearch') return { output: JSON.stringify(SOURCES, null, 2) };
    const page = name === 'webfetch' && SOURCES.find((s) => s.url === args.url);
    return page ? { output: `# ${page.title}\n\n${page.content}` } : { error: 'Bản demo không gọi ra ngoài.' };
  }

  // The language the visitor chose last time, for the note.
  const lang = (() => { try { return JSON.parse(localStorage.getItem(`demo:${NAME}`)).state.local.lang; } catch { return null; } })() === 'en' ? 'en' : 'vi';
  let ready;
  Demo.start({
    name: NAME, seed, lang, where: 'bottom-left', source: 'https://github.com/NamHuynh208/opencode-web',
    note: lang === 'en' ? 'Answers are scripted, in Vietnamese. Send “demo” to see what to try. Do not enter real API keys.' : 'Câu trả lời viết sẵn: nhắn “demo” để xem thử được gì. Đừng nhập khóa API thật.',
    routes: [
      ['GET', /^\/api\/models$/, async ({ state }) => {
        await ready;
        const info = models(state);
        return {
          models: info.map((m) => m.id), info, default: 'lantern-3-pro', contextLimit: 200000,
          commands: [{ name: 'init', description: 'Thiết lập AGENTS.md có hướng dẫn', template: 'Tạo hoặc cập nhật AGENTS.md cho dự án này. $ARGUMENTS' }],
          toolRules: Object.fromEntries(state.servers.flatMap((s) => s.tools).filter((t) => t.permission !== 'allow').map((t) => [t.name, t.permission])),
          skills: [...state.skills.map(({ body, files, ...s }) => s), ...state.plugins.flatMap((p) => p.skills.map((s) => ({ ...s, name: s.id, enabled: p.enabled })))],
          agents: state.plugins.filter((p) => p.enabled).flatMap((p) => p.agents.map((a) => ({ ...a, name: a.id, mode: 'subagent', prompt: '', tools: {} }))),
        };
      }],
      ['POST', /^\/api\/chat$/, chat],
      ['POST', /^\/api\/tool$/, tool],
      ['POST', /^\/api\/image$/, async () => { await Demo.wait(1800); return { image: poster().split(',')[1] }; }],
      ['*', /^\/api\/sessions$/, sessions],
      ['*', /^\/api\/mcp$/, mcp],
      ['*', /^\/api\/skills$/, skills],
      ['*', /^\/api\/plugins$/, plugins],
      ['*', /^\/api\/providers$/, ({ state, method, query, body }) => {
        if (method === 'DELETE') state.providers = state.providers.filter((p) => p.id !== query.get('id'));
        if (method === 'POST') {
          const known = providersOf(state).catalog.find((p) => p.id === body.id);
          state.providers = [...state.providers.filter((p) => p.id !== body.id), { id: body.id, name: body.name || known?.name || body.id, baseURL: body.baseURL || known?.baseURL, models: body.id === 'acme' ? 2 : 1 }]; // the key is not kept
        }
        return providersOf(state);
      }],
      ['*', /^\/api\/accounts$/, ({ state, method, query, body }) => {
        if (method === 'POST' && ![ACCOUNT.email, ...state.emails].includes(body.email.trim().toLowerCase())) state.emails.push(body.email.trim().toLowerCase());
        if (method === 'DELETE') state.emails = state.emails.filter((e) => e !== query.get('email'));
        return { owner: ACCOUNT.email, emails: state.emails };
      }],
      ['*', /^\/api\/share$/, () => bad('Bản demo không tạo liên kết chia sẻ.')],
      ['POST', /^\/api\/logout$/, ({ state }) => { state.signedOut = true; return {}; }],
      ['POST', /^\/api\/login$/, ({ state, body }) => {
        if (body.email !== undefined) {
          setTimeout(() => { document.querySelector('#login p').textContent = lang === 'en' ? 'The demo sends no mail: enter any 8 digits.' : 'Bản demo không gửi email: nhập 8 chữ số bất kỳ.'; }, 50);
          return { ticket: 'demo' };
        }
        state.signedOut = false;
        return ACCOUNT;
      }],
    ],
  });

  // The kit's storage lasts as long as the page; the app reloads to change language or sign out.
  for (const [key, value] of Object.entries(Demo.state.local)) localStorage.setItem(key, value);
  for (const [key, value] of Object.entries(Demo.state.session)) sessionStorage.setItem(key, value);
  if (Demo.state.signedOut) localStorage.removeItem('account'); else localStorage.setItem('account', JSON.stringify(ACCOUNT));
  let startingOver = false;
  const { reset } = Demo;
  Demo.reset = () => { startingOver = true; reset(); };
  addEventListener('pagehide', () => {
    if (startingOver) return;
    Object.assign(Demo.state, { local: { ...localStorage }, session: { ...sessionStorage } });
    Demo.save();
  });
  // Folded, the note sits in the title bar: at the bottom it would cover the composer.
  addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = '#titlebar{padding-right:100px!important}#demo-note[data-folded]{inset:6px 8px auto auto!important}body[data-layout="side"] #session-header{padding-right:108px}@media(max-width:760px){.settings-head{padding-right:108px!important}}';
    document.head.append(style);
    const note = document.getElementById('demo-note');
    const [box] = note.shadowRoot.children;
    const mark = () => note.toggleAttribute('data-folded', box.hidden);
    new MutationObserver(mark).observe(box, { attributes: true });
    mark();
    document.getElementById('session-body').addEventListener('pointerdown', () => !box.hidden && box.querySelector('button').click());
  });
  ready = prepare().catch((e) => console.warn('[demo] no sample folder:', e)); // a private window may refuse storage
})();
