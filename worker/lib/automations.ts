// Messages that go out by themselves (Settings → Automatic messages), each off until switched on: port of api/automations.php.
//  Follow-up    a customer who got prices or a product link and went quiet gets one nudge, inside the free 24-hour window.
//  After hours  a message for the team outside working hours gets "we'll reply at 10" (once every 12 hours).
//  Reorder      coffee and skincare run out: a set number of days after delivery, an email and (if on) a WhatsApp template.
//  Cart         a checkout left without ordering: an email with the "complete your order" link, and WhatsApp.
// What was sent is kept in auto_sent (one row per message), so nothing goes twice.
import { mbLen, phpTrim, validEmail } from './php';
import type { Row } from './catalog';
import { loadProducts } from './catalog';
import { opsError, touchLead, phoneKey, strIn, nowUnix, today, type Shop } from './shop';
import { utcStamp, cairoDay, addDays } from './time';
import { fail } from './team';
import { productUrl } from './seo';
import { sendMailLater, emailShell, btn, h } from './mail';
import { waSetting, waSetSetting, waReady, waIdFromPhone, waLocalPhone, chatByWaId, waWindowOpen, waSendText, waSendTemplateFilled } from './wa';
import { smChannel, smShopChat } from './social';
import { botCfg, botFill, botSend, botMark, botLang } from './bot';
import { OU_VIA } from './order-updates';
import { draftResumeUrl } from './drafts';

const AU_FOLLOW_VIA = '⏰ Follow-up';
const AU_AWAY_VIA = '🌙 After hours';
const AU_CART_VIA = '🛒 Cart reminder';
const AU_REORDER_VIA = '🔁 Reorder reminder';

export function auDefaults(): Row {
  return {
    followup: { on: false, hours: 3, team: true,
      text: { ar: 'لسه معانا؟ 😊\nلو حابب تكمل، تقدر تطلب من هنا في دقيقة: {shop}\nولو عندك أي سؤال، اختار من القائمة أو اكتبلنا.',
        en: 'Still with us? 😊\nIf you’d like to go ahead, you can order here in a minute: {shop}\nAny question, pick from the menu or just write to us.' } },
    hours: { on: false, days: [0, 1, 2, 3, 4, 6], from: '10:00', to: '22:00',
      text: { ar: 'شكرًا لرسالتك 🌙\nفريقنا متاح {hours}، وهنرد عليك أول ما نبدأ.', en: 'Thanks for your message 🌙\nOur team is available {hours}, and we’ll reply as soon as we’re back.' } },
    reorder: { on: false, cats: { coffee: 30, cosmetics: 60 }, wa: false },
    cart: { on: false, wa: false },
  };
}

export async function auCfg(s: Shop): Promise<Row> {
  const d = auDefaults();
  const v = await waSetting<Row>(s, 'auto', null);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return d;
  for (const [k, def] of Object.entries(d)) {
    const x = v[k];
    if (x && typeof x === 'object') for (const kk of Object.keys(def)) if (kk in x) (def as Row)[kk] = x[kk];
  }
  return d;
}

async function auSent(s: Shop, kind: string, ref: string, how: string, chat: Row | null = null): Promise<void> {
  await s.db.prepare("INSERT INTO auto_sent (kind, ref, how, chat_id, created_at) VALUES (?, ?, ?, ?, datetime('now'))").bind(kind, ref, how, chat ? Math.trunc(Number(chat.id)) : null).run();
}

async function auWasSent(s: Shop, kind: string, ref: string, since = ''): Promise<boolean> {
  const st = since !== '' ? s.db.prepare('SELECT 1 AS x FROM auto_sent WHERE kind = ? AND ref = ? AND created_at > ? LIMIT 1').bind(kind, ref, since)
    : s.db.prepare('SELECT 1 AS x FROM auto_sent WHERE kind = ? AND ref = ? LIMIT 1').bind(kind, ref);
  return !!(await st.first());
}

// Cairo's clock: weekday (0 = Sunday), "HH:MM", hour.
function cairoNow(d = new Date()): { w: number; hm: string; hour: number; dow: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  return { w: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), hm: String(hour).padStart(2, '0') + ':' + p.minute, hour, dow: p.weekday };
}

// Follow-ups and reorder reminders due right now (cheap when there's nothing to do). Run by the cron.
export async function auDue(s: Shop): Promise<void> {
  const cfg = await auCfg(s);
  if (cfg.followup.on) { try { await auFollowupsDue(s, cfg.followup); } catch (e) { await opsError(s, 'Chat bot', 'Follow-up messages could not be checked', e); } }
  if (cfg.reorder.on && Math.trunc(Number(await waSetting(s, 'au_reorder_run', 0))) < nowUnix() - 3600) {
    await waSetSetting(s, 'au_reorder_run', nowUnix());
    try { await auReorderDue(s, cfg.reorder); } catch (e) { await opsError(s, 'Chat bot', 'Reorder reminders could not be checked', e); }
  }
}

// ---------- follow-up ----------

// Chats where our last message was a while ago, the customer hasn't answered, and the free window is still open.
async function auFollowupsDue(s: Shop, c: Row): Promise<void> {
  const hours = Math.max(1, Math.min(20, Math.trunc(Number(c.hours)) || 0));
  const { results } = await s.db.prepare(`SELECT * FROM wa_chats WHERE status = 'open' AND last_dir = 'out' AND waiting_since IS NULL AND last_in_at IS NOT NULL
    AND last_in_at > datetime('now', '-23 hours') AND (last_out_at <= datetime('now', ?) OR (last_in_at <= datetime('now', '-22 hours') AND last_out_at <= datetime('now', '-30 minutes')))
    ORDER BY last_out_at LIMIT 20`).bind('-' + hours + ' hours').all<Row>();
  let sent = 0;
  for (const chat of results) {
    if (sent >= 3) break; // a few per run (the cron runs every minute), to stay within one run's database calls
    if ((await auFollowupSkip(s, chat, c)) !== '') continue;
    const lang = ['ar', 'en'].includes(chat.bot_lang) ? chat.bot_lang : 'ar';
    const text = await botFill(s, String(c.text[lang]), lang === 'ar');
    const bot = await botCfg(s);
    // With the bot's menu when the bot is on for this app, so one tap answers the next question.
    if (bot.on && bot.channels?.[smChannel(chat)]) await botSend(s, chat, text, true, lang, bot, AU_FOLLOW_VIA);
    else await botMark(s, await waSendText(s, chat, text, null, true, true), AU_FOLLOW_VIA);
    await auSent(s, 'followup', String(chat.id), chat.bot === 'on' ? 'bot' : 'team', chat);
    sent++;
  }
}

// '' = send. Only once per conversation, after we talked prices, never after they ordered or the lead was closed.
async function auFollowupSkip(s: Shop, chat: Row, c: Row): Promise<string> {
  if (!smShopChat(s, chat)) return 'other brand';
  if (await auWasSent(s, 'followup', String(chat.id), String(chat.last_in_at))) return 'sent';
  if (chat.bot !== 'on' && !c.team) return 'team chat';
  const last = await s.db.prepare("SELECT meta FROM wa_messages WHERE chat_id = ? AND dir = 'out' ORDER BY id DESC LIMIT 1").bind(Math.trunc(Number(chat.id))).first<Row>();
  let via = '';
  try { via = String(JSON.parse(String(last?.meta ?? ''))?.via ?? ''); } catch { /* none */ }
  if ([AU_FOLLOW_VIA, AU_AWAY_VIA, OU_VIA, AU_CART_VIA, AU_REORDER_VIA].includes(via)) return 'last was automatic';
  // We sent a price, a product or the shop's link since the conversation started.
  let host = 'wheretospot.com';
  try { host = new URL(s.env.SITE_URL).hostname || host; } catch { /* default */ }
  if (!(await s.db.prepare("SELECT 1 AS x FROM wa_messages WHERE chat_id = ? AND dir = 'out' AND created_at > datetime(?, '-24 hours') AND (body LIKE '%ج.م%' OR body LIKE '%EGP%' OR body LIKE ?) LIMIT 1")
    .bind(Math.trunc(Number(chat.id)), chat.last_in_at, '%' + host + '%').first())) return 'no prices';
  if (chat.lead_id) {
    const l = await s.db.prepare('SELECT status FROM leads WHERE id = ?').bind(Math.trunc(Number(chat.lead_id))).first<Row>();
    if (['Won', 'Lost'].includes(l?.status)) return 'lead closed';
  }
  const key = smChannel(chat) === 'wa' ? phoneKey(waLocalPhone(String(chat.wa_id))) : null;
  if (key && await s.db.prepare("SELECT 1 AS x FROM orders WHERE REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', '') LIKE ? AND created_at > datetime(?, '-24 hours') LIMIT 1").bind('%' + key, chat.last_in_at).first()) return 'ordered';
  return '';
}

// ---------- after hours ----------

// Outside working hours (Cairo time)? Hours like 10:00–22:00; 22:00–02:00 runs past midnight.
export function auClosed(hrs: Row, now = cairoNow()): boolean {
  if (!hrs.on) return false;
  const t = now.hm;
  const from = String(hrs.from), to = String(hrs.to);
  const day = now.w;
  const days = (Array.isArray(hrs.days) ? hrs.days : Object.values(hrs.days ?? {})).map((x: unknown) => x);
  const has = (d: number) => days.some((x: unknown) => x === d); // PHP in_array(..., true): ints only
  if (from <= to) return !has(day) || t < from || t >= to;
  // Past midnight: the early hours belong to the day before.
  if (t < to) return !has((day + 6) % 7);
  return !has(day) || t < from;
}

export function auHoursText(hrs: Row, ar: boolean): string {
  const days = (Array.isArray(hrs.days) ? hrs.days : Object.values(hrs.days ?? {})).map((x: unknown) => Math.trunc(Number(x)) || 0).sort((a: number, b: number) => a - b);
  const names = ar ? ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'] : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const off = [0, 1, 2, 3, 4, 5, 6].filter((d) => !days.includes(d));
  const time = ar ? 'من ' + hrs.from + ' لحد ' + hrs.to : 'from ' + hrs.from + ' to ' + hrs.to;
  if (!off.length) return time + (ar ? ' كل يوم' : ' every day');
  return time + (ar ? ' (ما عدا ' : ' (except ') + off.map((d) => names[d]).join(ar ? ' و' : ' and ') + ')';
}

// A message for the team arrived (the bot didn't take it): outside hours, say when we'll answer.
async function auAfterHours(s: Shop, chat: Row): Promise<void> {
  const hrs = (await auCfg(s)).hours;
  if (!smShopChat(s, chat)) return; // the shop's hours and wording, not our other brands'
  if (!auClosed(hrs) || !waWindowOpen(chat)) return;
  if (await auWasSent(s, 'away', String(chat.id), utcStamp(new Date((nowUnix() - 12 * 3600) * 1000)))) return;
  // Someone from the team is answering anyway (late shift).
  if (await s.db.prepare("SELECT 1 AS x FROM wa_messages WHERE chat_id = ? AND dir = 'out' AND user_id IS NOT NULL AND created_at > datetime('now', '-60 minutes') LIMIT 1").bind(Math.trunc(Number(chat.id))).first()) return;
  const last = await s.db.prepare("SELECT body FROM wa_messages WHERE chat_id = ? AND dir = 'in' AND kind = 'text' ORDER BY id DESC LIMIT 1").bind(Math.trunc(Number(chat.id))).first<Row>();
  const lang = ['ar', 'en'].includes(chat.bot_lang ?? '') ? chat.bot_lang : botLang(String(last?.body ?? ''), chat);
  const text = String(hrs.text[lang]).split('{hours}').join(auHoursText(hrs, lang === 'ar'));
  await botMark(s, await waSendText(s, chat, text, null, false, true), AU_AWAY_VIA);
  await auSent(s, 'away', String(chat.id), 'text', chat);
}

export async function auAfterHoursSafe(s: Shop, chat: Row): Promise<void> {
  try { await auAfterHours(s, chat); }
  catch (e) { await opsError(s, 'Chat bot', 'The after-hours reply could not be sent', e); }
}

// ---------- WhatsApp to someone who may not have written: free text if the chat is open, else a template ----------

async function auWhatsapp(s: Shop, phone: string, text: string, via: string, templates: boolean, tpl: string, tplVals: string[], btnVal: string | null, ar: boolean, name: string): Promise<[string, Row | null]> {
  const waId = waReady(s) ? waIdFromPhone(phone) : null;
  if (!waId) return ['', null];
  let chat = await chatByWaId(s, waId);
  if (chat && waWindowOpen(chat)) {
    await botMark(s, await waSendText(s, chat, text, null, true, true), via);
    return ['text', chat];
  }
  if (!templates) return ['', chat];
  const lang = ar ? 'ar' : 'en';
  const seen = ((await waSetting(s, 'templates_seen', [])) ?? []) as Row;
  if ((seen[tpl + '|' + lang]?.status ?? '') !== 'APPROVED') return ['', chat];
  if (!chat) {
    await s.db.prepare("INSERT INTO wa_chats (wa_id, name, lead_id, status, created_at) VALUES (?, ?, (SELECT id FROM leads WHERE phone_key = ? ORDER BY id LIMIT 1), 'closed', datetime('now'))")
      .bind(waId, name, phoneKey(waLocalPhone(waId))).run();
    chat = (await chatByWaId(s, waId))!;
  }
  await botMark(s, await waSendTemplateFilled(s, chat, tpl, lang, tplVals, btnVal, null), via);
  return ['template', chat];
}

function auFirst(name: string, ar: boolean): string {
  const first = phpTrim(name).split(/\s+/u)[0] ?? '';
  return mbLen(first) > 1 && !/\d/.test(first) ? first : ar ? 'حضرتك' : 'there';
}

// ---------- abandoned checkout ----------

const cartText = (items: Row[]): string => items.map((i) => i.qty + '× ' + i.name).join(', ');

// Called by abandonedDue() when a draft becomes a lead.
export async function auCart(s: Shop, d: Row, leadId: number): Promise<void> {
  const c = (await auCfg(s)).cart;
  if (!c.on || await auWasSent(s, 'cart', String(d.id))) return;
  const ar = d.lang === 'ar';
  const url = draftResumeUrl(s, String(d.token));
  const first = auFirst(String(d.name ?? ''), ar);
  let items: Row[] = [];
  try { items = JSON.parse(String(d.items)) || []; } catch { /* none */ }
  const cart = cartText(items);
  const text = (ar ? 'أهلًا ' : 'Hi ') + first + ' 👋\n' + (ar ? 'لاحظنا إن طلبك ما كملش 🛒 (' + cart + ')\nتقدر تكمله من هنا في دقيقة، والسلة زي ما سبتها: ' + url + '\nلو عندك أي سؤال، رد علينا هنا.'
    : 'Looks like your order wasn’t finished 🛒 (' + cart + ')\nYou can complete it here in a minute, with your cart just as you left it: ' + url + '\nAny question, just reply here.');
  const [how, chat] = await auWhatsapp(s, String(d.phone ?? ''), text, AU_CART_VIA, !!c.wa, 'wts_cart_reminder', [first], String(d.token), ar, String(d.name ?? ''));
  let mailed = false;
  if (validEmail(String(d.email ?? ''))) {
    const inner = '<p style="font-size:15px;line-height:1.7">' + (ar ? 'أهلًا ' + h(first) + ' 👋<br>طلبك لسه مستنيك: <b>' + h(cart) + '</b>. تقدر تكمله في دقيقة، والسلة زي ما سبتها.'
      : 'Hi ' + h(first) + ' 👋<br>Your order is still waiting: <b>' + h(cart) + '</b>. You can complete it in a minute, with your cart just as you left it.') + '</p>'
      + '<p style="text-align:center;margin:22px 0">' + btn(url, ar ? '🛒 كمّل طلبك' : '🛒 Complete your order') + '</p>';
    sendMailLater(s, [String(d.email)], ar ? 'طلبك لسه مستنيك 🛒' : 'Your cart is waiting 🛒', emailShell(s, ar ? 'كمّل طلبك' : 'Complete your order', inner, 'customer'), (ar ? 'كمّل طلبك: ' : 'Complete your order: ') + url);
    mailed = true;
  }
  if (how === '' && !mailed) return;
  await auSent(s, 'cart', String(d.id), phpTrim(how + (mailed ? ' email' : '')), chat);
  // The reminder went out: the team follows up tomorrow if they still haven't ordered.
  const lead = await s.db.prepare('SELECT * FROM leads WHERE id = ?').bind(leadId).first<Row>();
  if (lead) {
    await touchLead(s, lead, today() + ' · 🛒 Cart reminder sent automatically (' + phpTrim((how !== '' ? 'WhatsApp' : '') + (mailed ? (how !== '' ? ' + ' : '') + 'email' : '')) + ')', null, null);
    await s.db.prepare('UPDATE leads SET follow_up = ? WHERE id = ?').bind(addDays(today(), 1), leadId).run();
  }
}

// ---------- reorder ----------

// Delivered orders with a product from a reorder category, its days passed, and no newer order of that category.
async function auReorderDue(s: Shop, c: Row): Promise<void> {
  const now = cairoNow();
  if (now.hour < 10 || now.hour >= 21) return; // daytime only
  const cats = Object.entries(c.cats && typeof c.cats === 'object' ? c.cats : {}).map(([k, v]) => [k, Math.trunc(Number(v)) || 0] as [string, number]).filter(([, v]) => v);
  if (!cats.length) return;
  const catOf = new Map<string, string>();
  const names = new Map<string, [string, string, boolean]>();
  for (const p of await loadProducts(s.db, false)) { catOf.set(p.id, p.cat); names.set(p.id, [p.nameAr || p.name, p.name, p.status === 'Active']); }
  let sent = 0;
  for (const [cat, days] of cats) {
    const { results } = await s.db.prepare("SELECT * FROM orders WHERE status = 'Delivered' AND delivered_at <= datetime('now', ?) AND delivered_at > datetime('now', ?) ORDER BY delivered_at LIMIT 60")
      .bind('-' + days + ' days', '-' + (days + 14) + ' days').all<Row>();
    for (const o of results) {
      if (sent >= 3) return; // a few per run (PHP: 15 an hour), to stay within one run's database calls
      if (await auWasSent(s, 'reorder', o.id + ':' + cat)) continue;
      let pid: string | null = null;
      let items: Row[] = [];
      try { items = JSON.parse(String(o.items)) || []; } catch { /* none */ }
      for (const it of items) if ((catOf.get(it.id ?? '') ?? '') === cat && names.get(it.id)?.[2]) { pid = String(it.id); break; }
      if (!pid || await auReordered(s, o, cat, catOf)) continue;
      await auReorderSend(s, o, pid, names.get(pid)!, !!c.wa, cat);
      sent++;
    }
  }
}

// Ordered from that category again since (same phone or email): no reminder needed.
async function auReordered(s: Shop, o: Row, cat: string, catOf: Map<string, string>): Promise<boolean> {
  const pk = phoneKey(String(o.phone ?? ''));
  const { results } = await s.db.prepare("SELECT phone, email, items FROM orders WHERE id > ? AND status NOT IN ('Cancelled')").bind(Math.trunc(Number(o.id))).all<Row>();
  for (const n of results) {
    const same = (pk && phoneKey(String(n.phone ?? '')) === pk) || (o.email !== '' && String(n.email ?? '').toLowerCase() === String(o.email ?? '').toLowerCase());
    if (!same) continue;
    let items: Row[] = [];
    try { items = JSON.parse(String(n.items)) || []; } catch { /* none */ }
    for (const it of items) if ((catOf.get(it.id ?? '') ?? '') === cat) return true;
  }
  return false;
}

async function auReorderSend(s: Shop, o: Row, pid: string, name: [string, string, boolean], wa: boolean, cat: string): Promise<void> {
  const ar = (o.lang ?? '') !== 'en';
  const first = auFirst(String(o.customer ?? ''), ar);
  const title = ar ? name[0] : name[1];
  const url = productUrl({ db: s.db, base: s.env.SITE_URL }, pid, ar);
  const text = ar ? 'أهلًا ' + first + ' 👋\nقرّبت تخلص ' + title + '؟ تقدر تطلبها تاني من هنا في دقيقة: ' + url
    : 'Hi ' + first + ' 👋\nRunning low on ' + title + '? You can order it again here in a minute: ' + url;
  const [how, chat] = wa ? await auWhatsapp(s, String(o.phone ?? ''), text, AU_REORDER_VIA, true, 'wts_reorder', [first, title], pid, ar, String(o.customer ?? '')) : ['', null] as [string, Row | null];
  let mailed = false;
  if (validEmail(String(o.email ?? ''))) {
    const inner = '<p style="font-size:15px;line-height:1.7">' + (ar ? 'أهلًا ' + h(first) + ' 👋<br>قرّبت تخلص <b>' + h(title) + '</b>؟ اطلبها تاني في دقيقة، وتوصلك خلال 2–5 أيام.'
      : 'Hi ' + h(first) + ' 👋<br>Running low on <b>' + h(title) + '</b>? Order it again in a minute; it reaches you in 2–5 days.') + '</p>'
      + '<p style="text-align:center;margin:22px 0">' + btn(url, ar ? 'اطلب تاني' : 'Order again') + '</p>';
    sendMailLater(s, [String(o.email)], ar ? 'قرّبت تخلص ' + title + '؟' : 'Running low on ' + title + '?', emailShell(s, ar ? 'اطلب تاني' : 'Order again', inner, 'customer'), (ar ? 'اطلب تاني: ' : 'Order again: ') + url);
    mailed = true;
  }
  await auSent(s, 'reorder', o.id + ':' + cat, phpTrim(how + (mailed ? ' email' : '')) || 'nothing', chat);
}

// ---------- Settings → Automatic messages ----------

export async function auSettingsOut(s: Shop): Promise<Row> {
  const seen = ((await waSetting(s, 'templates_seen', [])) ?? []) as Row;
  const tpl: Row = {};
  for (const [k, n] of Object.entries({ cart: 'wts_cart_reminder', reorder: 'wts_reorder' })) tpl[k] = { ar: seen[n + '|ar']?.status ?? 'NOT_SUBMITTED', en: seen[n + '|en']?.status ?? 'NOT_SUBMITTED' };
  const [week, cats] = await s.db.batch([
    s.db.prepare("SELECT kind, COUNT(*) AS n FROM auto_sent WHERE created_at > datetime('now', '-7 days') AND how != 'nothing' GROUP BY kind"),
    s.db.prepare('SELECT key FROM categories ORDER BY sort'),
  ]);
  const w = new Map<string, number>();
  for (const r of week.results as Row[]) w.set(String(r.kind), Math.trunc(Number(r.n)));
  const cfg = await auCfg(s);
  const now = cairoNow();
  return { cfg, defaults: auDefaults(), templates: tpl, week: w, cats: (cats.results as Row[]).map((r) => r.key),
    closedNow: auClosed({ ...cfg.hours, on: true }, now), cairo: now.dow + ' ' + now.hm };
}

export async function auSave(s: Shop, b: Row): Promise<void> {
  const d = auDefaults();
  const two = (v: Row | undefined, max: number) => ({ ar: strIn(v?.ar ?? '', max), en: strIn(v?.en ?? '', max) });
  const time = (v: unknown, def: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v ?? '')) ? String(v) : def);
  const on = (v: unknown) => !(v === undefined || v === null || v === false || v === 0 || v === '' || v === '0' || (Array.isArray(v) && !v.length));
  const obj = (v: unknown): Row => (v && typeof v === 'object' ? (v as Row) : {});
  const f = obj(b.followup), hh = obj(b.hours), r = obj(b.reorder), c = obj(b.cart);
  const daysIn = Array.isArray(hh.days) ? hh.days : Object.values(obj(hh.days));
  const days: number[] = [];
  for (const x of daysIn) { const n = Math.trunc(Number(x)) || 0; if (n >= 0 && n <= 6 && !days.includes(n)) days.push(n); }
  const cfg: Row = {
    followup: { on: on(f.on), hours: Math.max(1, Math.min(20, Math.trunc(Number(f.hours ?? 3)) || 0)), team: on(f.team), text: two(f.text, 900) },
    hours: { on: on(hh.on), days, from: time(hh.from, '10:00'), to: time(hh.to, '22:00'), text: two(hh.text, 900) },
    reorder: { on: on(r.on), cats: new Map<string, number>(), wa: on(r.wa) },
    cart: { on: on(c.on), wa: on(c.wa) },
  };
  for (const k of ['followup', 'hours']) for (const l of ['ar', 'en']) if (cfg[k].text[l] === '') cfg[k].text[l] = d[k].text[l];
  if (cfg.hours.on && !cfg.hours.days.length) fail('Pick at least one working day.');
  if (cfg.hours.from === cfg.hours.to) fail('Working hours start and end at the same time.');
  const known = ((await s.db.prepare('SELECT key FROM categories').all<Row>()).results).map((x) => x.key);
  for (const [cat, dd] of Object.entries(obj(r.cats))) if (known.includes(cat) && Math.trunc(Number(dd)) > 0) cfg.reorder.cats.set(cat, Math.min(365, Math.trunc(Number(dd))));
  await waSetSetting(s, 'auto', cfg);
}

void cairoDay;
