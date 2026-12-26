import { createHmac } from 'node:crypto';import { readFileSync } from 'node:fs';import { execFileSync } from 'node:child_process';
const [KIT, DB, BOOKS] = process.argv.slice(2), B = 'http://127.0.0.1:8095', M = 'http://127.0.0.1:8096';let bad = 0, n = 0;
const ok = (name, v, got) => { n++; if (!v) bad++; console.log((v ? 'ok   ' : 'FAIL ') + name + (v ? '' : '  → ' + JSON.stringify(got))); };
const sql = (q) => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q]).toString().trim(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (p) => fetch(B + p, { redirect: 'manual' }), post = async (p, b) => { const r = await fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
const log = async () => (await fetch(M + '/__log')).json(), mails = async (to) => (await log()).filter((x) => x.kind === 'mail' && x.to.includes(to));
const sign = (a) => createHmac('sha512', 'mock-hmac').update(a.map(String).join('')).digest('hex');
const ref = (id) => sql(`SELECT pay_refs FROM orders WHERE id = ${id}`).split(' ').pop();
const T = (id, txn, o = {}) => ({ amount_cents: 19900, created_at: 'x', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: txn, integration_id: 111, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 5, merchant_order_id: ref(id) }, owner: 1, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true, ...o });
const F = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided'];
const hook = (t, h) => fetch(B + '/api/paymob-webhook.php?hmac=' + (h ?? sign([...F.map((k) => t[k]), t.order.id, t.owner, t.pending, t.source_data.pan, t.source_data.sub_type, t.source_data.type, t.success])), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'TRANSACTION', obj: t }) });
const back = (t, h) => { const q = { ...Object.fromEntries(F.map((k) => [k, t[k]])), order: t.order.id, owner: t.owner, pending: t.pending, 'source_data.pan': t.source_data.pan, 'source_data.sub_type': t.source_data.sub_type, 'source_data.type': t.source_data.type, success: t.success, merchant_order_id: t.order.merchant_order_id }; q.hmac = h ?? sign([...F.map((k) => t[k]), t.order.id, t.owner, t.pending, t.source_data.pan, t.source_data.sub_type, t.source_data.type, t.success]); return get('/api/paymob-return.php?' + new URLSearchParams(q)); };
const buyer = (e) => ({ name: 'Test <b>Cafe</b>', email: e, phone: '01000000000', method: 'paymob_card' }), last = () => Number(sql('SELECT max(id) FROM orders'));

let r = await get('/kit/cafe-month'), h = await r.text();ok('sales page opens', r.status === 200 && h.includes('199 جنيه') && h.includes('id="k-paymob_wallet"'), r.status);
{ const sig = (h.match(/push\(\[e,(\{.*?\})\]\)/) ?? [])[1], v = JSON.parse(sig ?? '{}'); const list = await (await get('/kit')).text();
  ok('ad signals: kit viewed and checkout started, with its price', v.value === 199 && v.currency === 'EGP' && v.contents?.[0]?.id === 'kit-cafe-month' && h.includes('seen("ViewContent")') && h.includes('seen("InitiateCheckout")'), sig);
  ok('ad signals: the list page is not a kit view', !list.includes('seen("ViewContent")')); }
ok('sales page has no link to the files', !/kit-app|1-guide|kit\/open/.test(h));ok('unknown kit is 404', (await get('/kit/nope')).status === 404);ok('/kit/constructor is 404', (await get('/kit/constructor')).status === 404);
for (const [k, v] of [['name', ''], ['email', 'x@'], ['phone', '123']]) { const [st, d] = await post('/kit/cafe-month/buy', { ...buyer('a@example.com'), [k]: v }); ok('refuses a bad ' + k, st === 400 && d.error, d); }
ok('nothing saved for bad forms', sql('SELECT count(*) FROM orders') === '0');
let [st, d] = await post('/kit/cafe-month/buy', { ...buyer('One@Example.com'), price: 1, total: 1 });const a = last();
ok('buying starts a payment', st === 200 && d.payUrl?.includes('/unifiedcheckout/'), d);
const it = (await log()).filter((x) => JSON.stringify(x).includes('special_reference')).pop();ok('Paymob is asked for EGP 199 whatever the browser sends', JSON.stringify(it).includes('19900'), it);
ok('order: no delivery, waiting for payment', sql(`SELECT total||'|'||shipping||'|'||status||'|'||source||'|'||address FROM orders WHERE id=${a}`) === '199.0|0.0|Awaiting payment|Digital|', sql(`SELECT total||'|'||shipping||'|'||status||'|'||source FROM orders WHERE id=${a}`));
const key = (id) => id + '-' + createHmac('sha256', 'test-setup-key').update('kit-open:' + id).digest('hex').slice(0, 32), open = '/kit/open/' + key(a);
ok('right link before paying is closed', (await get(open)).status === 404);ok('file before paying is closed', (await get(open + '/kit-app.html')).status === 404);
let t = T(a, 9001);ok('forged payment notice refused', (await hook(t, 'f'.repeat(128))).status === 401 && (await get(open)).status === 404);
r = await back(t, 'f'.repeat(128));ok('forged return gives no link', !r.headers.get('location').includes('/open/') && (await get(open)).status === 404, r.headers.get('location'));
r = await back({ ...t, success: false });ok('declined card goes back to the page', r.headers.get('location') === B + '/kit/cafe-month?pay=failed#buy' && sql(`SELECT status FROM orders WHERE id=${a}`) === 'Awaiting payment', r.headers.get('location'));
const [w, bk] = await Promise.all([hook(t), back(t)]);await hook(t);await wait(1500);
ok('notice and return together: buyer lands on the kit', w.status === 200 && bk.headers.get('location') === B + open, bk.headers.get('location'));
ok('order is Delivered', sql(`SELECT status FROM orders WHERE id=${a}`) === 'Delivered', sql(`SELECT status FROM orders WHERE id=${a}`));
ok('paid amount', Number(sql(`SELECT sum(amount) FROM payments WHERE order_id=${a}`)) === 199, sql(`SELECT amount, note FROM payments WHERE order_id=${a}`));
let ms = await mails('one@example.com');ok('one email with the link', ms.length === 1 && ms[0].html.includes(open) && !ms[0].html.includes('<b>Cafe'), ms.length);
r = await get(open);h = await r.text();ok('private page opens', r.status === 200 && h.includes('kit-app.html') && !h.includes('<b>Cafe') && /no-store/.test(r.headers.get('cache-control')) && /noindex/.test(r.headers.get('x-robots-tag')));
for (const f of ['kit-app.html', '1-guide.pdf', '2-month-plan-A4.pdf', '3-captions.txt', '4-prompts.txt']) { r = await get(open + '/' + f); ok('file ' + f + ' is complete', r.status === 200 && Buffer.from(await r.arrayBuffer()).equals(readFileSync(KIT + '/' + f)), r.status); }
for (const p of [open.slice(0, -1) + (open.endsWith('0') ? '1' : '0'), '/kit/open/' + (a + 1) + '-' + key(a).split('-')[1], open + '/../../../wrangler.jsonc', open + '/other.pdf', '/digital/cafe-month/1-guide.pdf', '/uploads/digital/cafe-month/1-guide.pdf', '/uploads/%2e%2e/digital/cafe-month/1-guide.pdf', '/uploads/..%2fdigital/cafe-month/1-guide.pdf']) { r = await get(p); ok('no way in: ' + p.replace(/[a-f0-9]{32}/, 'KEY'), r.status >= 400 || (r.status === 200 && !(await r.clone().text()).startsWith('%PDF') && !(await r.text()).includes('d1_databases')), r.status); }
[st] = await post('/kit/cafe-month/resend', { email: 'ONE@example.com' });const [s2, d2] = await post('/kit/cafe-month/resend', { email: 'nobody@example.com' });await wait(800);
ok('link sent again to the buyer only', st === 200 && (await mails('one@example.com')).length === 2 && s2 === 200 && d2.ok && (await mails('nobody@example.com')).length === 0);
sql(`UPDATE orders SET status='Returned' WHERE id=${a}`);ok('refunded order closes the link', (await get(open)).status === 404 && (await get(open + '/1-guide.pdf')).status === 404);
await hook(t);await wait(400);ok('an old notice does not reopen it', (await get(open)).status === 404);await post('/kit/cafe-month/resend', { email: 'one@example.com' });await wait(500);ok('no new link after a refund', (await mails('one@example.com')).length === 2);
await post('/kit/cafe-month/buy', buyer('two@example.com'));const b = last();await hook(T(b, 9002, { amount_cents: 100 }));await wait(500);ok('paying too little opens nothing', (await get('/kit/open/' + key(b))).status === 404 && (await mails('two@example.com')).length === 0);
await post('/kit/cafe-month/buy', { ...buyer('three@example.com'), method: 'paymob_wallet' });const c = last();ok('wallet can be chosen', sql(`SELECT payment FROM orders WHERE id=${c}`) === 'paymob_wallet');
sql(`UPDATE orders SET status='Cancelled', notes='Online payment not completed — released automatically. '||notes WHERE id=${c}`);await hook(T(c, 9003));await wait(1200);ok('paid after 3 hours still delivers', (await get('/kit/open/' + key(c))).status === 200 && (await mails('three@example.com')).length === 1, sql(`SELECT status FROM orders WHERE id=${c}`));
h = await (await get('/')).text();ok('shop home links to the kit', h.includes('/kit/cafe-month'));ok('sitemap and llms.txt list it', (await (await get('/sitemap.xml')).text()).includes('/kit/cafe-month') && (await (await get('/llms.txt')).text()).includes('/kit/cafe-month'));
// every other kit: its page, its pictures, its price, and its own files after paying
const src = readFileSync('worker/lib/kits.ts', 'utf8'), kits = [...src.matchAll(/slug: '([^']+)'.*?price: (\d+),([\s\S]*?)\n  \},/g)].map((m) => ({ slug: m[1], price: +m[2], files: [...m[3].matchAll(/file: '([^']+)'/g)].map((x) => x[1]) }));
const list = await (await get('/kit')).text(), home = await (await get('/')).text(), map = await (await get('/sitemap.xml')).text(), llms = await (await get('/llms.txt')).text();
ok('six kits', kits.length === 6, kits.length);
for (const k of kits) ok(k.slug + ' is in the list, home, sitemap, llms.txt', [list, home, map, llms].every((x) => x.includes('/kit/' + k.slug)));
ok('home prices match', kits.every((k) => new RegExp('/kit/' + k.slug + '"[\\s\\S]{0,500}?<b>EGP ' + k.price + '</b>').test(home)));
let txn = 9100;
for (const k of kits.filter((x) => x.slug !== 'cafe-month')) {
  const page = await (await get('/kit/' + k.slug)).text(), imgs = [...new Set([...page.matchAll(/src="(\/images\/kits\/[^"]+)"/g)].map((m) => m[1]))];
  const st = await Promise.all(imgs.map(async (i) => { const x = await get(i); return x.status === 200 && /image/.test(x.headers.get('content-type')); }));
  ok(k.slug + ': page, price and ' + imgs.length + ' pictures', page.includes(k.price + ' جنيه') && imgs.length > 5 && st.every(Boolean) && !/undefined|NaN/.test(page), imgs.filter((_, i) => !st[i]));
  const mail = k.slug + '@example.com', [s1, d1] = await post('/kit/' + k.slug + '/buy', buyer(mail)), id = last();
  ok(k.slug + ': starts a payment of ' + k.price, s1 === 200 && d1.payUrl && sql(`SELECT total FROM orders WHERE id=${id}`) === k.price + '.0', d1);
  await hook(T(id, ++txn, { amount_cents: k.price * 100 }));await wait(900);
  const link = '/kit/open/' + key(id), o = await get(link), ot = await o.text(), m = await mails(mail);
  ok(k.slug + ': opens after paying, one email', o.status === 200 && k.files.every((f) => ot.includes(f)) && m.length === 1 && m[0].html.includes(link), [o.status, m.length]);
  const same = await Promise.all(k.files.map(async (f) => { const x = await get(link + '/' + f);return x.status === 200 && Buffer.from(await x.arrayBuffer()).equals(readFileSync(BOOKS + '/' + k.slug + '/kit/' + f)); }));
  ok(k.slug + ': all ' + k.files.length + ' files complete', same.every(Boolean), same);
  ok(k.slug + ': other kits stay closed', (await get(link + '/2-month-plan-A4.pdf')).status === (k.files.includes('2-month-plan-A4.pdf') ? 200 : 404) && (await get(link + '/4-prompts.txt')).status === 404);
}
console.log(bad ? bad + ' FAILED of ' + n : 'ALL ' + n + ' PASSED');process.exit(bad ? 1 : 0);
