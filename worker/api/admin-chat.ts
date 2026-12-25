// Dashboard: the Chats inbox (WhatsApp, Instagram, Messenger), Telegram alerts, the chat bot, AI answers, order updates,
// automatic messages and chat insights (ports of those parts of api/admin.php).
import { round, phpTrim, mbLen, numberFormat, phpStr } from '../lib/php';
import { type Row } from '../lib/catalog';
import { type Shop, strIn, logActivity, orderNumber, orderPaid, phoneKey, touchLead, today, nowUnix, sqlHas } from '../lib/shop';
import { fail, requirePerm, hasPerm, LEAD_STATUSES } from '../lib/team';
import { parseUtc, utcStamp } from '../lib/time';
import { paymobMethods, payLinkUrl } from '../lib/paymob';
import { priceText } from '../lib/seo';
import { quoteNumber, ordersWatch } from './admin-orders';
import {
  waCfg, waReady, waSetting, waSetSetting, waLocalPhone, waIdFromPhone, chatByWaId, waAssign, waWindowOpen, waSendText, waSendReaction, waSendFile, waTargetWamid,
  waProductBrief, waSendProduct, waMarkRead, waTemplateOptions, waSendTemplate, waTemplateStatus, waTemplatesSubmit, waLiveStatus, waStorageBytes, waCleanup, waGraph,
  payLinkProblem, shopProducts, mediaBucket, MEDIA_PREFIX, WA_TEMPLATES,
} from '../lib/wa';
import { smChannel, smNames, smPages, smMulti, smReady, smBrand, smShopChat, smLabel, smStatus, smSubscribe } from '../lib/social';
import { botCfg, botSuggest, botSettingsOut, botTry, botSave } from '../lib/bot';
import { aiSave, aiSettings, aiStatus, aiTest } from '../lib/ai';
import { ouSettingsOut, ouSave, ouCfg } from '../lib/order-updates';
import { auSettingsOut, auSave } from '../lib/automations';
import { insights, inChatSummary, inWorkbook, inWeeklyText } from '../lib/insights';
import { tgReady, tgLinkUrl, tgSendUser, tgSend, tgDailySummary, tgCronUrl, tgAlertAssigned } from '../lib/telegram';
import type { A } from './admin';

type Handler = (a: A) => Promise<unknown>;
const all = async (s: Shop, sql: string, ...args: unknown[]) => (await s.db.prepare(sql).bind(...args).all<Row>()).results;
const first = (s: Shop, sql: string, ...args: unknown[]) => s.db.prepare(sql).bind(...args).first<Row>();
const int = (v: unknown): number => { const n = Math.trunc(typeof v === 'number' ? v : parseFloat(String(v ?? ''))); return Number.isFinite(n) ? n : 0; };
const on = (v: unknown): boolean => !(v === undefined || v === null || v === false || v === 0 || v === '' || v === '0' || (Array.isArray(v) && !v.length));

// ---------- helpers (wa_chat_row … wa_message_out) ----------

async function chatRow(s: Shop, id: number): Promise<Row> {
  const c = await first(s, 'SELECT c.*, u.name AS agent_name, l.name AS lead_name, l.status AS lead_status FROM wa_chats c LEFT JOIN users u ON u.id = c.assigned_to LEFT JOIN leads l ON l.id = c.lead_id WHERE c.id = ?', id);
  if (!c) fail('Chat not found.', 404);
  return c!;
}

// A chat this person may open: managers any; others their own and unassigned ones.
async function chatForUser(s: Shop, u: Row, id: number): Promise<Row> {
  const c = await chatRow(s, id);
  if (!u.perms.includes('whatsapp_all') && c.assigned_to && int(c.assigned_to) !== int(u.id)) fail('Chat not found.', 404);
  return c;
}

// Replying to an unassigned chat makes it yours.
async function claim(s: Shop, chat: Row, u: Row): Promise<void> {
  if (!chat.assigned_to) await waAssign(s, int(chat.id), int(u.id));
}

async function messageRow(s: Shop, id: number): Promise<Row> {
  const m = await first(s, 'SELECT m.*, u.name AS user_name FROM wa_messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?', id);
  if (!m) fail('Message not found.', 404);
  return m!;
}

// Phone numbers (last 9 digits) of customers with at least one real order: "returning customer" in the inbox.
async function customerKeys(s: Shop): Promise<Set<string>> {
  if (s.memo.customerKeys) return s.memo.customerKeys;
  const keys = new Set<string>();
  for (const r of await all(s, "SELECT DISTINCT phone FROM orders WHERE status NOT IN ('Cancelled', 'Returned', 'Awaiting payment')")) { const k = phoneKey(String(r.phone ?? '')); if (k) keys.add(k); }
  return (s.memo.customerKeys = keys);
}

const md5 = async (t: string): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('MD5', new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, '0')).join('');

async function chatOut(s: Shop, c: Row): Promise<Row> {
  const ch = smChannel(c);
  const phone = ch === 'wa' ? waLocalPhone(String(c.wa_id)) : '';
  const handle = String(c.handle ?? '');
  return { id: int(c.id), waId: c.wa_id, channel: ch, handle, phone,
    name: c.lead_name || c.name || (phone !== '' ? phone : handle !== '' ? '@' + handle : smNames[ch] + ' customer'),
    profileName: c.name, leadId: c.lead_id === null ? null : int(c.lead_id), leadStatus: c.lead_status ?? null,
    assignedTo: c.assigned_to === null ? null : int(c.assigned_to), agent: c.agent_name ?? null, status: c.status,
    unread: int(c.unread), lastAt: c.last_at, lastText: c.last_text, lastDir: c.last_dir, waitingSince: c.waiting_since,
    lastInAt: c.last_in_at, windowOpen: waWindowOpen(c), windowEnds: c.last_in_at ? utcStamp(new Date(parseUtc(String(c.last_in_at)).getTime() + 86400000)) : null,
    ad: c.ad_id || c.ad_headline ? { id: c.ad_id, headline: c.ad_headline, url: c.ad_url, body: c.ad_body } : null, createdAt: c.created_at,
    returning: ch === 'wa' && (await customerKeys(s)).has(phoneKey(phone) ?? ''), bot: String(c.bot ?? ''),
    brand: smBrand(s, c), shop: smShopChat(s, c),
    avatar: String(c.avatar ?? '') !== '' ? (await md5(String(c.avatar))).slice(0, 8) : null };
}

function messageOut(m: Row): Row {
  let meta: Row = {};
  if (m.meta) { try { meta = JSON.parse(String(m.meta)) || {}; } catch { meta = {}; } }
  return { id: int(m.id), dir: m.dir, kind: m.kind, body: m.body, status: m.status, error: m.error,
    media: m.media_path !== '' ? { mime: m.media_mime, name: m.media_name, size: int(m.media_size) } : null,
    by: m.user_name ?? meta.via ?? null, at: m.created_at,
    w: String(m.wamid ?? ''), replyTo: meta.context ?? null, reactTo: meta.reaction_to ?? null, ad: meta.referral !== undefined ? { headline: meta.referral?.headline ?? '', url: meta.referral?.source_url ?? '' } : null };
}

const quick = (s: Shop) => all(s, 'SELECT id, title, body FROM wa_quick ORDER BY sort, id');

// A file from R2 for the team, with byte ranges (Safari plays audio and video only in parts).
async function serveMedia(s: Shop, path: string, mime: string, disposition: string | null, cache: string): Promise<Response> {
  const bucket = s.env.FILES;
  if (!bucket) fail('This file is no longer available.', 404);
  const range = /^bytes=(\d*)-(\d*)$/.exec(s.request.headers.get('Range') ?? '');
  const head = await bucket!.head(MEDIA_PREFIX + path);
  if (!head) fail('This file is no longer available.', 404);
  const size = head!.size;
  const headers = new Headers({ 'Content-Type': mime, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' });
  if (disposition) headers.set('Content-Disposition', disposition);
  if (range && (range[1] !== '' || range[2] !== '')) {
    const from = range[1] === '' ? Math.max(0, size - int(range[2])) : int(range[1]);
    const to = range[1] === '' || range[2] === '' ? size - 1 : Math.min(int(range[2]), size - 1);
    if (from > to || from >= size) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    const obj = await bucket!.get(MEDIA_PREFIX + path, { range: { offset: from, length: to - from + 1 } });
    headers.set('Content-Range', 'bytes ' + from + '-' + to + '/' + size);
    headers.set('Content-Length', String(to - from + 1));
    return new Response(obj!.body, { status: 206, headers });
  }
  const obj = await bucket!.get(MEDIA_PREFIX + path);
  headers.set('Content-Length', String(size));
  return new Response(obj!.body, { headers });
}

// The chats behind a person's unread badge: theirs and unassigned. The badge, the Unread tab and "Mark all read" share it.
const UNREAD_FOR = "status = 'open' AND unread > 0 AND (assigned_to = ? OR assigned_to IS NULL)";

export function registerChat(H: Record<string, Handler>): void {
  H.wa_chats = async ({ s, q }) => {
    const u = await requirePerm(s, 'whatsapp');
    const isAll = u.perms.includes('whatsapp_all');
    const view = q.get('view') ?? 'mine';
    const term = phpTrim(strIn(q.get('q') ?? '', 60));
    const channel = q.get('ch') ?? '';
    const where: string[] = [];
    const args: unknown[] = [];
    if (!isAll) { where.push('(c.assigned_to = ? OR c.assigned_to IS NULL)'); args.push(int(u.id)); }
    if (channel in smNames) { where.push('c.channel = ?'); args.push(channel); }
    // One of our Pages (brands): its Instagram and Messenger chats. '' = all.
    const pg = (q.get('pg') ?? '').replace(/\D/g, '');
    const page = pg !== '' ? smPages(s).get(pg) : undefined;
    if (page) { where.push(page.main ? "c.channel != 'wa' AND c.page IN ('', ?)" : "c.channel != 'wa' AND c.page = ?"); args.push(pg); }
    // Chats the bot is answering have their own tab, out of everyone's way until handed over.
    if (view === 'mine') { where.push('c.assigned_to = ?'); args.push(int(u.id)); where.push("c.status = 'open'"); where.push("c.bot != 'on'"); }
    else if (view === 'unread') { where.push('c.id IN (SELECT id FROM wa_chats WHERE ' + UNREAD_FOR + ')'); args.push(int(u.id)); }
    else if (view === 'unassigned') { where.push('c.assigned_to IS NULL', "c.status = 'open'", "c.bot != 'on'"); }
    else if (view === 'bot') { where.push("c.bot = 'on'", "c.status = 'open'"); }
    else if (view === 'waiting') { where.push('c.waiting_since IS NOT NULL', "c.status = 'open'"); }
    else if (view === 'closed') { where.push("c.status = 'closed'"); }
    else where.push("c.status = 'open'");
    if (term !== '') {
      const digits = term.replace(/\D/g, '');
      where.push('(' + ['c.name', 'l.name', 'c.handle'].map(sqlHas).join(' OR ') + (digits.length >= 3 ? " OR (c.channel = 'wa' AND c.wa_id LIKE ?)" : '') + ')');
      args.push(term, term, term.replace(/^@+/, ''));
      if (digits.length >= 3) args.push('%' + digits.slice(-9) + '%');
    }
    const [list, mine, unassigned, bot, waiting, agents, qk, chans, unread] = await s.db.batch([
      s.db.prepare('SELECT c.*, u.name AS agent_name, l.name AS lead_name, l.status AS lead_status FROM wa_chats c LEFT JOIN users u ON u.id = c.assigned_to LEFT JOIN leads l ON l.id = c.lead_id'
        + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY c.last_at DESC LIMIT 300').bind(...args),
      // Badge numbers for each view.
      s.db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(unread), 0) AS unread, SUM(CASE WHEN waiting_since IS NOT NULL THEN 1 ELSE 0 END) AS waiting FROM wa_chats WHERE status = 'open' AND assigned_to = ? AND bot != 'on'").bind(int(u.id)),
      s.db.prepare("SELECT COUNT(*) AS n FROM wa_chats WHERE status = 'open' AND assigned_to IS NULL AND bot != 'on'"),
      s.db.prepare("SELECT COUNT(*) AS n FROM wa_chats WHERE status = 'open' AND bot = 'on'"),
      s.db.prepare("SELECT COUNT(*) AS n FROM wa_chats WHERE status = 'open' AND waiting_since IS NOT NULL"),
      s.db.prepare('SELECT id, name, wa_away FROM users WHERE active = 1 AND wa_agent = 1 ORDER BY name'),
      s.db.prepare('SELECT id, title, body FROM wa_quick ORDER BY sort, id'),
      s.db.prepare('SELECT DISTINCT channel FROM wa_chats'),
      s.db.prepare('SELECT COALESCE(SUM(unread), 0) AS n FROM wa_chats WHERE ' + UNREAD_FOR).bind(int(u.id)),
    ]);
    const chats: Row[] = [];
    for (const c of list.results as Row[]) chats.push(await chatOut(s, c));
    const counts: Row = { unread: int((unread.results[0] as Row).n), mine: mine.results[0], unassigned: int((unassigned.results[0] as Row).n), bot: int((bot.results[0] as Row).n) };
    if (isAll) counts.waiting = int((waiting.results[0] as Row).n);
    try { await waCleanup(s); } catch { /* next time */ }
    // Which apps have chats (the inbox shows the WhatsApp / Instagram / Messenger filter once there's more than one).
    let channels = (chans.results as Row[]).map((r) => String(r.channel));
    if (smReady(s)) channels = [...new Set([...channels, 'wa', 'ig', 'fb'])];
    return { chats, counts, channels: Object.keys(smNames).filter((c) => channels.includes(c)), social: smReady(s),
      pages: smMulti(s) ? [...smPages(s).values()].map((p) => ({ id: p.id, label: p.label })) : [],
      agents: (agents.results as Row[]).map((a) => ({ id: int(a.id), name: a.name, away: !!int(a.wa_away) })),
      quick: qk.results, ready: waReady(s), bot: !!(await botCfg(s)).on,
      me: { id: int(u.id), agent: !!int(u.wa_agent ?? 0), away: !!int(u.wa_away ?? 0), all: isAll, telegram: !!u.tg_chat_id } };
  };

  // Small and frequent: the unread badge and new-message sound on every page.
  // The dashboard's one check every few seconds, on every page: unread chats (if they handle chats) and new orders
  // (if they handle orders). One request instead of two keeps the free plan's request count down.
  H.watch = async ({ s, q }) => {
    const u = await requirePerm(s, 'dashboard');
    const out: Row = {};
    if (hasPerm(u, 'whatsapp')) Object.assign(out, await H.wa_unread({ s, q } as A) as Row);
    if (hasPerm(u, 'orders')) out.orders = await ordersWatch(s, u);
    return out;
  };
  // Chats → "Mark all read": clears the chats behind this person's unread badge (theirs and unassigned),
  // never a chat someone else on the team has.
  H.wa_read_all = async ({ s }) => {
    const u = await requirePerm(s, 'whatsapp');
    const r = await s.db.prepare('UPDATE wa_chats SET unread = 0 WHERE ' + UNREAD_FOR).bind(int(u.id)).run();
    return { cleared: int(r.meta.changes) };
  };
  H.wa_unread = async ({ s, q }) => {
    const u = await requirePerm(s, 'whatsapp');
    const [n, last] = await s.db.batch([
      s.db.prepare('SELECT COALESCE(SUM(unread), 0) AS n FROM wa_chats WHERE ' + UNREAD_FOR).bind(int(u.id)),
      s.db.prepare("SELECT COALESCE(MAX(m.id), 0) AS n FROM wa_messages m JOIN wa_chats c ON c.id = m.chat_id WHERE m.dir = 'in' AND m.kind != 'reaction' AND c.bot != 'on' AND (c.assigned_to = ? OR c.assigned_to IS NULL)").bind(int(u.id)),
    ]);
    // The dashboard is on their screen: no Telegram ping while it can beep.
    if (on(q.get('vis')) && (!u.wa_seen_at || parseUtc(String(u.wa_seen_at)).getTime() / 1000 < nowUnix() - 15)) await s.db.prepare("UPDATE users SET wa_seen_at = datetime('now') WHERE id = ?").bind(int(u.id)).run();
    return { unread: int((n.results[0] as Row).n), lastIn: int((last.results[0] as Row).n) };
  };

  // Telegram alerts for this person: connect (a one-time link to the bot), test, or turn off.
  H.tg_status = async ({ s }) => {
    const u = await requirePerm(s, 'whatsapp');
    return { ready: tgReady(s), linked: !!u.tg_chat_id, name: String(u.tg_name ?? '') };
  };
  H.tg_link = async ({ s }) => {
    const u = await requirePerm(s, 'whatsapp');
    return { url: await tgLinkUrl(s, int(u.id)) };
  };
  H.tg_test = async ({ s }) => {
    const u = await requirePerm(s, 'whatsapp');
    if (!u.tg_chat_id) fail('Connect Telegram first.');
    if (!(await tgSendUser(s, u, '🔔 <b>Test alert · تنبيه تجريبي</b>\nTelegram alerts work. · تنبيهات تيليجرام شغالة.'))) fail('Telegram didn’t deliver the test. Connect Telegram again.');
    return { ok: true };
  };
  // Today's summary, now, to the person asking (Settings → WhatsApp → Send it to me now).
  H.tg_daily_test = async ({ s }) => {
    const u = await requirePerm(s, 'backups');
    if (!u.tg_chat_id) fail('Connect Telegram first (✈️ in the WhatsApp inbox).');
    if (!(await tgSendUser(s, u, await tgDailySummary(s)))) fail('Telegram didn’t deliver it. Connect Telegram again.');
    return { ok: true };
  };
  H.tg_unlink = async ({ s }) => {
    const u = await requirePerm(s, 'whatsapp');
    if (u.tg_chat_id && tgReady(s)) { try { await tgSend(s, String(u.tg_chat_id), 'Alerts are off. · تم إيقاف التنبيهات.'); } catch { /* still off */ } }
    await s.db.prepare("UPDATE users SET tg_chat_id = NULL, tg_name = '' WHERE id = ?").bind(int(u.id)).run();
    await logActivity(s, u, 'Turned off Telegram alerts');
    return { ok: true };
  };

  // One chat with its messages (all, or only those after ?after=<message id> for live updates).
  H.wa_chat = async ({ s, q }) => {
    const u = await requirePerm(s, 'whatsapp');
    const chat = await chatForUser(s, u, int(q.get('id')));
    const after = int(q.get('after'));
    const [msgs, ticks] = await s.db.batch([
      s.db.prepare('SELECT m.*, u.name AS user_name FROM wa_messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.chat_id = ? AND m.id > ? ORDER BY m.id DESC LIMIT 300').bind(int(chat.id), after),
      // Status changes (delivered/read) of the latest sent messages, so ticks update live.
      s.db.prepare("SELECT id, status, error, wamid FROM wa_messages WHERE chat_id = ? AND dir = 'out' ORDER BY id DESC LIMIT 40").bind(int(chat.id)),
    ]);
    // Opened by the person it belongs to (or an unassigned chat): read. A manager looking in doesn't clear someone else's unread.
    if (on(q.get('read')) && int(chat.unread) > 0 && (!chat.assigned_to || int(chat.assigned_to) === int(u.id))) await waMarkRead(s, chat);
    const full = await chatOut(s, await chatRow(s, int(chat.id)));
    let lead: Row | null = null;
    if (chat.lead_id) {
      const row = await first(s, 'SELECT l.*, u.name AS assigned_name FROM leads l LEFT JOIN users u ON u.id = l.assigned_to WHERE l.id = ?', int(chat.lead_id));
      if (row) lead = { id: int(row.id), name: row.name, contact: row.contact, status: row.status, source: row.source, cat: row.cat, notes: row.notes, assigned: row.assigned_name, createdAt: row.created_at };
    }
    // What this customer already has with us (by phone, so WhatsApp only).
    const key = smChannel(chat) === 'wa' ? phoneKey(waLocalPhone(String(chat.wa_id))) : null;
    const orders: Row[] = [], quotes: Row[] = [];
    if (key) {
      const methods = Object.keys(paymobMethods(s)).length > 0;
      for (const r of await all(s, "SELECT id, status, total, created_at FROM orders WHERE REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', '') LIKE ? ORDER BY id DESC LIMIT 5", '%' + key)) {
        const paid = await orderPaid(s, int(r.id));
        const due = ['Cancelled', 'Returned'].includes(r.status) ? 0 : Math.max(0, round(Number(r.total) - paid, 2));
        orders.push({ id: int(r.id), number: orderNumber(int(r.id)), status: r.status, total: Number(r.total), due, paid,
          payable: due > 0 && r.status !== 'Delivered' && methods, at: r.created_at });
      }
      for (const r of await all(s, "SELECT id, status, total, created_at FROM quotes WHERE REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', '') LIKE ? ORDER BY id DESC LIMIT 5", '%' + key)) {
        quotes.push({ id: int(r.id), number: quoteNumber(int(r.id)), status: r.status, total: Number(r.total), at: r.created_at });
      }
    }
    // The summary card at the top of the side panel; never stops the chat from opening.
    let summary: unknown = null;
    if (!after) { try { summary = await inChatSummary(s, chat); } catch { summary = []; } }
    return { chat: full, summary, messages: (msgs.results as Row[]).map(messageOut).reverse(),
      ticks: (ticks.results as Row[]).map((t) => ({ id: int(t.id), status: t.status, error: t.error, w: String(t.wamid ?? '') })), lead, orders, quotes };
  };

  H.wa_send = async ({ s, body }) => {
    const u = await requirePerm(s, 'whatsapp');
    const b = await body();
    const chat = await chatForUser(s, u, int(b.chat_id));
    const id = await waSendText(s, chat, strIn(b.text ?? '', 4096), int(u.id), true, true, await waTargetWamid(s, chat, int(b.reply_to)));
    await claim(s, chat, u);
    return { message: messageOut(await messageRow(s, id)) };
  };

  // An emoji on a message, like WhatsApp ('' takes the team's reaction away).
  H.wa_react = async ({ s, body }) => {
    const u = await requirePerm(s, 'whatsapp');
    const b = await body();
    const chat = await chatForUser(s, u, int(b.chat_id));
    const emoji = phpTrim(phpStr(b.emoji));
    if (mbLen(emoji) > 8) fail('Choose one emoji.');
    return { message: messageOut(await messageRow(s, await waSendReaction(s, chat, int(b.message_id), emoji, u))) };
  };

  // A file from the team (multipart: chat_id or phone, file, caption).
  H.wa_send_file = async ({ s }) => {
    const u = await requirePerm(s, 'whatsapp');
    let form: FormData;
    try { form = await s.request.formData(); } catch { fail('The upload didn’t finish. Try again.'); return; }
    const f = form!.get('file');
    if (!f || typeof f === 'string') fail('Choose a file.');
    const file = f as File;
    const field = (k: string) => { const v = form!.get(k); return typeof v === 'string' ? v : ''; };
    let chat: Row;
    if (on(field('chat_id'))) chat = await chatForUser(s, u, int(field('chat_id')));
    else {
      const waId = waIdFromPhone(field('phone'));
      const c = waId ? await chatByWaId(s, waId) : null;
      if (!c) fail('This customer hasn’t messaged our WhatsApp number yet, so WhatsApp only allows an approved template. Use “Open WhatsApp” instead.');
      chat = await chatForUser(s, u, int(c!.id));
    }
    const name = file.name.replace(/[/\\:*?"<>|]+/g, '') || 'file';
    const bytes = new Uint8Array(await file.arrayBuffer());
    // From the inbox: instant (🕓 then ✓). From an order or quote page: waits, so the page can say it was sent.
    const id = await waSendFile(s, chat, bytes, sniff(bytes, file.type), [...name].slice(0, 160).join(''), strIn(field('caption'), 1024), int(u.id), on(field('chat_id')), await waTargetWamid(s, chat, int(field('reply_to'))));
    await claim(s, chat, u);
    return { message: messageOut(await messageRow(s, id)) };
  };

  // Products to send in a chat (Active ones), with their price in the chosen language.
  H.wa_products = async ({ s, q }) => {
    await requirePerm(s, 'whatsapp');
    const ar = (q.get('lang') ?? 'ar') !== 'en';
    return { products: (await shopProducts(s)).map((p) => {
      const i = waProductBrief(p, ar);
      return { id: p.id, name: i.title, other: ar ? p.name : (p.nameAr || ''), price: priceText(i, ar), image: p.images?.length ? String(p.images[0]) : '', inStock: i.inStock };
    }) };
  };

  // A customer asked to delete their data: the chat, its messages and files, the profile photo and its lead.
  H.wa_chat_delete = async ({ s, body }) => {
    const u = await requirePerm(s, 'team');
    const c = await chatRow(s, int((await body()).id));
    const files = (await all(s, "SELECT media_path FROM wa_messages WHERE chat_id = ? AND media_path != ''", c.id)).map((r) => String(r.media_path));
    files.push(String(c.avatar ?? ''));
    const st = [
      s.db.prepare('DELETE FROM wa_messages WHERE chat_id = ?').bind(c.id),
      s.db.prepare('DELETE FROM bot_events WHERE chat_id = ?').bind(c.id),
      s.db.prepare('DELETE FROM wa_chats WHERE id = ?').bind(c.id),
    ];
    if (c.lead_id) st.push(s.db.prepare('DELETE FROM leads WHERE id = ?').bind(int(c.lead_id)));
    await s.db.batch(st);
    const keys = files.filter((f) => f !== '' && !f.includes('..')).map((f) => MEDIA_PREFIX + f);
    if (keys.length && s.env.FILES) await s.env.FILES.delete(keys).catch(() => {});
    await logActivity(s, u, 'Deleted a chat and its data (customer’s request)', smNames[smChannel(c)] + ' #' + int(c.id));
    return { ok: true };
  };

  // Replies to suggest for the customer's last message (Chats → 💡); nothing is sent from here.
  H.wa_suggest = async ({ s, q }) => {
    const u = await requirePerm(s, 'whatsapp');
    const chat = await chatForUser(s, u, int(q.get('id')));
    let list: Row[];
    try { list = await botSuggest(s, chat); } catch (e) { console.error('[shop] suggestions: ' + (e instanceof Error ? e.message : String(e))); list = []; }
    return { suggest: list };
  };

  H.wa_send_product = async ({ s, body }) => {
    const u = await requirePerm(s, 'whatsapp');
    const b = await body();
    const chat = await chatForUser(s, u, int(b.chat_id));
    const id = await waSendProduct(s, chat, strIn(b.product_id ?? '', 80), (b.lang ?? 'ar') !== 'en', int(u.id));
    await claim(s, chat, u);
    return { message: messageOut(await messageRow(s, id)) };
  };

  // A payment link for one of this customer's orders, sent in the chat.
  H.wa_pay_link = async ({ s, body }) => {
    const u = await requirePerm(s, 'whatsapp');
    const b = await body();
    const chat = await chatForUser(s, u, int(b.chat_id));
    const o = await first(s, 'SELECT * FROM orders WHERE id = ?', int(b.order_id));
    // Only an order of this customer (same phone number as the chat).
    const ok = !!o && smChannel(chat) === 'wa' && !!phoneKey(String(o.phone ?? '')) && phoneKey(String(o.phone ?? '')) === phoneKey(waLocalPhone(String(chat.wa_id)));
    if (!ok) fail('That order isn’t this customer’s.', 404);
    const why = await payLinkProblem(s, o!);
    if (why) fail(why);
    const numb = orderNumber(int(o!.id));
    const due = round(Number(o!.total) - await orderPaid(s, int(o!.id)), 2);
    const amt = numberFormat(due, due === Math.floor(due) ? 0 : 2);
    const text = '💳 رابط الدفع لطلبك ' + numb + ' — المبلغ ' + amt + ' ج.م\nبالبطاقة أو المحفظة الإلكترونية، دفع آمن عبر Paymob 👇\n' + await payLinkUrl(s, int(o!.id))
      + '\n\nPay for order ' + numb + ' (EGP ' + amt + ') by card or mobile wallet.';
    const id = await waSendText(s, chat, text, int(u.id), false, true);
    await claim(s, chat, u);
    await logActivity(s, u, 'Sent a payment link', numb + ' · EGP ' + amt + ' · WhatsApp ' + waLocalPhone(String(chat.wa_id)));
    return { message: messageOut(await messageRow(s, id)) };
  };

  // Templates for a chat whose 24 hours have passed: each with its filled-in preview, or why it can't be sent.
  H.wa_templates = async ({ s, q }) => {
    const u = await requirePerm(s, 'whatsapp');
    const chat = await chatForUser(s, u, int(q.get('chat_id')));
    return { templates: await waTemplateOptions(s, chat, q.get('lang') === 'en' ? 'en' : 'ar') };
  };
  H.wa_send_template = async ({ s, body }) => {
    const u = await requirePerm(s, 'whatsapp');
    const b = await body();
    const chat = await chatForUser(s, u, int(b.chat_id));
    const id = await waSendTemplate(s, chat, strIn(b.name ?? '', 60), b.lang === 'en' ? 'en' : 'ar', int(u.id));
    await claim(s, chat, u);
    await logActivity(s, u, 'Sent a WhatsApp template', (WA_TEMPLATES[String(b.name)]?.title ?? '') + ' · ' + waLocalPhone(String(chat.wa_id)));
    return { message: messageOut(await messageRow(s, id)) };
  };

  // Settings → WhatsApp → Message templates: status at Meta, and submitting the ones Meta doesn't have.
  H.wa_templates_status = async ({ s }) => { await requirePerm(s, 'backups'); return { templates: await waTemplateStatus(s) }; };
  H.wa_templates_submit = async ({ s }) => {
    const u = await requirePerm(s, 'backups');
    const r = await waTemplatesSubmit(s);
    await logActivity(s, u, 'Submitted WhatsApp templates to Meta', r.sent + ' sent' + (r.errors.length ? ' · ' + r.errors.length + ' failed' : ''));
    return { ...r, templates: await waTemplateStatus(s) };
  };

  H.wa_window = async ({ s, q }) => {
    await requirePerm(s, 'whatsapp');
    const waId = waIdFromPhone(q.get('phone') ?? '');
    const chat = waId ? await chatByWaId(s, waId) : null;
    return { ready: waReady(s), chatId: chat ? int(chat.id) : null, open: chat ? waWindowOpen(chat) : false };
  };

  H.wa_assign = async ({ s, body }) => {
    const u = await requirePerm(s, 'whatsapp');
    const b = await body();
    const chat = await chatForUser(s, u, int(b.chat_id));
    const to = on(b.user_id) ? int(b.user_id) : null;
    const isAll = u.perms.includes('whatsapp_all');
    // Everyone can take an unassigned chat for themselves; only managers move chats between people.
    if (!isAll && !(to === int(u.id) && !chat.assigned_to)) fail('Only a manager can give a chat to someone else.', 403);
    let toName = '';
    if (to) { const r = await first(s, 'SELECT name FROM users WHERE id = ? AND active = 1', to); toName = String(r?.name ?? ''); if (!r || !r.name) fail('Unknown team member.'); }
    await waAssign(s, int(chat.id), to);
    if (to && chat.lead_id) await s.db.prepare('UPDATE leads SET assigned_to = ? WHERE id = ?').bind(to, int(chat.lead_id)).run();
    await logActivity(s, u, 'Chat assigned', smLabel(s, chat, waLocalPhone) + ' → ' + (to ? toName : 'nobody'));
    if (to && to !== int(u.id)) { try { await tgAlertAssigned(s, await chatRow(s, int(chat.id)), to, String(u.name)); } catch { /* best effort */ } }
    return { chat: await chatOut(s, await chatRow(s, int(chat.id))) };
  };

  H.wa_close = async ({ s, body }) => {
    const u = await requirePerm(s, 'whatsapp');
    const b = await body();
    const chat = await chatForUser(s, u, int(b.chat_id));
    const open = on(b.open);
    await s.db.prepare('UPDATE wa_chats SET status = ?, waiting_since = CASE WHEN ? THEN waiting_since ELSE NULL END, unread = CASE WHEN ? THEN unread ELSE 0 END WHERE id = ?')
      .bind(open ? 'open' : 'closed', open ? 1 : 0, open ? 1 : 0, int(chat.id)).run();
    return { chat: await chatOut(s, await chatRow(s, int(chat.id))) };
  };

  // The lead behind a chat: status and a note, from the inbox (also for telesales, for their own chats).
  H.wa_lead = async ({ s, body }) => {
    const u = await requirePerm(s, 'whatsapp');
    const b = await body();
    const chat = await chatForUser(s, u, int(b.chat_id));
    if (!chat.lead_id) fail('This chat has no lead.');
    const status = phpStr(b.status ?? '');
    if (status !== '' && !LEAD_STATUSES.includes(status)) fail('Unknown status.');
    const note = strIn(b.note ?? '', 1000);
    const lead = await first(s, 'SELECT * FROM leads WHERE id = ?', int(chat.lead_id));
    if (!lead) fail('Lead not found.', 404);
    const name = strIn(b.name ?? '', 120);
    if (name !== '') await s.db.prepare('UPDATE leads SET name = ? WHERE id = ?').bind(name, int(lead!.id)).run();
    if (note !== '' || status !== '') await touchLead(s, lead!, note !== '' ? today() + ' · ' + u.name + ': ' + note : '', status !== '' ? status : null, null);
    await logActivity(s, u, 'Updated lead from ' + smNames[smChannel(chat)], lead!.name + (status !== '' ? ' → ' + status : ''));
    return { ok: true };
  };

  // Team member marks themselves away (no new chats handed to them) or back.
  H.wa_away = async ({ s, body }) => {
    const u = await requirePerm(s, 'whatsapp');
    await s.db.prepare('UPDATE users SET wa_away = ? WHERE id = ?').bind(on((await body()).away) ? 1 : 0, int(u.id)).run();
    return { ok: true };
  };

  H.wa_quick_save = async ({ s, body }) => {
    await requirePerm(s, 'whatsapp_all');
    const b = await body();
    const title = strIn(b.title ?? '', 60), text = strIn(b.body ?? '', 2000);
    if (title === '' || text === '') fail('Enter a name and the message.');
    if (on(b.id)) await s.db.prepare('UPDATE wa_quick SET title = ?, body = ? WHERE id = ?').bind(title, text, int(b.id)).run();
    else await s.db.prepare('INSERT INTO wa_quick (title, body, sort) VALUES (?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM wa_quick))').bind(title, text).run();
    return { quick: await quick(s) };
  };
  H.wa_quick_delete = async ({ s, body }) => {
    await requirePerm(s, 'whatsapp_all');
    await s.db.prepare('DELETE FROM wa_quick WHERE id = ?').bind(int((await body()).id)).run();
    return { quick: await quick(s) };
  };

  // Settings page: connection, who takes chats, how long videos are kept, space used.
  H.wa_settings = async ({ s, q }) => {
    await requirePerm(s, 'backups');
    const c = waCfg(s);
    const users = await all(s, 'SELECT id, name, role, wa_agent, wa_away, tg_chat_id FROM users WHERE active = 1 ORDER BY name');
    let info: unknown = null, error = '', live: Row | null = null;
    const test = on(q.get('test'));
    if (test && c.token && c.phone) {
      live = await waLiveStatus(s);
      info = live.number;
      error = live.errors[0] ?? '';
    }
    const chats = await first(s, "SELECT COUNT(*) AS n FROM wa_chats WHERE channel = 'wa'");
    return { token: c.token !== '', phoneId: c.phone !== '', appSecret: c.appSecret !== '', verifyToken: c.verify !== '',
      ready: waReady(s), live, lastWebhook: await waSetting(s, 'last_webhook', null), lastRejected: await waSetting(s, 'last_rejected', null), lastNote: await waSetting(s, 'last_note', null),
      webhook: s.site + '/api/whatsapp-webhook.php', info, error,
      users: users.map((r) => ({ id: int(r.id), name: r.name, role: r.role, agent: !!int(r.wa_agent), away: !!int(r.wa_away), telegram: !!r.tg_chat_id })),
      telegram: tgReady(s), tgCron: tgReady(s) ? await tgCronUrl(s) : null, tgLastCron: await waSetting(s, 'tg_cron_at', null),
      tgRemindManagers: !!(await waSetting(s, 'tg_remind_managers', true)), tgDaily: !!(await waSetting(s, 'tg_daily', true)), videoDays: int(await waSetting(s, 'video_days', 90)),
      storage: await waStorageBytes(s), diskFree: null,
      chats: int(chats?.n), social: await smStatus(s, test) };
  };

  // Settings → Instagram & Messenger → Connect: Meta starts sending the Page's and Instagram's messages here.
  H.sm_subscribe = async ({ s, body }) => {
    const u = await requirePerm(s, 'backups');
    if (!smReady(s)) fail('Add the Page id and Page access key to api/config.local.php first.');
    const pg = await smSubscribe(s, phpStr((await body()).page ?? '').replace(/\D/g, ''));
    await logActivity(s, u, 'Connected Instagram and Messenger messages', pg.label);
    return { social: await smStatus(s, true) };
  };

  // Settings → Chat bot: its menu and answers, trying it, saving.
  H.bot_settings = async ({ s }) => { await requirePerm(s, 'backups'); return botSettingsOut(s); };
  H.bot_try = async ({ s, body }) => { await requirePerm(s, 'backups'); return botTry(s, await body()); };

  // Settings → Chat bot → AI answers: on/off and monthly limit, and a test question.
  H.ai_save = async ({ s, body }) => {
    const u = await requirePerm(s, 'backups');
    await aiSave(s, await body());
    delete s.memo.aiReady;
    await logActivity(s, u, 'Updated AI answers', (await aiSettings(s)).on ? 'on' : 'off');
    return { ai: await aiStatus(s) };
  };
  H.ai_test = async ({ s, body }) => {
    await requirePerm(s, 'backups');
    return { ...(await aiTest(s, strIn((await body()).q ?? '', 500))), ai: await aiStatus(s) };
  };
  H.bot_save = async ({ s, body }) => {
    const u = await requirePerm(s, 'backups');
    await botSave(s, await body());
    await logActivity(s, u, 'Updated the chat bot', (await botCfg(s)).on ? 'on' : 'off');
    return botSettingsOut(s);
  };

  // Settings → Order updates: WhatsApp messages when an order ships, goes out, fails or arrives.
  H.ou_settings = async ({ s }) => { await requirePerm(s, 'backups'); return ouSettingsOut(s); };
  H.ou_save = async ({ s, body }) => {
    const u = await requirePerm(s, 'backups');
    await ouSave(s, await body());
    await logActivity(s, u, 'Updated order updates on WhatsApp', (await ouCfg(s)).on ? 'on' : 'off');
    return ouSettingsOut(s);
  };

  // Chat insights: the page, the Excel sheet, the weekly Telegram report.
  H.insights = async ({ s, q }) => { await requirePerm(s, 'whatsapp_all'); return insights(s, q.has('days') ? int(q.get('days')) : 30); };
  H.insights_xlsx = async ({ s, q }) => {
    const u = await requirePerm(s, 'whatsapp_all');
    const days = Math.max(1, Math.min(365, q.has('days') ? int(q.get('days')) : 30));
    const data = await inWorkbook(s, days);
    await logActivity(s, u, 'Downloaded the chats sheet', days + ' days');
    const headers = new Headers({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="where-to-spot-chats-' + new Date().toISOString().slice(0, 10) + '.xlsx"', 'Content-Length': String(data.length) });
    for (const c of s.cookies) headers.append('Set-Cookie', c);
    return new Response(data, { headers });
  };
  H.insights_weekly = async ({ s, body }) => {
    const u = await requirePerm(s, 'backups');
    const b = await body();
    if (b.on !== undefined && b.on !== null) await waSetSetting(s, 'tg_weekly', on(b.on));
    if (on(b.test)) {
      if (!u.tg_chat_id) fail('Connect Telegram first (✈️ in the Chats inbox).');
      if (!(await tgSendUser(s, u, await inWeeklyText(s)))) fail('Telegram didn’t deliver it. Connect Telegram again.');
    }
    return { weekly: !!(await waSetting(s, 'tg_weekly', true)) };
  };

  // Settings → Automatic messages.
  H.au_settings = async ({ s }) => { await requirePerm(s, 'backups'); return auSettingsOut(s); };
  H.au_save = async ({ s, body }) => {
    const u = await requirePerm(s, 'backups');
    await auSave(s, await body());
    await logActivity(s, u, 'Updated automatic messages');
    return auSettingsOut(s);
  };

  // Going live: register the number with Cloud API (its two-step PIN), and subscribe the app to the WhatsApp account.
  H.wa_register = async ({ s, body }) => {
    const u = await requirePerm(s, 'backups');
    const pin = phpStr((await body()).pin ?? '').replace(/\D/g, '');
    if (pin.length !== 6) fail('Enter the six-digit PIN.');
    await waGraph(s, 'POST', '/' + encodeURIComponent(waCfg(s).phone) + '/register', { messaging_product: 'whatsapp', pin });
    await logActivity(s, u, 'Registered the WhatsApp number');
    return { ok: true };
  };
  H.wa_subscribe = async ({ s, body }) => {
    const u = await requirePerm(s, 'backups');
    const id = phpStr((await body()).waba ?? '').replace(/\D/g, '');
    if (id === '') fail('No WhatsApp account to connect.');
    await waGraph(s, 'POST', '/' + id + '/subscribed_apps');
    await logActivity(s, u, 'Connected the WhatsApp webhook');
    return { ok: true };
  };
  H.wa_settings_save = async ({ s, body }) => {
    const u = await requirePerm(s, 'backups');
    const b = await body();
    if (b.video_days !== undefined && b.video_days !== null) await waSetSetting(s, 'video_days', Math.max(0, Math.min(3650, int(b.video_days))));
    if (b.tg_remind_managers !== undefined && b.tg_remind_managers !== null) await waSetSetting(s, 'tg_remind_managers', on(b.tg_remind_managers));
    if (b.tg_daily !== undefined && b.tg_daily !== null) await waSetSetting(s, 'tg_daily', on(b.tg_daily));
    const agents = Array.isArray(b.agents) ? b.agents : Object.values(b.agents ?? {});
    if (agents.length) await s.db.batch(agents.map((a: Row) => s.db.prepare('UPDATE users SET wa_agent = ?, wa_away = ? WHERE id = ?').bind(on(a?.agent) ? 1 : 0, on(a?.away) ? 1 : 0, int(a?.id))));
    await logActivity(s, u, 'Updated WhatsApp settings');
    return { ok: true };
  };

  // An Instagram / Messenger customer's profile photo (our copy).
  H.wa_avatar = async ({ s, q }) => {
    const u = await requirePerm(s, 'whatsapp');
    const c = await chatForUser(s, u, int(q.get('id')));
    const path = String(c.avatar ?? '');
    if (path === '' || path.includes('..')) fail('No photo.', 404);
    const head = s.env.FILES ? await s.env.FILES.head(MEDIA_PREFIX + path) : null;
    if (!head) fail('No photo.', 404);
    return serveMedia(s, path, head!.httpMetadata?.contentType || 'image/jpeg', null, 'private, max-age=2592000');
  };

  // A photo, video, voice note or document from a chat — only for the team, never public.
  H.wa_media = async ({ s, q }) => {
    const u = await requirePerm(s, 'whatsapp');
    const m = await messageRow(s, int(q.get('id')));
    await chatForUser(s, u, int(m.chat_id));
    const path = String(m.media_path ?? '');
    if (path === '' || path.includes('..')) fail('This file is no longer available.', 404);
    const mime = String(m.media_mime || 'application/octet-stream');
    const dl = on(q.get('download')) || !/^(image|video|audio)\/|^application\/pdf$/.test(mime);
    const fname = encodeURIComponent(String(m.media_name || path.split('/').pop())).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    return serveMedia(s, path, mime, (dl ? 'attachment' : 'inline') + '; filename="' + fname + '"', 'private, max-age=86400');
  };
}

// finfo's view of an upload: the browser's type, or the file's first bytes when the browser didn't say.
function sniff(b: Uint8Array, given: string): string {
  const at = (i: number, ...v: number[]) => v.every((x, j) => b[i + j] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  if (at(0, 0x4f, 0x67, 0x67, 0x53)) return 'audio/ogg';
  if (at(0, 0x49, 0x44, 0x33) || at(0, 0xff, 0xfb)) return 'audio/mpeg';
  if (at(4, 0x66, 0x74, 0x79, 0x70)) return at(8, 0x4d, 0x34, 0x41) ? 'audio/x-m4a' : at(8, 0x33, 0x67, 0x70) ? 'video/3gpp' : at(8, 0x71, 0x74) ? 'video/quicktime' : 'video/mp4';
  return given || 'application/octet-stream';
}

void mediaBucket;
