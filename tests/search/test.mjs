import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const DB = process.argv[2], B = 'http://127.0.0.1:8097';
let bad = 0, n = 0;
const ok = (name, v, got) => { n++; if (!v) bad++; console.log((v ? 'ok   ' : 'FAIL ') + name + (v ? '' : '  → ' + JSON.stringify(got))); };
const sql = (q) => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q]).toString().trim();
const get = async (path, cookie) => { const r = await fetch(B + path, { headers: { Cookie: cookie } }); return [r.status, await r.json()]; };

// ---- made-up rows ----
const AR = 'مؤسسة النيل الكبرى للقهوة والمشروبات';  // 36 letters, over 50 bytes
const EN = 'The Very Long Named Coffee Roasting Company Of New Cairo';
const PID = 'a-very-long-product-id-for-a-single-origin-coffee-bag-250g';
const EXPIRED = 'Online payment not completed — released automatically.';  // UNPAID_EXPIRED_NOTE
const token = 'a'.repeat(64);
sql(`
INSERT INTO customers (id, email, name) VALUES (1, 'buyer@example.test', 'Test Buyer');
INSERT INTO customer_sessions VALUES ('${createHash('sha256').update(token).digest('hex')}', 1, ${Math.floor(Date.now() / 1000) + 3600});
INSERT INTO orders (id, customer, email, phone, items, subtotal, total, status, notes, customer_id, business_name) VALUES
  (1, '${AR}', 'buyer@example.test', '01000000001', '[{"id":"${PID}","name":"Bag","qty":1,"price":10}]', 10, 10, 'Delivered', '', 1, ''),
  (2, '${EN}', 'buyer@example.test', '01000000002', '[]', 10, 10, 'Cancelled', '${EXPIRED} Something else', 1, ''),
  (3, 'Short', 'buyer@example.test', '01000000003', '[]', 10, 10, 'Cancelled', NULL, 1, '${EN}'),
  (4, 'Someone Else', 'other@example.test', '01000000004', '[]', 10, 10, 'Pending', '', NULL, '');
INSERT INTO quotes (customer, phone) VALUES ('${EN} Quote', '01000000005');
INSERT INTO leads (name, contact, notes) VALUES ('${AR} Lead', '01000000006', '${EN}');
INSERT INTO products (id, name, cat) VALUES ('${PID}', '${EN}', 'coffee');
INSERT INTO wa_chats (id, wa_id, name, last_at) VALUES (1, '201000000007', '${AR}', datetime('now')), (2, '201000000008', 'Someone', datetime('now'));`);

// ---- the customer's account ----
const cust = 'wts_cust=' + token;
let [st, d] = await get('/api/public.php?action=account', cust);
ok('account page: loads, without the expired unpaid order', st === 200 && d.orders?.map((o) => o.number).join() === 'WTS-1003,WTS-1001', [st, d]);
[st, d] = await get('/api/public.php?action=reviews&product=' + PID, cust);
ok('reviews: a long product id can be reviewed by its buyer', st === 200 && d.me?.canReview === true, [st, d]);

// ---- the team's search boxes ----
const res = await fetch(B + '/api/admin.php?action=setup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ key: 'test-setup-key', name: 'Owner', email: 'owner@example.test', password: 'local-test-only' }) });
const jar = Object.fromEntries(res.headers.getSetCookie().map((c) => c.split(';')[0].split('=')));
const team = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
ok('team sign-in', res.status === 200, res.status);
const admin = (action, q, more = '') => get('/api/admin.php?action=' + action + '&q=' + encodeURIComponent(q) + more, team);
const ids = (d) => JSON.stringify(d.orders?.map((o) => o.number ?? o.id));
const found = (d) => JSON.stringify(d.results?.map((r) => (r.type ?? r.from) + ':' + (r.title ?? r.name)).sort());

for (const [name, q, want] of [['long Arabic name', AR, 1], ['long English name in capitals', EN.toUpperCase(), 2], ['short part, other case', 'sHoR', 3], ['order number', 'wts-1004', 4], ['phone', '01000000004', 4]]) {
  [st, d] = await admin('orders', q);
  ok('orders: ' + name, st === 200 && d.orders?.length === 1 && ids(d).includes(String(want)), [st, d.error ?? ids(d)]);
}
[st, d] = await admin('orders', 'x'.repeat(300)); ok('orders: very long text finds nothing', st === 200 && d.orders?.length === 0, [st, d.error]);

[st, d] = await admin('search', AR);
ok('quick search: long Arabic name', st === 200 && found(d) === JSON.stringify(['lead:' + AR + ' Lead', 'order:WTS-1001 · ' + AR]), [st, d.error ?? found(d)]);
[st, d] = await admin('search', EN.toLowerCase());
ok('quick search: long English name, any case', st === 200 && found(d) === JSON.stringify(['lead:' + AR + ' Lead', 'order:WTS-1002 · ' + EN, 'order:WTS-1003 · Short', 'product:' + EN].sort()), [st, d.error ?? found(d)]);
[st, d] = await admin('search', '1'.repeat(60)); ok('quick search: 60 digits finds nothing', st === 200 && d.results?.length === 0, [st, d.error]);

[st, d] = await admin('customer_lookup', AR);
ok('new order customer lookup: long Arabic name', st === 200 && d.results?.some((r) => r.name === AR) && d.results.some((r) => r.name === AR + ' Lead'), [st, d.error ?? found(d)]);
[st, d] = await admin('customer_lookup', EN.toLowerCase());
ok('new order customer lookup: long English name, any case', st === 200 && d.results?.some((r) => r.name === EN) && d.results.some((r) => r.name === EN + ' Quote'), [st, d.error ?? found(d)]);
[st, d] = await admin('customer_lookup', 'BUYER@example'); ok('new order customer lookup: part of an email', st === 200 && d.results?.length === 1, [st, d.error ?? found(d)]);

[st, d] = await admin('wa_chats', AR, '&view=all');
ok('chats: long Arabic name', st === 200 && d.chats?.length === 1 && d.chats[0].id === 1, [st, d.error ?? d.chats?.length]);
[st, d] = await admin('wa_chats', 'sOMEone', '&view=all'); ok('chats: any case', st === 200 && d.chats?.length === 1 && d.chats[0].id === 2, [st, d.error ?? d.chats?.length]);

// ---- the Unread tab: the same messages as the menu's number ----
sql(`INSERT INTO users (id, name, email, password_hash) VALUES (2, 'Rep', 'rep@example.test', 'x');
INSERT INTO wa_chats (id, wa_id, name, last_at, unread, assigned_to, status, bot) VALUES (11, '11', 'Old unassigned', '2026-01-01 10:00:00', 3, NULL, 'open', 'human'), (12, '12', 'Mine', '2026-01-02 10:00:00', 2, 1, 'open', ''),
  (13, '13', 'Someone else has it', datetime('now'), 4, 2, 'open', ''), (14, '14', 'Closed', datetime('now'), 1, NULL, 'closed', '');`);
[st, d] = await admin('wa_chats', '', '&view=unread');
const badge = (await admin('wa_unread', ''))[1].unread;
ok('unread tab: my chats and unassigned ones only', st === 200 && d.chats?.map((c) => c.id).join() === '12,11', [st, d.error ?? d.chats?.map((c) => c.id)]);
ok('unread tab: its number is the menu number', d.counts?.unread === 5 && badge === 5, [d.counts?.unread, badge]);
await fetch(B + '/api/admin.php?action=wa_chat&id=11&read=1', { headers: { Cookie: team } });
[st, d] = await admin('wa_chats', '', '&view=unread'); ok('unread tab: an opened chat leaves it', d.chats?.map((c) => c.id).join() === '12' && d.counts.unread === 2, d.counts);

console.log(bad ? bad + ' FAILED of ' + n : 'ALL ' + n + ' PASSED');
process.exit(bad ? 1 : 0);
