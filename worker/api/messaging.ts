// The addresses Meta and Telegram call (ports of api/whatsapp-webhook.php, api/telegram-webhook.php, api/telegram-cron.php
// and api/wa-file.php). Same addresses as the PHP shop, so nothing changes at Meta or Telegram on switch day.
import type { Row } from '../lib/catalog';
import { makeShop, opsError, nowUnix, type Shop } from '../lib/shop';
import { utcStamp } from '../lib/time';
import { waCfg, waSetSetting, waHandleWebhook, waCleanup, MEDIA_PREFIX } from '../lib/wa';
import { smCfg, smAppSecret, smHandleWebhook, smFileOk } from '../lib/social';
import { tgReady, tgSecret, tgHandleUpdate, tgCronUrl, tgReminders } from '../lib/telegram';
import type { Env } from '../index';

const text = (body: string, status = 200, type = 'text/html; charset=UTF-8') => new Response(body, { status, headers: { 'Content-Type': type } });

// Constant-time comparison of two strings (hash_equals).
function same(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

async function hmacHex(key: string, msg: string | Uint8Array): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const data = typeof msg === 'string' ? new TextEncoder().encode(msg) : msg;
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, data))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Meta: WhatsApp, and Instagram / Messenger. GET = Meta checking the address; POST = messages and updates, signed with the app secret.
export async function whatsappWebhook(request: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const s = makeShop(request, env, ctx);
  if (request.method === 'GET') {
    const given = url.searchParams.get('hub_verify_token') ?? '';
    let ok = false;
    for (const token of [waCfg(s).verify, String(smCfg(s).verify_token ?? '')]) if (token !== '' && same(token, given)) ok = true;
    if ((url.searchParams.get('hub_mode') ?? '') === 'subscribe' && ok) return text(url.searchParams.get('hub_challenge') ?? '', 200, 'text/plain;charset=UTF-8');
    return text('Forbidden', 403);
  }
  if (request.method !== 'POST') return text('', 405);
  const raw = new Uint8Array(await request.arrayBuffer());
  // Only Meta knows the app secret: anything not signed with it is ignored.
  const sig = request.headers.get('X-Hub-Signature-256') ?? '';
  let signed = false;
  for (const secret of [...new Set([waCfg(s).appSecret, smAppSecret(s)])]) {
    if (secret !== '' && same('sha256=' + await hmacHex(secret, raw), sig)) signed = true;
  }
  if (!signed) {
    // Shown in Settings → WhatsApp: Meta is sending, but the app secret doesn't match.
    if (sig !== '') { try { await waSetSetting(s, 'last_rejected', utcStamp(new Date())); } catch { /* still refused */ } }
    return text('Bad signature', 401);
  }
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder().decode(raw)); } catch { payload = null; }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return text('', 400);
  try {
    const p = payload as Row;
    if (['page', 'instagram'].includes(p.object ?? '')) await smHandleWebhook(s, p);
    else await waHandleWebhook(s, p);
    await waCleanup(s);
    // The 15-minute reminders run from the Worker's cron (PHP also ran them here).
  } catch (e) {
    await opsError(s, 'WhatsApp', 'A message from WhatsApp could not be processed', e);
  }
  // Always 200 once the signature is right, so Meta doesn't keep resending the same update.
  return text('{"ok":true}', 200, 'application/json');
}

// Telegram: what people send to the alerts bot (/start <code>, /stop).
export async function telegramWebhook(request: Request, env: Env, _url: URL, ctx: ExecutionContext): Promise<Response> {
  const s = makeShop(request, env, ctx);
  if (request.method !== 'POST' || !tgReady(s)) return text('', 404);
  if (!same(await tgSecret(s), request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '')) return text('Bad secret', 401);
  let update: unknown;
  try { update = JSON.parse(await request.text()); } catch { update = null; }
  try {
    if (update && typeof update === 'object' && !Array.isArray(update)) await tgHandleUpdate(s, update as Row);
  } catch (e) {
    await opsError(s, 'Telegram', 'A message to the Telegram bot could not be processed', e);
  }
  return text('{"ok":true}', 200, 'application/json');
}

// PHP's cron address (cPanel called it every minute). The Worker's own cron does this now; the address still works.
export async function telegramCron(request: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const s = makeShop(request, env, ctx);
  const want = tgReady(s) ? (await tgCronUrl(s)).split('=').pop()! : '';
  if (want === '' || !same(want, url.searchParams.get('key') ?? '')) return text('Forbidden', 403);
  await waSetSetting(s, 'tg_cron_at', utcStamp(new Date()));
  await tgReminders(s);
  return text('ok\n', 200, 'text/plain;charset=UTF-8');
}

// A chat file Meta fetches when we send it on Instagram / Messenger: a signed link that works for an hour.
export async function waFile(request: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const s = makeShop(request, env, ctx);
  const rel = url.searchParams.get('f') ?? '';
  const ok = await smFileOk(s, rel, Math.trunc(Number(url.searchParams.get('e') ?? 0)) || 0, url.searchParams.get('s') ?? '') && /^[\w-]+(\/[\w.-]+)+$/.test(rel);
  const obj = ok && env.MEDIA ? await env.MEDIA.get(MEDIA_PREFIX + rel) : null;
  if (!obj) return text('Not found', 404);
  return new Response(obj.body, { headers: { 'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream', 'Content-Length': String(obj.size),
    'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' } });
}

void nowUnix;
export type { Shop };
