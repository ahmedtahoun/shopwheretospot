// Chat insights (dashboard → Chat insights, the summary on each chat, the Excel sheet, the weekly Telegram report):
// port of api/insights.php. Everything comes from what the inbox already keeps: messages, the bot's steps, automatic
// messages, leads and orders. No AI: a chat's topics are the bot's menu items it tapped or whose keywords it typed, and
// "phrases" are the customers' most repeated 2–3 word pieces, counted once per chat.
// A chat counts as converted when an order with the same phone number came in after its first message of the period
// (WhatsApp), or its lead is Won (Instagram / Messenger have no phone number).
import { mbSubstr, mbLen, numberFormat, round, phpTrim, esc } from './php';
import { loadProducts, type Row } from './catalog';
import { orderNumber, phoneKey, nowUnix, type Shop } from './shop';
import { parseUtc, utcStamp } from './time';
import { waSetting, waSetSetting, waLocalPhone } from './wa';
import { smChannel, smLabel, smNames } from './social';
import { botCfg, botMatch, botNorm, botWords } from './bot';
import { tgManagers, tgSendUser, tgH, tgReady } from './telegram';

const IN_STOP = 'و, في, من, على, عن, الى, ال, يا, انا, انت, ده, دي, دا, اللي, هو, هي, مع, ايه, او, لو, كده, بس, عشان, علشان, لا, اه, ايوه, ممكن, عايز, عاوز, عايزه, محتاج, حضرتك, السلام, عليكم, اهلا, مرحبا, شكرا, تمام, ok, okay, the, a, an, i, you, is, are, to, of, for, and, in, on, it, me, my, do, does, can, please, hi, hello, thanks';

export function inRange(days: number): [string, string, number] {
  days = Math.max(1, Math.min(365, Math.trunc(days) || 0));
  return [utcStamp(new Date((nowUnix() - days * 86400) * 1000)), utcStamp(new Date()), days];
}

const ts = (s: string): number => parseUtc(s).getTime() / 1000;
const quote = (t: string) => t.replace(/[.\\+*?[^\]$(){}=!<>|:\-#/]/g, '\\$&');

// The facts of every chat with a customer message in the period, and the raw messages behind the page.
async function inCollect(s: Shop, from: string, to: string, chatId: number | null = null): Promise<[Map<number, Row>, Map<number, Row[]>]> {
  const cfg = await botCfg(s);
  const items = new Map<string, Row>();
  for (const it of Array.isArray(cfg.items) ? cfg.items : []) if (it?.id) items.set(it.id, it);
  const where = chatId ? 'c.id = ?' : "c.id IN (SELECT DISTINCT chat_id FROM wa_messages WHERE dir = 'in' AND created_at BETWEEN ? AND ?)";
  const st = s.db.prepare(`SELECT c.*, u.name AS agent_name, l.status AS lead_status, l.name AS lead_name FROM wa_chats c LEFT JOIN users u ON u.id = c.assigned_to LEFT JOIN leads l ON l.id = c.lead_id WHERE ${where}`);
  const { results } = await (chatId ? st.bind(chatId) : st.bind(from, to)).all<Row>();
  const chats = new Map<number, Row>();
  for (const c of results) chats.set(Math.trunc(Number(c.id)), c);
  if (!chats.size) return [new Map(), new Map()];
  const ids = [...chats.keys()].join(',');
  const [m, e, a, o] = await s.db.batch([
    s.db.prepare(`SELECT chat_id, dir, kind, body, user_id, meta, created_at FROM wa_messages WHERE chat_id IN (${ids}) AND created_at BETWEEN ? AND ? ORDER BY id LIMIT 80000`).bind(from, to),
    s.db.prepare(`SELECT chat_id, kind, item, how FROM bot_events WHERE chat_id IN (${ids}) AND created_at BETWEEN ? AND ? ORDER BY id`).bind(from, to),
    s.db.prepare(`SELECT chat_id, kind FROM auto_sent WHERE chat_id IN (${ids}) AND created_at BETWEEN ? AND ?`).bind(from, to),
    // Orders since the period started, by phone (last 9 digits).
    s.db.prepare("SELECT id, phone, total, status, created_at FROM orders WHERE created_at >= datetime(?, '-1 hour') AND status != 'Cancelled'").bind(from),
  ]);
  const msgs = new Map<number, Row[]>();
  for (const r of m.results as Row[]) { const k = Math.trunc(Number(r.chat_id)); if (!msgs.has(k)) msgs.set(k, []); msgs.get(k)!.push(r); }
  const events = new Map<number, Row[]>();
  for (const r of e.results as Row[]) { const k = Math.trunc(Number(r.chat_id)); if (!events.has(k)) events.set(k, []); events.get(k)!.push(r); }
  const auto = new Map<number, Map<string, boolean>>();
  for (const r of a.results as Row[]) { const k = Math.trunc(Number(r.chat_id)); if (!auto.has(k)) auto.set(k, new Map()); auto.get(k)!.set(String(r.kind), true); }
  const orders = new Map<string, Row[]>();
  for (const r of o.results as Row[]) { const k = phoneKey(String(r.phone ?? '')); if (k) { if (!orders.has(k)) orders.set(k, []); orders.get(k)!.push(r); } }
  const products = new Map<string, string>();
  for (const p of await loadProducts(s.db, false)) products.set(p.id, p.name);
  let host = 'wheretospot.com';
  try { host = new URL(s.env.SITE_URL).hostname || host; } catch { /* default */ }
  const rows = new Map<number, Row>();
  for (const [id, c] of chats) rows.set(id, inRow(s, c, msgs.get(id) ?? [], events.get(id) ?? [], auto.get(id) ?? new Map(), orders, items, products, quote(host)));
  return [rows, msgs];
}

function inRow(s: Shop, c: Row, msgs: Row[], events: Row[], auto: Map<string, boolean>, orders: Map<string, Row[]>, items: Map<string, Row>, products: Map<string, string>, host: string): Row {
  const ch = smChannel(c);
  const inMsgs = msgs.filter((m) => m.dir === 'in');
  const start = inMsgs.length ? inMsgs[0].created_at : c.first_in_at;
  let firstHuman: string | null = null;
  let priceSent = false;
  const prods = new Map<string, string>();
  const priceRe = new RegExp('ج\\.م|EGP|' + host, 'u');
  for (const m of msgs) {
    if (m.dir !== 'out') continue;
    let meta: Row = {};
    try { meta = JSON.parse(String(m.meta ?? '')) || {}; } catch { meta = {}; }
    const human = m.user_id !== null || (meta.via !== undefined && !meta.bot);
    if (human && firstHuman === null && String(m.created_at) >= String(start)) firstHuman = m.created_at;
    const b = String(m.body ?? '');
    if (priceRe.test(b)) priceSent = true;
    for (const pm of b.matchAll(/\/p\/([\w-]+)/g)) if (products.has(pm[1])) prods.set(pm[1], products.get(pm[1])!);
  }
  // Topics: menu items tapped / answered, plus the keywords in what they typed.
  const topics = new Map<string, boolean>();
  let handover = '';
  const kinds = events.map((x) => x.kind);
  const shown = kinds.some((k) => ['adcard', 'product', 'kind', 'product_price', 'ad_product'].includes(k));
  const started = kinds.some((k) => ['order_last', 'co_start', 'co_details'].includes(k));
  const requested = events.some((x) => x.kind === 'handover' && x.how === 'order');
  for (const x of events) {
    if (x.item !== '' && items.has(x.item) && ['answer', 'handover', 'orders', 'ask'].includes(x.kind)) topics.set(x.item, true);
    if (x.kind === 'handover') handover = x.item !== '' ? 'tap: ' + x.item : x.how;
  }
  const itemList = [...items.values()];
  for (const m of inMsgs) if (m.kind === 'text') { const hit = botMatch(botNorm(String(m.body ?? '')), itemList); if (hit) topics.set(hit.id, true); }
  const botOnly = events.length > 0 && handover === '' && firstHuman === null;
  // Orders after their first message (WhatsApp: same number); Won lead for the other apps.
  const mine: Row[] = [];
  const k = ch === 'wa' ? phoneKey(waLocalPhone(String(c.wa_id))) : null;
  if (k) for (const o of orders.get(k) ?? []) if (String(o.created_at) >= utcStamp(new Date((ts(String(start)) - 3600) * 1000))) mine.push(o);
  const converted = mine.length > 0 || c.lead_status === 'Won';
  const quiet = !converted && priceSent && c.last_dir === 'out' && !!c.last_in_at && ts(String(c.last_in_at)) < nowUnix() - 86400;
  const stage = converted ? 'Ordered' : c.waiting_since ? 'Waiting for us' : quiet ? 'Quiet after price' : c.status === 'closed' ? 'Closed' : c.bot === 'on' ? 'With the bot' : 'Talking';
  const mins = firstHuman ? Math.max(0, Math.round((ts(firstHuman) - ts(String(start))) / 60)) : null;
  return { id: Math.trunc(Number(c.id)), channel: ch, name: c.lead_name || c.name || smLabel(s, c, waLocalPhone), contact: ch === 'wa' ? waLocalPhone(String(c.wa_id)) : String(c.handle ?? '') !== '' ? '@' + c.handle : smNames[ch],
    agent: String(c.agent_name ?? ''), adId: String(c.ad_id ?? ''), ad: String(c.ad_headline || c.ad_id || ''), start, lastAt: c.last_at,
    in: inMsgs.length, out: msgs.length - inMsgs.length, replyMins: mins, botOnly, handover,
    topics: [...topics.keys()], products: [...prods.values()], priceSent,
    orders: mine.map((o) => orderNumber(Math.trunc(Number(o.id)))), revenue: mine.reduce((t, o) => t + (Number(o.total) || 0), 0),
    converted, leadStatus: String(c.lead_status ?? ''), stage, quiet, auto: [...auto.keys()],
    lastIn: c.last_in_at, new: String(c.created_at) >= String(start),
    shown: shown || priceSent || prods.size > 0, started: started || requested, requested };
}

async function inTopicTitle(s: Shop, id: string, lang: 'ar' | 'en' = 'en'): Promise<string> {
  for (const it of (await botCfg(s)).items ?? []) if ((it?.id ?? '') === id) return phpTrim(String(it.title[lang]).replace(/^[^\p{L}\p{N}]+/u, ''));
  return id;
}

// PHP's arsort for counts: biggest first, ties keep their first-seen order.
const sortCounts = (m: Map<string, number>): [string, number][] => [...m].sort((a, b) => b[1] - a[1]);

// The customers' most repeated phrases (2–3 words) and words, each counted once per chat.
function inPhrases(msgs: Map<number, Row[]>): [Row[], Row[]] {
  const stop = new Set(botWords(IN_STOP));
  const phr = new Map<string, number>();
  const words = new Map<string, number>();
  for (const list of msgs.values()) {
    const seenP = new Set<string>(), seenW = new Set<string>();
    for (const m of list) {
      if (m.dir !== 'in' || m.kind !== 'text') continue;
      const w = (botNorm(String(m.body ?? '')).match(/[\p{L}\p{N}]+/gu) ?? []).filter((x) => mbLen(x) > 1);
      for (const x of w) if (!stop.has(x) && !/^\d+$/.test(x)) seenW.add(x);
      for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= w.length; i++) {
        const g = w.slice(i, i + n);
        if (stop.has(g[0]) && stop.has(g[n - 1])) continue;
        seenP.add(g.join(' '));
      }
    }
    for (const p of seenP) phr.set(p, (phr.get(p) ?? 0) + 1);
    for (const x of seenW) words.set(x, (words.get(x) ?? 0) + 1);
  }
  // A 2-word phrase inside a 3-word one that's just as common says the same thing.
  const out: Row[] = [];
  outer: for (const [p, n] of sortCounts(phr)) {
    if (n < 2) break;
    for (const q of out) if (q.n === n && q.p.includes(p)) continue outer;
    out.push({ p, n });
    if (out.length >= 30) break;
  }
  const w: Row[] = [];
  for (const [x, n] of sortCounts(words).slice(0, 30)) if (n >= 2) w.push({ w: x, n });
  return [out, w];
}

function inMedian(xs: number[]): number | null {
  if (!xs.length) return null;
  xs = [...xs].sort((a, b) => a - b);
  const n = xs.length;
  return n % 2 ? xs[Math.floor(n / 2)] : (xs[n / 2 - 1] + xs[n / 2]) / 2;
}

const inRate = (part: number, all: number): number => (all ? round(part / all * 100, 1) : 0);

const cairoParts = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short', hour: '2-digit', hour12: false });
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// The page: totals, by app / ad / agent, reply speed vs buying, questions, handovers, busy hours, phrases, quiet chats.
export async function insights(s: Shop, daysIn: number): Promise<Row> {
  const [from, to, days] = inRange(daysIn);
  const [rowsMap, msgs] = await inCollect(s, from, to);
  const rows = [...rowsMap.values()];
  const group = (key: (r: Row) => unknown): Row[] => {
    const g = new Map<string, Row>();
    for (const r of rows) {
      const keys = key(r);
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        if (k === '' || k === null || k === undefined) continue;
        const kk = String(k);
        if (!g.has(kk)) g.set(kk, { key: k, chats: 0, orders: 0, revenue: 0, mins: [] as number[] });
        const x = g.get(kk)!;
        x.chats++;
        if (r.converted) x.orders++;
        x.revenue += r.revenue;
        if (r.replyMins !== null) x.mins.push(r.replyMins);
      }
    }
    const out: Row[] = [...g.values()].map((x) => { const { mins, ...rest } = x; return { ...rest, rate: inRate(x.orders, x.chats), reply: inMedian(mins) }; });
    out.sort((a, b) => b.chats - a.chats);
    return out;
  };
  const n = rows.length;
  const conv = rows.filter((r) => r.converted).length;
  const bot = rows.filter((r) => r.botOnly).length;
  const speed = group((r) => {
    const m = r.replyMins;
    if (m === null) return r.botOnly ? 'Bot only' : 'No reply from the team';
    return m < 5 ? 'Under 5 min' : m < 30 ? '5–30 min' : m < 120 ? '30 min – 2 h' : 'Over 2 hours';
  });
  const order = ['Under 5 min', '5–30 min', '30 min – 2 h', 'Over 2 hours', 'Bot only', 'No reply from the team'];
  speed.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  const questions: Row[] = [];
  for (const q of group((r) => r.topics)) questions.push({ ...q, title: await inTopicTitle(s, q.key), titleAr: await inTopicTitle(s, q.key, 'ar') });
  const handover = new Map<string, number>();
  for (const r of rows) if (r.handover !== '') handover.set(r.handover, (handover.get(r.handover) ?? 0) + 1);
  const ho = sortCounts(handover);
  // Busy hours: customer messages by Cairo weekday and hour.
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  const cache = new Map<string, [number, number]>();
  for (const list of msgs.values()) for (const m of list) {
    if (m.dir !== 'in') continue;
    const hh = String(m.created_at).slice(0, 13);
    if (!cache.has(hh)) {
      const p = Object.fromEntries(cairoParts.formatToParts(parseUtc(hh + ':00:00')).map((x) => [x.type, x.value]));
      cache.set(hh, [WD.indexOf(p.weekday), Number(p.hour) % 24]);
    }
    const [d, hr] = cache.get(hh)!;
    heat[d][hr]++;
  }
  const [phrases, words] = inPhrases(msgs);
  const quiet = rows.filter((r) => r.quiet && !['Won', 'Lost'].includes(r.leadStatus));
  quiet.sort((a, b) => (String(b.lastIn ?? '') < String(a.lastIn ?? '') ? -1 : String(b.lastIn ?? '') > String(a.lastIn ?? '') ? 1 : 0));
  const mins = rows.map((r) => r.replyMins).filter((x) => x !== null) as number[];
  return { days,
    kpi: { chats: n, new: rows.filter((r) => r.new).length, orders: conv, rate: inRate(conv, n),
      revenue: rows.reduce((t, r) => t + r.revenue, 0), botOnly: bot, botRate: inRate(bot, n), handovers: ho.reduce((t, [, v]) => t + v, 0), reply: inMedian(mins) },
    apps: group((r) => smNames[r.channel]), ads: group((r) => r.ad).slice(0, 15),
    agents: group((r) => r.agent || 'Unassigned'), speed, questions,
    handover: ho.map(([k, v]) => ({ how: k, n: v })),
    heat, phrases, words,
    // The sales funnel: how many got to each step, so the step where most stop is visible.
    funnel: [
      { key: 'Chats', n },
      { key: 'Saw a price or a product', n: rows.filter((r) => r.shown).length },
      { key: 'Started ordering', n: rows.filter((r) => r.started || r.converted).length },
      { key: 'Sent an order request in the chat', n: rows.filter((r) => r.requested).length },
      { key: 'Ordered', n: conv },
    ],
    quiet: quiet.slice(0, 50).map((r) => ({ id: r.id, name: r.name, channel: r.channel, lastIn: r.lastIn, products: r.products, followup: r.auto.includes('followup') })),
    weekly: !!(await waSetting(s, 'tg_weekly', true)) };
}

// One chat's summary card (the last 30 days of it).
export async function inChatSummary(s: Shop, chat: Row): Promise<Row | []> {
  const [rows] = await inCollect(s, utcStamp(new Date((nowUnix() - 30 * 86400) * 1000)), utcStamp(new Date()), Math.trunc(Number(chat.id)));
  const r = rows.get(Math.trunc(Number(chat.id)));
  if (!r) return [];
  const topics: Row[] = [];
  for (const t of r.topics) topics.push({ en: await inTopicTitle(s, t), ar: await inTopicTitle(s, t, 'ar') });
  return { start: r.start, in: r.in, out: r.out, replyMins: r.replyMins, botOnly: r.botOnly, handover: r.handover, topics,
    products: r.products, priceSent: r.priceSent, orders: r.orders, stage: r.stage, auto: r.auto };
}

// ---------- Excel ----------

// A minimal .zip writer (files stored, not compressed): enough for an .xlsx.
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zipStore(files: [string, string][]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
    local.setUint16(10, 0, true); local.setUint16(12, 0x21, true); local.setUint32(14, crc, true); local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true); local.setUint16(26, nb.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), nb, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true); cd.setUint16(10, 0, true);
    cd.setUint16(12, 0, true); cd.setUint16(14, 0x21, true); cd.setUint32(16, crc, true); cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true);
    cd.setUint16(28, nb.length, true); cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nb);
    offset += 30 + nb.length + data.length;
  }
  const cdSize = central.reduce((t, x) => t + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((t, x) => t + x.length, 0));
  let p = 0;
  for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}

// A real .xlsx (several sheets, bold first row, frozen header).
export function inXlsx(sheets: [string, unknown[][]][]): Uint8Array {
  const x = (v: unknown) => esc(String(v ?? '')).replace(/&#039;/g, '&apos;');
  const col = (i: number) => { let t = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) t = String.fromCharCode(65 + ((i - 1) % 26)) + t; return t; };
  const names = sheets.map(([n]) => n);
  const files: [string, string][] = [];
  files.push(['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + names.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>']);
  files.push(['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>']);
  files.push(['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
    + names.map((n, i) => '<sheet name="' + x(mbSubstr(n, 0, 31)) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>']);
  files.push(['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + names.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('')
    + '<Relationship Id="rId' + (names.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>']);
  files.push(['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF7E9E0"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf xfId="0"/><xf fontId="1" fillId="2" xfId="0" applyFont="1" applyFill="1"/><xf xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>']);
  sheets.forEach(([, rows], i) => {
    const widths: number[] = [];
    for (const r of rows) r.forEach((v, j) => { widths[j] = Math.min(60, Math.max(widths[j] ?? 8, mbLen(String(v ?? '')) + 2)); });
    let xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      + (widths.length ? '<cols>' + widths.map((w, j) => '<col min="' + (j + 1) + '" max="' + (j + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' : '') + '<sheetData>';
    rows.forEach((r, ri) => {
      xml += '<row r="' + (ri + 1) + '">';
      r.forEach((v, j) => {
        const ref = col(j) + (ri + 1);
        const style = ri === 0 ? ' s="1"' : '';
        if (typeof v === 'number' && ri > 0) xml += '<c r="' + ref + '"' + style + '><v>' + v + '</v></c>';
        else xml += '<c r="' + ref + '" t="inlineStr"' + style + '><is><t xml:space="preserve">' + x(String(v ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')) + '</t></is></c>';
      });
      xml += '</row>';
    });
    files.push(['xl/worksheets/sheet' + (i + 1) + '.xml', xml + '</sheetData></worksheet>']);
  });
  return zipStore(files);
}

const cairoStamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

// The sheet: one row per chat, then the questions, phrases and ads.
export async function inWorkbook(s: Shop, daysIn: number): Promise<Uint8Array> {
  const [from, to, days] = inRange(daysIn);
  const [rowsMap] = await inCollect(s, from, to);
  const cairo = (utc: unknown) => { if (!utc) return ''; const p = Object.fromEntries(cairoStamp.formatToParts(parseUtc(String(utc))).map((z) => [z.type, z.value])); return p.year + '-' + p.month + '-' + p.day + ' ' + (Number(p.hour) % 24).toString().padStart(2, '0') + ':' + p.minute; };
  const chats: unknown[][] = [['Chat', 'App · التطبيق', 'Customer · العميل', 'Phone / username', 'Agent · الموظف', 'Ad · الإعلان', 'Started (Cairo) · البداية', 'Last message', 'Customer messages', 'Our messages',
    'First reply from the team (min)', 'Bot only · الرد الآلي فقط', 'Handed to the team because', 'Asked about · سأل عن', 'Products sent', 'Price sent', 'Stage · المرحلة', 'Orders · الطلبات', 'Order value (EGP)', 'Lead status', 'Automatic messages']];
  const rows = [...rowsMap.values()].sort((a, b) => (String(b.start) < String(a.start) ? -1 : String(b.start) > String(a.start) ? 1 : 0));
  for (const r of rows) {
    const titles: string[] = [];
    for (const t of r.topics) titles.push(await inTopicTitle(s, t));
    chats.push([r.id, smNames[r.channel], r.name, r.contact, r.agent, r.ad, cairo(r.start), cairo(r.lastAt), r.in, r.out,
      r.replyMins ?? '', r.botOnly ? 'Yes' : '', r.handover, titles.join(', '), r.products.join(', '), r.priceSent ? 'Yes' : '',
      r.stage, r.orders.join(', '), Number(r.revenue), r.leadStatus, r.auto.join(', ')]);
  }
  const ins = await insights(s, days);
  const q: unknown[][] = [['Question · السؤال', 'Arabic', 'Chats', 'Ordered', 'Rate %']];
  for (const x of ins.questions) q.push([x.title, x.titleAr, x.chats, x.orders, x.rate]);
  const p: unknown[][] = [['Phrase · العبارة', 'Chats']];
  for (const x of ins.phrases) p.push([x.p, x.n]);
  p.push(['', '']); p.push(['Word · الكلمة', 'Chats']);
  for (const x of ins.words) p.push([x.w, x.n]);
  const a: unknown[][] = [['Ad · الإعلان', 'Chats', 'Ordered', 'Rate %', 'Order value (EGP)']];
  for (const x of ins.ads) a.push([x.key, x.chats, x.orders, x.rate, Number(x.revenue)]);
  const sp: unknown[][] = [['Reply speed · سرعة الرد', 'Chats', 'Ordered', 'Rate %']];
  for (const x of ins.speed) sp.push([x.key, x.chats, x.orders, x.rate]);
  return inXlsx([['Chats', chats], ['Questions', q], ['Phrases', p], ['Ads', a], ['Reply speed', sp]]);
}

// ---------- weekly Telegram report (Saturday from 10:00, Cairo) ----------

export async function inWeeklyDue(s: Shop): Promise<void> {
  if (!tgReady(s) || !(await waSetting(s, 'tg_weekly', true))) return;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date()).map((z) => [z.type, z.value]));
  const today = p.year + '-' + p.month + '-' + p.day;
  if (p.weekday !== 'Sat' || Number(p.hour) % 24 < 10 || (await waSetting(s, 'tg_weekly_sent')) === today) return;
  await waSetSetting(s, 'tg_weekly_sent', today);
  if (!(await s.db.prepare("SELECT 1 AS x FROM wa_messages WHERE created_at > datetime('now', '-7 days') LIMIT 1").first())) return;
  const text = await inWeeklyText(s);
  for (const u of await tgManagers(s)) await tgSendUser(s, u, text, ['Chat insights · تحليل المحادثات', s.site + '/admin/#insights']);
}

export async function inWeeklyText(s: Shop): Promise<string> {
  const d = await insights(s, 7);
  const k = d.kpi;
  const L = ['📊 <b>Chats this week · المحادثات الأسبوع ده</b>', '',
    '💬 Chats · محادثات: <b>' + k.chats + '</b> (' + k.new + ' new · جديد)',
    '🛒 Ordered · طلبوا: <b>' + k.orders + '</b> (' + k.rate + '%) · EGP ' + numberFormat(k.revenue),
    '🤖 Bot only · الرد الآلي لوحده: ' + k.botOnly + ' (' + k.botRate + '%) · handed over · اتحولت للفريق: ' + k.handovers,
    '⏱ Team first reply (median) · أول رد: ' + (k.reply === null ? '—' : Math.round(k.reply) + ' min')];
  if (d.questions.length) L.push('❓ Top questions · أكتر الأسئلة: ' + d.questions.slice(0, 4).map((q: Row) => tgH(q.titleAr) + ' (' + q.chats + ')').join(' · '));
  if (d.phrases.length) L.push('🗣 Most said · أكتر عبارات: ' + d.phrases.slice(0, 3).map((x: Row) => '«' + tgH(x.p) + '» ' + x.n).join(' · '));
  const ads = d.ads.filter((a: Row) => a.chats >= 2);
  if (ads.length) { ads.sort((a: Row, b: Row) => b.orders - a.orders || b.chats - a.chats); L.push('📣 Best ad · أحسن إعلان: ' + tgH(mbSubstr(String(ads[0].key), 0, 50)) + ' — ' + ads[0].chats + ' chats, ordered · طلبوا: ' + ads[0].orders); }
  const slow = d.speed.filter((x: Row) => x.key === 'Over 2 hours' && x.chats > 0);
  if (slow.length) L.push('🐢 Replied after 2 h · ردينا بعد ساعتين: ' + slow[0].chats + ' chats, ' + slow[0].rate + '% ordered');
  if (d.quiet.length) L.push('🔕 Quiet after the price · سكتوا بعد السعر: <b>' + d.quiet.length + '</b> → Chat insights');
  let best: [number, number, number] | null = null;
  d.heat.forEach((hours: number[], day: number) => hours.forEach((n, hr) => { if (!best || n > best[2]) best = [day, hr, n]; }));
  if (best && (best as [number, number, number])[2]) L.push('⏰ Busiest · أكتر وقت زحمة: ' + WD[(best as [number, number, number])[0]] + ' ' + String((best as [number, number, number])[1]).padStart(2, '0') + ':00');
  return L.join('\n');
}
