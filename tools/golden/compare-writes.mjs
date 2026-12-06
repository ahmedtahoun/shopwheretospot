// Compares two write-test results (scenario.mjs): answers step by step, saved rows table by table, and what was sent.
// Things that differ on every run (times, random tokens, hashes, the local address and port) are blanked first.
// Usage: node compare-writes.mjs <php.json> <worker.json> [--show N]
import { readFileSync } from 'node:fs';

const [a, b] = process.argv.slice(2, 4).map((f) => JSON.parse(readFileSync(f, 'utf8')));
const show = Number(process.argv[process.argv.indexOf('--show') + 1] || 30);
// A WhatsApp product photo's size in the chat history: a JPEG from GD (PHP) or Cloudflare Images (the Worker).
for (const side of [a, b]) for (const m of side.saved.wa_messages ?? []) if (/^products\//.test(m.media_path ?? '')) m.media_size = '<size>';

const norm = (v) => v === undefined ? null : JSON.parse(JSON.stringify(v)
  .replace(/https?:\/\/(localhost|127\.0\.0\.1):\d+/g, '<site>')
  .replace(/\b(localhost|127\.0\.0\.1):\d+/g, '<host>')
  .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?/g, '<datetime>')
  .replace(/\b\d{4}-\d{2}-\d{2}\b/g, '<date>')
  .replace(/\b1[6-9]\d{8}\b/g, '<unixtime>')
  .replace(/\b(\d+ [A-Z][a-z]{2}, \d{2}:\d{2})\b/g, '<when>')
  // How long ago, and Cairo's clock: the two runs are a minute or two apart.
  .replace(/\b\d+ (d \d+ h|h \d+ min|min)\b/g, '<ago>')
  .replace(/(\\?"cairo\\?":\\?")[A-Z][a-z]{2} \d{2}:\d{2}/g, '$1<now>')
  .replace(/(WTS-\d+)-[a-f0-9]{6}\b/g, '$1-<ref>')
  .replace(/\b[a-f0-9]{64}\b/g, '<sha256>')
  .replace(/\$2y\$\d\d\$[.\/A-Za-z0-9]{53}|pbkdf2:[^"\\]+/g, '<hash>')
  .replace(/(sign-in code: |كود الدخول: |letter-spacing:8px[^>]*>)\d{6}/g, '$1<code>')
  .replace(/(\\"ip\\":\\")[^\\]*(\\")/g, '$1<ip>$2')
  .replace(/"ip":"[^"]*"/g, '"ip":"<ip>"')
  .replace(/mock_cs_\d+/g, 'mock_cs_<n>')
  .replace(/(\\?"csrf\\?":\\?")[a-f0-9]{32}/g, '$1<csrf>')
  // Uploaded files get a random name (photos, order files, logos); WhatsApp product photos are named from the photo's
  // version (PHP: the file's date; the Worker: R2's tag) and the links Meta fetches are signed for an hour.
  .replace(/-[a-f0-9]{12}\.(png|jpe?g|webp|pdf)\b/g, '-<hex>.$1')
  .replace(/-[a-f0-9]{16}\.(png|jpe?g|webp|pdf)\b/g, '-<hex>.$1')
  .replace(/products\/[a-f0-9]{20}\.jpg/g, 'products/<photo>.jpg')
  .replace(/wa\.pm\.[a-f0-9]{20}/g, 'wa.pm.<photo>')
  .replace(/(wa-file\.php\?f=)[^"\\&]+&e=\d+&s=[a-f0-9]{32}/g, '$1<signed>')
  // Daily backups: a SQLite file in PHP, an SQL file in R2 on the Worker.
  .replace(/(shop-<date>)\.sql(ite|\.gz)\b/g, '$1.<backup>')
  .replace(/\b[a-f0-9]{24}\b/g, '<token>')
  .replace(/\bp[0-9a-z]{6}[0-9a-f]{4}\b/g, 'p<new>')
  .replace(/(\\?"id\\?":\\?")[va][0-9a-f]{6}(\\?")/g, '$1<newid>$2')
  .replace(/(\/r\/[a-z0-9-]+-|\\"slug\\":\\"[a-z0-9-]+-|"slug":"[a-z0-9-]+-)[a-f0-9]{4}\b/g, '$1<x>'));

// Known, deliberate differences: D1 keeps its own 30-day history, so the Worker lists no backup files.
// The Worker has no disk (diskFree) and reports itself instead of a PHP version (ai.php).
const known = (v) => { if (v && typeof v === 'object') { if ('lastBackup' in v) v.lastBackup = '<backup>'; if ('diskFree' in v) v.diskFree = '<disk>';
  if ('phpOk' in v && 'php' in v) v.php = '<runtime>';
  // A WhatsApp product photo: a JPEG from GD (PHP) or Cloudflare Images (the Worker), so its size differs.
  if (v.mime === 'image/jpeg' && /\.jpg$/.test(String(v.name ?? '')) && 'size' in v) v.size = '<size>';
  if ('storage' in v && 'diskFree' in v) v.storage = '<bytes>'; // the chat files' total, which includes those photos
  for (const k in v) known(v[k]); } return v; };
const diffs = [];
const cmp = (where, x, y) => { const nx = JSON.stringify(known(norm(x))), ny = JSON.stringify(known(norm(y))); if (nx !== ny) diffs.push({ where, php: norm(x), worker: norm(y) }); };

a.answers.forEach((x, i) => cmp('answer · ' + x.step, x, b.answers[i]));
for (const t of Object.keys(a.saved)) {
  const xs = a.saved[t], ys = b.saved[t] ?? [];
  const n = Math.max(xs.length, ys.length);
  let shown = 0;
  for (let i = 0; i < n; i++) {
    const before = diffs.length;
    cmp('saved · ' + t + ' #' + i, xs[i], ys[i]);
    if (diffs.length > before) {
      // Only the columns that differ, so a long row stays readable.
      const d = diffs[diffs.length - 1];
      if (d.php && d.worker && typeof d.php === 'object') {
        for (const k of Object.keys({ ...d.php, ...d.worker })) if (JSON.stringify(d.php[k]) === JSON.stringify(d.worker[k])) { delete d.php[k]; delete d.worker[k]; }
      }
      if (++shown > 5) { diffs.pop(); }
    }
  }
}
// Anthropic's PHP library sorts a request's fields by name and the JavaScript one doesn't: same request, other order.
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
for (const list of [a.sent, b.sent]) for (const m of list) {
  if (m.path === '/v1/messages') m.body = sortKeys(m.body);
  // A photo uploaded to WhatsApp: the JPEG's bytes come from two different image libraries.
  if (/\/media$/.test(m.path ?? '')) m.body = '<upload>';
}

const sx = a.sent, sy = b.sent;
for (let i = 0; i < Math.max(sx.length, sy.length); i++) cmp('sent #' + i + ' · ' + (sx[i]?.subject ?? sx[i]?.path ?? sy[i]?.subject ?? sy[i]?.path), sx[i], sy[i]);

const total = a.answers.length + Object.values(a.saved).reduce((s, r) => s + r.length, 0) + sx.length;
console.log(`answers ${a.answers.length} · saved rows ${total - a.answers.length - sx.length} · sent ${sx.length}/${sy.length} · differences ${diffs.length}`);
for (const d of diffs.slice(0, show)) {
  console.log('\n## ' + d.where);
  console.log('  php:    ' + JSON.stringify(d.php).slice(0, 900));
  console.log('  worker: ' + JSON.stringify(d.worker).slice(0, 900));
}
process.exitCode = diffs.length ? 1 : 0;
