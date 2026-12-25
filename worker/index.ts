// shop.wheretospot.com on Cloudflare: one Worker in front of everything.
// Static files (the storefront, /admin/, images) come from the repo as assets. Everything the PHP in api/ answered
// is answered here, at the same addresses, as each part gets ported (docs/CLOUDFLARE-PORT.md).
// Apache rules from the .htaccess files are reproduced in `routeRewrites` below.

import { handlePublic } from './api/public';
import { productPage, categoryPage, arPage, trackScript, seoFile, withHomeBlock } from './api/pages';
import { qrPage, handleQr } from './api/qr';
import { reviewPage } from './api/review';
import { kitRoute } from './api/kits';
import { handleAdmin } from './api/admin';
import { paymobWebhook, paymobReturn, payLink } from './api/paymob';
import { makeShop, startAfterReply } from './lib/shop';
import { abandonedDue } from './lib/drafts';
import { expireUnpaidOrders } from './lib/orders';
import { bostaWebhook, bostaSyncDue } from './lib/bosta';
import { reviewsDue } from './api/review';
import type { Ctx } from './lib/seo';
import { withCounting } from './lib/count';
import { serveUpload, imgResize } from './lib/files';
import { backupDue } from './lib/backup';
import { whatsappWebhook, telegramWebhook, telegramCron, waFile } from './api/messaging';
import { tgReminders, tgDailyDue, tgMonthlyDue } from './lib/telegram';
import { auDue } from './lib/automations';
import { inWeeklyDue } from './lib/insights';
import { opsError } from './lib/shop';

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  SITE_URL: string;
  STAGING?: string;
  META_PIXEL_ID?: string;
  GA4_ID?: string;
  // Paymob (secrets: PAYMOB_SECRET_KEY, PAYMOB_PUBLIC_KEY, PAYMOB_HMAC_SECRET)
  PAYMOB_SECRET_KEY?: string;
  PAYMOB_PUBLIC_KEY?: string;
  PAYMOB_HMAC_SECRET?: string;
  PAYMOB_CARD_INTEGRATION_ID?: string;
  PAYMOB_WALLET_INTEGRATION_ID?: string;
  PAYMOB_BASE_URL?: string;
  // Meta Conversions API (secret: META_CAPI_TOKEN)
  META_CAPI_TOKEN?: string;
  META_TEST_CODE?: string;
  META_GRAPH_URL?: string;
  META_GRAPH_VERSION?: string;
  // Email: Brevo (secret BREVO_API_KEY); extra alert addresses; write tests send mail to MAIL_CAPTURE_URL instead.
  BREVO_API_KEY?: string;
  ALERT_EMAILS?: string;
  MAIL_CAPTURE_URL?: string;
  // The live shop's SETUP_KEY (payment links), and our Google review link for the review page.
  SETUP_KEY?: string;
  IPINFO_TOKEN?: string;
  // Bosta (secrets: BOSTA_API_KEY, BOSTA_WEBHOOK_SECRET)
  BOSTA_API_KEY?: string;
  BOSTA_WEBHOOK_SECRET?: string;
  BOSTA_BASE_URL?: string;
  BOSTA_LOCATION_ID?: string;
  BOSTA_DEFAULT_SIZE?: string;
  BOSTA_AWB_SIZE?: string;
  BOSTA_AWB_LANG?: string;
  GOOGLE_REVIEW_URL?: string;
  // Write/read tests only: log D1 queries and fetches per request (lib/count.ts).
  COUNT_QUERIES?: string;
  // WhatsApp Cloud API (secrets: WA_TOKEN, WA_APP_SECRET, WA_VERIFY_TOKEN)
  WA_TOKEN?: string;
  WA_PHONE_NUMBER_ID?: string;
  WA_APP_SECRET?: string;
  WA_VERIFY_TOKEN?: string;
  WA_WABA_ID?: string;
  WA_GRAPH_URL?: string;
  WA_GRAPH_VERSION?: string;
  // Instagram & Messenger: the 'social' block as JSON (secret SOCIAL_CONFIG, it holds the Page keys)
  SOCIAL_CONFIG?: string;
  // Telegram alerts (secret TELEGRAM_BOT_TOKEN); TELEGRAM_API_URL only for tests
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_API_URL?: string;
  // AI answers (secret ANTHROPIC_API_KEY); ANTHROPIC_BASE_URL only for tests
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_BASE_URL?: string;
  // Tests: no "typing…" pause before the bot's answers
  BOT_NO_PAUSE?: string;
  // Files in R2 (uploads/…, wa-media/…) and photo resizing (Cloudflare Images)
  FILES?: R2Bucket;
  IMAGES?: ImagesBinding;
  // The weekly locked backup to the owners on Telegram (secret BACKUP_PASSWORD, at least 10 characters)
  BACKUP_PASSWORD?: string;
  // The Worker itself, so the cron can run each timed check in its own invocation (own database-call budget)
  SELF?: Fetcher;
}

type Handler = (request: Request, env: Env, url: URL, ctx: ExecutionContext) => Promise<Response> | Response;

const seoCtx = (env: Env): Ctx => ({ db: env.DB, base: env.SITE_URL });

// Ported PHP entry points, by their old path. Filled in phase by phase.
const API: Record<string, Handler> = {
  '/api/public.php': (r, env, url, ctx) => handlePublic(r, env, url, seoCtx(env), ctx),
  '/api/product-page.php': (r, env, url) => productPage(r, env, url, seoCtx(env)),
  '/api/category-page.php': (r, env, url) => categoryPage(r, env, url, seoCtx(env)),
  '/api/page.php': (r, env, url) => arPage(r, env, url, seoCtx(env)),
  '/api/qr-page.php': (r, env, url, ctx) => qrPage(r, env, url, ctx),
  '/api/qr.php': (r, env, url, ctx) => handleQr(r, env, url, ctx),
  '/api/review-page.php': reviewPage,
  '/api/admin.php': (r, env, url, ctx) => handleAdmin(r, env, url, seoCtx(env), ctx),
  '/api/paymob-webhook.php': paymobWebhook,
  '/api/bosta-webhook.php': (r, env, _url, ctx) => bostaWebhook(makeShop(r, env, ctx)),
  '/api/whatsapp-webhook.php': whatsappWebhook,
  '/api/telegram-webhook.php': telegramWebhook,
  '/api/telegram-cron.php': telegramCron,
  '/api/wa-file.php': waFile,
  '/api/paymob-return.php': paymobReturn,
  '/api/pay.php': payLink,
  '/api/track.php': (_r, env) => trackScript(env),
  '/api/img.php': (r, env, url) => imgResize(r, env, url),
  '/api/seo.php': (_r, env, url) => seoFile(url.searchParams.get('f') ?? 'sitemap', seoCtx(env)),
};

// Short links and rewrites from the .htaccess files (root, p/, c/, b/, r/, rate/, img/).
// Returns the API path (plus extra query parameters) that answers the request, or null.
function routeRewrites(url: URL): { script: string; params: Record<string, string> } | 'home' | null {
  const p = url.pathname;
  let m: RegExpMatchArray | null;
  if ((m = p.match(/^\/p\/([A-Za-z0-9_-]+)\/?$/))) return { script: '/api/product-page.php', params: { id: m[1] } };
  if ((m = p.match(/^\/c\/([a-z0-9_-]+)\/?$/))) return { script: '/api/category-page.php', params: { c: m[1] } };
  if ((m = p.match(/^\/b\/([a-z0-9_-]+)\/?$/))) return { script: '/api/category-page.php', params: { b: m[1] } };
  if ((m = p.match(/^\/r\/([a-z0-9-]+)\/?$/))) return { script: '/api/qr-page.php', params: { slug: m[1] } };
  if ((m = p.match(/^\/rate\/([a-f0-9]{24})\/?$/))) return { script: '/api/review-page.php', params: { t: m[1] } };
  if ((m = p.match(/^\/img\/(\d+)\/((?:images|uploads\/products)\/.+\.(?:png|jpe?g|webp))$/))) return { script: '/api/img.php', params: { w: m[1], src: m[2] } };
  if (/^\/(p|c|b|r|rate)\/?$/.test(p)) return 'home';
  if (url.searchParams.get('lang') === 'ar') {
    if ((m = p.match(/^\/(index\.html)?$/))) return { script: '/api/page.php', params: { f: 'index' } };
    if ((m = p.match(/^\/(about|contact|sell|plans|privacy-policy|refund-policy|shipping-policy|terms|google-review-link)\.html$/))) return { script: '/api/page.php', params: { f: m[1] } };
  }
  return null;
}

function notPorted(path: string): Response {
  return Response.json({ error: 'Not available on the test shop yet', path }, { status: 501, headers: { 'Cache-Control': 'no-store' } });
}

// Apache served a folder's index.html, refused markdown, and cached admin files as no-cache.
async function serveStatic(request: Request, env: Env, url: URL): Promise<Response> {
  if (/\.(md|markdown)$/i.test(url.pathname)) return new Response('Forbidden', { status: 403 });
  let res: Response;
  if (url.pathname.endsWith('/')) {
    res = await env.ASSETS.fetch(new Request(new URL(url.pathname + 'index.html' + url.search, url), request));
  } else {
    res = await env.ASSETS.fetch(request);
    if (res.status === 404 && !/\.[A-Za-z0-9]+$/.test(url.pathname)) {
      const dir = await env.ASSETS.fetch(new Request(new URL(url.pathname + '/index.html', url), request));
      if (dir.status === 200) return Response.redirect(new URL(url.pathname + '/' + url.search, url).toString(), 301);
    }
  }
  if (res.status === 404) return new Response(NOT_FOUND, { status: 404, headers: { 'Content-Type': 'text/html; charset=iso-8859-1' } });
  if (url.pathname.startsWith('/admin/') && /\.(js|css|html|json)$|\/$/.test(url.pathname)) {
    res = new Response(res.body, res);
    res.headers.set('Cache-Control', 'no-cache');
  }
  return res;
}

const NOT_FOUND = '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">\n<html><head>\n<title>404 Not Found</title>\n</head><body>\n<h1>Not Found</h1>\n<p>The requested URL was not found on this server.</p>\n</body></html>\n';

// The timed checks, each run on its own (one invocation each, see runTimedChecks). PHP ran them from tg_remind_due().
type Task = (s: ReturnType<typeof makeShop>) => Promise<void>;
const TASKS: Record<string, Task> = {
  // Unfinished checkouts become leads (and get the cart reminder), unpaid online orders are released, review reminders,
  // and Bosta every 2 hours (its own clock).
  shop: async (s) => { await abandonedDue(s); await expireUnpaidOrders(s); await reviewsDue(s); await bostaSyncDue(s); },
  // Customers waiting 15 minutes without a reply.
  reminders: (s) => tgReminders(s),
  // Follow-ups and reorder reminders.
  auto: (s) => auDue(s),
  // Telegram: the daily summary (9 pm), the monthly report (the 1st), the weekly chats report (Saturday).
  daily: (s) => tgDailyDue(s),
  monthly: (s) => tgMonthlyDue(s),
  weekly: (s) => inWeeklyDue(s),
  // Today's database copy in R2 (30 kept), and every 7 days the locked copy to the owners on Telegram.
  backup: (s) => backupDue(s),
};
const AREA: Record<string, string> = { shop: 'Shop', reminders: 'Telegram', auto: 'Chat bot', daily: 'Telegram', monthly: 'Telegram', weekly: 'Telegram', backup: 'Backups' };

async function runTask(name: string, env: Env, ctx: ExecutionContext): Promise<void> {
  const s = makeShop(new Request(env.SITE_URL + '/__cron/' + name), env, ctx);
  try { await TASKS[name](s); } catch (e) { await opsError(s, AREA[name] ?? 'Shop', 'A timed check (' + name + ') failed', e); }
  startAfterReply(ctx);
}

// Only the Worker's own cron may start a task (the key is made from SETUP_KEY, a secret).
async function taskKey(env: Env): Promise<string> {
  if (!env.SETUP_KEY) return '';
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SETUP_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('cron-task')))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Every minute: each check in its own invocation through the SELF binding when possible, else one after another here.
async function runTimedChecks(env: Env, ctx: ExecutionContext): Promise<void> {
  const key = await taskKey(env);
  for (const name of Object.keys(TASKS)) {
    if (env.SELF && key) {
      ctx.waitUntil(env.SELF.fetch(new Request(env.SITE_URL + '/__task/' + name, { method: 'POST', headers: { 'X-Task-Key': key } })).then((r) => r.body?.cancel()).catch((e) => console.error('[cron] ' + name, e)));
    } else await runTask(name, env, ctx);
  }
}

async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const task = /^\/__task\/([a-z]+)$/.exec(url.pathname);
  if (task && request.method === 'POST' && TASKS[task[1]]) {
    const key = await taskKey(env);
    if (!key || (request.headers.get('X-Task-Key') ?? '') !== key) return new Response('Forbidden', { status: 403 });
    await runTask(task[1], env, ctx);
    return new Response('ok');
  }
  if (url.pathname === '/__health') {
    const r = await env.DB.prepare('SELECT (SELECT count(*) FROM orders) AS orders, (SELECT count(*) FROM products) AS products').first();
    return Response.json({ ok: true, staging: env.STAGING === '1', db: r });
  }

  const rw = routeRewrites(url);
  if (rw === 'home') return new Response(null, { status: 301, headers: { Location: '/' } });
  if (rw) {
    const target = new URL(rw.script, url);
    url.searchParams.forEach((v, k) => target.searchParams.set(k, v));
    for (const [k, v] of Object.entries(rw.params)) target.searchParams.set(k, v);
    const h = API[rw.script];
    return h ? h(request, env, target, ctx) : notPorted(rw.script);
  }

  // Digital kits: their page, buying, and the buyer's private pages.
  if (/^\/kit(\/|$)/.test(url.pathname)) return kitRoute(request, env, url, ctx);

  if (url.pathname.startsWith('/api/')) {
    const h = API[url.pathname];
    return h ? h(request, env, url, ctx) : notPorted(url.pathname);
  }
  // Server-only folders were blocked by Apache ("Require all denied").
  if (/^\/(data|markets|api\/lib)(\/|$)/.test(url.pathname)) return new Response('Forbidden', { status: 403 });
  // Uploaded files (product photos, order files, QR logos, resized photos): from R2.
  if (url.pathname.startsWith('/uploads/')) return serveUpload(request, env, url.pathname);

  // Files PHP regenerated from the database: now built on each request.
  if (url.pathname === '/sitemap.xml') return seoFile('sitemap', seoCtx(env));
  if (url.pathname === '/llms.txt') return seoFile('llms', seoCtx(env));
  if (url.pathname === '/' || url.pathname === '/index.html') {
    const res = await serveStatic(request, env, url);
    if (res.status !== 200) return res;
    const out = new Response(await withHomeBlock(await res.text(), seoCtx(env)), res);
    out.headers.delete('ETag');
    out.headers.delete('Content-Length');
    return out;
  }

  return serveStatic(request, env, url);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    let done = () => {};
    if (env.COUNT_QUERIES === '1') {
      const u = new URL(request.url);
      const w = withCounting(env, ctx, request.method + ' ' + u.pathname + (u.searchParams.get('action') ? '?action=' + u.searchParams.get('action') : ''));
      ({ env, ctx, done } = w);
    }
    let res: Response;
    try { res = await handle(request, env, ctx); } finally { startAfterReply(ctx); done(); }
    if (env.STAGING !== '1') return res;
    // The test shop must never be indexed or mistaken for the real one.
    const out = new Response(res.body, res);
    out.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return out;
  },
  // Every minute: the timed checks (runTimedChecks above).
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    let done = () => {};
    if (env.COUNT_QUERIES === '1') ({ env, ctx, done } = withCounting(env, ctx, 'cron'));
    try { await runTimedChecks(env, ctx); } finally { done(); }
  },
} satisfies ExportedHandler<Env>;
