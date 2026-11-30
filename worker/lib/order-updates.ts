// Orders on WhatsApp without the team (Settings → Order updates; the chat bot's "My order"): port of api/order-updates.php.
// Updates: when an order ships, goes out for delivery, a delivery attempt fails or it's delivered, the customer gets a
// WhatsApp message: free while their chat is open, otherwise (if switched on) the approved template. Each update goes
// once per order (a failed attempt once a day) and is kept in order_updates.
// Status: ouLookup() finds a customer's orders and ouStatusText() says where each one is. Only the status: never the
// address, items or name.
import { numberFormat, round, rawurlencode, phpTrim, mbLen } from './php';
import type { Row } from './catalog';
import { afterReply, opsError, orderNumber, orderPaid, findLead, phoneKey, type Shop } from './shop';
import { parseUtc } from './time';
import { waCfg, waReady, waSetting, waSetSetting, waIdFromPhone, waLocalPhone, chatByWaId, waWindowOpen, waSendText, waSendTemplateFilled, WA_TEMPLATES } from './wa';
import { smChannel } from './social';
import { botMark } from './bot';
import { payLinkUrl } from './paymob';
import { payLinkProblem } from './wa';
import { reviewOrderProducts } from '../api/review';

export const OU_EVENTS = ['shipped', 'out', 'attempt', 'delivered'];
const OU_TEMPLATES: Record<string, string> = { shipped: 'wts_order_shipped', out: 'wts_out_for_delivery', attempt: 'wts_delivery_failed', delivered: 'wts_order_delivered' };
export const OU_VIA = '📦 Order update';
const OU_TRACK = 'https://bosta.co/tracking-shipments?shipment-number=';
const OU_PROBLEM_STATES = [47, 100, 101, 102, 103, 105]; // Bosta: exception, lost, damaged, investigation, awaiting action, on hold

export async function ouCfg(s: Shop): Promise<Row> {
  const events: Row = Object.fromEntries(OU_EVENTS.map((e) => [e, true]));
  const v = await waSetting<Row>(s, 'order_updates', null);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { on: false, events, templates: false };
  for (const [k, x] of Object.entries(v.events && typeof v.events === 'object' ? v.events : {})) events[k] = !!x && x !== '0';
  return { on: !!v.on, events, templates: !!v.templates };
}

// After the order is saved (and the page or Bosta has its answer): never holds anything up.
export async function orderUpdateQueue(s: Shop, orderId: number, event: string): Promise<void> {
  if (!OU_EVENTS.includes(event) || !(await ouCfg(s)).on) return;
  afterReply(s, async () => {
    try { await orderUpdateSend(s, orderId, event); }
    catch (e) { await opsError(s, 'WhatsApp', 'The “' + event + '” update for ' + orderNumber(orderId) + ' could not be sent', e); }
  });
}

// Sends one update if it's due; returns what happened (kept in order_updates, except "already sent").
export async function orderUpdateSend(s: Shop, orderId: number, event: string): Promise<string> {
  const cfg = await ouCfg(s);
  if (!cfg.on || !cfg.events[event] || !waReady(s)) return 'off';
  const o = await s.db.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first<Row>();
  if (!o) return 'no order';
  // Still true by the time it goes out (a status can be corrected straight after).
  const due = ({ shipped: o.status === 'Shipped', out: o.status === 'Shipped', attempt: o.status === 'Shipped', delivered: o.status === 'Delivered' } as Row)[event];
  if (!due) return 'not due';
  // Bosta went straight to "out for delivery": that message already said it's on its way.
  if (event === 'shipped' && Math.trunc(Number(o.bosta_state)) === 41) return ouLog(s, o, event, 'skipped', 'Out for delivery already', null);
  const seen = await s.db.prepare('SELECT 1 AS x FROM order_updates WHERE order_id = ? AND event = ?' + (event === 'attempt' ? " AND created_at > datetime('now', '-20 hours')" : '') + " AND how IN ('text', 'template') LIMIT 1")
    .bind(orderId, event).first();
  if (seen) return 'already sent';
  const waId = waIdFromPhone(String(o.phone ?? ''));
  if (!waId) return ouLog(s, o, event, 'skipped', 'No WhatsApp number on the order', null);
  const ar = (o.lang ?? '') !== 'en';
  let chat = await chatByWaId(s, waId);
  if (chat && waWindowOpen(chat)) {
    // Delivered while the chat is open: the review request already says it.
    if (event === 'delivered' && reviewOrderProducts(o).length) return ouLog(s, o, event, 'skipped', 'The review request covers it', chat);
    const id = await waSendText(s, chat, await ouText(s, event, o, ar), null, true, true);
    await botMark(s, id, OU_VIA);
    await ouAfter(s, chat, event);
    return ouLog(s, o, event, 'text', '', chat);
  }
  if (!cfg.templates) return ouLog(s, o, event, 'skipped', 'Chat closed (templates are off)', chat);
  const name = OU_TEMPLATES[event];
  const lang = ar ? 'ar' : 'en';
  const seenT = ((await waSetting(s, 'templates_seen', [])) ?? []) as Row;
  const status = String(seenT[name + '|' + lang]?.status ?? 'NOT_SUBMITTED');
  if (status !== 'APPROVED') return ouLog(s, o, event, 'skipped', 'Template not approved by Meta yet', chat);
  const btn = WA_TEMPLATES[name].button ? String(o.tracking_number ?? '') : null;
  if (btn === '') return ouLog(s, o, event, 'skipped', 'No tracking number for the template’s button', chat);
  chat = chat ?? await ouChat(s, waId, o);
  const vals = WA_TEMPLATES[name].vars.map((v) => (v === 'name' ? ouFirst(o, ar) : orderNumber(Number(o.id))));
  const id = await waSendTemplateFilled(s, chat, name, lang, vals, btn, null);
  await botMark(s, id, OU_VIA);
  await ouAfter(s, chat, event);
  return ouLog(s, o, event, 'template', '', chat);
}

// After a failed delivery attempt the customer's answer (a time, an address) is for the team, not the bot.
async function ouAfter(s: Shop, chat: Row, event: string): Promise<void> {
  if (event === 'attempt') await s.db.prepare("UPDATE wa_chats SET bot = 'human', bot_at = datetime('now') WHERE id = ?").bind(Number(chat.id)).run();
}

async function ouLog(s: Shop, o: Row, event: string, how: string, detail: string, chat: Row | null): Promise<string> {
  await s.db.prepare("INSERT INTO order_updates (order_id, event, how, detail, chat_id, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))")
    .bind(Number(o.id), event, how, detail, chat ? Number(chat.id) : null).run();
  return how;
}

// A customer who never wrote to us: a chat to keep the update in (closed; it opens when they reply).
async function ouChat(s: Shop, waId: string, o: Row): Promise<Row> {
  const lead = await findLead(s, phoneKey(waLocalPhone(waId)), null);
  await s.db.prepare("INSERT INTO wa_chats (wa_id, name, lead_id, status, created_at) VALUES (?, ?, ?, 'closed', datetime('now'))").bind(waId, String(o.customer ?? ''), lead ? Number(lead.id) : null).run();
  return (await chatByWaId(s, waId))!;
}

export function ouFirst(o: Row, ar: boolean): string {
  const first = phpTrim(String(o.customer ?? '')).split(/\s+/u)[0] ?? '';
  return mbLen(first) > 1 && !/\d/.test(first) ? first : ar ? 'حضرتك' : 'there';
}

async function ouDue(s: Shop, o: Row): Promise<number> {
  return ['Cancelled', 'Returned'].includes(o.status) ? 0 : Math.max(0, round(Number(o.total) - await orderPaid(s, Number(o.id)), 2));
}

function ouMoney(n: number, ar: boolean): string {
  const t = numberFormat(n, n === Math.floor(n) ? 0 : 2);
  return ar ? t + ' ج.م' : 'EGP ' + t;
}

// The message for one update (while the chat is open; the templates say the same in fewer words).
async function ouText(s: Shop, event: string, o: Row, ar: boolean): Promise<string> {
  const num = orderNumber(Number(o.id));
  const hi = (ar ? 'أهلًا ' : 'Hi ') + ouFirst(o, ar) + ' 👋\n';
  const track = o.tracking_number ? '\n' + (ar ? 'تتابع الشحنة من هنا: ' : 'Follow the shipment here: ') + OU_TRACK + rawurlencode(String(o.tracking_number)) : '';
  const due = await ouDue(s, o);
  const cod = due > 0 ? '\n💵 ' + (ar ? 'المطلوب عند الاستلام: ' : 'To pay on delivery: ') + ouMoney(due, ar) : '';
  switch (event) {
    case 'shipped':
      return hi + (ar ? 'طلبك ' + num + ' اتشحن' + (o.tracking_number ? ' مع بوسطة' : '') + ' 🚚 وهيوصلك خلال 2–5 أيام عمل.' : 'Your order ' + num + ' has shipped' + (o.tracking_number ? ' with Bosta' : '') + ' 🚚 and will reach you in 2–5 working days.') + track + cod;
    case 'out':
      return hi + (ar ? 'طلبك ' + num + ' خرج مع المندوب للتوصيل النهارده 🛵\nخلي موبايلك جنبك عشان المندوب يقدر يكلمك.'
        : 'Your order ' + num + ' is out for delivery today 🛵\nPlease keep your phone close so the courier can reach you.') + cod;
    case 'attempt':
      return hi + (ar ? 'المندوب حاول يوصل طلبك ' + num + ' ومقدرش 😕\nرد علينا هنا بالوقت أو العنوان المناسب لك، وفريقنا هيرتب التوصيل تاني.'
        : 'The courier tried to deliver your order ' + num + ' but couldn’t 😕\nReply here with a time or address that suits you, and our team will arrange delivery again.');
    case 'delivered':
      return hi + (ar ? 'طلبك ' + num + ' اتسلم ✅ نتمنى يعجبك!' : 'Your order ' + num + ' has been delivered ✅ We hope you love it!');
  }
  return '';
}

// ---------- "Where's my order?" ----------

const AR_DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };

// Order numbers ("WTS-1234", "wts 1234") or a phone number in a message.
export function ouRefs(text: string): { ids: number[]; phone: string | null } {
  text = text.replace(/[٠-٩]/g, (c) => AR_DIGITS[c]);
  const ids: number[] = [];
  for (const m of text.matchAll(/\bwts\s*-?\s*(\d{4,6})\b/gi)) if (Number(m[1]) > 1000) ids.push(Number(m[1]) - 1000);
  const p = /(?:\+?20|0)?1[0125]\d{8}/.exec(text.replace(/[\s-]/g, ''));
  const phone = p ? phoneKey(p[0]) : null;
  // Just the number, e.g. "1234", once the bot has asked for it.
  let m: RegExpExecArray | null;
  if (!ids.length && !phone && (m = /^\s*#?(\d{4,5})\s*$/.exec(text)) && Number(m[1]) > 1000) ids.push(Number(m[1]) - 1000);
  return { ids, phone };
}

// The customer's orders: by number, by phone, or (WhatsApp) by the chat's own number. Newest first, recent ones.
export async function ouLookup(s: Shop, chat: Row, refs: { ids: number[]; phone: string | null }): Promise<Row[]> {
  if (refs.ids.length) {
    const ids = refs.ids.slice(0, 3).map((n) => Math.trunc(n));
    return (await s.db.prepare('SELECT * FROM orders WHERE id IN (' + ids.join(',') + ') ORDER BY id DESC').all<Row>()).results;
  }
  const key = refs.phone || (smChannel(chat) === 'wa' ? phoneKey(waLocalPhone(String(chat.wa_id))) : null);
  if (!key) return [];
  return (await s.db.prepare("SELECT * FROM orders WHERE REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', '') LIKE ? AND created_at > datetime('now', '-90 days') ORDER BY id DESC LIMIT 3")
    .bind('%' + key).all<Row>()).results;
}

// Something's wrong with one of them (returned, a delivery problem): the team should follow up.
export const ouProblem = (orders: Row[]): boolean =>
  orders.some((o) => o.status === 'Returned' || (o.status === 'Shipped' && OU_PROBLEM_STATES.includes(Math.trunc(Number(o.bosta_state)))));

const WORDS: Record<string, [string, string]> = {
  'Awaiting payment': ['مستني الدفع', 'waiting for payment'], Pending: ['اتسجل وهنأكده قريب', 'received, we’ll confirm it soon'],
  Confirmed: ['اتأكد وبنجهّزه', 'confirmed, we’re preparing it'], Designing: ['بنجهّز التصميم', 'we’re working on the design'],
  'Awaiting approval': ['مستني موافقتك على التصميم', 'waiting for your approval of the design'], 'In production': ['بيتصنع دلوقتي', 'being made now'],
  Ready: ['جاهز وهيتشحن قريب', 'ready, shipping soon'], Shipped: ['اتشحن 🚚', 'shipped 🚚'], Delivered: ['اتسلم ✅', 'delivered ✅'],
  Cancelled: ['اتلغى', 'cancelled'], Returned: ['رجع لنا', 'returned to us'],
};

export async function ouStatusText(s: Shop, orders: Row[], ar: boolean, own = true): Promise<string> {
  const out: string[] = [];
  for (const o of orders) {
    const state = Math.trunc(Number(o.bosta_state)) || 0;
    const w = WORDS[o.status] ?? [o.status, o.status];
    let line = '📦 ' + (ar ? 'طلب ' : 'Order ') + orderNumber(Number(o.id)) + ': ' + w[ar ? 0 : 1];
    if (o.status === 'Shipped' && state === 41) line = '📦 ' + (ar ? 'طلب ' : 'Order ') + orderNumber(Number(o.id)) + ': ' + (ar ? 'مع المندوب النهارده 🛵' : 'out for delivery today 🛵');
    if (o.status === 'Shipped' && OU_PROBLEM_STATES.includes(state)) line += '\n' + (ar ? 'في مشكلة في التوصيل، وحد من الفريق هيكلمك.' : 'There’s a delivery issue; someone from the team will contact you.');
    if (o.status === 'Delivered' && o.delivered_at) { const d = parseUtc(String(o.delivered_at)); line += ' · ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1); }
    if (o.status === 'Shipped' && o.tracking_number) line += '\n' + (ar ? 'تتبع الشحنة: ' : 'Track it: ') + OU_TRACK + rawurlencode(String(o.tracking_number));
    if (!own) { out.push(line); continue; }
    const due = await ouDue(s, o);
    if (['Shipped', 'Ready', 'In production', 'Confirmed', 'Pending'].includes(o.status) && o.payment === 'cod' && due > 0)
      line += '\n💵 ' + (ar ? 'المطلوب عند الاستلام: ' : 'To pay on delivery: ') + ouMoney(due, ar);
    if (o.status === 'Awaiting payment' || (o.payment !== 'cod' && ['Pending', 'Confirmed'].includes(o.status) && due > 0)) {
      if ((await payLinkProblem(s, o)) === '') line += '\n💳 ' + (ar ? 'ادفع ' : 'Pay ') + ouMoney(due, ar) + (ar ? ' من هنا: ' : ' here: ') + await payLinkUrl(s, Number(o.id));
    }
    out.push(line);
  }
  return out.join('\n\n');
}

// ---------- Settings → Order updates ----------

export async function ouSettingsOut(s: Shop): Promise<Row> {
  const seen = ((await waSetting(s, 'templates_seen', [])) ?? []) as Row;
  const tpl: Row = {};
  for (const [event, name] of Object.entries(OU_TEMPLATES)) tpl[event] = { ar: seen[name + '|ar']?.status ?? 'NOT_SUBMITTED', en: seen[name + '|en']?.status ?? 'NOT_SUBMITTED' };
  const [recent, week] = await s.db.batch([
    s.db.prepare('SELECT u.order_id, u.event, u.how, u.detail, u.created_at FROM order_updates u ORDER BY u.id DESC LIMIT 15'),
    s.db.prepare("SELECT how, COUNT(*) AS n FROM order_updates WHERE created_at > datetime('now', '-7 days') GROUP BY how"),
  ]);
  const w: Row = {};
  for (const r of week.results as Row[]) w[r.how] = Number(r.n);
  return { cfg: await ouCfg(s), ready: waReady(s), templates: tpl,
    recent: (recent.results as Row[]).map((r) => ({ order: orderNumber(Number(r.order_id)), orderId: Number(r.order_id), event: r.event, how: r.how, detail: r.detail, at: r.created_at })),
    week: { text: Math.trunc(w.text ?? 0), template: Math.trunc(w.template ?? 0), skipped: Math.trunc(w.skipped ?? 0) } };
}

export async function ouSave(s: Shop, b: Row): Promise<void> {
  const events: Row = {};
  const be = (b.events ?? {}) as Row;
  for (const e of OU_EVENTS) events[e] = !!be[e] && be[e] !== '0';
  await waSetSetting(s, 'order_updates', { on: !!b.on && b.on !== '0', events, templates: !!b.templates && b.templates !== '0' });
}

void waCfg;
