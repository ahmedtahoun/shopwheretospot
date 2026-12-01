// Files: ports of api/images.php, store_order_file() (api/orders.php), api/img.php and wa_product_photo().
// Everything PHP kept in uploads/ (and data/wa-media) is in the R2 bucket FILES under the same paths: uploads/products,
// uploads/orders, uploads/qr, uploads/thumbs (resized copies) and wa-media (chat files, never public).
// Resizing and converting (PHP: GD) is done by Cloudflare Images (IMAGES binding); each result is kept in R2 so a photo is
// only ever resized once per size.
import { randomHex, sha1Hex } from './php';
import { ShopError, type Shop } from './shop';
import type { Env } from '../index';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// What a file is, from its first bytes (finfo).
export function sniffMime(b: Uint8Array): string {
  const at = (i: number, ...v: number[]) => v.every((x, j) => b[i + j] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  return 'application/octet-stream';
}

export function bucket(env: Env): R2Bucket {
  if (!env.FILES) throw new ShopError('File storage isn’t connected.');
  return env.FILES;
}

const stream = (b: Uint8Array): ReadableStream<Uint8Array> => new Blob([b]).stream();

// An image's size, or null when it isn't a readable photo (getimagesize()).
export async function imageInfo(env: Env, b: Uint8Array): Promise<{ width: number; height: number } | null> {
  if (!env.IMAGES || !IMAGE_EXT[sniffMime(b)] && sniffMime(b) !== 'image/gif') return null;
  try {
    const i = await env.IMAGES.info(stream(b)) as { width?: number; height?: number };
    return i.width && i.height ? { width: i.width, height: i.height } : null;
  } catch { return null; }
}

type Fmt = 'image/jpeg' | 'image/png' | 'image/webp';
// Resize (never larger than the original) and encode. background: fills transparent parts (a JPEG has none).
export async function resize(env: Env, b: Uint8Array | ReadableStream, opt: { width?: number; height?: number; format: Fmt; quality?: number; background?: string }): Promise<Uint8Array> {
  if (!env.IMAGES) throw new ShopError('Photo resizing isn’t connected.');
  const t: Record<string, unknown> = { fit: 'scale-down' };
  if (opt.width) t.width = opt.width;
  if (opt.height) t.height = opt.height;
  if (opt.background) t.background = opt.background;
  const out = await env.IMAGES.input(b instanceof Uint8Array ? stream(b) : b).transform(t).output({ format: opt.format, quality: opt.quality ?? 85 } as never);
  return new Uint8Array(await out.response().arrayBuffer());
}

// ---------- uploads ----------

// A product photo (dashboard, "Sell with us", brand logos): checked, renamed, shrunk to 1600 px and saved.
// Returns its path, e.g. uploads/products/nfc1-1a2b3c4d5e6f.jpg (store_image()).
export async function storeImage(s: Shop, f: File, pid: string): Promise<string> {
  if (f.size > MAX_UPLOAD_BYTES) throw new ShopError('Photo is too large (max ' + (MAX_UPLOAD_BYTES >> 20) + ' MB).');
  let b: Uint8Array = new Uint8Array(await f.arrayBuffer());
  const mime = sniffMime(b);
  const info = IMAGE_EXT[mime] ? await imageInfo(s.env, b) : null;
  if (!IMAGE_EXT[mime] || !info) throw new ShopError('Only JPG, PNG or WebP photos are allowed.');
  const safe = pid.toLowerCase().replace(/[^a-z0-9]/g, '') || 'p';
  const path = 'uploads/products/' + safe + '-' + randomHex(6) + '.' + IMAGE_EXT[mime];
  // Shrink big photos so the shop loads fast; a smaller one is kept as it is.
  if (info.width > 1600 || info.height > 1600) {
    try { b = await resize(s.env, b, { width: 1600, height: 1600, format: mime as Fmt, quality: mime === 'image/png' ? undefined : 82 }); }
    catch { /* keep the original, like PHP when GD couldn't */ }
  }
  try { await bucket(s.env).put(path, b, { httpMetadata: { contentType: mime } }); }
  catch { throw new ShopError('Could not save the photo on the server.', 500); }
  return path;
}

// Only files we uploaded are deleted; the original catalog photos in images/ are left alone (delete_upload()).
export async function deleteUpload(s: Shop, path: string): Promise<void> {
  if (!path.startsWith('uploads/products/')) return;
  await bucket(s.env).delete('uploads/products/' + path.split('/').pop()).catch(() => {});
}

// A customer's logo or a design file for an order: images or PDF, kept as they are (store_order_file()).
export async function storeOrderFile(s: Shop, f: File, prefix: string): Promise<string> {
  if (f.size > MAX_UPLOAD_BYTES) throw new ShopError('File is too large (max ' + (MAX_UPLOAD_BYTES >> 20) + ' MB).');
  const b = new Uint8Array(await f.arrayBuffer());
  const mime = sniffMime(b);
  const ext = { ...IMAGE_EXT, 'application/pdf': 'pdf' }[mime];
  if (!ext) throw new ShopError('Only JPG, PNG, WebP or PDF files are allowed.');
  if (mime !== 'application/pdf' && !(await imageInfo(s.env, b))) throw new ShopError('That image file looks damaged.');
  const path = 'uploads/orders/' + prefix + '-' + randomHex(8) + '.' + ext;
  try { await bucket(s.env).put(path, b, { httpMetadata: { contentType: mime } }); }
  catch { throw new ShopError('Could not save the file on the server.', 500); }
  return path;
}

// ---------- serving ----------

const APACHE_404 = '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">\n<html><head>\n<title>404 Not Found</title>\n</head><body>\n<h1>Not Found</h1>\n<p>The requested URL was not found on this server.</p>\n</body></html>\n';
const notFound = () => new Response(APACHE_404, { status: 404, headers: { 'Content-Type': 'text/html; charset=iso-8859-1' } });

// /uploads/… : the public files (product photos, order files, QR logos, resized copies), straight from R2.
export async function serveUpload(request: Request, env: Env, path: string): Promise<Response> {
  const key = decodeURIComponent(path.replace(/^\/+/, ''));
  // uploads/.htaccess: no scripts, no folder listings.
  if (/\.(php\d?|phtml|phar|pl|py|cgi|sh|asp|aspx|jsp|htaccess)$/i.test(key)) return new Response('Forbidden', { status: 403 });
  if (key.includes('..') || key.endsWith('/') || !env.FILES) return notFound();
  const obj = await env.FILES.get(key, { onlyIf: request.headers });
  if (!obj) return notFound();
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set('ETag', obj.httpEtag);
  if (/\.webp$/i.test(key)) { h.set('Cache-Control', 'public, max-age=31536000, immutable'); h.set('Vary', 'Accept'); }
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers: h });
  h.set('Content-Length', String(obj.size));
  return new Response(obj.body, { headers: h });
}

// The original of a catalog photo: images/… (static files) or uploads/products/… (R2). With a version tag
// standing in for PHP's filemtime().
async function photoSource(env: Env, site: string, src: string): Promise<{ bytes: Uint8Array; mime: string; tag: string } | null> {
  if (src.startsWith('uploads/')) {
    const o = env.FILES ? await env.FILES.get(src) : null;
    if (!o) return null;
    return { bytes: new Uint8Array(await o.arrayBuffer()), mime: o.httpMetadata?.contentType ?? '', tag: o.etag };
  }
  const r = await env.ASSETS.fetch(new Request(site + '/' + src.split('/').map(encodeURIComponent).join('/')));
  if (!r.ok) return null;
  return { bytes: new Uint8Array(await r.arrayBuffer()), mime: r.headers.get('Content-Type') ?? '', tag: r.headers.get('ETag') ?? '' };
}

const IMG_WIDTHS = [120, 300, 600, 1000];

// /img/<width>/<photo>: a product photo at the size it's shown (api/img.php). WebP for browsers that take it, else
// JPEG / PNG. Made once and kept in R2 (uploads/thumbs/<width>/<photo>.webp like PHP), then served from there.
export async function imgResize(request: Request, env: Env, url: URL): Promise<Response> {
  const src = url.searchParams.get('src') ?? '';
  let w = Math.trunc(Number(url.searchParams.get('w') ?? 300)) || 0;
  if (!/^(images|uploads\/products)\/[A-Za-z0-9 _./-]+\.(png|jpe?g|webp)$/i.test(src) || src.includes('..')) return new Response(null, { status: 404 });
  const maxW = Math.max(...IMG_WIDTHS);
  for (const allowed of IMG_WIDTHS) if (w <= allowed) { w = allowed; break; }
  if (w > maxW) w = maxW;
  const webp = !!env.IMAGES && (request.headers.get('Accept') ?? '').includes('image/webp');
  const send = (bytes: Uint8Array | ReadableStream, type: string, etag: string, size?: number) => {
    if ((request.headers.get('If-None-Match') ?? '') === etag) return new Response(null, { status: 304 });
    const h = new Headers({ 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable', Vary: 'Accept', ETag: etag });
    if (size !== undefined) h.set('Content-Length', String(size));
    return new Response(bytes, { headers: h });
  };
  // Already made (Apache served these straight from uploads/thumbs).
  const webpKey = 'uploads/thumbs/' + w + '/' + src + '.webp';
  if (webp && env.FILES) {
    const hit = await env.FILES.get(webpKey);
    if (hit) return send(hit.body, 'image/webp', '"' + hit.etag + '"', hit.size);
  }
  const orig = await photoSource(env, new URL(request.url).origin, src);
  if (!orig) return new Response(null, { status: 404 });
  const mime = sniffMime(orig.bytes);
  if (!IMAGE_EXT[mime]) return new Response(null, { status: 404 });
  const alpha = mime === 'image/png' || mime === 'image/webp';
  const ext = webp ? 'webp' : alpha ? 'png' : 'jpg';
  const type = ext === 'webp' ? 'image/webp' : ext === 'png' ? 'image/png' : 'image/jpeg';
  const key = webp ? webpKey : 'uploads/thumbs/' + await sha1Hex(src + '|' + orig.tag) + '-' + w + '.' + ext;
  if (!webp && env.FILES) {
    const hit = await env.FILES.get(key);
    if (hit) return send(hit.body, type, '"' + hit.etag + '"', hit.size);
  }
  const origTag = '"' + await sha1Hex(src + orig.tag) + '"';
  const info = await imageInfo(env, orig.bytes);
  // No resizing available, or a small photo for a browser without WebP: the original as it is.
  if (!info || !env.IMAGES || (info.width <= w && !webp)) return send(orig.bytes, mime, origTag, orig.bytes.length);
  let out: Uint8Array;
  try { out = await resize(env, orig.bytes, { width: Math.min(w, info.width), format: type as Fmt, quality: ext === 'webp' ? 80 : 82 }); }
  catch { return send(orig.bytes, mime, origTag, orig.bytes.length); }
  if (env.FILES) await env.FILES.put(key, out, { httpMetadata: { contentType: type } }).catch(() => {});
  return send(out, type, '"' + await sha1Hex(key + out.length) + '"', out.length);
}

// A product photo as a JPEG for WhatsApp (at most 1200 px wide, white behind transparent parts), made once and kept in
// wa-media/products/ (a new copy when the photo changes). It's also the picture shown in the chat history (wa_product_photo()).
export async function productPhoto(s: Shop, path: string): Promise<{ path: string; key: string; size: number } | null> {
  if (!s.env.FILES || !s.env.IMAGES || path.includes('..')) return null;
  const src = path.replace(/^\/+/, '');
  const orig = await photoSource(s.env, s.site, src);
  if (!orig) return null;
  const key = (await sha1Hex(src + '|' + orig.tag)).slice(0, 20);
  const rel = 'products/' + key + '.jpg';
  const have = await s.env.FILES.head('wa-media/' + rel);
  if (have) return { path: rel, key, size: have.size };
  if (!IMAGE_EXT[sniffMime(orig.bytes)]) return null;
  try {
    const jpg = await resize(s.env, orig.bytes, { width: 1200, format: 'image/jpeg', quality: 85, background: '#FFFFFF' });
    await s.env.FILES.put('wa-media/' + rel, jpg, { httpMetadata: { contentType: 'image/jpeg' } });
    return { path: rel, key, size: jpg.length };
  } catch { return null; }
}
