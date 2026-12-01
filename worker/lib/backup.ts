// Backups: ports of make_backup() / backup_list() (api/bootstrap.php) and api/offsite.php.
// Every day a full copy of the database is saved in R2 as an SQL file (backups/shop-YYYY-MM-DD.sql.gz); the last 30 are
// kept (D1's own history only goes back 7 days on the free plan). It restores into D1 with
// `wrangler d1 execute shop --remote --file shop.sql`, or into SQLite with `sqlite3 shop.sqlite < shop.sql`.
// Every 7 days the latest copy, with product photos and order files, goes to the owners on Telegram as one file locked
// with the backup password (secret BACKUP_PASSWORD), like PHP's locked zip. It's a .tar.gz encrypted the way OpenSSL
// does it, so it opens on any Mac or PC:
//   openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 -in FILE.enc -out backup.tar.gz   (then double-click it)
import { phpTrim } from './php';
import type { Row } from './catalog';
import { ShopError, logActivity, opsError, nowUnix, type Shop } from './shop';
import { parseUtc, utcStamp } from './time';
import { waSetting, waSetSetting } from './wa';
import { tgReady, tgToken } from './telegram';

export const BACKUP_KEEP = 30;
const PREFIX = 'backups/';
const OFFSITE_EVERY_DAYS = 7;
const OFFSITE_MAX_BYTES = 45 * 1024 * 1024; // Telegram bots can send files up to 50 MB
const PBKDF2_ITER = 100000;

const day = (): string => new Date().toISOString().slice(0, 10); // date('Y-m-d'), server time (UTC)
const fileName = (d: string) => 'shop-' + d + '.sql.gz';

// ---------- the database as SQL ----------

const q = (name: string) => '"' + name.replace(/"/g, '""') + '"';
function sqlValue(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
    const b = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array((v as ArrayBufferView).buffer);
    return "X'" + [...b].map((x) => x.toString(16).padStart(2, '0')).join('') + "'";
  }
  return "'" + String(v).replace(/'/g, "''") + "'";
}

// Every table, its rows and its indexes, as SQL statements (one database call for the schema, one for all the rows).
export async function dumpSql(s: Shop): Promise<string> {
  const { results: schema } = await s.db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY rowid").all<Row>();
  const tables = schema.filter((r) => r.type === 'table');
  const data = tables.length ? await s.db.batch(tables.map((t) => s.db.prepare('SELECT * FROM ' + q(String(t.name))))) : [];
  const seq = await s.db.prepare('SELECT name, seq FROM sqlite_sequence').all<Row>().catch(() => ({ results: [] as Row[] }));
  const out: string[] = ['-- Where To Spot shop: full database copy, ' + utcStamp(new Date()) + ' UTC', 'PRAGMA defer_foreign_keys=TRUE;'];
  tables.forEach((t, i) => {
    out.push('DROP TABLE IF EXISTS ' + q(String(t.name)) + ';', String(t.sql) + ';');
    const rows = (data[i]?.results ?? []) as Row[];
    if (!rows.length) return;
    const cols = Object.keys(rows[0]);
    const head = 'INSERT INTO ' + q(String(t.name)) + ' (' + cols.map(q).join(', ') + ') VALUES ';
    for (const r of rows) out.push(head + '(' + cols.map((c) => sqlValue(r[c])).join(', ') + ');');
  });
  for (const ix of schema.filter((r) => r.type !== 'table')) out.push(String(ix.sql) + ';');
  if (seq.results.length) {
    out.push('DELETE FROM sqlite_sequence;');
    for (const r of seq.results) out.push('INSERT INTO sqlite_sequence (name, seq) VALUES (' + sqlValue(r.name) + ', ' + sqlValue(r.seq) + ');');
  }
  return out.join('\n') + '\n';
}

const gzip = async (b: Uint8Array): Promise<Uint8Array> => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());

// ---------- daily copies ----------

export async function makeBackup(s: Shop): Promise<string> {
  if (!s.env.FILES) throw new ShopError('File storage isn’t connected.');
  const name = fileName(day());
  const gz = await gzip(new TextEncoder().encode(await dumpSql(s)));
  await s.env.FILES.put(PREFIX + name, gz, { httpMetadata: { contentType: 'application/gzip' } });
  // Only the last 30 days are kept.
  const all = (await backupList(s)).slice(BACKUP_KEEP);
  if (all.length) await s.env.FILES.delete(all.map((b) => PREFIX + b.file));
  return name;
}

export async function backupList(s: Shop): Promise<Row[]> {
  if (!s.env.FILES) return [];
  const list = await s.env.FILES.list({ prefix: PREFIX + 'shop-' });
  return list.objects.filter((o) => /^backups\/shop-\d{4}-\d{2}-\d{2}\.sql\.gz$/.test(o.key))
    .map((o) => ({ file: o.key.slice(PREFIX.length), size: o.size, created: utcStamp(o.uploaded) }))
    .sort((a, b) => (a.file < b.file ? 1 : -1));
}

// The cron: today's copy, once.
export async function backupDue(s: Shop): Promise<void> {
  if (!s.env.FILES || await s.env.FILES.head(PREFIX + fileName(day()))) return;
  await makeBackup(s);
  await offsiteDue(s);
}

export async function backupDownload(s: Shop, name: string): Promise<Response | null> {
  if (!/^shop-\d{4}-\d{2}-\d{2}\.sql\.gz$/.test(name) || !s.env.FILES) return null;
  const obj = await s.env.FILES.get(PREFIX + name);
  if (!obj) return null;
  return new Response(obj.body, { headers: { 'Content-Type': 'application/gzip', 'Content-Disposition': 'attachment; filename="wheretospot-' + name + '"',
    'Content-Length': String(obj.size), 'Cache-Control': 'no-store' } });
}

// ---------- the weekly copy off Cloudflare (api/offsite.php) ----------

const offsitePassword = (s: Shop): string => String(s.env.BACKUP_PASSWORD ?? '');

async function offsiteOwners(s: Shop): Promise<Row[]> {
  return (await s.db.prepare("SELECT id, name, tg_chat_id FROM users WHERE active = 1 AND role = 'owner' AND tg_chat_id IS NOT NULL").all<Row>()).results;
}

export async function offsiteStatus(s: Shop): Promise<Row> {
  return { password: offsitePassword(s).length >= 10, telegram: tgReady(s), owners: (await offsiteOwners(s)).map((o) => o.name),
    zipLock: true, last: await waSetting(s, 'backup_offsite_at'), lastTo: (await waSetting(s, 'backup_offsite_to', [])) ?? [],
    lastSize: Math.trunc(Number(await waSetting(s, 'backup_offsite_size', 0))) || 0,
    lastNote: String((await waSetting(s, 'backup_offsite_note', '')) ?? ''), error: String((await waSetting(s, 'backup_offsite_error', '')) ?? ''), everyDays: OFFSITE_EVERY_DAYS };
}

// A .tar archive (POSIX ustar): enough for a database copy and the upload folders.
function tar(files: { name: string; data: Uint8Array; mtime: number }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const field = (h: Uint8Array, at: number, len: number, v: string) => h.set(enc.encode(v).slice(0, len), at);
  for (const f of files) {
    const h = new Uint8Array(512);
    field(h, 0, 100, f.name);
    field(h, 100, 8, '0000644\0');
    field(h, 108, 8, '0000000\0');
    field(h, 116, 8, '0000000\0');
    field(h, 124, 12, f.data.length.toString(8).padStart(11, '0') + '\0');
    field(h, 136, 12, Math.floor(f.mtime).toString(8).padStart(11, '0') + '\0');
    field(h, 148, 8, '        ');
    field(h, 156, 1, '0');
    field(h, 257, 6, 'ustar\0');
    field(h, 263, 2, '00');
    let sum = 0;
    for (const x of h) sum += x;
    field(h, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ');
    parts.push(h, f.data);
    const pad = (512 - (f.data.length % 512)) % 512;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(1024));
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Encrypted like `openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -md sha256`: "Salted__", the salt, then the data.
export async function opensslEncrypt(data: Uint8Array, password: string): Promise<Uint8Array> {
  const salt = crypto.getRandomValues(new Uint8Array(8));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITER }, base, 384));
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-CBC', false, ['encrypt']);
  const enc = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: bits.slice(32, 48) }, key, data));
  const out = new Uint8Array(16 + enc.length);
  out.set(new TextEncoder().encode('Salted__'), 0);
  out.set(salt, 8);
  out.set(enc, 16);
  return out;
}

// The locked file: today's database copy, then product photos and order files (customers' logos) while under the size limit.
async function offsiteFile(s: Shop): Promise<{ data: Uint8Array; skipped: number }> {
  const files: { name: string; data: Uint8Array; mtime: number }[] = [{ name: 'shop.sql', data: new TextEncoder().encode(await dumpSql(s)), mtime: nowUnix() }];
  let used = files[0].data.length;
  let skipped = 0;
  for (const prefix of ['uploads/products/', 'uploads/orders/']) {
    let cursor: string | undefined;
    do {
      const page = await s.env.FILES!.list({ prefix, cursor });
      for (const o of page.objects) {
        if (used + o.size > OFFSITE_MAX_BYTES) { skipped++; continue; }
        const obj = await s.env.FILES!.get(o.key);
        if (!obj) continue;
        files.push({ name: o.key, data: new Uint8Array(await obj.arrayBuffer()), mtime: o.uploaded.getTime() / 1000 });
        used += o.size;
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  return { data: await opensslEncrypt(await gzip(tar(files)), offsitePassword(s)), skipped };
}

// Telegram's sendDocument: a file upload.
async function tgSendDocument(s: Shop, chatId: string, data: Uint8Array, name: string, caption: string): Promise<void> {
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('caption', caption);
  form.append('parse_mode', 'HTML');
  form.append('document', new File([data], name, { type: 'application/octet-stream' }));
  let json: Row | null = null;
  try {
    const r = await fetch((s.env.TELEGRAM_API_URL || 'https://api.telegram.org').replace(/\/+$/, '') + '/bot' + tgToken(s) + '/sendDocument', { method: 'POST', body: form, signal: AbortSignal.timeout(120000) });
    json = await r.json();
  } catch (e) { throw new ShopError('Could not reach Telegram: ' + (e instanceof Error ? e.message : String(e))); }
  if (!json?.ok) throw new ShopError('Telegram: ' + String(json?.description ?? 'the file was not accepted'));
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Send the backup to every owner on Telegram now. Remembers when, to whom, and any problem.
export async function offsiteSend(s: Shop): Promise<Row> {
  if (!tgReady(s)) throw new ShopError('Telegram isn’t set up yet — connect it in Settings → WhatsApp, then connect your account (Team).');
  if (offsitePassword(s).length < 10) throw new ShopError('Add a backup password (at least 10 characters) as the secret BACKUP_PASSWORD. Keep it somewhere safe — you need it to open the backups.');
  const owners = await offsiteOwners(s);
  if (!owners.length) throw new ShopError('No owner has connected Telegram yet. In the WhatsApp inbox press ✈️ Telegram and follow the link.');
  const z = await offsiteFile(s);
  const size = z.data.length;
  const d = new Date();
  const caption = '🔒 <b>Where To Spot backup</b> · ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + '\nThe whole shop: orders, customers, products, team'
    + (z.skipped ? ' (' + z.skipped + ' photo/file' + (z.skipped === 1 ? '' : 's') + ' too big to include)' : ', with product photos and order files')
    + '.\nOpen it with the backup password. Keep this message — it’s your copy off Cloudflare.';
  const sent: string[] = [], errors: string[] = [];
  const name = 'wheretospot-backup-' + day() + '.tar.gz.enc';
  for (const o of owners) {
    try { await tgSendDocument(s, String(o.tg_chat_id), z.data, name, caption); sent.push(String(o.name)); }
    catch (e) { errors.push(o.name + ': ' + (e instanceof Error ? e.message : String(e))); }
  }
  if (!sent.length) { await waSetSetting(s, 'backup_offsite_error', errors.join(' · ')); throw new ShopError('The backup could not be sent. ' + errors.join(' · ')); }
  await waSetSetting(s, 'backup_offsite_at', utcStamp(new Date()));
  await waSetSetting(s, 'backup_offsite_to', sent);
  await waSetSetting(s, 'backup_offsite_size', size);
  await waSetSetting(s, 'backup_offsite_note', z.skipped ? z.skipped + ' large file(s) left out' : '');
  await waSetSetting(s, 'backup_offsite_error', errors.join(' · '));
  await logActivity(s, null, 'Backup sent off the server', 'Telegram → ' + sent.join(', ') + ' · ' + Math.round(size / 1048576 * 10) / 10 + ' MB');
  return { to: sent, size, errors };
}

// Weekly: when it's been 7 days (or never). Quietly does nothing until Telegram and the password are set up.
export async function offsiteDue(s: Shop): Promise<void> {
  if (!tgReady(s) || offsitePassword(s).length < 10) return;
  const last = String((await waSetting(s, 'backup_offsite_at', '')) ?? '');
  if (last !== '' && parseUtc(last).getTime() / 1000 > nowUnix() - OFFSITE_EVERY_DAYS * 86400) return;
  // At most one try a day, so a problem doesn't retry every run.
  if ((await waSetting(s, 'backup_offsite_try')) === day()) return;
  await waSetSetting(s, 'backup_offsite_try', day());
  try { await offsiteSend(s); }
  catch (e) {
    await waSetSetting(s, 'backup_offsite_error', e instanceof Error ? e.message : String(e));
    await opsError(s, 'Backups', 'The weekly backup could not be sent off Cloudflare', e);
    await logActivity(s, null, 'Backup not sent off the server', phpTrim(String(e instanceof Error ? e.message : e)).slice(0, 250));
  }
}
