// Instagram Direct and Facebook Messenger in the same inbox as WhatsApp: port of api/social.php.
// Their chats live in wa_chats / wa_messages next to WhatsApp's, told apart by `channel` ('ig' or 'fb') and a wa_id of
// 'ig:<id>' / 'fb:<id>'. Several Pages (our other brands, e.g. Cairo Roast): each chat remembers its Page in wa_chats.page
// ('' = the main Page) and every reply goes out through that chat's own Page and key.
// Settings: the secret SOCIAL_CONFIG, the 'social' block of api/config.local.php as JSON
// ({page_id, page_token, ig_id, label, app_id, app_secret, verify_token, graph_url, graph_version, pages: [...]}).
import { mbSubstr, mbLen, mbStrrpos, phpJsonU, phpJsonPlain, randomHex, phpTrim } from './php';
import type { Row } from './catalog';
import { ShopError, logActivity, opsError, insertLead, touchLead, nowUnix, today, type Shop } from './shop';
import { parseUtc, utcStamp } from './time';
import { waCfg, waSetting, waSetSetting, chatByWaId, waPickAgent, waAssign, mediaBucket, MEDIA_PREFIX, WA_SEND_TYPES } from './wa';
import { botPlanSafe, botRunSafe, botTakes } from './bot';
import { tgAlertMessage } from './telegram';
import { auAfterHoursSafe } from './automations';

export const smNames: Record<string, string> = { wa: 'WhatsApp', ig: 'Instagram', fb: 'Messenger' };

export interface Page { id: string; label: string; token: string; ig_id: string; shop: boolean; main: boolean; site: string }

export function smCfg(s: Shop): Row {
  if (s.memo.smCfg) return s.memo.smCfg;
  let c: Row = {};
  try { const v = JSON.parse(s.env.SOCIAL_CONFIG ?? '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) c = v; } catch { /* not set up */ }
  return (s.memo.smCfg = c);
}

// Every Page in the inbox, by Page id: the main one first (the top of the 'social' block), then 'pages'.
// A page without its own 'page_token' uses the main one (a system user's key can reach several Pages).
export function smPages(s: Shop): Map<string, Page> {
  if (s.memo.smPages) return s.memo.smPages;
  const c = smCfg(s);
  const pages = new Map<string, Page>();
  const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
  const main = digits(c.page_id);
  if (main !== '') pages.set(main, { id: main, label: phpTrim(String(c.label ?? '')) || 'Where To Spot', token: String(c.page_token ?? ''), ig_id: digits(c.ig_id), shop: true, main: true, site: '' });
  for (const p of Array.isArray(c.pages) ? c.pages : Object.values(c.pages ?? {})) {
    const id = digits((p as Row)?.page_id);
    if (id === '' || pages.has(id)) continue;
    const site = String((p as Row).assistant ?? '').trim().replace(/\/+$/, '');
    pages.set(id, { id, label: phpTrim(String((p as Row).label ?? '')) || 'Page ' + id, token: String((p as Row).page_token || c.page_token || ''),
      ig_id: digits((p as Row).ig_id), shop: !!(p as Row).bot, main: false,
      // 'assistant' => the brand's website (https://…): its own assistant answers on this Page (brand-bot).
      site: /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(site) ? site.toLowerCase() : '' });
  }
  return (s.memo.smPages = pages);
}

export const smMainPage = (s: Shop): Page | null => { for (const p of smPages(s).values()) if (p.main) return p; return null; };
export const smMulti = (s: Shop): boolean => smPages(s).size > 1;

// The Page a chat belongs to ('' = the main Page). Strict: a Page taken out of the config is an error, so a reply
// never goes out from another brand's Page.
export function smChatPage(s: Shop, chat: Row, strict = true): Page | null {
  const id = String(chat.page ?? '');
  const pages = smPages(s);
  if (id !== '' && pages.has(id)) return pages.get(id)!;
  if (id === '' || !strict) return smMainPage(s);
  throw new ShopError('This chat came in through Page ' + id + ', which isn’t in api/config.local.php any more, so it can’t be answered from here.');
}

// The brand name shown on a chat: only once there's more than one Page, and only for chats on a Page.
export function smBrand(s: Shop, chat: Row): string {
  if (smChannel(chat) === 'wa' || !smMulti(s)) return '';
  const p = smChatPage(s, chat, false);
  return p ? p.label : '';
}

// The shop's own chats (WhatsApp and the main Page): where the bot, after-hours reply and follow-ups may answer.
export function smShopChat(s: Shop, chat: Row): boolean {
  if (smChannel(chat) === 'wa') return true;
  const id = String(chat.page ?? '');
  if (id === '') return true;
  const p = smPages(s).get(id);
  return p ? p.shop : false;
}

export function smReady(s: Shop): boolean {
  const main = smMainPage(s);
  return !!main && main.token !== '' && smAppSecret(s) !== '';
}

export const smAppSecret = (s: Shop): string => String(smCfg(s).app_secret || waCfg(s).appSecret || '');

export function smChannel(chat: Row): string {
  const c = String(chat.channel ?? '');
  if (c) return c;
  const m = /^(ig|fb):/.exec(String(chat.wa_id ?? ''));
  return m ? m[1] : 'wa';
}

// How a chat is named in the activity log and on Telegram: the phone number, or @handle / "Messenger" (with the brand).
export function smLabel(s: Shop, chat: Row, localPhone: (waId: string) => string): string {
  const ch = smChannel(chat);
  if (ch === 'wa') return localPhone(String(chat.wa_id));
  const who = String(chat.handle ?? '') !== '' ? '@' + chat.handle : phpTrim(String(chat.name ?? ''));
  const brand = smBrand(s, chat);
  return phpTrim((who !== '' ? who + ' · ' : '') + smNames[ch] + (brand !== '' ? ' · ' + brand : ''));
}

export async function smGraph(s: Shop, method: string, path: string, body: Row | null = null, page: Page | null = null): Promise<Row> {
  page = page ?? smMainPage(s);
  if (!page || page.token === '') throw new ShopError('Instagram and Messenger aren’t connected yet (no Page access key in api/config.local.php).');
  const token = await smToken(s, page);
  try {
    return await smCall(s, method, path, body, token);
  } catch (e) {
    // The key stopped working (190: expired) or isn't a Page key (210): ask Meta for the Page's key again, once.
    if (!(e instanceof ShopError) || ![190, 210].includes(e.code)) throw e;
    const fresh = await smToken(s, page, true);
    if (fresh === token) throw e;
    return smCall(s, method, path, body, fresh);
  }
}

// The Page's own key. The configured key can be a system user's: Meta then hands us the Page's key for it once, kept
// until the configured key changes. When Meta won't hand it out, the configured key is used and Meta is asked again an hour later.
export async function smToken(s: Shop, page: Page | null = null, fresh = false): Promise<string> {
  page = page ?? smMainPage(s);
  if (!page) return '';
  const given = page.token;
  const done = (s.memo.smTokens ??= {}) as Row;
  const tag = (await sha256(page.id + '|' + given)).slice(0, 16);
  if (tag in done && !fresh) return done[tag];
  const key = page.main ? 'sm_ptok' : 'sm_ptok_' + page.id;
  const kept = fresh ? null : await waSetting<Row>(s, key);
  const mainTag = page.main ? (await sha256(given)).slice(0, 16) : '';
  if (kept && typeof kept === 'object' && [tag, mainTag].includes(String(kept.k ?? '')) && (!kept.f || Math.trunc(Number(kept.f)) > nowUnix() - 3600)) return (done[tag] = String(kept.t));
  let own = '';
  try {
    const r = await smCall(s, 'GET', '/' + encodeURIComponent(page.id) + '?fields=access_token', null, given);
    own = String(r.access_token ?? '');
  } catch (e) {
    if (e instanceof ShopError && e.message.startsWith('Could not reach')) return given; // offline for a moment: ask again next time
    own = '';
  }
  await waSetSetting(s, key, own !== '' ? { k: tag, t: own } : { k: tag, t: given, f: nowUnix() });
  return (done[tag] = own !== '' ? own : given);
}

const sha256 = async (t: string): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function smCall(s: Shop, method: string, path: string, body: Row | null, token: string): Promise<Row> {
  const c = smCfg(s);
  const base = String(c.graph_url || waCfg(s).graphUrl).replace(/\/+$/, '') + '/' + String(c.graph_version || waCfg(s).version).replace(/^\/+|\/+$/g, '');
  const headers: Record<string, string> = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
  if (body !== null) headers['Content-Type'] = 'application/json';
  let res: Response;
  try { res = await fetch(base + path, { method, headers, body: body !== null ? phpJsonU(body) : undefined, signal: AbortSignal.timeout(Number(s.memo.smTimeout ?? 40) * 1000) }); }
  catch (e) { throw new ShopError('Could not reach Meta: ' + (e instanceof Error ? e.message : String(e))); }
  let json: unknown;
  try { json = JSON.parse(await res.text()); } catch { json = null; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ShopError('Unexpected reply from Meta (HTTP ' + res.status + ').');
  const j = json as Row;
  if (res.status >= 400 || j.error !== undefined) throw new ShopError(smErrorText((j.error ?? {}) as Row, res.status), Math.trunc(Number(j.error?.code ?? 0)) || 0);
  return j;
}

// Meta's errors in words the team can act on.
export function smErrorText(e: Row, code = 0): string {
  const c = Math.trunc(Number(e.code ?? 0));
  const sub = Math.trunc(Number(e.error_subcode ?? 0));
  if (c === 10 && sub === 2018278) return 'More than 24 hours since the customer’s last message, so Meta doesn’t allow a reply here. It opens again when they write.';
  if (c === 10 || c === 200) return 'Meta didn’t allow this (permission). Check that the Page access key has pages_messaging and instagram_manage_messages, and that the app is approved for them.';
  if (c === 190) return 'The Page access key has expired or was revoked. Make a new one and put it in api/config.local.php.';
  if (c === 100 && sub === 2018001) return 'This person can’t receive messages from the Page (they may have blocked it or deleted the chat).';
  if (c === 551) return 'This person isn’t available to message right now.';
  return phpTrim('Meta: ' + String(e.error_user_msg ?? e.message ?? 'error') + (code ? ' (HTTP ' + code + ')' : ''));
}

// Our app's id, to recognise our own messages when Meta echoes them back (found once from the Page key).
export async function smAppId(s: Shop): Promise<string> {
  const c = smCfg(s);
  let id = String(c.app_id || (await waSetting(s, 'sm_app_id', '')) || '');
  if (id !== '' || !c.page_token) return id;
  if (Math.trunc(Number(await waSetting(s, 'sm_app_id_try', 0))) > nowUnix() - 3600) return '';
  await waSetSetting(s, 'sm_app_id_try', nowUnix());
  try {
    const t = ((await smGraph(s, 'GET', '/debug_token?input_token=' + encodeURIComponent(String(c.page_token)))).data ?? {}) as Row;
    id = String(t.app_id ?? '');
    if (id !== '') await waSetSetting(s, 'sm_app_id', id);
  } catch { /* later */ }
  return id;
}

// ---------- receiving ----------

// Each Page's linked Instagram account id: from the config ('ig_id'), else asked from Meta and kept.
export async function smIgIds(s: Shop, refresh = false): Promise<Map<string, string>> {
  const keptRaw = await waSetting<Row>(s, 'sm_ig_ids', []);
  const kept = new Map<string, string>(Object.entries(keptRaw && typeof keptRaw === 'object' ? keptRaw : {}).map(([k, v]) => [k, String(v)]));
  const out = new Map<string, string>();
  let ask = false;
  for (const p of smPages(s).values()) {
    if (p.ig_id !== '') out.set(p.id, p.ig_id);
    else if (kept.has(p.id) && kept.get(p.id) !== '') out.set(p.id, kept.get(p.id)!);
    else ask = true;
  }
  if (!ask && !refresh) return out;
  // At most every 10 minutes, so a message from an unknown account doesn't ask Meta each time.
  if (Math.trunc(Number(await waSetting(s, 'sm_ig_ids_try', 0))) > nowUnix() - 600) return out;
  await waSetSetting(s, 'sm_ig_ids_try', nowUnix());
  for (const p of smPages(s).values()) {
    if (p.ig_id !== '' || p.token === '') continue;
    try {
      const ig = String((await smGraph(s, 'GET', '/' + encodeURIComponent(p.id) + '?fields=instagram_business_account', null, p)).instagram_business_account?.id ?? '');
      if (ig !== '') { kept.set(p.id, ig); out.set(p.id, ig); }
    } catch { /* later */ }
  }
  await waSetSetting(s, 'sm_ig_ids', kept);
  return out;
}

// Which of our Pages a webhook entry is for: Messenger sends the Page id, Instagram the account's id.
export async function smEntryPage(s: Shop, channel: string, own: string): Promise<Page | null> {
  const pages = smPages(s);
  if (pages.size <= 1) return smMainPage(s);
  if (channel === 'fb') return pages.get(own) ?? null;
  let ids = new Map<string, string>();
  for (const refresh of [false, true]) {
    ids = await smIgIds(s, refresh);
    for (const [pid, ig] of ids) if (ig === own) return pages.get(pid) ?? null;
  }
  // The main Page's Instagram account couldn't be read from Meta: keep its messages coming.
  const main = smMainPage(s);
  return main && !ids.has(main.id) ? main : null;
}

// Everything Meta sends for the Pages ('page': Messenger) and their Instagram accounts ('instagram').
export async function smHandleWebhook(s: Shop, payload: Row): Promise<void> {
  const channel = payload.object === 'instagram' ? 'ig' : 'fb';
  const now = utcStamp(new Date());
  await waSetSetting(s, 'sm_last_webhook', now);
  await waSetSetting(s, 'sm_last_webhook_' + channel, now); // per app: shows whether Instagram sends anything at all
  for (const entry of Array.isArray(payload.entry) ? payload.entry : []) {
    const own = String(entry?.id ?? '');
    const page = await smEntryPage(s, channel, own);
    if (!page) {
      await waSetSetting(s, 'sm_last_note', { at: utcStamp(new Date()), kind: 'error', channel,
        error: 'A message came for ' + smNames[channel] + ' account ' + own + ', which isn’t one of the Pages in api/config.local.php (or its Instagram account), so it was left out.' });
      continue;
    }
    await waSetSetting(s, 'sm_last_webhook_' + channel + '_' + page.id, utcStamp(new Date()));
    for (const ev of Array.isArray(entry.messaging) ? entry.messaging : []) {
      try {
        await smHandleEvent(s, channel, own, ev ?? {}, page);
        await waSetSetting(s, 'sm_last_note', { at: utcStamp(new Date()), kind: 'saved', channel, page: page.main ? '' : page.label });
      } catch (e) {
        await opsError(s, smNames[channel], 'An incoming ' + smNames[channel] + ' message could not be saved', e);
        await waSetSetting(s, 'sm_last_note', { at: utcStamp(new Date()), kind: 'error', channel, error: mbSubstr(e instanceof Error ? e.message : String(e), 0, 300) });
      }
    }
  }
}

async function smHandleEvent(s: Shop, channel: string, own: string, ev: Row, page: Page | null): Promise<void> {
  const sender = String(ev.sender?.id ?? '');
  const recipient = String(ev.recipient?.id ?? '');
  const at = ev.timestamp !== undefined ? utcStamp(new Date(Math.floor(Number(ev.timestamp) / 1000) * 1000)) : utcStamp(new Date());
  const mine = !!ev.message?.is_echo || (own !== '' && sender === own);
  const person = mine ? recipient : sender;
  if (person === '' || person === own) return;
  const waId = channel + ':' + person.replace(/[^\w-]/g, '');
  page = page ?? smMainPage(s);
  if (ev.message !== undefined) {
    const m = (ev.message ?? {}) as Row;
    if (m.is_deleted) { await smMarkDeleted(s, String(m.mid ?? '')); return; }
    if (mine) await smStoreEcho(s, channel, waId, m, at);
    else await smStoreIncoming(s, channel, waId, person, m, ev.referral ?? m.referral ?? null, at, page);
    return;
  }
  if (ev.postback !== undefined) { // a button the customer tapped (e.g. "Get started" on Messenger)
    const p = (ev.postback ?? {}) as Row;
    await smStoreIncoming(s, channel, waId, person, { mid: String(p.mid ?? ''), text: String(p.title ?? ''), _kind: 'button', _tap: String(p.payload ?? '') }, p.referral ?? null, at, page);
    return;
  }
  if (ev.referral !== undefined && !mine) { // opened the chat from an ad without writing yet: remember the ad
    const chat = await chatByWaId(s, waId);
    if (chat) await smRememberAd(s, chat, ev.referral ?? {});
    return;
  }
  if (ev.reaction !== undefined) { await smStoreReaction(s, waId, ev.reaction ?? {}, mine, at); return; }
  if (ev.delivery !== undefined) { await smMarkStatus(s, waId, 'delivered', Array.isArray(ev.delivery?.mids) ? ev.delivery.mids : [], Math.trunc(Number(ev.delivery?.watermark ?? 0))); return; }
  if (ev.read !== undefined) { await smMarkStatus(s, waId, 'read', [String(ev.read?.mid ?? '')].filter((x) => x !== ''), Math.trunc(Number(ev.read?.watermark ?? 0))); return; }
}

// What the customer is called and looks like: their name (and @username on Instagram) and profile photo.
export async function smProfile(s: Shop, channel: string, person: string, page: Page | null = null): Promise<{ name: string; handle: string; pic: string }> {
  const tries = channel === 'ig' ? ['name,username,profile_pic', 'username'] : ['first_name,last_name,profile_pic', 'first_name,last_name'];
  let err = '';
  for (const fields of tries) { // the photo can be refused while the name isn't: then ask for the name alone
    try {
      const p = await smGraph(s, 'GET', '/' + encodeURIComponent(person) + '?fields=' + fields, null, page);
      await waSetSetting(s, 'sm_profile', { at: utcStamp(new Date()), ok: true, channel, pic: !!p.profile_pic });
      const name = channel === 'ig' ? phpTrim(String(p.name ?? '')) : phpTrim(String(p.first_name ?? '') + ' ' + String(p.last_name ?? ''));
      return { name, handle: channel === 'ig' ? String(p.username ?? '') : '', pic: String(p.profile_pic ?? '') };
    } catch (e) { if (err === '') err = e instanceof Error ? e.message : String(e); }
  }
  // Refused: the Page's conversation with them still names them (Messenger: name; Instagram: username). No photo this way.
  try {
    const pid = page ? page.id : String(smCfg(s).page_id ?? '');
    const conv = (await smGraph(s, 'GET', '/' + encodeURIComponent(pid) + '/conversations?platform=' + (channel === 'ig' ? 'instagram' : 'messenger')
      + '&user_id=' + encodeURIComponent(person) + '&fields=participants', null, page)).data?.[0]?.participants?.data ?? [];
    for (const who of Array.isArray(conv) ? conv : []) {
      if (String(who?.id ?? '') !== person) continue;
      const name = phpTrim(String(who.name ?? ''));
      const handle = channel === 'ig' ? String(who.username ?? name) : '';
      if (name === '' && handle === '') break;
      await waSetSetting(s, 'sm_profile', { at: utcStamp(new Date()), ok: true, channel, pic: false, via: 'conversation' });
      return { name: channel === 'ig' ? '' : name, handle, pic: '' };
    }
  } catch { /* nothing more to try */ }
  await waSetSetting(s, 'sm_profile', { at: utcStamp(new Date()), ok: false, channel, error: mbSubstr(err, 0, 400) });
  return { name: '', handle: '', pic: '' };
}

// Saves what Meta told us on the chat: name, @username, and the photo as our own copy (Meta's photo links expire).
async function smSaveProfile(s: Shop, chat: Row, p: { name: string; handle: string; pic: string }): Promise<void> {
  const ch = smChannel(chat);
  const name = p.name !== '' ? p.name : String(chat.name ?? '');
  const handle = p.handle !== '' ? p.handle : String(chat.handle ?? '');
  let avatar = String(chat.avatar ?? '');
  if (p.pic !== '') {
    try {
      const f = await smDownload(s, p.pic, 'avatar', '');
      if (f.mime.startsWith('image/')) {
        if (avatar !== '' && !avatar.includes('..')) await mediaBucket(s).delete(MEDIA_PREFIX + avatar).catch(() => {});
        avatar = f.path;
      } else await mediaBucket(s).delete(MEDIA_PREFIX + f.path).catch(() => {});
    } catch (e) { console.error('[' + smNames[ch] + '] profile photo: ' + (e instanceof Error ? e.message : String(e))); }
  }
  const st = [s.db.prepare('UPDATE wa_chats SET name = ?, handle = ?, avatar = ? WHERE id = ?').bind(name, handle, avatar, chat.id)];
  if (chat.lead_id && (name !== '' || handle !== '')) {
    st.push(s.db.prepare('UPDATE leads SET name = ? WHERE id = ? AND name = ?').bind(name !== '' ? name : '@' + handle, chat.lead_id, smNames[ch] + ' customer'));
    if (handle !== '') st.push(s.db.prepare('UPDATE leads SET contact = ? WHERE id = ? AND contact = ?').bind('Instagram @' + handle, chat.lead_id, smNames[ch]));
  }
  await s.db.batch(st);
}

// Asks Meta again for a chat still missing its name or photo: at most once a day per chat, unless forced.
export async function smFillProfile(s: Shop, chat: Row, force = false): Promise<void> {
  if (smChannel(chat) === 'wa' || (String(chat.name ?? '') !== '' && String(chat.avatar ?? '') !== '')) return;
  if (!force && chat.profile_at && parseUtc(String(chat.profile_at)).getTime() / 1000 > nowUnix() - 86400) return;
  await s.db.prepare("UPDATE wa_chats SET profile_at = datetime('now') WHERE id = ?").bind(chat.id).run();
  await smSaveProfile(s, chat, await smProfile(s, smChannel(chat), String(chat.wa_id).slice(3), smChatPage(s, chat)));
}

// The ad a chat came from, in the same shape as WhatsApp's (headline, link, id).
export function smReferral(r: Row | null): Row | null {
  if (!r || (!r.ad_id && (r.source ?? '') !== 'ADS')) return null;
  const ctx = (r.ads_context_data ?? {}) as Row;
  return { source_id: String(r.ad_id ?? ''), headline: String(ctx.ad_title ?? ''), source_url: String(ctx.photo_url ?? ctx.video_url ?? ''), body: '' };
}

export async function smRememberAd(s: Shop, chat: Row, r: Row): Promise<void> {
  const ad = smReferral(r);
  if (!ad) return;
  await s.db.prepare('UPDATE wa_chats SET ad_id = ?, ad_headline = ?, ad_url = ? WHERE id = ?').bind(ad.source_id, ad.headline, ad.source_url, chat.id).run();
}

// The chat for a person, created on first contact with its lead (no phone number, so one lead per chat).
async function smOpenChat(s: Shop, channel: string, waId: string, person: string, ad: Row | null, firstText: string, page: Page | null): Promise<Row> {
  const chat = await chatByWaId(s, waId);
  let lead: Row | null = null;
  if (chat && chat.lead_id) lead = await s.db.prepare('SELECT * FROM leads WHERE id = ?').bind(Number(chat.lead_id)).first<Row>();
  page = page ?? smMainPage(s);
  // The brand goes in front for our other Pages ("Cairo Roast · Instagram"), so leads and the log say where it came from.
  const label = (page && !page.main ? page.label + ' · ' : '') + smNames[channel];
  if (chat) {
    const quiet = !chat.last_in_at || parseUtc(String(chat.last_in_at)).getTime() / 1000 < nowUnix() - 86400;
    if (chat.status !== 'open' || quiet) {
      await s.db.prepare("UPDATE wa_chats SET status = 'open' WHERE id = ?").bind(chat.id).run();
      if (lead) await touchLead(s, lead, today() + ' · ' + label + ': ' + mbSubstr(firstText, 0, 160), null, null);
    }
    if (!chat.assigned_to) { const agent = await waPickAgent(s, lead); if (agent) await waAssign(s, Number(chat.id), agent); }
    await smFillProfile(s, chat);
    return (await chatByWaId(s, waId))!;
  }
  const p = await smProfile(s, channel, person, page);
  const who = p.name !== '' ? p.name : p.handle !== '' ? '@' + p.handle : smNames[channel] + ' customer';
  const contact = p.handle !== '' ? 'Instagram @' + p.handle : smNames[channel];
  const adHeadline = ad ? phpTrim(ad.headline) : '';
  const agent = await waPickAgent(s, null);
  const note = today() + ' · ' + label + (ad ? ' (from ad' + (adHeadline !== '' ? ': ' + adHeadline : '') + ')' : '') + ': ' + mbSubstr(firstText, 0, 300);
  const leadId = await insertLead(s, { name: who, contact, cat: mbSubstr(adHeadline !== '' ? adHeadline : firstText, 0, 120),
    source: ad ? label + ' ad' + (adHeadline !== '' ? ': ' + mbSubstr(adHeadline, 0, 80) : '') : label, status: 'New', notes: note, assigned_to: agent });
  // A username can hold digits; it's not a phone number, so it must never match someone's orders.
  const [, ins] = await s.db.batch([
    s.db.prepare('UPDATE leads SET phone_key = NULL, email_key = NULL WHERE id = ?').bind(leadId),
    s.db.prepare("INSERT INTO wa_chats (wa_id, channel, page, name, handle, lead_id, status, ad_id, ad_headline, ad_url, ad_body, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, '', datetime('now')) RETURNING id")
      .bind(waId, channel, page && !page.main ? page.id : '', p.name, p.handle, leadId, ad?.source_id ?? '', adHeadline, ad?.source_url ?? ''),
  ]);
  const chatId = Number((ins.results[0] as Row).id);
  await s.db.prepare("UPDATE wa_chats SET profile_at = datetime('now') WHERE id = ?").bind(chatId).run();
  if (p.pic !== '') await smSaveProfile(s, (await chatByWaId(s, waId))!, p);
  if (agent) await waAssign(s, chatId, agent);
  await logActivity(s, null, 'New ' + label + ' chat', who + (adHeadline !== '' ? ' · ad: ' + adHeadline : ''));
  return (await chatByWaId(s, waId))!;
}

// A message's text and kind; attachments become the matching WhatsApp-style kind.
export function smMessageParts(m: Row): [string, { kind: string; url: string; name: string }[]] {
  let text = String(m.text ?? '');
  const files: { kind: string; url: string; name: string }[] = [];
  const extra: string[] = [];
  for (const a of Array.isArray(m.attachments) ? m.attachments : []) {
    const type = String(a?.type ?? '');
    const url = String(a?.payload?.url ?? '');
    if (['image', 'video', 'audio', 'file'].includes(type) && url !== '') {
      const kind = type === 'file' ? 'document' : type === 'image' && a.payload?.sticker_id ? 'sticker' : type;
      files.push({ kind, url, name: String(a.name ?? a.payload?.title ?? '') });
    } else if (type === 'story_mention') extra.push('📣 Mentioned us in their story' + (url !== '' ? ': ' + url : ''));
    else if (['share', 'ig_reel', 'reel', 'ig_post'].includes(type)) extra.push('🔗 Shared a post' + ((a.payload?.title ?? '') !== '' ? ': ' + a.payload.title : '') + (url !== '' ? '\n' + url : ''));
    else if (type === 'location') extra.push('📍 https://maps.google.com/?q=' + String(a.payload?.coordinates?.lat ?? '') + ',' + String(a.payload?.coordinates?.long ?? ''));
    else if (type === 'fallback' || type === 'template') extra.push(phpTrim(String(a.title ?? a.payload?.title ?? '') + ' ' + url));
  }
  if (m.reply_to?.story !== undefined) extra.push('↩️ Replied to our story' + (m.reply_to.story?.url ? ': ' + m.reply_to.story.url : ''));
  if (m.is_unsupported) extra.push('Message type not supported by Meta’s API');
  text = phpTrim(text + (extra.length ? '\n' + extra.join('\n') : ''));
  return [text, files];
}

const SM_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'application/pdf': 'pdf' };

// An attachment from Meta's servers into wa-media (the links only last a short while).
export async function smDownload(s: Shop, url: string, kind: string, _name: string): Promise<{ path: string; mime: string; size: number }> {
  const rel = new Date().toISOString().slice(0, 7) + '/' + kind + '-' + randomHex(8);
  let res: Response;
  try { res = await fetch(url, { signal: AbortSignal.timeout(90000) }); }
  catch { throw new ShopError('Could not download the customer’s file from Meta.'); }
  if (!res.ok) throw new ShopError('Could not download the customer’s file from Meta.');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > 64 * 1024 * 1024) throw new ShopError('Could not download the customer’s file from Meta.');
  const type = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  const mime = type !== '' && type !== 'application/octet-stream' ? type : sniffMime(bytes);
  let path = '';
  try { path = new URL(url).pathname; } catch { /* keep '' */ }
  const base = path.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  let ext = SM_EXT[mime] ?? ((dot >= 0 ? base.slice(dot + 1) : '') || 'bin');
  ext = (ext.replace(/[^a-z0-9]/gi, '') || 'bin').toLowerCase();
  await mediaBucket(s).put(MEDIA_PREFIX + rel + '.' + ext, bytes, { httpMetadata: { contentType: mime } });
  return { path: rel + '.' + ext, mime, size: bytes.byteLength };
}

// finfo's guess for the few types Meta sends without a Content-Type.
function sniffMime(b: Uint8Array): string {
  const at = (i: number, ...v: number[]) => v.every((x, j) => b[i + j] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  if (at(4, 0x66, 0x74, 0x79, 0x70)) return 'video/mp4';
  if (at(0, 0x4f, 0x67, 0x67, 0x53)) return 'audio/ogg';
  return 'application/octet-stream';
}

const smSeen = async (s: Shop, mid: string): Promise<boolean> => mid !== '' && !!(await s.db.prepare('SELECT 1 AS x FROM wa_messages WHERE wamid = ?').bind(mid).first());

const PREVIEW: Record<string, string> = { image: '📷 Photo', video: '🎥 Video', audio: '🎤 Voice message', document: '📄 Document', sticker: 'Sticker' };

async function smStoreIncoming(s: Shop, channel: string, waId: string, person: string, m: Row, referral: unknown, at: string, page: Page | null): Promise<void> {
  const mid = String(m.mid ?? '');
  if (await smSeen(s, mid)) return; // Meta can deliver the same message twice
  const [text, files] = smMessageParts(m);
  if (text === '' && !files.length) return;
  const refRow = referral && typeof referral === 'object' && !Array.isArray(referral) ? (referral as Row) : null;
  const ad = smReferral(refRow);
  const first = files.length ? files[0].kind : (String(m._kind ?? '') || 'text');
  const preview = text !== '' ? text : PREVIEW[first] ?? '';
  let chat = await smOpenChat(s, channel, waId, person, ad, preview, page);
  if (ad) await smRememberAd(s, chat, refRow ?? {});
  const meta: Row = {};
  if (ad) meta.referral = ad;
  if (m.reply_to?.mid) meta.context = m.reply_to.mid;
  // Several photos in one message: one bubble each (the text goes with the first).
  const parts: ({ kind: string; url: string; name: string } | null)[] = files.length ? files : [null];
  for (let i = 0; i < parts.length; i++) {
    const f = parts[i];
    let media = { path: '', mime: '', size: 0 };
    let body = i === 0 ? text : '';
    if (f) {
      try { media = await smDownload(s, f.url, f.kind, f.name); }
      catch (e) { body = phpTrim(body + '\n(' + (e instanceof Error ? e.message : String(e)) + ')'); }
    }
    await s.db.prepare("INSERT INTO wa_messages (chat_id, wamid, dir, kind, body, media_path, media_mime, media_name, media_size, status, meta, created_at) VALUES (?, ?, 'in', ?, ?, ?, ?, ?, ?, 'received', ?, ?)")
      .bind(chat.id, i === 0 ? mid : mid + '#' + i, f ? f.kind : (String(m._kind ?? '') || 'text'), body, media.path, media.mime, f?.name ?? '', media.size,
        i === 0 && Object.keys(meta).length ? phpJsonU(meta) : '', at).run();
  }
  // The chat bot. A story mention is a thank-you for the team, not a question; a shared post gets the menu.
  const types = (Array.isArray(m.attachments) ? m.attachments : []).map((a: Row) => a?.type);
  const plan = types.includes('story_mention') ? null : await botPlanSafe(s, chat, types.some((t: unknown) => ['share', 'ig_reel', 'reel', 'ig_post'].includes(String(t))) ? 'share' : first, text,
    String(m.quick_reply?.payload ?? m._tap ?? ''));
  if (plan) plan.wamid = mid; // for "typing…"
  const bot = botTakes(plan);
  await s.db.prepare("UPDATE wa_chats SET unread = unread + ?, last_in_at = ?, last_at = ?, last_text = ?, last_dir = 'in', first_in_at = COALESCE(first_in_at, ?), waiting_since = COALESCE(waiting_since, ?) WHERE id = ?")
    .bind(bot ? 0 : 1, at, at, mbSubstr(preview, 0, 200), at, bot ? null : at, chat.id).run();
  await botRunSafe(s, (await chatByWaId(s, waId))!, plan);
  if (bot) return;
  try { await tgAlertMessage(s, (await chatByWaId(s, waId))!); }
  catch (e) { console.error('[shop] telegram alert: ' + (e instanceof Error ? e.message : String(e))); }
  if (smShopChat(s, chat)) await auAfterHoursSafe(s, (await chatByWaId(s, waId))!); // the shop's text, so not on other brands' Pages
}

// A message the business sent. Ours (from this dashboard) are already saved; one written in the Instagram app or Meta
// Business Suite is added, so the chat here shows the whole conversation.
async function smStoreEcho(s: Shop, channel: string, waId: string, m: Row, at: string): Promise<void> {
  const mid = String(m.mid ?? '');
  if (await smSeen(s, mid)) return;
  const chat = await chatByWaId(s, waId);
  if (!chat) return; // a chat we never had: nothing to add it to
  const appId = String(m.app_id ?? '');
  const [text, files] = smMessageParts(m);
  if (appId !== '' && appId === await smAppId(s)) return;
  // No app id on Instagram's echoes: one of ours sent in the last 10 minutes with the same text (or the same kind of file) is ours.
  const { results: recent } = await s.db.prepare("SELECT id, wamid, body, kind FROM wa_messages WHERE chat_id = ? AND dir = 'out' AND created_at > datetime('now', '-10 minutes') ORDER BY id DESC LIMIT 20").bind(chat.id).all<Row>();
  for (const r of recent) {
    const same = files.length ? r.kind === files[0].kind || (r.kind === 'image' && files[0].kind === 'sticker')
      : text !== '' && (r.body === text || String(r.body ?? '').includes(text));
    if (same) return;
  }
  const kind = files.length ? files[0].kind : 'text';
  let media = { path: '', mime: '', size: 0 };
  if (files.length) { try { media = await smDownload(s, files[0].url, kind, files[0].name); } catch { /* the text is enough */ } }
  const via = channel === 'ig' ? 'Instagram app' : 'Meta Business Suite';
  const preview = text !== '' ? text : '📎 ' + kind;
  await s.db.batch([
    s.db.prepare("INSERT INTO wa_messages (chat_id, wamid, dir, kind, body, media_path, media_mime, media_name, media_size, status, meta, created_at) VALUES (?, ?, 'out', ?, ?, ?, ?, ?, ?, 'sent', ?, ?)")
      .bind(chat.id, mid, kind, text, media.path, media.mime, files[0]?.name ?? '', media.size, phpJsonPlain({ via }), at),
    // Answered from the phone: the customer isn't waiting any more.
    s.db.prepare("UPDATE wa_chats SET last_out_at = ?, last_at = ?, last_text = ?, last_dir = 'out', waiting_since = NULL, bot = CASE WHEN bot = 'on' THEN 'human' ELSE bot END, bot_at = CASE WHEN bot = 'on' THEN datetime('now') ELSE bot_at END, first_reply_at = COALESCE(first_reply_at, CASE WHEN first_in_at IS NOT NULL THEN ? END) WHERE id = ?")
      .bind(at, at, mbSubstr(preview, 0, 200), at, chat.id),
  ]);
}

const SM_REACTIONS: Record<string, string> = { love: '❤️', like: '👍', haha: '😆', wow: '😮', sad: '😢', angry: '😠' };
async function smStoreReaction(s: Shop, waId: string, r: Row, mine: boolean, at: string): Promise<void> {
  if (mine || (r.action ?? 'react') !== 'react') return;
  const chat = await chatByWaId(s, waId);
  if (!chat) return;
  const emoji = String(r.emoji ?? '') || SM_REACTIONS[String(r.reaction ?? '')] || '👍';
  await s.db.prepare("INSERT INTO wa_messages (chat_id, wamid, dir, kind, body, status, meta, created_at) VALUES (?, '', 'in', 'reaction', ?, 'received', ?, ?)")
    .bind(chat.id, emoji, phpJsonPlain({ reaction_to: r.mid ?? null }), at).run();
}

// Delivered / read: by message id, or everything we sent up to a time (Messenger's "watermark").
async function smMarkStatus(s: Shop, waId: string, status: string, mids: unknown[], watermark: number): Promise<void> {
  const chat = await chatByWaId(s, waId);
  if (!chat) return;
  const lower = status === 'read' ? "('sending', 'sent', 'delivered')" : "('sending', 'sent')";
  if (mids.length) {
    let last = 0;
    for (const mid of mids) {
      const r = await s.db.prepare('SELECT id FROM wa_messages WHERE chat_id = ? AND wamid = ?').bind(chat.id, String(mid)).first<Row>();
      last = Math.max(last, Math.trunc(Number(r?.id ?? 0)));
    }
    // Instagram says "read up to this message": the ones before it were read too.
    if (last) await s.db.prepare(`UPDATE wa_messages SET status = ? WHERE chat_id = ? AND dir = 'out' AND id <= ? AND status IN ${lower}`).bind(status, chat.id, last).run();
  }
  if (watermark > 0) {
    await s.db.prepare(`UPDATE wa_messages SET status = ? WHERE chat_id = ? AND dir = 'out' AND created_at <= ? AND status IN ${lower}`)
      .bind(status, chat.id, utcStamp(new Date(Math.floor(watermark / 1000) * 1000))).run();
  }
}

async function smMarkDeleted(s: Shop, mid: string): Promise<void> {
  if (mid === '') return;
  await s.db.prepare("UPDATE wa_messages SET body = TRIM(body || ?) WHERE wamid = ? AND dir = 'in'").bind('\n(the customer deleted this message)', mid).run();
}

// ---------- sending ----------

const utf8Len = (t: string): number => new TextEncoder().encode(t).length;

// Text in pieces Meta accepts: Instagram takes 1000 bytes per message (about 500 Arabic letters), Messenger 2000 letters.
export function smChunks(text: string, channel: string): string[] {
  const out: string[] = [];
  const fits = (t: string) => (channel === 'ig' ? utf8Len(t) <= 990 : mbLen(t) <= 1990);
  while (text !== '') {
    if (fits(text)) { out.push(text); break; }
    // Cut at the last line break (or space) that still fits.
    const n = channel === 'ig' ? 480 : 1900;
    let piece = mbSubstr(text, 0, n);
    while (!fits(piece)) piece = mbSubstr(piece, 0, Math.trunc(mbLen(piece) * 0.9));
    const cut = Math.max(Number(mbStrrpos(piece, '\n') || 0), Number(mbStrrpos(piece, ' ') || 0));
    if (cut > mbLen(piece) / 2) piece = mbSubstr(piece, 0, cut);
    out.push(piece.replace(/[ \t\n\r\0\x0B]+$/, ''));
    text = mbSubstr(text, mbLen(piece)).replace(/^[ \t\n\r\0\x0B]+/, '');
  }
  return out;
}

// One message to a person; returns the shape waSendLater() reads ({messages: [{id}]}).
export async function smSend(s: Shop, chat: Row, message: Row): Promise<Row> {
  const person = String(chat.wa_id).slice(3);
  const page = smChatPage(s, chat)!; // always from the Page the customer wrote to
  const r = await smGraph(s, 'POST', '/' + encodeURIComponent(page.id) + '/messages', { recipient: { id: person }, messaging_type: 'RESPONSE', message }, page);
  return { messages: [{ id: String(r.message_id ?? '') }] };
}

export async function smSendText(s: Shop, chat: Row, text: string): Promise<Row> {
  let r: Row = {};
  for (const piece of smChunks(text, smChannel(chat))) r = await smSend(s, chat, { text: piece });
  return r;
}

const hmacHex = async (key: string, msg: string): Promise<string> => {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
};

// A file is sent by link: a signed address to our copy that works for an hour (Meta fetches it straight away).
export async function smFileUrl(s: Shop, rel: string): Promise<string> {
  const exp = nowUnix() + 3600;
  const sig = (await hmacHex(smAppSecret(s), rel + '|' + exp)).slice(0, 32);
  return s.site + '/api/wa-file.php?f=' + encodeURIComponent(rel) + '&e=' + exp + '&s=' + sig;
}

export async function smFileOk(s: Shop, rel: string, exp: number, sig: string): Promise<boolean> {
  if (!(exp > nowUnix() && smAppSecret(s) !== '' && !rel.includes('..'))) return false;
  return (await hmacHex(smAppSecret(s), rel + '|' + exp)).slice(0, 32) === sig;
}

// What Instagram and Messenger take as a file: kind => [types, max bytes].
export function smSendTypes(channel: string): Record<string, [string[], number]> {
  const docs = WA_SEND_TYPES.document[0];
  return channel === 'ig'
    ? { image: [['image/jpeg', 'image/png', 'image/gif'], 8 * 1024 * 1024], video: [['video/mp4', 'video/quicktime', 'video/webm'], 25 * 1024 * 1024],
      audio: [['audio/aac', 'audio/mp4', 'audio/wav', 'audio/x-wav'], 25 * 1024 * 1024], document: [['application/pdf'], 25 * 1024 * 1024] }
    : { image: [['image/jpeg', 'image/png', 'image/gif'], 25 * 1024 * 1024], video: [['video/mp4', 'video/quicktime'], 25 * 1024 * 1024],
      audio: [['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg'], 25 * 1024 * 1024], document: [docs, 25 * 1024 * 1024] };
}

export async function smSendFile(s: Shop, chat: Row, rel: string, kind: string, caption: string): Promise<Row> {
  let r = await smSend(s, chat, { attachment: { type: kind === 'document' ? 'file' : kind, payload: { url: await smFileUrl(s, rel), is_reusable: false } } });
  if (phpTrim(caption) !== '') r = await smSendText(s, chat, caption);
  return r;
}

// Seen ✓ for the customer once the team opens the chat (best effort).
export const smMarkSeen = (s: Shop, chat: Row): Promise<void> => smAction(s, chat, 'mark_seen');

// "Seen" / "typing…" on the chat's own Page (best effort).
export async function smAction(s: Shop, chat: Row, action: string): Promise<void> {
  if (!smReady(s)) return;
  try { const page = smChatPage(s, chat)!; await smGraph(s, 'POST', '/' + encodeURIComponent(page.id) + '/messages', { recipient: { id: String(chat.wa_id).slice(3) }, sender_action: action }, page); }
  catch { /* best effort */ }
}

// ---------- Settings → Instagram & Messenger ----------

// The main Page's status, plus 'pages': the same for each of our other Pages.
export async function smStatus(s: Shop, live: boolean): Promise<Row> {
  const c = smCfg(s);
  const main = smMainPage(s);
  if (live) s.memo.smTimeout = 12; // the test asks Meta several questions per Page: no single slow answer holds it up
  const out: Row = { pageId: main !== null, pageToken: !!c.page_token, appSecret: smAppSecret(s) !== '', ready: smReady(s),
    verifyToken: !!(c.verify_token || waCfg(s).verify), webhook: s.site + '/api/whatsapp-webhook.php',
    lastWebhook: await waSetting(s, 'sm_last_webhook', null), lastNote: await waSetting(s, 'sm_last_note', null),
    last: { ig: null, fb: null }, profile: await waSetting(s, 'sm_profile', null), label: main ? main.label : '',
    chats: { ig: 0, fb: 0 }, token: null, page: null, instagram: null, subscribed: null, errors: [] as string[], pages: [] as Row[] };
  const byPage: Record<string, { chats: Row; last: Row }> = {};
  for (const r of (await s.db.prepare("SELECT page, channel, COUNT(*) n, MAX(last_in_at) last FROM wa_chats WHERE channel IN ('ig', 'fb') GROUP BY page, channel").all<Row>()).results) {
    const pid = String(r.page ?? '') === '' && main ? main.id : String(r.page ?? '');
    const b = (byPage[pid] ??= { chats: {}, last: {} });
    b.chats[r.channel] = (b.chats[r.channel] ?? 0) + Number(r.n);
    const prev = String(b.last[r.channel] ?? '');
    const cur = String(r.last ?? '');
    b.last[r.channel] = (prev > cur ? prev : cur) || null;
  }
  if (!main && phpTrim(String(c.page_id ?? '')) !== '') out.errors.push('page_id in the “social” block of api/config.local.php must be the Page’s number (digits only), e.g. \'page_id\' => \'123456789012345\'. Right now it isn’t, so the main Page’s messages can’t be saved or answered.');
  if (main) {
    out.chats = { ...out.chats, ...(byPage[main.id]?.chats ?? {}) };
    out.last = { ...out.last, ...(byPage[main.id]?.last ?? {}) };
  }
  const maxStr = (a: unknown, b: unknown) => { const x = String(a ?? ''); const y = String(b ?? ''); return (x > y ? x : y) || null; };
  // Anything Meta sent for that app, even what didn't become a message.
  for (const chn of ['ig', 'fb']) out.last[chn] = maxStr(out.last[chn], await waSetting(s, smMulti(s) && main ? 'sm_last_webhook_' + chn + '_' + main.id : 'sm_last_webhook_' + chn, ''));
  for (const p of smPages(s).values()) {
    if (p.main) continue;
    let row: Row = { id: p.id, label: p.label, pageToken: p.token !== '', ownToken: p.token !== String(c.page_token ?? ''), bot: p.shop,
      chats: { ig: 0, fb: 0, ...(byPage[p.id]?.chats ?? {}) }, last: { ig: null, fb: null, ...(byPage[p.id]?.last ?? {}) },
      token: null, page: null, instagram: null, subscribed: null, errors: [] };
    for (const chn of ['ig', 'fb']) row.last[chn] = maxStr(row.last[chn], await waSetting(s, 'sm_last_webhook_' + chn + '_' + p.id, ''));
    if (live && p.token !== '' && smAppSecret(s) !== '') row = { ...row, ...(await smPageLive(s, p)) };
    out.pages.push(row);
  }
  if (!live || !smReady(s)) return out;
  // The test also asks Meta again for chats still without a name or photo: only the newest 3.
  for (const ch of (await s.db.prepare("SELECT * FROM wa_chats WHERE channel IN ('ig', 'fb') AND (COALESCE(name, '') = '' OR COALESCE(avatar, '') = '') ORDER BY last_at DESC LIMIT 3").all<Row>()).results) {
    try { await smFillProfile(s, ch, true); } catch { /* next one */ }
  }
  out.profile = await waSetting(s, 'sm_profile', null);
  return { ...out, ...(await smPageLive(s, main!)) };
}

// What Meta says about one Page: its key's permissions, name, linked Instagram account and webhook subscription.
async function smPageLive(s: Shop, page: Page): Promise<Row> {
  const out: Row = { token: null, page: null, instagram: null, subscribed: null, errors: [] as string[] };
  let igIds: string[] = [];
  try {
    const given = page.token;
    const t = ((await smCall(s, 'GET', '/debug_token?input_token=' + encodeURIComponent(given), null, given)).data ?? {}) as Row;
    const scopes = (Array.isArray(t.scopes) ? t.scopes : Object.values(t.scopes ?? {})).map(String);
    const need = ['pages_messaging', 'pages_manage_metadata', 'pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_manage_messages'];
    let pages: string[] = [];
    for (const g of Array.isArray(t.granular_scopes) ? t.granular_scopes : []) {
      if ((g?.scope ?? '') === 'pages_messaging') pages = (Array.isArray(g.target_ids) ? g.target_ids : []).map(String);
      if (['instagram_manage_messages', 'instagram_basic'].includes(g?.scope ?? '')) igIds = igIds.concat((Array.isArray(g.target_ids) ? g.target_ids : []).map(String));
    }
    out.token = { type: String(t.type ?? ''), valid: !!t.is_valid, expires: Math.trunc(Number(t.expires_at ?? 0)),
      missing: need.filter((x) => !scopes.includes(x)), pageAllowed: !pages.length || pages.includes(page.id), app: String(t.application ?? '') };
  } catch (e) { out.errors.push('Token check: ' + (e as Error).message); }
  try {
    const p = await smGraph(s, 'GET', '/' + encodeURIComponent(page.id) + '?fields=name,instagram_business_account{id,username,name}', null, page);
    out.page = String(p.name ?? '');
    out.instagram = p.instagram_business_account?.username !== undefined ? String(p.instagram_business_account.username) : null;
    const ig = String(p.instagram_business_account?.id ?? '');
    if (ig !== '') {
      const keptRaw = await waSetting<Row>(s, 'sm_ig_ids', []);
      const kept = new Map<string, string>(Object.entries(keptRaw && typeof keptRaw === 'object' ? keptRaw : {}).map(([k, v]) => [k, String(v)]));
      if (kept.get(page.id) !== ig) { kept.set(page.id, ig); await waSetSetting(s, 'sm_ig_ids', kept); }
    }
  } catch {
    try { out.page = String((await smGraph(s, 'GET', '/' + encodeURIComponent(page.id) + '?fields=name', null, page)).name ?? ''); } catch { /* unknown */ }
  }
  if (out.instagram === null && page.ig_id !== '') igIds = [page.ig_id];
  else if (out.instagram === null && smMulti(s)) igIds = [];
  if (out.instagram === null) {
    for (const id of [...new Set(igIds)]) {
      try { const u = String((await smGraph(s, 'GET', '/' + encodeURIComponent(id) + '?fields=username', null, page)).username ?? ''); if (u !== '') { out.instagram = u; break; } }
      catch (e) { out.errors.push('Instagram account: ' + (e as Error).message); }
    }
  }
  try {
    const apps = ((await smGraph(s, 'GET', '/' + encodeURIComponent(page.id) + '/subscribed_apps', null, page)).data ?? []) as Row[];
    let fields: string[] = [];
    const appId = await smAppId(s);
    for (const a of apps) if (appId === '' || String(a.id ?? '') === appId) fields = fields.concat(Array.isArray(a.subscribed_fields) ? a.subscribed_fields : []);
    out.subscribed = fields.includes('messages');
  } catch (e) { out.errors.push((e as Error).message); }
  return out;
}

// Tell Meta to send this Page's (and its Instagram account's) messages to our webhook. '' = the main Page.
export async function smSubscribe(s: Shop, pageId = ''): Promise<Page> {
  const page = pageId === '' ? smMainPage(s) : smPages(s).get(pageId) ?? null;
  if (!page) throw new ShopError('That Page isn’t in api/config.local.php.');
  await smGraph(s, 'POST', '/' + encodeURIComponent(page.id) + '/subscribed_apps?subscribed_fields=messages,messaging_postbacks,message_deliveries,message_reads,message_echoes,messaging_referrals,message_reactions', null, page);
  return page;
}
