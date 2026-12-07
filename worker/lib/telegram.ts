// Telegram alerts: port of api/telegram.php. A ping on the team member's phone when a customer is waiting for them,
// a reminder after 15 minutes without a reply, a daily summary at 9 pm and a monthly report on the 1st.
// Setup: the secret TELEGRAM_BOT_TOKEN (PHP: 'telegram' → 'bot_token'). Each person taps "Connect Telegram" in the inbox.
// The checks PHP ran from its every-minute cron job (tg_remind_due) run from the Worker's cron (worker/index.ts).
import { mbSubstr, numberFormat, phpTrim, randomHex, esc } from './php';
import type { Row } from './catalog';
import { ShopError, afterReply, logActivity, opsError, nowUnix, type Shop } from './shop';
import { parseUtc, cairoDay, cairoToUtc, utcStamp, addDays, addMonths } from './time';
import { ROLES } from './team';
import { waSetting, waSetSetting, waLocalPhone } from './wa';
import { smChannel, smLabel, smNames } from './social';
import { monthReport, reportCloseMonths, reportSnapshot } from './reports';

const TG_REMIND_MINUTES = 15;
const TG_SEEN_SECONDS = 60;

export const tgToken = (s: Shop): string => phpTrim(s.env.TELEGRAM_BOT_TOKEN ?? '');
export const tgReady = (s: Shop): boolean => tgToken(s) !== '';
const tgBase = (s: Shop): string => (s.env.TELEGRAM_API_URL || 'https://api.telegram.org').replace(/\/+$/, '');

async function hmacHex(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const sha256 = async (t: string): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');

// Telegram sends this with every update, so only Telegram can reach the webhook. Made from the bot token.
export const tgSecret = async (s: Shop): Promise<string> => (await hmacHex(tgToken(s), 'wts-telegram-webhook')).slice(0, 48);

export async function tgApi(s: Shop, method: string, params: Row = {}): Promise<Row> {
  if (!tgReady(s)) throw new ShopError('Telegram isn’t set up yet (no bot token in api/config.local.php).');
  let res: Response;
  try {
    res = await fetch(tgBase(s) + '/bot' + tgToken(s) + '/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: Object.keys(params).length ? JSON.stringify(params) : '[]', signal: AbortSignal.timeout(8000) });
  } catch (e) { throw new ShopError('Could not reach Telegram: ' + (e instanceof Error ? e.message : String(e))); }
  let json: Row | null;
  try { json = JSON.parse(await res.text()); } catch { json = null; }
  if (!json || typeof json !== 'object') throw new ShopError('Unexpected reply from Telegram.');
  if (!json.ok) throw new ShopError('Telegram: ' + String(json.description ?? 'request failed'), Math.trunc(Number(json.error_code ?? 0)));
  return (json.result ?? {}) as Row;
}

// The bot's @username (for the t.me link), and its webhook pointed at us. Both remembered per bot token.
export async function tgSetup(s: Shop): Promise<string> {
  const key = (await sha256(tgToken(s))).slice(0, 16);
  const saved = await waSetting<Row>(s, 'tg_bot');
  if (saved && typeof saved === 'object' && saved.key === key && saved.username) return String(saved.username);
  const me = await tgApi(s, 'getMe');
  await tgApi(s, 'setWebhook', { url: s.site + '/api/telegram-webhook.php', secret_token: await tgSecret(s), allowed_updates: ['message'], drop_pending_updates: true });
  await waSetSetting(s, 'tg_bot', { key, username: String(me.username ?? '') });
  return String(me.username ?? '');
}

// A one-time link that opens the bot and, on Start, connects it to this person (valid 30 minutes).
export async function tgLinkUrl(s: Shop, userId: number): Promise<string> {
  const username = await tgSetup(s);
  const code = randomHex(12);
  await waSetSetting(s, 'tg_code.' + code, { user: userId, until: nowUnix() + 1800 });
  return 'https://t.me/' + username + '?start=' + code;
}

export async function tgSend(s: Shop, chatId: string, html: string, button: [string, string] | null = null): Promise<void> {
  const p: Row = { chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true };
  if (button) p.reply_markup = { inline_keyboard: [[{ text: button[0], url: button[1] }]] };
  await tgApi(s, 'sendMessage', p);
}

// Send to a team member; if they blocked the bot, forget their Telegram so we stop trying.
export async function tgSendUser(s: Shop, user: Row, html: string, button: [string, string] | null = null): Promise<boolean> {
  if (!user.tg_chat_id) return false;
  try { await tgSend(s, String(user.tg_chat_id), html, button); return true; }
  catch (e) {
    if (e instanceof ShopError && [400, 403].includes(e.code)) await s.db.prepare("UPDATE users SET tg_chat_id = NULL, tg_name = '' WHERE id = ?").bind(Math.trunc(Number(user.id))).run();
    console.error('[shop] telegram alert: ' + (e instanceof Error ? e.message : String(e)));
    return false;
  }
}

export const tgH = (t: string): string => esc(t);

// Owners and managers who connected Telegram.
export async function tgManagers(s: Shop): Promise<Row[]> {
  const roles = Object.keys(ROLES).filter((r) => ROLES[r].includes('whatsapp_all'));
  return (await s.db.prepare('SELECT id, name, tg_chat_id, wa_seen_at FROM users WHERE active = 1 AND tg_chat_id IS NOT NULL AND role IN (' + roles.map(() => '?').join(',') + ')').bind(...roles).all<Row>()).results;
}

// Who hears about a chat: the person it's given to, or (nobody has it) the managers.
export async function tgChatRecipients(s: Shop, chat: Row): Promise<Row[]> {
  if (chat.assigned_to) return (await s.db.prepare('SELECT id, name, tg_chat_id, wa_seen_at FROM users WHERE id = ? AND active = 1 AND tg_chat_id IS NOT NULL').bind(Math.trunc(Number(chat.assigned_to))).all<Row>()).results;
  return tgManagers(s);
}

const seenRecently = (u: Row): boolean => !!u.wa_seen_at && parseUtc(String(u.wa_seen_at)).getTime() / 1000 > nowUnix() - TG_SEEN_SECONDS;
const APP_AR: Record<string, string> = { WhatsApp: 'واتساب', Instagram: 'إنستجرام', Messenger: 'ماسنجر' };

// A new customer message: to whoever has the chat, unless the dashboard is on their screen.
// A new order on Telegram, for everyone who ticked "Alert me about new orders" (Team) and connected Telegram.
// The same people get it by email (notifyNewOrder). The button opens the order in the dashboard.
export async function tgNewOrder(s: Shop, number: string, o: Row, items: Row[], money: (n: number) => string): Promise<void> {
  if (!tgReady(s)) return;
  const { results: users } = await s.db.prepare('SELECT id, name, tg_chat_id FROM users WHERE active = 1 AND notify = 1 AND tg_chat_id IS NOT NULL').all<Row>();
  if (!users.length) return;
  const where = [o.district, o.city].map((x) => String(x ?? '').trim()).filter((x) => x !== '' && x !== '0').join(', ');
  const lines = items.slice(0, 12).map((l) => '• ' + Math.trunc(Number(l.qty)) + '× ' + tgH(String(l.name ?? ''))).join('\n') + (items.length > 12 ? '\n• …' : '');
  const html = '🛒 <b>New order · طلب جديد ' + tgH(number) + '</b>\n<b>' + tgH(money(Number(o.total))) + '</b> · ' + tgH(String(o.paymentLabel ?? '')) + '\n\n' +
    tgH(String(o.customer ?? '')) + '\n' + tgH(String(o.phone ?? '')) + (where ? '\n' + tgH(where) : '') + '\n\n' + lines +
    '\n\n<i>' + tgH(String(o.source || 'Website')) + (o.rep_name ? ' · ' + tgH(String(o.rep_name)) : '') + '</i>';
  for (const u of users) await tgSendUser(s, u, html, ['Open order · افتح الطلب', s.site + '/admin/#orders/' + Math.trunc(Number(o.id))]);
}

export async function tgAlertMessage(s: Shop, chat: Row): Promise<void> {
  if (!tgReady(s)) return;
  for (const u of await tgChatRecipients(s, chat)) {
    if (seenRecently(u)) continue;
    const app = smNames[smChannel(chat)];
    const ar = APP_AR[app];
    await tgSendUser(s, u, await tgChatText(s, chat, chat.assigned_to ? '💬 New ' + app + ' message · رسالة ' + ar + ' جديدة' : '💬 ' + app + ' message, nobody has this chat · رسالة ' + ar + ' بدون مسؤول'), tgOpenButton(s, chat));
  }
}

// Customers waiting 15 minutes or more without a reply: one reminder per wait. Only waits that started in the last day.
// PHP also ran the daily/monthly messages and the shop's other timed checks from here; on the Worker those run from the
// cron (runTimedChecks in worker/index.ts), each in its own invocation so none of them runs out of database calls.
export async function tgReminders(s: Shop): Promise<void> {
  if (!tgReady(s)) return;
  const { results } = await s.db.prepare(`SELECT * FROM wa_chats WHERE status = 'open' AND waiting_since IS NOT NULL AND waiting_since <= datetime('now', ?) AND waiting_since > datetime('now', '-1 day')
    AND (tg_reminded_for IS NULL OR tg_reminded_for != waiting_since) ORDER BY waiting_since LIMIT 50`).bind('-' + TG_REMIND_MINUTES + ' minutes').all<Row>();
  const remindManagers = await waSetting(s, 'tg_remind_managers', true);
  for (const chat of results.slice(0, 8)) { // a few per run (a run each minute), to stay within one run's database calls
    await s.db.prepare('UPDATE wa_chats SET tg_reminded_for = waiting_since WHERE id = ?').bind(Math.trunc(Number(chat.id))).run();
    const mins = Math.max(TG_REMIND_MINUTES, Math.round((nowUnix() - parseUtc(String(chat.waiting_since)).getTime() / 1000) / 60));
    const head = '⏰ No reply for ' + mins + ' min · محدش رد من ' + mins + ' دقيقة';
    const sentTo = new Set<number>();
    for (const u of await tgChatRecipients(s, chat)) {
      sentTo.add(Number(u.id));
      await tgSendUser(s, u, await tgChatText(s, chat, head), tgOpenButton(s, chat));
    }
    // Owners and managers also hear about everyone's unanswered chats, with whose chat it is.
    if (!remindManagers || !chat.assigned_to) continue;
    const agent = String((await s.db.prepare('SELECT name FROM users WHERE id = ?').bind(Math.trunc(Number(chat.assigned_to))).first<Row>())?.name ?? '');
    for (const u of await tgManagers(s)) {
      if (sentTo.has(Number(u.id))) continue;
      await tgSendUser(s, u, await tgChatText(s, chat, head + '\n👤 ' + tgH(agent) + '’s chat · محادثة ' + tgH(agent)), tgOpenButton(s, chat));
    }
  }
}

// PHP ran the reminders after a webhook or a dashboard poll too; the Worker's cron runs them every minute.
export function tgRemindLater(_s: Shop): void { /* see tgReminders and the cron */ }

// The address of PHP's cron job (Settings → WhatsApp). The Worker has its own cron, so nothing needs to call it.
export const tgCronUrl = async (s: Shop): Promise<string> => s.site + '/api/telegram-cron.php?key=' + (await hmacHex(tgToken(s), 'wts-telegram-cron')).slice(0, 32);

// A manager gave this chat to someone.
export async function tgAlertAssigned(s: Shop, chat: Row, toUserId: number, byName: string): Promise<void> {
  if (!tgReady(s)) return;
  const u = await s.db.prepare('SELECT id, name, tg_chat_id, wa_seen_at FROM users WHERE id = ? AND active = 1 AND tg_chat_id IS NOT NULL').bind(toUserId).first<Row>();
  if (!u || seenRecently(u)) return;
  await tgSendUser(s, u, await tgChatText(s, chat, '👤 ' + tgH(byName) + ' gave you a WhatsApp chat · أسند لك محادثة واتساب'), tgOpenButton(s, chat));
}

export async function tgChatText(s: Shop, chat: Row, head: string): Promise<string> {
  const phone = smLabel(s, chat, waLocalPhone); // the number, or @username · Instagram / Messenger
  const name = phpTrim(String(chat.name ?? ''));
  const text = phpTrim(String(chat.last_text ?? ''));
  return '<b>' + head + '</b>\n' + (name !== '' && name !== phone ? tgH(name) + ' · ' : '') + tgH(phone)
    + (chat.ad_headline ? '\n📣 ' + tgH(mbSubstr(String(chat.ad_headline), 0, 80)) : '')
    + (text !== '' && (chat.last_dir ?? 'in') === 'in' ? '\n\n' + tgH(mbSubstr(text, 0, 300)) : '');
}

export const tgOpenButton = (s: Shop, chat: Row): [string, string] => ['Open chat · افتح المحادثة', s.site + '/admin/#inbox/' + Math.trunc(Number(chat.id))];

// What the bot receives: /start <code> connects, /stop disconnects.
export async function tgHandleUpdate(s: Shop, u: Row): Promise<void> {
  const m = u.message;
  if (!m || typeof m !== 'object' || (m.chat?.type ?? '') !== 'private') return;
  const chatId = String(m.chat?.id ?? '');
  const text = phpTrim(String(m.text ?? ''));
  const tgName = phpTrim(String(m.from?.first_name ?? '') + ' ' + String(m.from?.last_name ?? '')) || String(m.from?.username ?? '');
  const mm = /^\/start\s+([a-f0-9]{24})$/.exec(text);
  if (mm) {
    const c = await waSetting<Row>(s, 'tg_code.' + mm[1]);
    await s.db.prepare('DELETE FROM kv WHERE key = ?').bind('wa.tg_code.' + mm[1]).run();
    if (!c || typeof c !== 'object' || Math.trunc(Number(c.until ?? 0)) < nowUnix()) {
      await tgSend(s, chatId, 'This link has expired. Tap “Connect Telegram” in the dashboard again.\nانتهت صلاحية الرابط. اضغط “ربط تيليجرام” في لوحة التحكم مرة أخرى.');
      return;
    }
    // One Telegram account per person: connecting here disconnects it from anyone else.
    const [, , got] = await s.db.batch([
      s.db.prepare("UPDATE users SET tg_chat_id = NULL, tg_name = '' WHERE tg_chat_id = ?").bind(chatId),
      s.db.prepare('UPDATE users SET tg_chat_id = ?, tg_name = ? WHERE id = ?').bind(chatId, mbSubstr(tgName, 0, 80), Math.trunc(Number(c.user))),
      s.db.prepare('SELECT * FROM users WHERE id = ?').bind(Math.trunc(Number(c.user))),
    ]);
    const user = (got.results[0] as Row | undefined) ?? null;
    await logActivity(s, user, 'Connected Telegram alerts', tgName);
    await tgSend(s, chatId, '✅ <b>Connected, ' + tgH(String(user?.name ?? '')) + '.</b>\nYou’ll get a message here when a WhatsApp customer is waiting for you. Send /stop to turn it off.'
      + '\n\n✅ <b>تم الربط.</b>\nهيوصلك هنا تنبيه لما عميل واتساب يكون مستني ردك. ابعت /stop للإيقاف.');
    return;
  }
  const user = await s.db.prepare('SELECT id, name FROM users WHERE tg_chat_id = ?').bind(chatId).first<Row>();
  if (text === '/stop') {
    if (user) {
      await s.db.prepare("UPDATE users SET tg_chat_id = NULL, tg_name = '' WHERE id = ?").bind(Math.trunc(Number(user.id))).run();
      await logActivity(s, null, 'Turned off Telegram alerts', String(user.name));
    }
    await tgSend(s, chatId, 'Alerts are off. Connect again from the WhatsApp inbox in the dashboard.\nتم إيقاف التنبيهات. تقدر تربط تاني من صندوق واتساب في لوحة التحكم.');
    return;
  }
  await tgSend(s, chatId, user
    ? 'You’re connected, ' + tgH(String(user.name)) + '. Alerts come here; reply to customers from the dashboard. /stop turns alerts off.\nأنت مربوط. التنبيهات بتوصل هنا، والرد على العملاء من لوحة التحكم. /stop للإيقاف.'
    : 'To get alerts, open the WhatsApp inbox in the Where To Spot dashboard and tap “Connect Telegram”.\nلاستقبال التنبيهات افتح صندوق واتساب في لوحة التحكم واضغط “ربط تيليجرام”.');
}

// ---------- daily summary ----------
// Every evening at 9 pm (Cairo time), owners and managers who connected Telegram get the day in one message.
const TG_DAILY_HOUR = 21;

const cairoHour = (d = new Date()): number => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: 'numeric', hour12: false }).format(d)) % 24;

export async function tgDailyDue(s: Shop): Promise<void> {
  if (!tgReady(s) || !(await waSetting(s, 'tg_daily', true))) return;
  const today = cairoDay();
  if (cairoHour() < TG_DAILY_HOUR || (await waSetting(s, 'tg_daily_sent')) === today) return;
  await waSetSetting(s, 'tg_daily_sent', today);
  const text = await tgDailySummary(s);
  for (const u of await tgManagers(s)) await tgSendUser(s, u, text, ['Open dashboard · لوحة التحكم', s.site + '/admin/']);
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export async function tgDailySummary(s: Shop): Promise<string> {
  const day = cairoDay();
  const [y, mo, d] = day.split('-').map(Number);
  const from = utcStamp(cairoToUtc(y, mo, d));
  const next = addDays(day, 1).split('-').map(Number);
  const to = utcStamp(cairoToUtc(next[0], next[1], next[2]));
  const egp = (n: unknown) => 'EGP ' + numberFormat(Number(n) || 0);
  const mins = (x: number) => { const m = Math.round(x); return m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : Math.floor(m / 1440) + ' d ' + Math.floor((m % 1440) / 60) + ' h'; };
  const real = "status NOT IN ('Cancelled', 'Returned', 'Awaiting payment')";
  const q = (sql: string, ...a: unknown[]) => s.db.prepare(sql).bind(...a);
  const r = await s.db.batch([
    q(`SELECT COUNT(*) AS a, COALESCE(SUM(total), 0) AS b FROM orders WHERE ${real} AND created_at >= ? AND created_at < ?`, from, to),
    q("SELECT COALESCE(SUM(amount), 0) AS a, COALESCE(SUM(CASE WHEN method = 'paymob' THEN amount ELSE 0 END), 0) AS b FROM payments WHERE created_at >= ? AND created_at < ?", from, to),
    q("SELECT COUNT(*) AS a FROM orders WHERE status = 'Delivered' AND delivered_at >= ? AND delivered_at < ?", from, to),
    q("SELECT COUNT(*) AS a FROM orders WHERE status = 'Cancelled' AND updated_at >= ? AND updated_at < ? AND created_at < ?", from, to, to),
    q('SELECT COUNT(*) AS a FROM leads WHERE created_at >= ? AND created_at < ?', from, to),
    q("SELECT COUNT(*) AS a, SUM(CASE WHEN ad_id != '' OR ad_headline != '' THEN 1 ELSE 0 END) AS b FROM wa_chats WHERE created_at >= ? AND created_at < ?", from, to),
    q("SELECT COUNT(DISTINCT chat_id) AS a FROM wa_messages WHERE dir = 'in' AND kind != 'reaction' AND created_at >= ? AND created_at < ?", from, to),
    q("SELECT COUNT(*) AS a FROM wa_messages WHERE dir = 'out' AND user_id IS NOT NULL AND created_at >= ? AND created_at < ?", from, to),
    q(`SELECT c.name, c.wa_id, c.channel, c.handle, c.page, c.waiting_since, u.name AS agent FROM wa_chats c LEFT JOIN users u ON u.id = c.assigned_to
      WHERE c.status = 'open' AND c.waiting_since IS NOT NULL ORDER BY c.waiting_since LIMIT 50`),
    q(`SELECT first_reply_by AS id, COUNT(*) AS n, AVG((julianday(first_reply_at) - julianday(first_in_at)) * 1440) AS avg FROM wa_chats
      WHERE first_reply_by IS NOT NULL AND first_reply_at >= ? AND first_reply_at < ? GROUP BY first_reply_by`, from, to),
    q("SELECT user_id AS id, COUNT(*) AS n FROM wa_messages WHERE dir = 'out' AND user_id IS NOT NULL AND created_at >= ? AND created_at < ? GROUP BY user_id", from, to),
    q(`SELECT rep_id AS id, COUNT(*) AS n, SUM(total) AS t FROM orders WHERE ${real} AND rep_id IS NOT NULL AND created_at >= ? AND created_at < ? GROUP BY rep_id`, from, to),
    q("SELECT COUNT(*) AS a, COALESCE(SUM(total), 0) AS b FROM orders WHERE status = 'Awaiting payment'"),
    q('SELECT id, name FROM users'),
  ]);
  const one = (i: number): Row => (r[i].results[0] as Row) ?? {};
  const orders = Number(one(0).a), sales = one(0).b, paidIn = one(1).a, online = Number(one(1).b);
  const delivered = Number(one(2).a), cancelled = Number(one(3).a), leads = Number(one(4).a);
  const newChats = Number(one(5).a), fromAds = Number(one(5).b ?? 0), talked = Number(one(6).a), sent = Number(one(7).a);
  const waiting = r[8].results as Row[];
  // Each person today: first replies to new customers (and how fast), messages sent, orders entered.
  const people = new Map<number, Row>();
  const pp = (id: unknown) => { const k = Math.trunc(Number(id)); if (!people.has(k)) people.set(k, {}); return people.get(k)!; };
  for (const x of r[9].results as Row[]) pp(x.id).reply = x;
  for (const x of r[10].results as Row[]) pp(x.id).msgs = Math.trunc(Number(x.n));
  for (const x of r[11].results as Row[]) pp(x.id).orders = x;
  const names = new Map<number, string>();
  for (const u of r[13].results as Row[]) names.set(Math.trunc(Number(u.id)), String(u.name));
  const unpaidN = Number(one(12).a), unpaidSum = one(12).b;

  const dt = new Date(Date.UTC(y, mo - 1, d));
  const L: string[] = [];
  L.push('📊 <b>Daily summary · ملخص اليوم</b>');
  L.push(DAYS[dt.getUTCDay()] + ' ' + d + ' ' + MONTHS[mo - 1] + ' ' + y);
  L.push('');
  L.push('🛒 <b>Sales · المبيعات</b>');
  L.push(orders ? orders + ' new order' + (orders === 1 ? '' : 's') + ' · <b>' + egp(sales) + '</b>' : 'No new orders today');
  L.push('Money in · المحصّل: ' + egp(paidIn) + (online > 0 ? ' (online ' + egp(online) + ')' : ''));
  if (delivered || cancelled) L.push((delivered ? delivered + ' delivered' : '') + (delivered && cancelled ? ' · ' : '') + (cancelled ? cancelled + ' cancelled' : ''));
  if (leads) L.push(leads + ' new lead' + (leads === 1 ? '' : 's'));
  L.push('');
  L.push('💬 <b>WhatsApp · واتساب</b>');
  L.push(newChats + ' new chat' + (newChats === 1 ? '' : 's') + (fromAds ? ' (' + fromAds + ' from ads)' : '') + ' · ' + talked + ' customer' + (talked === 1 ? '' : 's') + ' wrote · ' + sent + ' replies sent');
  for (const [id, p] of people) {
    const bits: string[] = [];
    if (p.reply) bits.push(p.reply.n + ' new · first reply ' + mins(Number(p.reply.avg)));
    if (p.msgs) bits.push(p.msgs + ' msgs');
    if (p.orders) bits.push(p.orders.n + ' order' + (Number(p.orders.n) === 1 ? '' : 's') + ' ' + egp(p.orders.t));
    if (bits.length) L.push('👤 ' + tgH(names.get(id) ?? '#' + id) + ': ' + bits.join(' · '));
  }
  if (waiting.length) {
    L.push('');
    L.push('⏰ <b>Still waiting for a reply · مستنيين رد: ' + waiting.length + '</b>');
    for (const w of waiting.slice(0, 5)) {
      const m = (nowUnix() - parseUtc(String(w.waiting_since)).getTime() / 1000) / 60;
      L.push('• ' + tgH(phpTrim(String(w.name ?? '')) || smLabel(s, w, waLocalPhone)) + ' · ' + mins(m) + ' · ' + tgH(w.agent || 'nobody'));
    }
    if (waiting.length > 5) L.push('… and ' + (waiting.length - 5) + ' more');
  } else L.push('✅ Nobody is waiting for a reply · مفيش حد مستني رد');
  if (unpaidN) {
    L.push('');
    L.push('💳 Unpaid online orders · طلبات لم تُدفع: ' + unpaidN + ' · ' + egp(unpaidSum));
  }
  return L.join('\n');
}

// ---------- monthly report ----------
// On the 1st from 9 am (Cairo), owners and managers get last month in one message, with the change from the month before.
export async function tgMonthlyDue(s: Shop): Promise<void> {
  if (!tgReady(s)) return;
  const day = cairoDay();
  if (Number(day.slice(8, 10)) !== 1 || cairoHour() < 9) return;
  const month = addMonths(day.slice(0, 7) + '-01', -1).slice(0, 7);
  if ((await waSetting(s, 'tg_monthly_sent')) === month) return;
  await waSetSetting(s, 'tg_monthly_sent', month);
  await reportCloseMonths(s);
  // Both months are closed and saved by now: read the saved reports (the same numbers) rather than building them again,
  // which would take more database calls than one run may make on the free plan.
  const saved = async (m: string) => (await reportSnapshot(s, m))?.data ?? await monthReport(s, m);
  const r = await saved(month);
  const p = await saved(addMonths(month + '-01', -1).slice(0, 7));
  const egp = (n: unknown) => 'EGP ' + numberFormat(Number(n) || 0);
  const vs = (a: number, b: number) => { if (!b) return ''; const pc = Math.round((a - b) / Math.abs(b) * 100); return pc > 0 ? ' (▲' + pc + '%)' : pc < 0 ? ' (▼' + Math.abs(pc) + '%)' : ' (=)'; };
  const name = MONTHS[Number(month.slice(5, 7)) - 1] + ' ' + month.slice(0, 4);
  const L = ['📅 <b>' + name + ' report · تقرير الشهر</b>', '',
    '🛒 Sales · المبيعات: <b>' + egp(r.sales.value) + '</b>' + vs(r.sales.value, p.sales.value) + ' · ' + r.sales.orders + ' orders, avg ' + egp(r.sales.avg),
    '📦 Delivered · تم التوصيل: ' + egp(r.delivered.value) + ' (' + r.delivered.orders + ')',
    '💵 Collected · المحصّل: ' + egp(r.collected.value) + vs(r.collected.value, p.collected.value),
    '🧾 Expenses · المصروفات: ' + egp(r.expenses.value) + vs(r.expenses.value, p.expenses.value),
    '👥 Salaries + commissions: ' + egp(r.team.pay),
    '📈 Gross profit: ' + egp(r.profit.gross) + ' · <b>Net profit · صافي الربح: ' + egp(r.profit.net) + '</b>' + vs(r.profit.net, p.profit.net),
    ''];
  if (r.byCategory?.length) L.push('🏷 Top category: ' + tgH(String(r.byCategory[0].label)) + ' · ' + egp(r.byCategory[0].value));
  if (r.topProducts?.length) L.push('⭐ Top product: ' + tgH(String(r.topProducts[0].name)) + ' · ' + r.topProducts[0].qty + ' pcs');
  L.push('🙋 Customers: ' + r.customers.total + ' (' + r.customers.new + ' new) · leads ' + r.leads.new + ' · WhatsApp chats ' + r.chats.new);
  if (r.lost?.orders) L.push('↩️ Cancelled / returned: ' + r.lost.orders + ' · ' + egp(r.lost.value));
  const text = L.join('\n');
  for (const u of await tgManagers(s)) await tgSendUser(s, u, text, ['Open the full report · التقرير كامل', s.site + '/admin/#reports']);
}

// PHP's tg_remind_later() for code that called it.
export function tgAfter(s: Shop, fn: () => Promise<void>): void {
  afterReply(s, async () => { try { await fn(); } catch (e) { await opsError(s, 'Telegram', 'A Telegram check failed', e); } });
}
