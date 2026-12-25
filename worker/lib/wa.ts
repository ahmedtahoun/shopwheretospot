// WhatsApp Business (Meta Cloud API): port of api/whatsapp.php. One business number, every chat kept in the dashboard.
// Incoming messages arrive at /api/whatsapp-webhook.php and are stored in wa_chats / wa_messages. A new number becomes
// a lead and the chat goes to a team member who takes WhatsApp chats, in turn. The team replies from Chats.
//
// Files customers send (and files the team sends) are kept in R2 under wa-media/<path> (PHP: <data_dir>/wa-media).
// Until R2 is switched on (Phase 6) a file can't be kept: the message is saved with the reason, like a failed download.
// Settings: secrets/vars WA_TOKEN, WA_PHONE_NUMBER_ID, WA_APP_SECRET, WA_VERIFY_TOKEN, WA_WABA_ID, WA_GRAPH_URL.
import { mbSubstr, mbLen, round, numberFormat, phpJsonU, phpJsonPlain, randomHex, phpTrim } from './php';
import { MARKET, loadProducts, type Row } from './catalog';
import { ShopError, afterReply, logActivity, opsError, findLead, insertLead, touchLead, phoneKey, nowUnix, today, orderNumber, orderPaid, type Shop } from './shop';
import { parseUtc, utcStamp } from './time';
import { smChannel, smSendText, smSendFile, smSendTypes, smMarkSeen, smNames } from './social';
import { botPlanSafe, botRunSafe, botTakes, botCardText } from './bot';
import { tgAlertMessage, tgReady, tgSendUser, tgManagers, tgH, tgOpenButton } from './telegram';
import { auAfterHoursSafe } from './automations';
import { payLinkKey, paymobMethods } from './paymob';
import { productPhoto } from './files';

export const WA_KINDS = ['text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contacts', 'reaction', 'interactive', 'button', 'template', 'note', 'unsupported'];
// What WhatsApp accepts when we send a file: kind => [mime types, max bytes].
export const WA_SEND_TYPES: Record<string, [string[], number]> = {
  image: [['image/jpeg', 'image/png'], 5 * 1024 * 1024],
  video: [['video/mp4', 'video/3gpp'], 16 * 1024 * 1024],
  audio: [['audio/aac', 'audio/mp4', 'audio/mpeg', 'audio/amr', 'audio/ogg'], 16 * 1024 * 1024],
  document: [['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'text/plain'], 32 * 1024 * 1024],
};

export interface WaCfg { token: string; phone: string; appSecret: string; verify: string; waba: string; graphUrl: string; version: string }
export const waCfg = (s: Shop): WaCfg => ({
  token: s.env.WA_TOKEN ?? '', phone: s.env.WA_PHONE_NUMBER_ID ?? '', appSecret: s.env.WA_APP_SECRET ?? '', verify: s.env.WA_VERIFY_TOKEN ?? '',
  waba: s.env.WA_WABA_ID ?? '', graphUrl: s.env.WA_GRAPH_URL || 'https://graph.facebook.com', version: s.env.WA_GRAPH_VERSION || 'v23.0',
});

// Ready to send and receive: access key + phone number ID + app secret (to check incoming webhooks).
export const waReady = (s: Shop): boolean => { const c = waCfg(s); return !!(c.token && c.phone && c.appSecret); };

export const waGraphBase = (s: Shop): string => { const c = waCfg(s); return c.graphUrl.replace(/\/+$/, '') + '/' + c.version.replace(/^\/+|\/+$/g, ''); };

// One call to Meta's Graph API. body: sent as JSON, or form fields (a file upload) when a FormData.
export async function waGraph(s: Shop, method: string, path: string, body: Row | FormData | null = null): Promise<Row> {
  const c = waCfg(s);
  if (!c.token) throw new ShopError('WhatsApp isn’t connected yet (no access key in api/config.local.php).');
  const headers: Record<string, string> = { Authorization: 'Bearer ' + c.token, Accept: 'application/json' };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== null) { headers['Content-Type'] = 'application/json'; payload = phpJsonU(body); }
  let res: Response;
  try { res = await fetch(waGraphBase(s) + path, { method, headers, body: payload, signal: AbortSignal.timeout(40000) }); }
  catch (e) { throw new ShopError('Could not reach WhatsApp: ' + (e instanceof Error ? e.message : String(e))); }
  const raw = await res.text();
  let json: unknown;
  try { json = JSON.parse(raw); } catch { json = null; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ShopError('Unexpected reply from WhatsApp (HTTP ' + res.status + ').');
  const j = json as Row;
  if (res.status >= 400 || j.error !== undefined) throw new ShopError('WhatsApp: ' + waErrorText((j.error ?? {}) as Row, res.status));
  return j;
}

const WA_KNOWN: Record<number, string> = {
  131047: 'More than 24 hours have passed since the customer’s last message. Only an approved template can be sent now.',
  131026: 'This number can’t receive WhatsApp messages.',
  131051: 'This kind of message isn’t supported.',
  131052: 'The customer’s file couldn’t be downloaded.',
  131053: 'The file couldn’t be sent — check its type and size.',
  131056: 'Too many messages to this customer in a short time. Wait a moment.',
  130429: 'Too many messages at once. Try again shortly.',
  190: 'The WhatsApp access key has expired or is wrong. Update it in api/config.local.php.',
  100: 'WhatsApp rejected the request (check the phone number ID in api/config.local.php).',
  131030: 'This number isn’t on the test number’s allowed list (Meta test mode).',
  133010: 'The WhatsApp number isn’t registered yet. Settings → WhatsApp → Register the number.',
  133005: 'Wrong PIN. Use the six-digit two-step verification PIN of this number (or reset it in WhatsApp Manager).',
  131031: 'Meta has locked this WhatsApp account. Check WhatsApp Manager for the reason.',
  131042: 'There’s a payment problem on the WhatsApp account. Add or fix the payment method in WhatsApp Manager.',
  368: 'Meta has temporarily blocked this account for policy reasons. Check WhatsApp Manager.',
  131049: 'Meta didn’t deliver this message to keep engagement healthy. Try again later or reply when the customer writes.',
  132001: 'That message template doesn’t exist or isn’t approved yet.',
};

// Meta's errors in words the team can act on.
export function waErrorText(e: Row, code = 0): string {
  const c = Math.trunc(Number(e.code ?? 0)) || 0;
  if (WA_KNOWN[c]) return WA_KNOWN[c];
  const msg = e.error_data?.details ?? e.message ?? e.title ?? ('HTTP ' + code);
  return typeof msg === 'string' ? msg : phpJsonPlain(msg);
}

// ---------- storage ----------

// Small settings kept in the database (kv 'wa.<key>', JSON like PHP's json_encode).
export async function waSetting<T = any>(s: Shop, key: string, def: T | null = null): Promise<T | null> {
  const memo = (s.memo.waSettings ??= {}) as Row;
  if (key in memo) return memo[key] === undefined ? def : memo[key];
  const r = await s.db.prepare('SELECT value FROM kv WHERE key = ?').bind('wa.' + key).first<Row>();
  let v: unknown;
  try { v = r ? JSON.parse(String(r.value)) : undefined; } catch { v = null; }
  memo[key] = v;
  return v === undefined ? def : (v as T);
}

export async function waSetSetting(s: Shop, key: string, value: unknown): Promise<void> {
  const json = phpJsonPlain(value);
  ((s.memo.waSettings ??= {}) as Row)[key] = JSON.parse(json); // read back as it will be read next time
  await s.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('wa.' + key, json).run();
}

// "201012345678" (WhatsApp's form) -> "01012345678" for the shop's own country; others as +country number.
export function waLocalPhone(waId: string): string {
  const m = /^20(1\d{9})$/.exec(waId);
  return m ? '0' + m[1] : '+' + waId;
}

const AR_DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
// Any phone the team types -> WhatsApp's form (the shop's own country by default).
export function waIdFromPhone(phone: string): string | null {
  let d = phone.replace(/[٠-٩]/g, (c) => AR_DIGITS[c]).replace(/\D/g, '');
  if (d === '') return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (/^01\d{9}$/.test(d)) d = MARKET.phone_cc + d.slice(1);
  if (/^1\d{9}$/.test(d)) d = MARKET.phone_cc + d;
  return d.length >= 10 ? d : null;
}

export const chatByWaId = (s: Shop, waId: string): Promise<Row | null> => s.db.prepare('SELECT * FROM wa_chats WHERE wa_id = ?').bind(waId).first<Row>();

// The products shown to customers, read once per request (load_products(true)).
export async function shopProducts(s: Shop): Promise<Row[]> {
  return (s.memo.products ??= await loadProducts(s.db, true)) as Row[];
}

// The team member a new chat goes to: the lead's own rep if they take WhatsApp chats, otherwise the next one in turn
// (whoever got a chat longest ago), skipping anyone marked away. Null = unassigned.
export async function waPickAgent(s: Shop, lead: Row | null): Promise<number | null> {
  const { results: agents } = await s.db.prepare('SELECT id, wa_away, wa_last_assigned FROM users WHERE active = 1 AND wa_agent = 1').all<Row>();
  if (!agents.length) return null;
  if (lead && lead.assigned_to) {
    for (const a of agents) if (Number(a.id) === Number(lead.assigned_to) && !Number(a.wa_away)) return Number(a.id);
  }
  const free = agents.filter((a) => !Number(a.wa_away));
  if (!free.length) return null;
  const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  free.sort((a, b) => cmp(String(a.wa_last_assigned ?? ''), String(b.wa_last_assigned ?? '')) || Number(a.id) - Number(b.id));
  return Number(free[0].id);
}

export async function waAssign(s: Shop, chatId: number, userId: number | null): Promise<void> {
  const st = [s.db.prepare('UPDATE wa_chats SET assigned_to = ? WHERE id = ?').bind(userId, chatId)];
  // Milliseconds, so chats arriving in the same second still alternate.
  if (userId) st.push(s.db.prepare("UPDATE users SET wa_last_assigned = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?").bind(userId));
  await s.db.batch(st);
}

const quietSince = (lastIn: unknown): boolean => !lastIn || parseUtc(String(lastIn)).getTime() / 1000 < nowUnix() - 86400;

// The chat for a number, created on first contact together with its lead (or linked to the existing lead).
export async function waOpenChat(s: Shop, waId: string, name: string, referral: Row | null, firstText: string): Promise<Row> {
  const chat = await chatByWaId(s, waId);
  const local = waLocalPhone(waId);
  const lead = await findLead(s, phoneKey(local), null);
  if (chat) {
    // A customer writing again after a quiet day (or after the chat was closed) is noted on their lead.
    if (chat.status !== 'open' || quietSince(chat.last_in_at)) {
      await s.db.prepare("UPDATE wa_chats SET status = 'open' WHERE id = ?").bind(chat.id).run();
      if (lead) await touchLead(s, lead, today() + ' · WhatsApp: ' + mbSubstr(firstText, 0, 160), null, null);
    }
    if (!chat.lead_id && lead) await s.db.prepare('UPDATE wa_chats SET lead_id = ? WHERE id = ?').bind(Number(lead.id), chat.id).run();
    if (!chat.assigned_to) { const agent = await waPickAgent(s, lead); if (agent) await waAssign(s, Number(chat.id), agent); }
    if (name !== '' && chat.name !== name) await s.db.prepare('UPDATE wa_chats SET name = ? WHERE id = ?').bind(name, chat.id).run();
    return (await chatByWaId(s, waId))!;
  }
  const agent = await waPickAgent(s, lead);
  const adHeadline = referral ? phpTrim(String(referral.headline ?? '')) : '';
  const note = today() + ' · WhatsApp' + (referral ? ' (from ad' + (adHeadline !== '' ? ': ' + adHeadline : '') + ')' : '') + ': ' + mbSubstr(firstText, 0, 300);
  let leadId: number;
  if (lead) {
    await touchLead(s, lead, note, null, agent);
    leadId = Number(lead.id);
  } else {
    leadId = await insertLead(s, { name: name !== '' ? name : local, contact: local, cat: mbSubstr(adHeadline !== '' ? adHeadline : firstText, 0, 120),
      source: referral ? 'WhatsApp ad' + (adHeadline !== '' ? ': ' + mbSubstr(adHeadline, 0, 80) : '') : 'WhatsApp', status: 'New', notes: note, assigned_to: agent });
  }
  const r = await s.db.prepare("INSERT INTO wa_chats (wa_id, name, lead_id, status, ad_id, ad_headline, ad_url, ad_body, created_at) VALUES (?, ?, ?, 'open', ?, ?, ?, ?, datetime('now'))")
    .bind(waId, name, leadId, referral ? String(referral.source_id ?? '') : '', adHeadline, referral ? String(referral.source_url ?? '') : '',
      referral ? mbSubstr(String(referral.body ?? ''), 0, 500) : '').run();
  const chatId = Number(r.meta.last_row_id);
  if (agent) await waAssign(s, chatId, agent);
  await logActivity(s, null, 'New WhatsApp chat', local + (name !== '' ? ' · ' + name : '') + (adHeadline !== '' ? ' · ad: ' + adHeadline : ''));
  return (await chatByWaId(s, waId))!;
}

// Text shown in the chat list and on the lead for one incoming message.
export function waMessageText(m: Row): [string, string] {
  const type = String(m.type ?? 'unsupported');
  switch (type) {
    case 'text': return ['text', String(m.text?.body ?? '')];
    case 'image': case 'video': case 'document': case 'sticker': return [type, String(m[type]?.caption ?? '')];
    case 'audio': return ['audio', ''];
    case 'location': {
      const l = m.location ?? {};
      return ['location', phpTrim(String(l.name ?? '') + ' ' + String(l.address ?? '')) + '\nhttps://maps.google.com/?q=' + String(l.latitude ?? '') + ',' + String(l.longitude ?? '')];
    }
    case 'contacts': {
      const out: string[] = [];
      for (const c of Array.isArray(m.contacts) ? m.contacts : []) out.push(phpTrim(String(c?.name?.formatted_name ?? '') + ' ' + (Array.isArray(c?.phones) ? c.phones : []).map((p: Row) => String(p?.phone ?? '')).join(', ')));
      return ['contacts', out.join('\n')];
    }
    case 'reaction': return ['reaction', String(m.reaction?.emoji ?? '')];
    case 'button': return ['button', String(m.button?.text ?? '')];
    case 'interactive': { const i = m.interactive ?? {}; return ['interactive', String(i.button_reply?.title ?? i.list_reply?.title ?? '')]; }
    default: return ['unsupported', 'Message type not supported by WhatsApp’s API (' + type + ')'];
  }
}

// ---------- files (R2) ----------

export const MEDIA_PREFIX = 'wa-media/';
export function mediaBucket(s: Shop): R2Bucket {
  if (!s.env.FILES) throw new ShopError('Files can’t be kept yet: file storage (R2) isn’t switched on.');
  return s.env.FILES;
}
const yearMonth = (): string => new Date().toISOString().slice(0, 7); // date('Y-m'), server time (UTC)

const MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'application/pdf': 'pdf', 'text/plain': 'txt' };
const extOf = (name: string): string => { const b = name.split('/').pop() ?? ''; const i = b.lastIndexOf('.'); return i > 0 || (i === 0 && b.length > 1) ? b.slice(i + 1) : ''; };

// Download an incoming file from Meta into wa-media (streamed into R2).
export async function waDownloadMedia(s: Shop, mediaId: string, kind: string, filename = ''): Promise<{ path: string; mime: string; size: number }> {
  const info = await waGraph(s, 'GET', '/' + encodeURIComponent(mediaId));
  const mime = phpTrim(String(info.mime_type ?? 'application/octet-stream').toLowerCase().split(';')[0]);
  let ext = MIME_EXT[mime] ?? (extOf(filename) || 'bin');
  ext = ext.replace(/[^a-z0-9]/gi, '') || 'bin';
  const rel = yearMonth() + '/' + kind + '-' + randomHex(8) + '.' + ext.toLowerCase();
  let res: Response;
  try { res = await fetch(String(info.url), { headers: { Authorization: 'Bearer ' + waCfg(s).token }, signal: AbortSignal.timeout(90000) }); }
  catch { throw new ShopError('Could not download the customer’s file from WhatsApp.'); }
  if (!res.ok || !res.body) throw new ShopError('Could not download the customer’s file from WhatsApp.');
  const bucket = mediaBucket(s);
  const obj = await bucket.put(MEDIA_PREFIX + rel, res.body, { httpMetadata: { contentType: mime } });
  return { path: rel, mime, size: obj?.size ?? 0 };
}

// ---------- receiving ----------

// Everything Meta sends to the webhook for WhatsApp: new messages and delivery/read updates.
export async function waHandleWebhook(s: Shop, payload: Row): Promise<void> {
  // For Settings → WhatsApp: proof that Meta is delivering to us, and when.
  await waSetSetting(s, 'last_webhook', utcStamp(new Date()));
  const phoneId = waCfg(s).phone;
  for (const entry of Array.isArray(payload.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const v = (change?.value ?? {}) as Row;
      // Only our own number (a WhatsApp account can hold several). Meta's "Test" button uses a made-up number.
      if (phoneId && v.metadata?.phone_number_id !== undefined && String(v.metadata.phone_number_id) !== phoneId) {
        await waSetSetting(s, 'last_note', { at: utcStamp(new Date()), kind: 'other_number', number: String(v.metadata.display_phone_number ?? '') });
        continue;
      }
      const names: Record<string, string> = {};
      for (const c of Array.isArray(v.contacts) ? v.contacts : []) names[String(c?.wa_id ?? '')] = String(c?.profile?.name ?? '');
      for (const m of Array.isArray(v.messages) ? v.messages : []) {
        try {
          await waStoreIncoming(s, m, names[String(m?.from ?? '')] ?? '');
          await waSetSetting(s, 'last_note', { at: utcStamp(new Date()), kind: 'saved' });
        } catch (e) {
          await opsError(s, 'WhatsApp', 'An incoming WhatsApp message could not be saved', e);
          await waSetSetting(s, 'last_note', { at: utcStamp(new Date()), kind: 'error', error: mbSubstr(e instanceof Error ? e.message : String(e), 0, 300) });
        }
      }
      for (const st of Array.isArray(v.statuses) ? v.statuses : []) await waStoreStatus(s, st);
    }
  }
}

const PREVIEW: Record<string, string> = { image: '📷 Photo', video: '🎥 Video', audio: '🎤 Voice message', document: '📄 Document', sticker: 'Sticker' };
const filterMeta = (m: Row): Row => { const o: Row = {}; for (const [k, v] of Object.entries(m)) if (v !== null && v !== undefined && v !== '' && v !== false) o[k] = v; return o; };

async function waStoreIncoming(s: Shop, m: Row, name: string): Promise<void> {
  const wamid = String(m.id ?? '');
  const from = String(m.from ?? '').replace(/\D/g, '');
  if (wamid === '' || from === '') return;
  if (await s.db.prepare('SELECT 1 AS x FROM wa_messages WHERE wamid = ?').bind(wamid).first()) return; // Meta can deliver the same message twice
  let [kind, text] = waMessageText(m);
  const referral = m.referral && typeof m.referral === 'object' && !Array.isArray(m.referral) ? (m.referral as Row) : null;
  const preview = text !== '' ? text : PREVIEW[kind] ?? '';
  let chat = await waOpenChat(s, from, name, referral, preview);
  if (referral && !chat.ad_id && referral.source_id) {
    // An existing customer tapping an ad: remember the latest ad on the chat too.
    await s.db.prepare('UPDATE wa_chats SET ad_id = ?, ad_headline = ?, ad_url = ? WHERE id = ?')
      .bind(String(referral.source_id), String(referral.headline ?? ''), String(referral.source_url ?? ''), chat.id).run();
  }
  let media = { path: '', mime: '', size: 0 };
  let fileName = '';
  if (['image', 'video', 'audio', 'document', 'sticker'].includes(kind) && m[kind]?.id) {
    fileName = String(m[kind].filename ?? '');
    try { media = await waDownloadMedia(s, String(m[kind].id), kind, fileName); }
    catch (e) { text = phpTrim(text + '\n(' + (e instanceof Error ? e.message : String(e)) + ')'); }
  }
  const meta = filterMeta({ referral, context: m.context?.id ?? null, reaction_to: m.reaction?.message_id ?? null });
  const at = m.timestamp !== undefined ? utcStamp(new Date(Math.trunc(Number(m.timestamp)) * 1000)) : utcStamp(new Date());
  await s.db.prepare("INSERT INTO wa_messages (chat_id, wamid, dir, kind, body, media_path, media_mime, media_name, media_size, status, meta, created_at) VALUES (?, ?, 'in', ?, ?, ?, ?, ?, ?, 'received', ?, ?)")
    .bind(chat.id, wamid, kind, text, media.path, media.mime, fileName, media.size, Object.keys(meta).length ? phpJsonU(meta) : '', at).run();
  if (kind === 'reaction') return; // a reaction doesn't need an answer
  // The chat bot: a message it answers isn't waiting for anyone and alerts nobody.
  const tap = String(m.interactive?.list_reply?.id ?? m.interactive?.button_reply?.id ?? '');
  const plan = await botPlanSafe(s, chat, kind, text, tap);
  if (plan) plan.wamid = wamid; // for "typing…"
  const bot = botTakes(plan);
  await s.db.prepare("UPDATE wa_chats SET unread = unread + ?, last_in_at = ?, last_at = ?, last_text = ?, last_dir = 'in', first_in_at = COALESCE(first_in_at, ?), waiting_since = COALESCE(waiting_since, ?) WHERE id = ?")
    .bind(bot ? 0 : 1, at, at, mbSubstr(preview, 0, 200), at, bot ? null : at, chat.id).run();
  chat = (await chatByWaId(s, from))!;
  await botRunSafe(s, chat, plan);
  if (bot) return;
  // A ping on the phone of whoever has the chat; never holds up saving the message.
  try { await tgAlertMessage(s, (await chatByWaId(s, from))!); }
  catch (e) { console.error('[shop] telegram alert: ' + (e instanceof Error ? e.message : String(e))); }
  await auAfterHoursSafe(s, (await chatByWaId(s, from))!); // "we'll reply at 10" outside working hours
}

// Sent → delivered → read (never backwards), or failed with the reason.
const RANK: Record<string, number> = { sending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
async function waStoreStatus(s: Shop, st: Row): Promise<void> {
  const status = String(st?.status ?? '');
  if (!(status in RANK)) return;
  const row = await s.db.prepare('SELECT id, status FROM wa_messages WHERE wamid = ?').bind(String(st.id ?? '')).first<Row>();
  if (!row || (RANK[String(row.status)] ?? 0) >= RANK[status]) return;
  const error = status === 'failed' ? waErrorText((Array.isArray(st.errors) ? st.errors[0] : null) ?? {}) : '';
  await s.db.prepare('UPDATE wa_messages SET status = ?, error = ? WHERE id = ?').bind(status, error, row.id).run();
}

// ---------- sending ----------

// The free-reply window: 24 hours from the customer's last message.
export const waWindowOpen = (chat: Row): boolean => !!chat.last_in_at && parseUtc(String(chat.last_in_at)).getTime() / 1000 > nowUnix() - 86400;

// Replying after the window has closed: WhatsApp needs a template; Instagram and Messenger don't allow it at all.
export function waWindowCheck(chat: Row): void {
  if (waWindowOpen(chat)) return;
  if (smChannel(chat) === 'wa') throw new ShopError(waErrorText({ code: 131047 }));
  throw new ShopError('More than 24 hours since the customer’s last message, so ' + smNames[smChannel(chat)] + ' doesn’t allow a reply. The chat opens again when they write.');
}

export interface Media { path?: string; mime?: string; name?: string; size?: number }

// userId null: sent by the shop itself (e.g. the payment thank-you).
export async function waRecordOut(s: Shop, chat: Row, wamid: string, kind: string, body: string, media: Media, userId: number | null, status = 'sent'): Promise<number> {
  const r = await s.db.prepare("INSERT INTO wa_messages (chat_id, wamid, dir, kind, body, media_path, media_mime, media_name, media_size, status, user_id, created_at) VALUES (?, ?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))")
    .bind(chat.id, wamid, kind, body, media.path ?? '', media.mime ?? '', media.name ?? '', media.size ?? 0, status, userId).run();
  const id = Number(r.meta.last_row_id);
  const preview = body !== '' ? body : ({ image: '📷 Photo', video: '🎥 Video', audio: '🎤 Voice message', document: '📄 ' + (media.name ?? 'Document') } as Row)[kind] ?? '';
  // An automatic message (no team member) doesn't count as answering the customer.
  if (userId === null) {
    await s.db.prepare("UPDATE wa_chats SET last_out_at = datetime('now'), last_at = datetime('now'), last_text = ?, last_dir = 'out' WHERE id = ?").bind(mbSubstr(preview, 0, 200), chat.id).run();
    return id;
  }
  // The customer got an answer: no longer waiting, and the first answer time is kept for the reports.
  // A person writing takes the chat from the bot.
  await s.db.prepare(`UPDATE wa_chats SET last_out_at = datetime('now'), last_at = datetime('now'), last_text = ?, last_dir = 'out', waiting_since = NULL,
    bot = CASE WHEN bot = 'on' THEN 'human' ELSE bot END, bot_at = CASE WHEN bot = 'on' THEN datetime('now') ELSE bot_at END,
    first_reply_at = COALESCE(first_reply_at, CASE WHEN first_in_at IS NOT NULL THEN datetime('now') END), first_reply_by = COALESCE(first_reply_by, ?) WHERE id = ?`)
    .bind(mbSubstr(preview, 0, 200), userId, chat.id).run();
  return id;
}

// Sending in the background: the message is saved as 'sending' (🕓) and the dashboard gets its answer at once; the call
// to Meta runs after the reply has gone out. ✓ (or ⚠ with the reason) shows on the chat's next update.
// One request's messages go out one at a time, in the order they were written (afterReply runs them in turn).
export function waSendLater(s: Shop, messageId: number, _chatId: number, send: () => Promise<Row>): void {
  afterReply(s, async () => {
    try {
      const r = await send();
      await s.db.prepare("UPDATE wa_messages SET wamid = ?, status = CASE WHEN status = 'sending' THEN 'sent' ELSE status END WHERE id = ?").bind(String(r.messages?.[0]?.id ?? ''), messageId).run();
    } catch (e) {
      await s.db.prepare("UPDATE wa_messages SET status = 'failed', error = ? WHERE id = ?").bind(mbSubstr(e instanceof Error ? e.message : String(e), 0, 300), messageId).run();
    }
  });
}

const waMessages = (s: Shop) => '/' + waCfg(s).phone + '/messages';
const waContext = (replyTo: string): Row => (replyTo !== '' ? { context: { message_id: replyTo } } : {});

// background: the inbox (instant, 🕓 then ✓); false for other pages, which wait for Meta's answer.
// replyTo: the wamid of the message being answered (WhatsApp shows it quoted above the reply).
export async function waSendText(s: Shop, chat: Row, text: string, userId: number | null, preview = true, background = false, replyTo = ''): Promise<number> {
  text = phpTrim(text);
  if (text === '') throw new ShopError('Write a message first.');
  // The same message from the same person a moment ago (Enter pressed twice, a double tap): not sent again.
  if (userId !== null) {
    const dup = await s.db.prepare("SELECT id FROM wa_messages WHERE chat_id = ? AND dir = 'out' AND user_id = ? AND body = ? AND created_at > datetime('now', '-20 seconds') ORDER BY id DESC LIMIT 1")
      .bind(Number(chat.id), userId, text).first<Row>();
    if (dup && Number(dup.id)) return Number(dup.id);
  }
  waWindowCheck(chat);
  if (smChannel(chat) !== 'wa') replyTo = '';
  const send = smChannel(chat) !== 'wa' ? () => smSendText(s, chat, text) : () => waGraph(s, 'POST', waMessages(s), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: chat.wa_id, type: 'text', text: { body: mbSubstr(text, 0, 4096), preview_url: preview }, ...waContext(replyTo) });
  if (background) {
    const id = await waRecordOut(s, chat, '', 'text', text, {}, userId, 'sending');
    await waReplyMeta(s, id, replyTo);
    waSendLater(s, id, Number(chat.id), send);
    return id;
  }
  const r = await send();
  const id = await waRecordOut(s, chat, String(r.messages?.[0]?.id ?? ''), 'text', text, {}, userId);
  await waReplyMeta(s, id, replyTo);
  return id;
}

// The quoted message is kept like a customer's reply ('context'), so the inbox draws it the same way.
async function waReplyMeta(s: Shop, id: number, replyTo: string): Promise<void> {
  if (replyTo !== '') await s.db.prepare('UPDATE wa_messages SET meta = ? WHERE id = ?').bind(phpJsonPlain({ context: replyTo }), id).run();
}

// The wamid of a message in this chat that can be quoted or reacted to (WhatsApp only; '' when it has none yet).
export async function waTargetWamid(s: Shop, chat: Row, messageId: number): Promise<string> {
  if (!messageId) return '';
  const r = await s.db.prepare("SELECT wamid FROM wa_messages WHERE id = ? AND chat_id = ? AND kind NOT IN ('reaction', 'note')").bind(messageId, chat.id).first<Row>();
  const w = String(r?.wamid ?? '');
  if (w === '') throw new ShopError('This message can’t be answered or reacted to yet. Try again in a moment.');
  return w;
}

// A reaction from the team, like WhatsApp: one per message (a new one replaces it, '' takes it away).
export async function waSendReaction(s: Shop, chat: Row, messageId: number, emoji: string, user: Row): Promise<number> {
  if (smChannel(chat) !== 'wa') throw new ShopError('Reactions work in WhatsApp chats only.');
  waWindowCheck(chat);
  const wamid = await waTargetWamid(s, chat, messageId);
  await waGraph(s, 'POST', waMessages(s), { messaging_product: 'whatsapp', recipient_type: 'individual', to: chat.wa_id, type: 'reaction', reaction: { message_id: wamid, emoji } });
  const r = await s.db.prepare("INSERT INTO wa_messages (chat_id, wamid, dir, kind, body, status, meta, created_at) VALUES (?, '', 'out', 'reaction', ?, 'sent', ?, datetime('now'))")
    .bind(chat.id, emoji, phpJsonU({ reaction_to: wamid, via: String(user.name) })).run();
  return Number(r.meta.last_row_id);
}

// The kind of file a mime type is, among what the channel can send (the type check of wa_send_file()).
export function fileKind(channel: string, mime: string): string | null {
  const allowed = channel === 'wa' ? WA_SEND_TYPES : smSendTypes(channel);
  for (const [k, [types]] of Object.entries(allowed)) if (types.includes(mime)) return k;
  return null;
}

// Send a file the team uploaded (or a document made by the dashboard). bytes: the file; the copy goes to R2.
export async function waSendFile(s: Shop, chat: Row, bytes: Uint8Array, mimeIn: string, name: string, caption: string, userId: number | null, background = false, replyTo = ''): Promise<number> {
  waWindowCheck(chat);
  const channel = smChannel(chat);
  if (channel !== 'wa') replyTo = '';
  let mime = mimeIn || 'application/octet-stream';
  if (mime === 'audio/x-m4a') mime = 'audio/mp4';
  // A voice note recorded on an iPhone (M4A) can look like an MP4 video to the type check.
  if (mime === 'video/mp4' && /\.m4a$/i.test(name)) mime = 'audio/mp4';
  const allowed = channel === 'wa' ? WA_SEND_TYPES : smSendTypes(channel);
  const app = smNames[channel];
  const kind = fileKind(channel, mime);
  if (!kind) throw new ShopError(app + ' can’t send this kind of file (' + mime + ').' + (channel === 'ig' ? ' Instagram takes photos (JPG, PNG), videos (MP4), and PDF files.' : ' Photos must be JPG or PNG; videos MP4.'));
  const size = bytes.byteLength;
  if (size > allowed[kind][1]) throw new ShopError('This file is too large for ' + app + ' (max ' + (allowed[kind][1] >> 20) + ' MB for this type).');
  // Keep our own copy for the chat history.
  const ext = (extOf(name) || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const rel = yearMonth() + '/out-' + kind + '-' + randomHex(8) + '.' + ext;
  const bucket = mediaBucket(s);
  try { await bucket.put(MEDIA_PREFIX + rel, bytes, { httpMetadata: { contentType: mime } }); }
  catch { throw new ShopError('Could not save the file.'); }
  const send = channel !== 'wa' ? () => smSendFile(s, chat, rel, kind, caption) : async () => {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mime);
    form.append('file', new File([bytes], name, { type: mime }));
    const up = await waGraph(s, 'POST', '/' + waCfg(s).phone + '/media', form);
    const obj: Row = { id: String(up.id ?? '') };
    if (caption !== '' && kind !== 'audio') obj.caption = mbSubstr(caption, 0, 1024);
    if (kind === 'document') obj.filename = mbSubstr(name, 0, 240);
    return waGraph(s, 'POST', waMessages(s), { messaging_product: 'whatsapp', recipient_type: 'individual', to: chat.wa_id, type: kind, [kind]: obj, ...waContext(replyTo) });
  };
  const media = { path: rel, mime, name, size };
  if (background) {
    // The copy stays for the chat history even if WhatsApp refuses it (the message shows ⚠).
    const id = await waRecordOut(s, chat, '', kind, caption, media, userId, 'sending');
    await waReplyMeta(s, id, replyTo);
    waSendLater(s, id, Number(chat.id), send);
    return id;
  }
  let r: Row;
  try { r = await send(); } catch (e) { await bucket.delete(MEDIA_PREFIX + rel).catch(() => {}); throw e; }
  const id = await waRecordOut(s, chat, String(r.messages?.[0]?.id ?? ''), kind, caption, media, userId);
  await waReplyMeta(s, id, replyTo);
  return id;
}

// A product from the shop: its photo, with name, short line, price and the link to order as the caption.
export async function waSendProduct(s: Shop, chat: Row, productId: string, ar: boolean, userId: number | null): Promise<number> {
  waWindowCheck(chat);
  const p = (await shopProducts(s)).find((x) => x.id === productId);
  if (!p) throw new ShopError('That product isn’t in the shop (it may be a draft or archived).');
  // Short, like the chat bot's cards: the photo says the rest, the link has the details.
  const caption = await botCardText(s, p, ar);
  const photo = p.images?.length ? await waProductPhoto(s, String(p.images[0])) : null;
  if (!photo) return waSendText(s, chat, caption, userId, true, true);
  const media = { path: photo.path, mime: 'image/jpeg', name: p.id + '.jpg', size: photo.size };
  if (smChannel(chat) !== 'wa') {
    // Instagram / Messenger: the photo, then the text (no *bold* there, so plain).
    const plain = caption.split('*').join('');
    const id = await waRecordOut(s, chat, '', 'image', plain, media, userId, 'sending');
    waSendLater(s, id, Number(chat.id), () => smSendFile(s, chat, photo.path, 'image', plain));
    return id;
  }
  // The photo's id at Meta is kept for 20 days (Meta keeps uploads 30), so sending the same product again is a single
  // quick call. If Meta no longer has it, upload again once.
  const send = async (fresh: boolean) => waGraph(s, 'POST', waMessages(s), { messaging_product: 'whatsapp', recipient_type: 'individual',
    to: chat.wa_id, type: 'image', image: { id: await waMediaId(s, photo, fresh), caption: mbSubstr(caption, 0, 1024) } });
  const id = await waRecordOut(s, chat, '', 'image', caption, media, userId, 'sending');
  waSendLater(s, id, Number(chat.id), async () => { try { return await send(false); } catch (e) { if (e instanceof ShopError) return send(true); throw e; } });
  return id;
}

// A product photo's id at Meta, uploaded once and kept 20 days (bot_media_id() / the upload in wa_send_product()).
export async function waMediaId(s: Shop, photo: { path: string; key: string }, fresh: boolean): Promise<string> {
  let mid = fresh ? null : await waSetting<Row>(s, 'pm.' + photo.key);
  if (!mid || typeof mid !== 'object' || Math.trunc(Number(mid.at ?? 0)) < nowUnix() - 20 * 86400) {
    const obj = await mediaBucket(s).get(MEDIA_PREFIX + photo.path);
    if (!obj) throw new ShopError('The product photo is missing.');
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'image/jpeg');
    form.append('file', new File([await obj.arrayBuffer()], 'product.jpg', { type: 'image/jpeg' }));
    const up = await waGraph(s, 'POST', '/' + waCfg(s).phone + '/media', form);
    mid = { id: String(up.id ?? ''), at: nowUnix() };
    await waSetSetting(s, 'pm.' + photo.key, mid);
  }
  return String(mid.id);
}

// What a product message needs (name, short line, price, in stock) without the full SEO texts.
export function waProductBrief(p: Row, ar: boolean): Row {
  const sizes: Row[] = [];
  const disc = Number(p.discountPct) || 0;
  for (const v of p.variants ?? []) {
    let price = Number(v.price) || Number(p.price);
    if (disc) price = round(price * (1 - disc / 100)); // whole pounds, like checkout
    sizes.push({ label: v.label, price, stock: Math.trunc(Number(v.stock)) || 0 });
  }
  const sale = disc ? round(Number(p.price) * (1 - disc / 100)) : Number(p.price);
  return { title: ar && p.nameAr ? p.nameAr : p.name, summary: ar && p.subAr ? p.subAr : String(p.sub ?? ''), cat: p.cat, sizes,
    low: sizes.length ? Math.min(...sizes.map((z) => z.price)) : sale,
    inStock: p.cat === 'services' || (sizes.length ? sizes.reduce((a, z) => a + z.stock, 0) > 0 : Number(p.stock) > 0) };
}

// A product photo as a JPEG for WhatsApp (lib/files.ts productPhoto(); null = send the card as text).
export async function waProductPhoto(s: Shop, path: string): Promise<{ path: string; key: string; size: number } | null> {
  return productPhoto(s, path);
}

// Blue ticks for the customer once the team opens the chat.
export async function waMarkRead(s: Shop, chat: Row): Promise<void> {
  const [last] = await s.db.batch([
    s.db.prepare("SELECT wamid FROM wa_messages WHERE chat_id = ? AND dir = 'in' AND kind != 'reaction' ORDER BY id DESC LIMIT 1").bind(chat.id),
    s.db.prepare('UPDATE wa_chats SET unread = 0 WHERE id = ?').bind(chat.id),
  ]);
  const wamid = String((last.results[0] as Row | undefined)?.wamid ?? '');
  if (smChannel(chat) !== 'wa') { if (wamid) await smMarkSeen(s, chat); return; }
  if (wamid && waReady(s)) {
    try { await waGraph(s, 'POST', waMessages(s), { messaging_product: 'whatsapp', status: 'read', message_id: wamid }); }
    catch { /* not important enough to bother the team */ }
  }
}

// ---------- payments ----------

// A Paymob payment arrived for an order: thank the customer in their WhatsApp chat (when the 24-hour window allows it)
// and tell whoever handles them on Telegram. Runs after the reply to Paymob/the customer.
export function waPaymentReceived(s: Shop, orderId: number, amount: number): void {
  afterReply(s, async () => {
    try {
      const o = await s.db.prepare('SELECT o.*, u.name AS rep_name FROM orders o LEFT JOIN users u ON u.id = o.rep_id WHERE o.id = ?').bind(orderId).first<Row>();
      if (!o) return;
      const num = orderNumber(orderId);
      const due = Math.max(0, round(Number(o.total) - await orderPaid(s, orderId), 2));
      const fmt = (n: number) => numberFormat(n, n === Math.floor(n) ? 0 : 2);
      const waId = waIdFromPhone(String(o.phone ?? ''));
      const chat = waId ? await chatByWaId(s, waId) : null;
      if (chat && waReady(s) && waWindowOpen(chat)) {
        const text = '✅ تم استلام دفعتك ' + fmt(amount) + ' ' + MARKET.cur_ar + ' لطلب ' + num + '. شكرًا لك!'
          + (due > 0 ? '\nالمتبقي: ' + fmt(due) + ' ' + MARKET.cur_ar : o.source === 'Digital' ? '\nلينك الكيت اتبعت على إيميلك.' : '\nطلبك مدفوع بالكامل، وهنتواصل معاك بخصوص التنفيذ والتوصيل.')
          + '\n\nPayment received: ' + MARKET.cur_en + ' ' + fmt(amount) + ' for order ' + num + '. Thank you!' + (due > 0 ? ' Remaining: ' + MARKET.cur_en + ' ' + fmt(due) + '.' : '');
        try { await waSendText(s, chat, text, null, false); } catch (e) { await opsError(s, 'WhatsApp', 'The payment thank-you message could not be sent', e); }
      }
      if (!tgReady(s)) return;
      // Telegram: the chat's person, else the order's rep, else the managers.
      const who = chat && chat.assigned_to ? Number(chat.assigned_to) : o.rep_id ? Number(o.rep_id) : 0;
      const to = who ? (await s.db.prepare('SELECT id, name, tg_chat_id FROM users WHERE id = ? AND active = 1 AND tg_chat_id IS NOT NULL').bind(who).all<Row>()).results : await tgManagers(s);
      const msg = '💳 <b>Payment received · تم الدفع</b>\n' + tgH(String(o.customer ?? '')) + ' paid <b>' + MARKET.cur_en + ' ' + fmt(amount) + '</b> for ' + num
        + '\n' + (due > 0 ? 'Still due · المتبقي: ' + MARKET.cur_en + ' ' + fmt(due) : '✓ Fully paid · مدفوع بالكامل');
      const button = chat ? tgOpenButton(s, chat) : ['Open order · افتح الطلب', s.site + '/admin/#orders'] as [string, string];
      for (const user of to) await tgSendUser(s, user, msg, button);
    } catch (e) {
      console.error('[shop] payment received notice: ' + (e instanceof Error ? e.message : String(e)));
    }
  });
}

// ---------- housekeeping ----------

// Once a day: delete videos older than the chosen number of days (0 = keep). The message stays, marked as removed.
export async function waCleanup(s: Shop): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  if ((await waSetting(s, 'cleaned_on')) === day) return;
  await waSetSetting(s, 'cleaned_on', day);
  const days = Math.trunc(Number(await waSetting(s, 'video_days', 90)));
  if (days <= 0) return;
  const { results } = await s.db.prepare("SELECT id, media_path FROM wa_messages WHERE kind = 'video' AND media_path != '' AND created_at < datetime('now', ?) LIMIT 500").bind('-' + days + ' days').all<Row>();
  if (!results.length) return;
  if (s.env.FILES) await s.env.FILES.delete(results.map((m) => MEDIA_PREFIX + String(m.media_path))).catch(() => {});
  const note = '\n(video removed after ' + days + ' days to save space)';
  await s.db.batch(results.map((m) => s.db.prepare("UPDATE wa_messages SET media_path = '', media_size = 0, body = TRIM(body || ?) WHERE id = ?").bind(note, m.id)));
}

export async function waStorageBytes(s: Shop): Promise<number> {
  const r = await s.db.prepare("SELECT COALESCE(SUM(media_size), 0) AS n FROM wa_messages WHERE media_path != ''").first<Row>();
  return Math.trunc(Number(r?.n ?? 0));
}

// ---------- going live: what Settings → WhatsApp checks ----------
export async function waLiveStatus(s: Shop): Promise<Row> {
  const c = waCfg(s);
  const out: Row = { number: null, token: null, wabas: new Map<string, boolean | null>(), errors: [] as string[] };
  try {
    out.number = await waGraph(s, 'GET', '/' + encodeURIComponent(c.phone) + '?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status,status,platform_type,account_mode,throughput');
  } catch (e) { out.errors.push((e as Error).message); }
  let appId: string | null = null;
  const wabas = out.wabas as Map<string, boolean | null>;
  try {
    const t = ((await waGraph(s, 'GET', '/debug_token?input_token=' + encodeURIComponent(c.token))).data ?? {}) as Row;
    appId = t.app_id !== undefined ? String(t.app_id) : null;
    out.token = { expires: Math.trunc(Number(t.expires_at ?? 0)), valid: !!t.is_valid, scopes: t.scopes ?? [] };
    for (const g of Array.isArray(t.granular_scopes) ? t.granular_scopes : []) {
      if (['whatsapp_business_management', 'whatsapp_business_messaging'].includes(g?.scope ?? '')) for (const id of Array.isArray(g.target_ids) ? g.target_ids : []) if (!wabas.has(String(id))) wabas.set(String(id), null);
    }
  } catch (e) { out.errors.push((e as Error).message); }
  if (c.waba) { const rest = [...wabas].filter(([k]) => k !== c.waba); wabas.clear(); wabas.set(c.waba, null); for (const [k, v] of rest) wabas.set(k, v); }
  out.owner = null;
  outer: for (const id of wabas.keys()) {
    try {
      for (const n of ((await waGraph(s, 'GET', '/' + encodeURIComponent(id) + '/phone_numbers?fields=id,display_phone_number')).data ?? []) as Row[]) {
        if (String(n.id ?? '') === c.phone) { out.owner = id; break outer; }
      }
    } catch { /* not allowed to read this account: skip */ }
  }
  for (const id of [...wabas.keys()]) {
    try {
      const apps = ((await waGraph(s, 'GET', '/' + encodeURIComponent(id) + '/subscribed_apps')).data ?? []) as Row[];
      const ids = apps.map((a) => String(a.whatsapp_business_api_data?.id ?? a.id ?? ''));
      wabas.set(id, appId ? ids.includes(appId) : apps.length > 0);
    } catch (e) { wabas.set(id, false); out.errors.push((e as Error).message); }
  }
  out.lastWebhook = await waSetting(s, 'last_webhook', null);
  return out;
}

// ---------- message templates ----------
// After 24 hours without a message from the customer, WhatsApp only allows templates approved by Meta in advance.
// vars: what fills each blank, in order; 'needs' = what the chat must have.
export interface WaTemplate { category: string; vars: string[]; needs: string; title: string; ar: string; en: string; auto?: boolean;
  button?: { var: string; ar: string; en: string; base: string; example: string } }
export const WA_TEMPLATES: Record<string, WaTemplate> = {
  wts_follow_up: {
    category: 'MARKETING', vars: ['name'], needs: '', title: 'Follow-up',
    ar: 'أهلًا يا {{1}} 👋\nمعاك فريق Where To Spot. حبينا نطمن لو محتاج أي تفاصيل أو مساعدة في طلبك، إحنا موجودين هنا ونرد عليك بسرعة.',
    en: "Hi {{1}} 👋\nThis is the Where To Spot team. Just checking in: if you need any details or help with your order, we're right here and happy to help.",
  },
  wts_payment_reminder: {
    category: 'UTILITY', vars: ['name', 'order', 'due'], needs: 'unpaid', title: 'Payment reminder',
    ar: 'أهلًا يا {{1}}،\nطلبك رقم {{2}} بقيمة {{3}} ج.م لسه مستني الدفع. تقدر تدفع بالبطاقة أو المحفظة الإلكترونية من الزرار تحت، والدفع آمن عبر Paymob.',
    en: 'Hi {{1}},\nYour order {{2}} for EGP {{3}} is still waiting for payment. You can pay by card or mobile wallet with the button below. Payments are secure through Paymob.',
    button: { var: 'pay', ar: 'ادفع الآن', en: 'Pay now', base: '/api/pay.php?', example: 'o=1001&k=0a1b2c3d4e5f6a7b8c9d' },
  },
  wts_order_shipped: {
    category: 'UTILITY', vars: ['name', 'order'], needs: 'shipped', title: 'Order shipped',
    ar: 'أهلًا يا {{1}}،\nطلبك رقم {{2}} اتشحن مع بوسطة 🚚 وهيوصلك خلال أيام قليلة. تقدر تتابع الشحنة من الزرار تحت.',
    en: 'Hi {{1}},\nYour order {{2}} has shipped with Bosta 🚚 and will reach you in a few days. You can follow the shipment with the button below.',
    button: { var: 'track', ar: 'تتبع الشحنة', en: 'Track shipment', base: 'https://bosta.co/tracking-shipments?shipment-number=', example: '7234519820' },
  },
  wts_out_for_delivery: {
    category: 'UTILITY', vars: ['name', 'order'], needs: 'shipped', title: 'Out for delivery',
    ar: 'أهلًا يا {{1}}،\nطلبك رقم {{2}} خرج مع المندوب للتوصيل النهارده 🛵 خلي موبايلك جنبك عشان المندوب يقدر يكلمك.',
    en: 'Hi {{1}},\nYour order {{2}} is out for delivery today 🛵 Please keep your phone close so the courier can reach you.',
  },
  wts_delivery_failed: {
    category: 'UTILITY', vars: ['name', 'order'], needs: 'shipped', title: 'Delivery attempt failed',
    ar: 'أهلًا يا {{1}}،\nالمندوب حاول يوصل طلبك رقم {{2}} ومقدرش. رد على الرسالة دي بالوقت أو العنوان المناسب لك، وفريقنا هيرتب التوصيل تاني.',
    en: "Hi {{1}},\nThe courier tried to deliver your order {{2}} but couldn't. Reply to this message with a time or address that suits you, and our team will arrange delivery again.",
  },
  wts_cart_reminder: {
    category: 'MARKETING', vars: ['name'], needs: '', auto: true, title: 'Cart reminder',
    ar: 'أهلًا يا {{1}} 👋\nطلبك في Where To Spot لسه ما كملش، والسلة زي ما سبتها. تقدر تكمله في دقيقة من الزرار تحت.',
    en: "Hi {{1}} 👋\nYour Where To Spot order isn't finished yet, and your cart is just as you left it. You can complete it in a minute with the button below.",
    button: { var: 'cart', ar: 'كمّل طلبك', en: 'Complete your order', base: '/?restore=', example: '0a1b2c3d4e5f6a7b8c9d0e1f' },
  },
  wts_reorder: {
    category: 'MARKETING', vars: ['name', 'product'], needs: '', auto: true, title: 'Reorder reminder',
    ar: 'أهلًا يا {{1}} 👋\nقرّبت تخلص {{2}}؟ تقدر تطلبها تاني في دقيقة من الزرار تحت، وتوصلك خلال 2–5 أيام.',
    en: 'Hi {{1}} 👋\nRunning low on {{2}}? You can order it again in a minute with the button below; it reaches you in 2–5 days.',
    button: { var: 'product', ar: 'اطلب تاني', en: 'Order again', base: '/p/', example: 'bonds-chrome' },
  },
  wts_order_delivered: {
    category: 'UTILITY', vars: ['name', 'order'], needs: 'delivered', title: 'Order delivered',
    ar: 'أهلًا يا {{1}}،\nطلبك رقم {{2}} اتسلم ✅ نتمنى يعجبك! لو عندك أي سؤال أو ملاحظة، رد على الرسالة دي وهنساعدك على طول.',
    en: "Hi {{1}},\nYour order {{2}} has been delivered ✅ We hope you love it! If you have any question or comment, just reply to this message and we'll help right away.",
  },
};

// The WhatsApp account (WABA) that holds our number: from config, else found once and remembered.
export async function waWabaId(s: Shop): Promise<string> {
  const c = waCfg(s);
  if (c.waba) return c.waba;
  const saved = await waSetting<Row>(s, 'waba_owner');
  if (saved && typeof saved === 'object' && String(saved.phone ?? '') === c.phone && saved.id) return String(saved.id);
  const owner = (await waLiveStatus(s)).owner ?? null;
  if (!owner) throw new ShopError('Couldn’t find the WhatsApp account of this number. Add \'waba_id\' to the whatsapp block in api/config.local.php.');
  await waSetSetting(s, 'waba_owner', { id: owner, phone: c.phone });
  return owner;
}

export const waTemplateButtonUrl = (s: Shop, b: { base: string }): string => (b.base.startsWith('http') ? b.base : s.site + b.base);

// Our templates with their status at Meta (one row per template and language).
export async function waTemplateStatus(s: Shop): Promise<Row[]> {
  const meta = new Map<string, Row>();
  const res = await waGraph(s, 'GET', '/' + encodeURIComponent(await waWabaId(s)) + '/message_templates?fields=name,language,status,category,rejected_reason&limit=200');
  for (const t of (Array.isArray(res.data) ? res.data : []) as Row[]) meta.set(t.name + '|' + t.language, t);
  const seen: Row = {};
  for (const [k, t] of meta) seen[k] = { status: t.status ?? '', category: t.category ?? '' };
  await waSetSetting(s, 'templates_seen', meta.size ? seen : []);
  await waSetSetting(s, 'templates_seen_at', nowUnix());
  const rows: Row[] = [];
  for (const [name, t] of Object.entries(WA_TEMPLATES)) for (const lang of ['ar', 'en'] as const) {
    const m = meta.get(name + '|' + lang);
    rows.push({ name, title: t.title, lang, category: m?.category ?? t.category, status: m?.status ?? 'NOT_SUBMITTED',
      reason: (m?.rejected_reason ?? '') !== 'NONE' ? String(m?.rejected_reason ?? '') : '', text: t[lang] });
  }
  return rows;
}

// Submit the templates Meta doesn't have yet (both languages). Returns how many were sent and any errors.
export async function waTemplatesSubmit(s: Shop): Promise<Row> {
  const have = new Set<string>();
  for (const r of await waTemplateStatus(s)) if (r.status !== 'NOT_SUBMITTED') have.add(r.name + '|' + r.lang);
  let sent = 0;
  const errors: string[] = [];
  for (const [name, t] of Object.entries(WA_TEMPLATES)) for (const lang of ['ar', 'en'] as const) {
    if (have.has(name + '|' + lang)) continue;
    const examples: Row = { name: lang === 'ar' ? 'أحمد' : 'Ahmed', order: 'WTS-1024', due: '450', product: lang === 'ar' ? 'قهوة كروم بلند' : 'Chrome Coffee Blend' };
    const components: Row[] = [{ type: 'BODY', text: t[lang], example: { body_text: [t.vars.map((v) => examples[v])] } }];
    if (t.button) {
      const b = t.button;
      components.push({ type: 'BUTTONS', buttons: [{ type: 'URL', text: b[lang], url: waTemplateButtonUrl(s, b) + '{{1}}', example: [waTemplateButtonUrl(s, b) + b.example] }] });
    }
    try {
      await waGraph(s, 'POST', '/' + encodeURIComponent(await waWabaId(s)) + '/message_templates', { name, language: lang, category: t.category, components });
      sent++;
    } catch (e) { errors.push(t.title + ' (' + lang + '): ' + (e as Error).message); }
  }
  return { sent, errors };
}

// Can this order be paid by link right now? '' = yes, otherwise the reason (pay_link_problem()).
export async function payLinkProblem(s: Shop, o: Row): Promise<string> {
  if (!Object.keys(paymobMethods(s)).length) return 'Online payment isn’t set up (Settings → Online payments).';
  if (['Cancelled', 'Returned', 'Delivered'].includes(o.status)) return 'This order is ' + String(o.status).toLowerCase() + '.';
  if (round(Number(o.total) - await orderPaid(s, Number(o.id)), 2) <= 0) return 'This order is already paid.';
  return '';
}

// What fills the blanks for this chat, per template: ready to send, or why not (e.g. no unpaid order).
export async function waTemplateOptions(s: Shop, chat: Row, lang: 'ar' | 'en'): Promise<Row[]> {
  // Meta's approval can arrive any time: check again when it's been 5 minutes and one isn't approved yet.
  let seen = ((await waSetting(s, 'templates_seen', [])) ?? []) as Row;
  const approved = Object.values(seen).filter((t: any) => (t?.status ?? '') === 'APPROVED').length;
  if (approved < Object.keys(WA_TEMPLATES).length * 2 && Math.trunc(Number(await waSetting(s, 'templates_seen_at', 0))) < nowUnix() - 300) {
    try { await waTemplateStatus(s); seen = ((await waSetting(s, 'templates_seen', [])) ?? []) as Row; } catch { /* use what we know */ }
  }
  let lead: string | null = null;
  if (chat.lead_id) lead = ((await s.db.prepare('SELECT name FROM leads WHERE id = ?').bind(Number(chat.lead_id)).first<Row>())?.name as string) ?? null;
  const first = phpTrim(String(lead || chat.name || '')).split(/\s+/)[0] ?? '';
  const name = mbLen(first) > 1 && !/\d/.test(first) ? first : lang === 'ar' ? 'حضرتك' : 'there';
  // This customer's orders (same phone number), newest first.
  let orders: Row[] = [];
  const key = phoneKey(waLocalPhone(String(chat.wa_id)));
  if (key) orders = (await s.db.prepare("SELECT * FROM orders WHERE REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', '') LIKE ? ORDER BY id DESC LIMIT 20").bind('%' + key).all<Row>()).results;
  const pick = async (needs: string): Promise<Row | null> => {
    for (const o of orders) {
      // Online-payment orders not paid yet (a cash-on-delivery order isn't "waiting for payment").
      if (needs === 'unpaid' && (o.status === 'Awaiting payment' || (o.payment !== 'cod' && ['Pending', 'Confirmed'].includes(o.status))) && (await payLinkProblem(s, o)) === '') return o;
      if (needs === 'shipped' && o.status === 'Shipped' && o.tracking_number) return o;
      if (needs === 'delivered' && o.status === 'Delivered') return o;
    }
    return null;
  };
  const out: Row[] = [];
  for (const [tname, t] of Object.entries(WA_TEMPLATES)) {
    if (t.auto) continue;
    const status = String(seen[tname + '|' + lang]?.status ?? 'NOT_SUBMITTED');
    const o = t.needs ? await pick(t.needs) : null;
    const why = status !== 'APPROVED' ? (status === 'NOT_SUBMITTED' ? 'Not submitted to Meta yet (Settings → WhatsApp).' : 'Meta status: ' + status.replace(/_/g, ' ').toLowerCase() + '.')
      : t.needs && !o ? ({ unpaid: 'No unpaid online order for this customer.', shipped: 'No shipped order with a tracking number.', delivered: 'No delivered order.' } as Row)[t.needs] : '';
    const vals: string[] = [];
    let due = 0;
    if (o) due = round(Number(o.total) - await orderPaid(s, Number(o.id)), 2);
    for (const v of t.vars) vals.push(v === 'name' ? name : v === 'order' ? (o ? orderNumber(Number(o.id)) : '') : o ? numberFormat(due, due === Math.floor(due) ? 0 : 2) : '');
    let btn: string | null = null;
    if (t.button && o) btn = t.button.var === 'pay' ? 'o=' + Number(o.id) + '&k=' + await payLinkKey(s, Number(o.id)) : String(o.tracking_number);
    let text = t[lang];
    vals.forEach((v, i) => { text = text.split('{{' + (i + 1) + '}}').join(v !== '' ? v : '…'); });
    out.push({ name: tname, title: t.title, category: t.category, ready: why === '', why, preview: text, button: t.button ? t.button[lang] : '',
      orderId: o ? Number(o.id) : null, vals, btn });
  }
  return out;
}

// Send one template to a chat (any time, even after 24 hours). Saved in the history with its text filled in.
export async function waSendTemplate(s: Shop, chat: Row, name: string, lang: 'ar' | 'en', userId: number): Promise<number> {
  if (!WA_TEMPLATES[name]) throw new ShopError('Unknown template.');
  if (smChannel(chat) !== 'wa') throw new ShopError('Templates are for WhatsApp only.');
  let opt: Row | null = null;
  for (const o of await waTemplateOptions(s, chat, lang)) if (o.name === name) opt = o;
  if (!opt || !opt.ready) throw new ShopError(opt?.why ?? 'This template can’t be sent.');
  return waSendTemplateFilled(s, chat, name, lang, opt.vals, opt.btn, userId);
}

// A template with its blanks already chosen (also for automatic order updates, userId null).
export async function waSendTemplateFilled(s: Shop, chat: Row, name: string, lang: 'ar' | 'en', vals: unknown[], btn: string | null, userId: number | null): Promise<number> {
  const t = WA_TEMPLATES[name];
  const components: Row[] = [{ type: 'body', parameters: vals.map((v) => ({ type: 'text', text: String(v) })) }];
  if (btn !== null) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: btn }] });
  let text = t[lang];
  vals.forEach((v, i) => { text = text.split('{{' + (i + 1) + '}}').join(String(v)); });
  const body = text + (t.button ? '\n[' + t.button[lang] + ']' : '');
  const id = await waRecordOut(s, chat, '', 'template', body, {}, userId, 'sending');
  waSendLater(s, id, Number(chat.id), () => waGraph(s, 'POST', waMessages(s), { messaging_product: 'whatsapp', recipient_type: 'individual', to: chat.wa_id,
    type: 'template', template: { name, language: { code: lang }, components } }));
  return id;
}
