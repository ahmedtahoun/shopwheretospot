// Write tests: the same checkout steps against the PHP shop and the Worker, then everything they saved and sent.
// Records each answer, every row of the tables checkout touches, and every outside call / email the mock caught.
// Usage: node scenario.mjs <baseUrl> <sqliteFile> <outFile>      (run through write-test.sh)
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';

const [base, db, outFile] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:8098';
const jars = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(step) {
  const jar = (jars[step.as ?? 'a'] ??= {});
  const headers = { 'Content-Type': 'application/json', 'User-Agent': step.ua ?? 'Mozilla/5.0 write-test' };
  if ((step.as ?? 'a') === 'adm' && csrf && !step.nocsrf) headers['X-CSRF-Token'] = csrf;
  Object.assign(headers, step.headers ?? {});
  const cookies = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
  if (cookies) headers.Cookie = cookies;
  let payload = step.body === undefined ? undefined : JSON.stringify(typeof step.body === 'function' ? step.body() : step.body);
  // A file upload (multipart): fields plus files read from the repo.
  if (step.form) {
    const f = typeof step.form === 'function' ? step.form() : step.form;
    payload = new FormData();
    for (const [k, v] of Object.entries(f.fields ?? {})) payload.append(k, String(v));
    for (const [k, [path, type, name]] of Object.entries(f.files ?? {})) payload.append(k, new Blob([readFileSync(path)], { type }), name ?? path.split('/').pop());
    delete headers['Content-Type'];
  }
  // Meta signs its webhooks with the app secret.
  if (step.sign && payload !== undefined) headers['X-Hub-Signature-256'] = 'sha256=' + createHmac('sha256', step.sign).update(payload).digest('hex');
  if (step.headersFn) Object.assign(headers, step.headersFn());
  const r = await fetch(base + (step.pathFn ? step.pathFn() : step.path), { method: step.body === undefined && !step.form ? 'GET' : 'POST', headers, redirect: 'manual', body: payload });
  for (const c of r.headers.getSetCookie?.() ?? []) {
    const [kv] = c.split(';'); const [k, ...v] = kv.split('=');
    const exp = c.match(/expires=([^;]+)/i);
    if (v.join('=') === '' || v.join('=') === 'deleted' || (exp && Date.parse(exp[1]) < Date.now()) || /Max-Age=0\b/i.test(c)) delete jar[k.trim()];
    else jar[k.trim()] = v.join('=');
  }
  const buf = new Uint8Array(await r.arrayBuffer());
  // A spreadsheet: kept next to the results (compare-xlsx.py checks what's inside; the zip bytes differ by design).
  const zip = buf[0] === 0x50 && buf[1] === 0x4b, gz = buf[0] === 0x1f && buf[1] === 0x8b;
  if (zip || gz) writeFileSync(outFile.replace(/\.json$/, '') + '-' + step.name.replace(/\W+/g, '-') + (zip ? '.zip' : '.gz'), buf);
  const text = zip ? '<zip file>' : gz ? '<gzip file>' : new TextDecoder().decode(buf);
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { step: step.name, status: r.status, type: (r.headers.get('content-type') ?? '').split(';')[0], location: r.headers.get('location') ?? undefined, body };
}

const mockLog = async () => (await fetch(MOCK + '/__log')).json();
let lastCode = '';
const codeFromMail = async (email) => {
  await sleep(400);
  const mails = (await mockLog()).filter((m) => m.kind === 'mail' && m.to.includes(email));
  lastCode = (mails.at(-1)?.subject.match(/\d{6}/) ?? [''])[0];
  return lastCode;
};

// Paymob callbacks, signed like Paymob signs them (the test HMAC secret is "mock-hmac").
const one = (sql) => { const t = execFileSync('sqlite3', ['-json', db, sql], { encoding: 'utf8' }).trim(); return t ? JSON.parse(t)[0] : null; };
const refOf = (n) => (one(`SELECT pay_refs FROM orders WHERE id = ${n - 1000}`)?.pay_refs ?? '').trim().split(/\s+/)[0];
const totalOf = (n) => Math.round(one(`SELECT total FROM orders WHERE id = ${n - 1000}`).total * 100);
const v = (x) => (typeof x === 'boolean' ? String(x) : x === undefined || x === null ? '' : String(x));
const hmacOf = (f) => createHmac('sha512', 'mock-hmac').update(f.map(v).join('')).digest('hex');
const txn = (n, id) => ({ id, amount_cents: totalOf(n), created_at: '2026-11-28T10:00:00.000000', currency: 'EGP', error_occured: false, has_parent_transaction: false,
  integration_id: 111, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false,
  order: { id: 777000 + id, merchant_order_id: refOf(n) }, owner: 4242, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true, data: { message: 'Approved' } });
const hookHmac = (t) => hmacOf([t.amount_cents, t.created_at, t.currency, t.error_occured, t.has_parent_transaction, t.id, t.integration_id, t.is_3d_secure, t.is_auth, t.is_capture,
  t.is_refunded, t.is_standalone_payment, t.is_voided, t.order.id, t.owner, t.pending, t.source_data.pan, t.source_data.sub_type, t.source_data.type, t.success]);
let hook = null, hookN = 0;
const returnQuery = (n, id) => {
  const t = txn(n, id);
  const q = { amount_cents: t.amount_cents, created_at: t.created_at, currency: 'EGP', error_occured: 'false', has_parent_transaction: 'false', id: String(id), integration_id: '111',
    is_3d_secure: 'true', is_auth: 'false', is_capture: 'false', is_refunded: 'false', is_standalone_payment: 'true', is_voided: 'false', order: String(t.order.id), owner: '4242',
    pending: 'false', source_data_pan: '2346', source_data_sub_type: 'MasterCard', source_data_type: 'card', success: 'true', merchant_order_id: t.order.merchant_order_id };
  q.hmac = hmacOf([q.amount_cents, q.created_at, q.currency, q.error_occured, q.has_parent_transaction, q.id, q.integration_id, q.is_3d_secure, q.is_auth, q.is_capture, q.is_refunded,
    q.is_standalone_payment, q.is_voided, q.order, q.owner, q.pending, q.source_data_pan, q.source_data_sub_type, q.source_data_type, q.success]);
  return new URLSearchParams(q).toString();
};
let qrId = 0, rateIds = [], csrf = '';
let botDefaults = {}, tgCode = '';
const tgSecret = createHmac('sha256', 'mock-tg').update('wts-telegram-webhook').digest('hex').slice(0, 48);
const chatId = (waId) => one(`SELECT id FROM wa_chats WHERE wa_id = '${waId}'`)?.id ?? 0;
const msgId = (wamid) => one(`SELECT id FROM wa_messages WHERE wamid = '${wamid}'`)?.id ?? 0;
const lastOutWamid = () => one("SELECT wamid FROM wa_messages WHERE dir = 'out' AND wamid != '' ORDER BY id DESC LIMIT 1")?.wamid ?? '';
// A WhatsApp message from a customer, as Meta sends it (signed with the test app secret).
const waIn = (name, id, msg, phoneId = '1111', from = '201001234567', profile = 'Mona Write Test') => ({ name, path: '/api/whatsapp-webhook.php', sign: 'mock-wa-secret',
  body: () => ({ object: 'whatsapp_business_account', entry: [{ id: '2222', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '201000000000', phone_number_id: phoneId },
    contacts: [{ profile: { name: profile }, wa_id: from }], messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }] } }] }] }) });
// A Messenger / Instagram message, as Meta sends it.
const fbIn = (name, _k, object, own, person, message) => ({ name, path: '/api/whatsapp-webhook.php', sign: 'mock-wa-secret',
  body: () => ({ object, entry: [{ id: own, time: Date.now(), messaging: [{ sender: { id: person }, recipient: { id: own }, timestamp: Date.now(), message }] }] }) });

const AD = '/api/admin.php?action=';
const adm = (name, action, body, extra = {}) => ({ name: 'admin ' + name, as: 'adm', path: AD + action, ...(body === undefined ? {} : { body }), ...extra });

// ---- the steps ------------------------------------------------------------------------------------------
const P = '/api/public.php?action=';
const cust = { name: 'Mona Write Test', email: 'mona.test@example.test', phone: '01001234567', address: '12 Test Street, Floor 3', city: 'Cairo' };
const steps = [
  { name: 'promo bad', path: P + 'promo', body: { code: 'NOPE', subtotal: 500 } },
  { name: 'promo lower case', path: P + 'promo', body: { code: 'welcome10', subtotal: 500 } },
  { name: 'promo percent', path: P + 'promo', body: { code: 'WELCOME10', subtotal: 500 } },
  { name: 'promo shipping', path: P + 'promo', body: { code: 'TEST', subtotal: 100 } },
  { name: 'draft no phone', path: P + 'checkout_draft', body: { token: 'a'.repeat(32), phone: '12', items: [{ id: 'nfc1', qty: 1 }] } },
  { name: 'draft', path: P + 'checkout_draft', body: { token: 'b'.repeat(32), name: cust.name, phone: cust.phone, email: cust.email, lang: 'ar', total: 200,
    items: [{ id: 'nfc1', variant: null, addons: [], qty: 2, name: 'Google Review NFC Card — Black', price: 180 }] } },
  { name: 'draft cart', path: P + 'draft_cart&t=' + 'b'.repeat(32) },
  { name: 'order empty cart', path: P + 'order', body: { ...cust, items: [] } },
  { name: 'order bad email', path: P + 'order', body: { ...cust, email: 'nope', items: [{ id: 'nfc1', qty: 1 }] } },
  { name: 'order no name', path: P + 'order', body: { ...cust, name: ' ', items: [{ id: 'nfc1', qty: 1 }] } },
  { name: 'order no address', path: P + 'order', body: { ...cust, address: 'x', items: [{ id: 'nfc1', qty: 1 }] } },
  { name: 'order unknown product', path: P + 'order', body: { ...cust, items: [{ id: 'no-such', qty: 1 }] } },
  { name: 'order too many', path: P + 'order', body: { ...cust, items: [{ id: 'bonds-chrome', variant: 'g250', qty: 6 }] } },
  { name: 'order needs variant', path: P + 'order', body: { ...cust, items: [{ id: 'nfc-qr-stand', qty: 1 }] } },
  { name: 'order personalised no business', path: P + 'order', body: { ...cust, items: [{ id: 'nfc-qr-stand', variant: 's10', qty: 1 }] } },
  { name: 'order bad promo', path: P + 'order', body: { ...cust, promo: 'NOPE', items: [{ id: 'nfc1', qty: 1 }] } },
  { name: 'order bad referral', path: P + 'order', body: { ...cust, ref: 'ZZZ', items: [{ id: 'nfc1', qty: 1 }] } },
  { name: 'order cod', path: P + 'order', body: { ...cust, draft_token: 'b'.repeat(32), lang: 'ar', items: [{ id: 'nfc1', variant: null, addons: [], qty: 2 }],
    city_id: 'FceDyHXwpSYYF9zGW', district_id: 'i8XARRIMA8ypnLPDIY5Wz' } },
  { name: 'order cod tiers + promo', path: P + 'order', body: { ...cust, lang: 'en', promo: 'WELCOME10', business_name: 'Café Test', review_link: 'https://g.page/r/test/review',
    design_notes: 'Blue please', items: [{ id: 'nfc-qr-stand', variant: 's10', qty: 3 }, { id: 'bonds-chrome', variant: 'kg1', qty: 1 }, { id: 'nfc2', qty: 1 }] } },
  { name: 'order free delivery code', path: P + 'order', body: { ...cust, name: 'Karim Second', email: 'karim.test@example.test', phone: '+20 111 222 3333', promo: 'TEST',
    items: [{ id: 'acr-qr-coaster', variant: 'c5', qty: 12 }], business_name: 'Karim Co' } },
  { name: 'order services only', path: P + 'order', body: { ...cust, address: '', items: [{ id: 'plan1', qty: 1 }] } },
  { name: 'track wrong', path: P + 'track', body: { email: 'nobody@example.test', number: 'WTS-1001' } },
  { name: 'track by email', path: P + 'track', body: { email: cust.email } },
  { name: 'pay_cod not found', path: P + 'pay_cod', body: { number: 'WTS-99999', contact: cust.email } },
  { name: 'pay not online', path: P + 'pay', body: { number: 'WTS-1001', contact: 'x@example.test' } },
  { name: 'lead missing', path: P + 'lead', body: { name: '', contact: '' } },
  { name: 'lead new', path: P + 'lead', body: { name: 'Lead Person', contact: '01009998887', cat: 'nfc', source: 'Website', notes: 'Wants 50 cards' } },
  { name: 'lead again', path: P + 'lead', body: { name: 'Lead Person', contact: 'lead.person@example.test', cat: 'stands', source: 'Chat' } },
  { name: 'lead same phone', path: P + 'lead', body: { name: 'Lead P', contact: '+201009998887', source: 'Website' } },
  // Accounts (sign in with the emailed code).
  { name: 'account signed out', path: P + 'account' },
  { name: 'code bad email', path: P + 'account_code', body: { email: 'nope' } },
  { name: 'code', path: P + 'account_code', body: { email: 'Mona.Test@example.test', lang: 'ar' } },
  { name: 'code again too soon', path: P + 'account_code', body: { email: 'mona.test@example.test', lang: 'ar' } },
  { name: 'verify wrong', path: P + 'account_verify', body: { email: 'mona.test@example.test', code: '000000' } },
  { name: 'verify', path: P + 'account_verify', body: () => ({ email: 'mona.test@example.test', code: lastCode }), before: () => codeFromMail('mona.test@example.test') },
  { name: 'account signed in', path: P + 'account' },
  { name: 'account save', path: P + 'account_save', body: { name: 'Mona W. Test', contact: 'whatsapp', lang: 'en', offers: true } },
  { name: 'order signed in', path: P + 'order', body: { ...cust, name: 'Mona W. Test', lang: 'en', items: [{ id: 'nfc3', qty: 1 }], zone_id: 'z1', area_title: 'Area', area_sub: 'Sub' } },
  { name: 'account after order', path: P + 'account' },
  { name: 'review not bought', path: P + 'review_save', body: { product: 'nfc3', rating: 5, text: 'Great' } },
  { name: 'reviews me', path: P + 'reviews&product=nfc3' },
  { name: 'qr me signed in', path: '/api/qr.php?action=me' },
  { name: 'qr create bad link', path: '/api/qr.php?action=create', body: { link: 'https://example.com', name: 'Bad' } },
  { name: 'qr create', path: '/api/qr.php?action=create', body: { link: 'https://g.page/r/CTestTest1234/review', name: 'Cafe Mona', card_lang: 'ar', target: 'page', maps: 'https://maps.google.com/?cid=1', lat: '30.1', lng: 31.2 } },
  { name: 'qr create same link', path: '/api/qr.php?action=create', body: { link: 'https://g.page/r/CTestTest1234/review', name: 'Again' } },
  { name: 'qr update', path: '/api/qr.php?action=update', before: () => { qrId = one("SELECT id FROM qr_businesses ORDER BY id DESC LIMIT 1").id; },
    body: () => ({ id: qrId, name: 'Cafe Mona 2', target: 'review', page: { lang: 'ar', color: '#2C5DA8', tagline: ' Best coffee ', links: [{ type: 'whatsapp', value: '01001234567' },
      { type: 'instagram', value: '@mona.cafe' }, { type: 'website', value: 'mona.example' }, { type: 'email', value: 'bad' }, { type: 'nope', value: 'x' }] } }) },
  { name: 'qr page', path: '/r/', before: () => {}, pathFn: () => '/r/' + one("SELECT slug FROM qr_businesses ORDER BY id DESC LIMIT 1").slug },
  { name: 'qr buy', path: '/api/qr.php?action=buy', body: { pack: 'starter', method: 'paymob_wallet' } },
  { name: 'qr buy bad pack', path: '/api/qr.php?action=buy', body: { pack: 'nope' } },
  { name: 'logout', path: P + 'account_logout', body: {} },
  { name: 'account after logout', path: P + 'account' },
  { name: 'review signed out', path: P + 'review_save', body: { product: 'nfc3', rating: 5 } },
  // Online payment (Paymob, mocked).
  { name: 'order online', path: P + 'order', body: { ...cust, name: 'Online Payer', email: 'online.test@example.test', phone: '01005550001', payment: 'paymob_card', items: [{ id: 'nfc4', qty: 1 }] } },
  { name: 'pay retry wrong contact', path: P + 'pay', body: { number: 'WTS-1072', contact: 'x@example.test' } },
  { name: 'pay retry', path: P + 'pay', body: { number: 'WTS-1072', contact: '01005550001', method: 'paymob_wallet' } },
  { name: 'webhook not post', path: '/api/paymob-webhook.php' },
  { name: 'webhook ignored', path: '/api/paymob-webhook.php?hmac=x', body: { type: 'TOKEN', obj: {} } },
  { name: 'webhook bad hmac', path: '/api/paymob-webhook.php?hmac=bad', body: () => ({ type: 'TRANSACTION', obj: txn(1072, 9001) }) },
  { name: 'webhook paid', before: () => { hook = txn(1072, 9002); }, path: '/api/paymob-webhook.php', pathFn: () => '/api/paymob-webhook.php?hmac=' + hookHmac(hook), body: () => ({ type: 'TRANSACTION', obj: hook }) },
  { name: 'webhook again', path: '/api/paymob-webhook.php', pathFn: () => '/api/paymob-webhook.php?hmac=' + hookHmac(hook), body: () => ({ type: 'TRANSACTION', obj: hook }) },
  { name: 'return paid', path: '/api/paymob-return.php', pathFn: () => '/api/paymob-return.php?' + returnQuery(1072, 9002) },
  { name: 'return bad', path: '/api/paymob-return.php?merchant_order_id=WTS-1072-abcdef&success=true&hmac=nope' },
  { name: 'pay already confirmed', path: P + 'pay_cod', body: { number: 'WTS-1072', contact: 'online.test@example.test' } },
  { name: 'order online 2', path: P + 'order', body: { ...cust, name: 'Cash Later', email: 'later.test@example.test', phone: '01005550002', payment: 'paymob_wallet', items: [{ id: 'nfc5', qty: 2 }] } },
  { name: 'switch to cash', path: P + 'pay_cod', body: { number: 'WTS-1073', contact: 'later.test@example.test' } },
  { name: 'pay link bad', path: '/api/pay.php?o=72&k=nope' },
  // The review link sent after delivery.
  { name: 'rate bad token', path: '/rate/000000000000000000000000' },
  { name: 'rate page', path: '/rate/bc15a8b7f7d82295299f31bb' },
  { name: 'rate page en', path: '/rate/bc15a8b7f7d82295299f31bb?lang=en' },
  { name: 'rate save nothing', path: P + 'review_token_save', body: { t: 'bc15a8b7f7d82295299f31bb', reviews: [] } },
  { name: 'rate save bad token', path: P + 'review_token_save', body: { t: 'nope', reviews: [{ product_id: 'x', rating: 5 }] } },
  { name: 'rate save', path: P + 'review_token_save', before: () => { const o = one('SELECT items FROM orders WHERE id = 2'); rateIds = JSON.parse(o.items).map((i) => i.id); },
    body: () => ({ t: 'bc15a8b7f7d82295299f31bb', name: 'Happy Buyer', reviews: rateIds.map((id, i) => ({ product_id: id, rating: 5 - i, text: i ? '' : 'Lovely quality' })).concat([{ product_id: 'not-in-order', rating: 5 }]) }) },
  { name: 'rate page after', path: '/rate/bc15a8b7f7d82295299f31bb?lang=en' },
  // ---- the team dashboard ----
  adm('session signed out', 'session'),
  adm('dashboard signed out', 'dashboard'),
  adm('login wrong', 'login', { email: 'golden@example.test', password: 'nope' }),
  adm('login', 'login', { email: 'golden@example.test', password: 'golden-local' }),
  adm('session', 'session', undefined, { after: (r) => { csrf = r.body?.csrf ?? ''; } }),
  adm('no csrf', 'targets_save', { month: '2026-11', targets: [] }, { nocsrf: true }),
  adm('targets save', 'targets_save', { month: '2026-11', targets: [{ user_id: 2, orders: 20, revenue: 15000 }, { user_id: 3, orders: '7', revenue: '4000.5' }] }),
  adm('targets', 'targets&month=2026-11'),
  adm('commission rate', 'commission_rate', { month: '2026-11', user_id: 2, pct: 5, salary: 3000 }),
  adm('commission bad user', 'commission_rate', { month: '2026-11', user_id: 99, pct: 5 }),
  adm('supplier save', 'supplier_save', { name: 'Print House', phone: '0100', makes: 'Stands', notes: 'Fast' }),
  adm('expense bad', 'expense_save', { amount: 0, category: 'Ads' }),
  adm('expense supplier bill', 'expense_save', { amount: 1200, category: 'Supplier / production', supplier_id: 3, paid_now: 500, on: '2026-11-20', note: 'Stands batch', order: 'WTS-1066' }),
  adm('expense ads', 'expense_save', { amount: 350.5, category: 'Ads', on: '2026-11-27' }),
  adm('supplier pay', 'supplier_pay', { supplier_id: 3, amount: 200, note: 'Cash' }),
  adm('expenses', 'expenses&month=2026-11'),
  adm('expense delete', 'expense_delete', { id: 5 }),
  adm('order create team', 'order_create', { name: 'Team Buyer', email: '', phone: '01112223334', address: '5 Team Street, Maadi', city: 'Cairo', city_id: 'FceDyHXwpSYYF9zGW', district_id: 'i8XARRIMA8ypnLPDIY5Wz',
    items: [{ id: 'nfc1', qty: 3, note: 'Gold print' }, { custom: 1, name: '30 mixed stands', price: 233.33, qty: 30, ship: 1 }], source: 'WhatsApp', payment: 'cod', status: 'Confirmed', discount: 100, shipping: '', paid_now: 500, deposit_method: 'wallet', notes: 'Call first', prep_notes: 'Fragile', business_name: 'Team Co' }),
  adm('order create bad', 'order_create', { name: 'X', phone: '', items: [{ id: 'nfc1', qty: 1 }] }),
  adm('order catalog', 'order_catalog'),
  adm('customer lookup', 'customer_lookup&q=0111222'),
  adm('order update shipped', 'order_update', { id: 74, status: 'Shipped', notes: 'Out today' }),
  adm('order update delivered', 'order_update', { id: 74, status: 'Delivered', prep_notes: 'Done', business_name: 'Team Co 2', review_link: '', links: '', design_notes: 'ok' }),
  adm('payment add', 'payment_add', { order_id: 74, amount: 100, method: 'bank', note: 'Transfer' }),
  adm('payment refund', 'payment_add', { order_id: 74, amount: -50, method: 'cash', note: 'Refund' }),
  adm('order payments', 'order_payments&id=74'),
  adm('payment delete', 'payment_delete', { id: 46 }),
  adm('order doc', 'order_doc&id=74'),
  adm('orders list', 'orders'),
  adm('orders due', 'orders&due=1'),
  adm('orders search', 'orders&q=Team'),
  adm('orders csv', 'orders&format=csv&q=Team'),
  adm('bosta info', 'bosta_info'),
  adm('bosta create', 'bosta_create', { id: 66, size: 'MEDIUM', notes: 'Call before', building: '4', floor: '2', prep_notes: 'Wrap well' }),
  adm('bosta create again', 'bosta_create', { id: 66 }),
  adm('bosta refresh', 'bosta_refresh', { id: 66 }),
  { name: 'bosta webhook bad', path: '/api/bosta-webhook.php', body: { trackingNumber: 'TRK1001', state: 41 } },
  { name: 'bosta webhook', path: '/api/bosta-webhook.php', headers: { Authorization: 'Bearer mock-bosta-secret' }, body: () => ({ trackingNumber: one('SELECT tracking_number FROM orders WHERE id = 66').tracking_number, state: 45, numberOfAttempts: 1 }) },
  adm('bosta cancel', 'bosta_cancel', { id: 66 }),
  adm('products', 'products'),
  adm('product save new', 'product_save', { name: 'Test Mug', cat: 'stands', price: 0, cost: 40, status: 'Active', sub: 'Ceramic', desc: 'A mug', features: ['Dishwasher safe', ''],
    variants: [{ id: 'small', label: 'Small', stock: 5, price: 120, tiers: [{ min: 10, price: 100 }] }, { label: 'Large', stock: 3, ratio: 1.5 }], addons: [{ group: 'Print', options: [{ id: 'std', label: 'Standard', price: 0 }, { id: 'gold', label: 'Gold', price: 30, per: 'unit' }] }] }),
  adm('product save bad', 'product_save', { name: 'No cat', cat: 'nope', price: 10 }),
  adm('product update', 'product_save', { id: 'nfc5', name: 'Display Stand NFC + QR Code — 10×15cm', cat: 'nfc', price: 310, stock: 20, status: 'Active', discountPct: 5, seoTitle: 'Custom title' }),
  adm('category save', 'category_save', { label: 'Mugs & Cups', descr: 'All mugs', sort: 7, label_ar: 'أكواب' }),
  adm('category delete used', 'category_delete', { key: 'nfc' }),
  adm('category delete', 'category_delete', { key: 'mugs-cups' }),
  adm('leads', 'leads'),
  adm('lead save new', 'lead_save', { name: 'Admin Lead', contact: '01223334445', cat: 'nfc', status: 'Contacted', follow_up: '2026-11-30', assigned_to: 2, notes: 'Called once' }),
  adm('lead save dupe', 'lead_save', { name: 'Again', contact: '+20 122 333 4445' }),
  adm('lead update contact', 'lead_save', { id: 322, status: 'Quoted', notes: 'Updated', name: 'Lead Person Renamed', contact: '01009998888 · lead.new@example.test', cat: 'stands' }),
  adm('lead move', 'lead_move', { id: 322, status: 'Won' }),
  adm('lead move clear', 'lead_move', { id: 322, follow_up: '' }),
  adm('quote save', 'quote_save', { name: 'Quote Customer', phone: '01001112223', email: 'quote@example.test', items: [{ id: 'nfc-qr-stand', variant: 's12', qty: 4, note: 'Logo' }, { custom: 1, name: 'Design work', price: 500, qty: 1, ship: 0 }],
    discount: 50, valid_until: '2026-12-15', terms: 'Half upfront', lead_id: 0 }),
  adm('quote update', 'quote_save', { id: 12, name: 'Quote Customer', phone: '01001112223', email: 'quote@example.test', items: [{ id: 'nfc-qr-stand', variant: 's12', qty: 5 }], shipping: 0, valid_until: '2026-12-20' }),
  adm('quote status', 'quote_status', { id: 12, status: 'Sent' }),
  adm('quote text', 'quote_text', { id: 12, terms: 'Full upfront', notes: 'Blue' }),
  adm('quotes', 'quotes'),
  adm('order from quote', 'order_create', { name: 'Quote Customer', email: 'quote@example.test', phone: '01001112223', address: '9 Quote Road, Giza', items: [{ id: 'nfc-qr-stand', variant: 's12', qty: 5 }], quote_id: 12, source: 'Phone', business_name: 'QC' }),
  adm('quote delete accepted', 'quote_delete', { id: 12 }),
  adm('quote delete', 'quote_delete', { id: 11 }),
  adm('promo save', 'promo_save', { code: 'Winter25', kind: 'percent', value: 25, min_order: 500, max_uses: 10, starts_at: '2026-11-01', expires_at: '2026-12-31', active: 1, note: 'Winter' }),
  adm('promo dupe', 'promo_save', { code: 'winter25', kind: 'fixed', value: 50, active: 1 }),
  adm('promo delete used', 'promo_delete', { id: 1 }),
  adm('promos', 'promos'),
  adm('brand save new', 'brand_save', { name: 'Nile Crafts', nameAr: 'حرف النيل', commission: 15, margin: 20, active: 1, link: 'nilecrafts.example', orderEmails: 'orders@nilecrafts.example, x@nilecrafts.example', orderWhatsapp: '+20 100 000 0000' }),
  adm('brand save bad b2b', 'brand_save', { name: 'Bad', commissionB2b: 5 }),
  adm('brand update margin', 'brand_save', { id: 1, name: 'Bonds Coffee Roasters', commission: 10, margin: 30, active: 1 }),
  adm('brands', 'brands&month=2026-11'),
  adm('brand statement', 'brand_statement&id=1&month=2026-11'),
  adm('brand payout', 'brand_payout', { brand_id: 1, amount: 750.25, on: '2026-11-25', note: 'Nov part' }),
  adm('brand delete with products', 'brand_delete', { id: 1 }),
  adm('seller requests', 'seller_requests'),
  adm('seller status', 'seller_status', { id: 1, status: 'Contacted', note: 'Called' }),
  adm('seller approve', 'seller_approve', { id: 1, commission: 12, cat: 'gift', brand: 'Ostora sneakers' }),
  adm('reviews list', 'reviews_list'),
  adm('review hide', 'review_set', { id: 1, hidden: 1 }),
  adm('search', 'search&q=Team'),
  adm('customers', 'customers', undefined, { after: (r) => { r.body?.customers?.sort((x, y) => String(x.key).localeCompare(String(y.key))); } }),
  adm('customer', 'customer&key=112223334'),
  // ---- messaging (Phase 5): WhatsApp, Messenger / Instagram, the bot, AI answers, Telegram, order updates ----
  adm('wa settings', 'wa_settings'),
  adm('wa settings save', 'wa_settings_save', { video_days: 60, tg_remind_managers: 1, tg_daily: 1, agents: [{ id: 5, agent: 1, away: 0 }] }),
  adm('bot settings', 'bot_settings', undefined, { after: (r) => { botDefaults = r.body?.defaults; } }),
  adm('bot save bad', 'bot_save', { on: 1, welcome: { ar: '', en: 'x' } }),
  adm('bot save', 'bot_save', () => ({ ...botDefaults, on: 1, typing: 0, wa_buttons: 1, channels: { wa: 1, ig: 1, fb: 1 }, ads: { '120248916167440656': 'nfc-qr-stand', bad: 'nope' }, ad_offers: { '120248916167440656': { ar: 'شحن مجاني', en: 'Free delivery' } } })),
  adm('ai save', 'ai_save', { on: 1, limit: 7 }),
  adm('ou save', 'ou_save', { on: 1, events: { shipped: 1, out: 1, attempt: 1, delivered: 1 }, templates: 0 }),
  adm('au save', 'au_save', { followup: { on: 1, hours: 2, team: 1, text: { ar: '', en: '' } }, hours: { on: 1, days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '00:01', text: { ar: '', en: '' } }, reorder: { on: 1, cats: { coffee: 30, nope: 5 }, wa: 1 }, cart: { on: 1, wa: 1 } }),
  adm('au save bad', 'au_save', { hours: { on: 1, days: [], from: '10:00', to: '22:00' } }),
  adm('tg status', 'tg_status'),
  adm('tg link', 'tg_link', {}, { after: (r) => { tgCode = String(r.body?.url ?? '').split('start=')[1] ?? ''; } }),
  { name: 'tg webhook bad secret', path: '/api/telegram-webhook.php', body: { message: { chat: { id: 999001, type: 'private' }, text: '/start x' } }, headers: { 'X-Telegram-Bot-Api-Secret-Token': 'nope' } },
  { name: 'tg webhook start', path: '/api/telegram-webhook.php', body: () => ({ update_id: 1, message: { chat: { id: 999001, type: 'private' }, from: { first_name: 'Golden', last_name: 'Phone' }, text: '/start ' + tgCode } }), headersFn: () => ({ 'X-Telegram-Bot-Api-Secret-Token': tgSecret }) },
  { name: 'tg webhook hello', path: '/api/telegram-webhook.php', body: { update_id: 2, message: { chat: { id: 999001, type: 'private' }, from: { first_name: 'Golden' }, text: 'hi' } }, headersFn: () => ({ 'X-Telegram-Bot-Api-Secret-Token': tgSecret }) },
  adm('tg test', 'tg_test', {}),
  { name: 'wa verify', path: '/api/whatsapp-webhook.php?hub_mode=subscribe&hub_verify_token=mock-verify&hub_challenge=12345' },
  { name: 'wa verify wrong', path: '/api/whatsapp-webhook.php?hub_mode=subscribe&hub_verify_token=nope&hub_challenge=12345' },
  { name: 'wa webhook unsigned', path: '/api/whatsapp-webhook.php', body: { object: 'whatsapp_business_account', entry: [] }, headers: { 'X-Hub-Signature-256': 'sha256=00' } },
  waIn('wa price question (from ad)', 'wamid.IN1', { type: 'text', text: { body: 'بكام الكارت؟' }, referral: { source_id: '120248916167440656', headline: 'NFC Card ad', source_url: 'https://fb.me/ad1', body: 'Get more reviews' } }),
  waIn('wa order number', 'wamid.IN2', { type: 'text', text: { body: 'WTS-1001' } }),
  waIn('wa ai question', 'wamid.IN3', { type: 'text', text: { body: 'هل الستاند بيستحمل الشمس والمطر برا المحل ولا لا' } }),
  waIn('wa duplicate', 'wamid.IN3', { type: 'text', text: { body: 'هل الستاند بيستحمل الشمس والمطر برا المحل ولا لا' } }),
  waIn('wa human', 'wamid.IN4', { type: 'text', text: { body: 'عايز حد يكلمني لو سمحت' } }),
  waIn('wa other number', 'wamid.IN5', { type: 'text', text: { body: 'hi' } }, '9999'),
  { name: 'wa status delivered', path: '/api/whatsapp-webhook.php', sign: 'mock-wa-secret', body: () => ({ object: 'whatsapp_business_account', entry: [{ id: '2222', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '1111' },
    statuses: [{ id: lastOutWamid(), status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '201001234567' }] } }] }] }) },
  waIn('wa second customer', 'wamid.IN6', { type: 'text', text: { body: 'السلام عليكم' } }, '1111', '201229998877', 'Omar Second'),
  waIn('wa second customer menu tap', 'wamid.IN7', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'bot:delivery', title: '🚚 التوصيل والدفع' } } }, '1111', '201229998877', 'Omar Second'),
  waIn('wa second customer photo', 'wamid.IN8', { type: 'image', image: { id: 'media1', mime_type: 'image/jpeg', caption: 'زي ده' } }, '1111', '201229998877', 'Omar Second'),
  waIn('wa ai first question', 'wamid.IN9', { type: 'text', text: { body: 'الستاند بيستحمل الشمس والمطر برا المحل؟' } }, '1111', '201551112233', 'Nour Ai'),
  waIn('wa ai follow-up', 'wamid.IN10', { type: 'text', text: { body: 'طيب وهل ينفع أحط عليه لوجو المحل بتاعي بألوان مختلفة' } }, '1111', '201551112233', 'Nour Ai'),
  fbIn('fb hello', 'object', 'page', '3333', 'PSID1', { mid: 'mid.IN1', text: 'السلام عليكم' }),
  fbIn('fb quick reply', 'object', 'page', '3333', 'PSID1', { mid: 'mid.IN2', text: '💰 الأسعار', quick_reply: { payload: 'bot:prices' } }),
  fbIn('fb second page', 'object', 'page', '5555', 'PSID2', { mid: 'mid.IN3', text: 'Hello, how much is delivery?' }),
  fbIn('ig message', 'object', 'instagram', '4444', 'IGSID1', { mid: 'mid.IN4', text: 'how much is the stand?' }),
  fbIn('fb unknown page', 'object', 'page', '8888', 'PSID3', { mid: 'mid.IN5', text: 'hi' }),
  { name: 'fb echo from business suite', path: '/api/whatsapp-webhook.php', sign: 'mock-wa-secret', body: () => ({ object: 'page', entry: [{ id: '3333', time: Date.now(), messaging: [{ sender: { id: '3333' }, recipient: { id: 'PSID1' }, timestamp: Date.now(), message: { mid: 'mid.ECHO1', is_echo: true, text: 'Typed in Business Suite' } }] }] }) },
  { name: 'fb read', path: '/api/whatsapp-webhook.php', sign: 'mock-wa-secret', body: () => ({ object: 'page', entry: [{ id: '3333', time: Date.now(), messaging: [{ sender: { id: 'PSID1' }, recipient: { id: '3333' }, timestamp: Date.now(), read: { watermark: Date.now() + 5000 } }] }] }) },
  adm('wa unread', 'wa_unread&vis=1'),
  adm('wa chats mine', 'wa_chats&view=mine'),
  adm('wa chats all', 'wa_chats&view=all'),
  adm('wa chats bot', 'wa_chats&view=bot'),
  adm('wa chats waiting', 'wa_chats&view=waiting'),
  adm('wa chats search', 'wa_chats&view=all&q=1001234'),
  adm('wa chats page', 'wa_chats&view=all&pg=5555'),
  adm('wa chat', 'wa_chat', undefined, { pathFn: () => AD + 'wa_chat&read=1&id=' + chatId('201001234567') }),
  adm('wa send', 'wa_send', () => ({ chat_id: chatId('201001234567'), text: 'أهلًا يا منى، حاضر هنساعدك 🙏', reply_to: msgId('wamid.IN4') })),
  adm('wa send twice', 'wa_send', () => ({ chat_id: chatId('201001234567'), text: 'أهلًا يا منى، حاضر هنساعدك 🙏' })),
  adm('wa react', 'wa_react', () => ({ chat_id: chatId('201001234567'), message_id: msgId('wamid.IN4'), emoji: '👍' })),
  adm('wa send fb', 'wa_send', () => ({ chat_id: chatId('fb:PSID1'), text: 'Hi Sara! Prices are on the site.' })),
  adm('wa send product', 'wa_send_product', () => ({ chat_id: chatId('201001234567'), product_id: 'nfc1', lang: 'ar' })),
  adm('wa pay link', 'wa_pay_link', () => ({ chat_id: chatId('201001234567'), order_id: one("SELECT id FROM orders WHERE phone = '01001234567' ORDER BY id DESC LIMIT 1")?.id ?? 0 })),
  adm('wa suggest', 'wa_suggest', undefined, { pathFn: () => AD + 'wa_suggest&id=' + chatId('201229998877') }),
  adm('wa products', 'wa_products&lang=en'),
  adm('wa templates', 'wa_templates', undefined, { pathFn: () => AD + 'wa_templates&lang=ar&chat_id=' + chatId('201001234567') }),
  adm('wa templates status', 'wa_templates_status'),
  adm('wa window', 'wa_window&phone=01001234567'),
  adm('wa assign', 'wa_assign', () => ({ chat_id: chatId('201229998877'), user_id: 5 })),
  adm('wa lead', 'wa_lead', () => ({ chat_id: chatId('201229998877'), status: 'Contacted', note: 'Asked about delivery', name: 'Omar S.' })),
  adm('wa close', 'wa_close', () => ({ chat_id: chatId('201229998877') })),
  adm('wa reopen', 'wa_close', () => ({ chat_id: chatId('201229998877'), open: 1 })),
  adm('wa away', 'wa_away', { away: 1 }),
  adm('wa back', 'wa_away', { away: 0 }),
  adm('wa quick save', 'wa_quick_save', { title: 'Delivery fee', body: 'التوصيل 75 ج.م لكل مصر' }),
  adm('wa quick delete', 'wa_quick_delete', () => ({ id: one('SELECT MAX(id) AS id FROM wa_quick').id })),
  adm('order shipped to chat', 'order_update', () => ({ id: one("SELECT id FROM orders WHERE phone = '01001234567' AND status NOT IN ('Shipped', 'Delivered', 'Cancelled', 'Returned', 'Awaiting payment') ORDER BY id LIMIT 1")?.id ?? 0, status: 'Shipped' })),
  adm('bot try', 'bot_try', { text: 'بكام الستاند؟', fresh: 1, channel: 'wa' }),
  adm('bot try tap', 'bot_try', { tap: 'bot:k:stand', fresh: 0, lang: 'ar' }),
  adm('bot try ai', 'bot_try', { text: 'عندي كافيه صغير ومش عارف أختار إيه بين الحاجات دي', fresh: 0, ai: 1 }),
  adm('ai test', 'ai_test', { q: 'Do you deliver to Alexandria? call me 01012345678' }),
  adm('ou settings', 'ou_settings'),
  adm('au settings', 'au_settings', undefined, { after: (r) => { if (r.body?.cairo) r.body.cairo = '<now>'; if (r.body && 'closedNow' in r.body) r.body.closedNow = '<now>'; } }),
  adm('insights', 'insights&days=30'),
  adm('insights weekly', 'insights_weekly', { on: 1, test: 1 }),
  adm('insights xlsx', 'insights_xlsx&days=7'),
  adm('tg daily test', 'tg_daily_test', {}, { after: () => {} }),
  adm('sm subscribe', 'sm_subscribe', { page: '5555' }),
  adm('wa settings test', 'wa_settings&test=1'),
  adm('wa chat delete', 'wa_chat_delete', () => ({ id: chatId('fb:PSID2') })),
  adm('tg unlink', 'tg_unlink', {}),
  // ---- files (Phase 6): photos, order files, logos, backups ----
  adm('image upload no product', 'image_upload', undefined, { form: { fields: { product_id: 'nope' }, files: { file: ['images/logo-mark.png', 'image/png'] } } }),
  adm('image upload', 'image_upload', undefined, { form: { fields: { product_id: 'nfc1' }, files: { file: ['images/logo-mark.png', 'image/png'] } } }),
  adm('image upload big', 'image_upload', undefined, { form: { fields: { product_id: 'nfc1' }, files: { file: ['images/nfc-display-stand.png', 'image/png'] } } }),
  adm('image upload not a photo', 'image_upload', undefined, { form: { fields: { product_id: 'nfc1' }, files: { file: ['tools/golden/test-file.pdf', 'application/pdf'] } } }),
  adm('image delete', 'image_delete', () => ({ id: one("SELECT MAX(id) AS id FROM product_images WHERE product_id = 'nfc1'").id })),
  adm('order file upload', 'order_file_upload', undefined, { form: () => ({ fields: { order_id: one('SELECT MIN(id) AS id FROM orders').id, kind: 'Design proof' }, files: { file: ['tools/golden/test-file.pdf', 'application/pdf', 'proof.pdf'] } }) }),
  adm('order file upload logo', 'order_file_upload', undefined, { form: () => ({ fields: { order_id: one('SELECT MIN(id) AS id FROM orders').id, kind: 'Logo' }, files: { file: ['images/logo-mark.png', 'image/png', 'my logo.png'] } }) }),
  adm('order file delete', 'order_file_delete', () => { const o = one('SELECT id, files FROM orders WHERE id = (SELECT MIN(id) FROM orders)'); return { order_id: o.id, path: JSON.parse(o.files).at(-2).path }; }),
  adm('brand logo', 'brand_logo', undefined, { form: { fields: { brand_id: 1 }, files: { file: ['images/logo-mark.png', 'image/png'] } } }),
  { name: 'public upload logo', path: P + 'upload_logo', form: { files: { file: ['images/logo-mark.png', 'image/png', 'logo.png'] } } },
  { name: 'public upload not allowed', path: P + 'upload_logo', form: { files: { file: ['tools/golden/test-file.pdf', 'text/plain', 'x.txt'] } } },
  { name: 'seller apply no products', path: P + 'seller_apply', form: { fields: { name: 'Seller Test', phone: '01055556666', brand: 'Test Brand' } } },
  { name: 'seller apply', path: P + 'seller_apply', form: { fields: { name: 'Seller Test', phone: '01055556666', email: 'seller@example.test', brand: 'Test Brand', city: 'Giza', link: 'testbrand.example', category: 'Home & decor', stock_mode: 'Made to order',
    product_name_0: 'Candle', product_price_0: '250', product_desc_0: 'Soy wax', product_name_2: 'Tray', product_price_2: '400.5', notes: 'We ship from Giza' }, files: { photo_0: ['images/logo-mark.png', 'image/png'] } } },
  adm('wa send product photo', 'wa_send_product', () => ({ chat_id: chatId('201001234567'), product_id: 'nfc-qr-stand', lang: 'en' })),
  adm('backup now', 'backup_now', {}, { after: (r) => { if (r.body?.file) r.body = { ok: r.body.ok, backups: r.body.backups?.length > 0 }; } }),
  adm('backups', 'backups', undefined, { after: (r) => { if (r.body?.backups) r.body = { count: r.body.backups.length > 0, keep: r.body.keep }; } }),
  adm('backup download', 'backup_download', undefined, { pathFn: () => AD + 'backup_download&file=' + 'shop-' + new Date().toISOString().slice(0, 10) + (base.endsWith(':8099') ? '.sqlite' : '.sql.gz'), after: (r) => { r.body = '<backup file>'; r.type = '<type>'; } }),
  adm('team save new', 'team_save', { name: 'New Seller', email: 'seller.test@example.test', password: 'longpassword', role: 'sales', ref_code: 'ns-1', active: 1, notify: 0 }),
  adm('team save self demote', 'team_save', { id: 5, name: 'Golden Recorder', email: 'golden@example.test', role: 'sales', active: 1 }),
  adm('team security', 'team_security', { ask_location: 1 }),
  adm('login location', 'login_location', { lat: 30.0444, lng: 31.2357, acc: 12.6 }),
  adm('team', 'team'),
  adm('team hours', 'team_hours&days=14'),
  adm('device hints', 'device_hints', { model: 'SM-A546E', platform: 'Android', platformVersion: '14.0.0', screen: '412x915' }),
  adm('password wrong', 'password', { current: 'x', new: 'newpassword1' }),
  adm('password', 'password', { current: 'golden-local', new: 'golden-local-2' }),
  adm('ops errors', 'ops_errors'),
  adm('meta status', 'meta_status'),
  adm('reports', 'reports'),
  adm('report month', 'report_month&month=2026-11'),
  adm('dashboard', 'dashboard&period=month'),
  adm('commissions', 'commissions&month=2026-11'),
  adm('order delete', 'order_delete', { ids: [73] }),
  adm('activity', 'activity'),
  adm('logout', 'logout', {}),
  adm('dashboard after logout', 'dashboard'),
  { name: 'unknown action', path: P + 'nothing', body: {} },
  { name: 'get on post action', path: P + 'order' },
];

const out = [];
for (const s of steps) {
  if (s.before) await s.before();
  const r = await call(s);
  if (s.after) s.after(r);
  // The Worker answers a webhook first and replies to the customer after it (the bot, Claude): give that a moment, like a
  // customer typing, before the next message (PHP's test server only takes the next request once that's done anyway).
  if (/webhook/.test(s.path ?? '')) await sleep(600);
  out.push(r);
}
await sleep(1500); // the Worker sends emails and outside calls after answering

// ---- what was saved ----------------------------------------------------------------------------------------
const q = (sql) => { const t = execFileSync('sqlite3', ['-json', db, sql], { encoding: 'utf8' }).trim(); return t ? JSON.parse(t) : []; };
const tables = {
  orders: 'SELECT * FROM orders ORDER BY id', payments: 'SELECT * FROM payments ORDER BY id', leads: 'SELECT * FROM leads ORDER BY id',
  activity: 'SELECT user_id, user_name, action, detail FROM activity ORDER BY id DESC LIMIT 40',
  attempts: 'SELECT substr(ip, 1, instr(ip, \':\') - 1) AS bucket, count(*) AS n FROM login_attempts GROUP BY bucket ORDER BY bucket',
  drafts: 'SELECT * FROM checkout_drafts ORDER BY id', customers: 'SELECT * FROM customers ORDER BY id',
  sessions: 'SELECT customer_id, count(*) AS n FROM customer_sessions GROUP BY customer_id ORDER BY customer_id',
  codes: 'SELECT email, tries, sends FROM customer_codes ORDER BY email',
  stock: 'SELECT id, stock, variants FROM products ORDER BY id',
  products: 'SELECT id, sku, name, cat, price, cost, stock, discount_pct, status, sub, descr, features, variants, tiers, addons, personalized, brand_id, brand_price, margin_pct, seo_title, sort FROM products ORDER BY id',
  categories: 'SELECT * FROM categories ORDER BY key', brands: 'SELECT * FROM brands ORDER BY id', brand_payouts: 'SELECT brand_id, amount, paid_on, note, created_by FROM brand_payouts ORDER BY id',
  targets: 'SELECT * FROM targets ORDER BY user_id, month', expenses: 'SELECT * FROM expenses ORDER BY id', suppliers: 'SELECT * FROM suppliers ORDER BY id',
  supplier_payments: 'SELECT * FROM supplier_payments ORDER BY id', quotes: 'SELECT * FROM quotes ORDER BY id', promos: 'SELECT * FROM promos ORDER BY id',
  sellers: 'SELECT * FROM seller_requests ORDER BY id', product_images: 'SELECT * FROM product_images ORDER BY id',
  users: 'SELECT id, name, email, phone, role, ref_code, active, notify, length(password_hash) AS pw FROM users ORDER BY id',
  user_devices: 'SELECT user_id, ua, model, platform, platform_version, screen, label, logins, revoked FROM user_devices ORDER BY id',
  user_logins: 'SELECT user_id, ip, city, isp, new_device, lat, lng, acc, loc_status FROM user_logins ORDER BY id',
  user_days: 'SELECT user_id, day FROM user_days ORDER BY user_id, day', kv: "SELECT key, value FROM kv WHERE key LIKE 'team.%' ORDER BY key",
  month_reports: 'SELECT month FROM month_reports ORDER BY month', ops_errors: 'SELECT area, message, count FROM ops_errors ORDER BY id',
  reviews: 'SELECT * FROM product_reviews ORDER BY id', qr: 'SELECT id, customer_id, name, review_link, cid, place_id, maps, lat, lng, target, card_lang, page, views FROM qr_businesses ORDER BY id',
  qr_ledger: 'SELECT customer_id, delta, reason, business_id, order_id FROM qr_ledger ORDER BY id',
  wa_chats: 'SELECT * FROM wa_chats WHERE id > (SELECT COALESCE(MAX(id), 0) - 12 FROM wa_chats) ORDER BY id',
  wa_messages: 'SELECT id, chat_id, wamid, dir, kind, body, media_path, media_mime, media_name, media_size, status, error, user_id, meta FROM wa_messages WHERE id > (SELECT COALESCE(MAX(id), 0) - 60 FROM wa_messages) ORDER BY id',
  bot_events: 'SELECT chat_id, kind, item, how, said FROM bot_events WHERE id > (SELECT COALESCE(MAX(id), 0) - 40 FROM bot_events) ORDER BY id',
  order_updates: 'SELECT order_id, event, how, detail, chat_id FROM order_updates ORDER BY id', auto_sent: 'SELECT kind, ref, how, chat_id FROM auto_sent ORDER BY id',
  ai_log: 'SELECT chat_id, input_tokens, output_tokens, cache_read, cache_write, cost, handover, error FROM ai_log ORDER BY id', wa_quick: 'SELECT * FROM wa_quick ORDER BY id',
  users_chat: 'SELECT id, wa_agent, wa_away, tg_chat_id, tg_name FROM users ORDER BY id',
  kv_wa: "SELECT key, value FROM kv WHERE key LIKE 'wa.%' AND key NOT LIKE 'wa.tg_code.%' AND key NOT LIKE 'wa.pm.%' ORDER BY key",
  // WhatsApp's ids of product photos, kept under each photo's version tag (which differs by design): how many.
  kv_wa_photos: "SELECT count(*) AS n FROM kv WHERE key LIKE 'wa.pm.%'",
};
const saved = Object.fromEntries(Object.entries(tables).map(([k, sql]) => [k, q(sql)]));
const sent = (await mockLog()).sort((a, b) => JSON.stringify([a.kind, a.to ?? a.path, a.subject ?? '']).localeCompare(JSON.stringify([b.kind, b.to ?? b.path, b.subject ?? ''])));
writeFileSync(outFile, JSON.stringify({ answers: out, saved, sent }, null, 1));
console.log('steps', out.length, '· outside calls/emails', sent.length, '→', outFile);
