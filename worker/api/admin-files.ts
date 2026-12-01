// Dashboard: product photos, order files and brand logos (ports of those parts of api/admin.php). The files are in R2.
import { phpInt, phpJsonU } from '../lib/php';
import type { Row } from '../lib/catalog';
import { ShopError, type Shop, strIn, logActivity, orderNumber, brandGet } from '../lib/shop';
import { fail, requirePerm, hasPerm } from '../lib/team';
import { storeImage, storeOrderFile, deleteUpload, bucket, MAX_UPLOAD_BYTES } from '../lib/files';
import { utcStamp } from '../lib/time';
import type { A } from './admin';

type Handler = (a: A) => Promise<unknown>;
const first = (s: Shop, sql: string, ...args: unknown[]) => s.db.prepare(sql).bind(...args).first<Row>();
const accessible = (u: Row, o: Row) => !hasPerm(u, 'own_orders') || phpInt(o.rep_id) === phpInt(u.id);

// PHP's fail() inside store_image(): 400, or 500 when the server couldn't save it.
async function saving<T>(p: Promise<T>): Promise<T> {
  try { return await p; } catch (e) { if (e instanceof ShopError) fail(e.message, e.code === 500 ? 500 : 400); throw e; }
}
const upload = async (s: Shop, body: () => Promise<Row>, what: string): Promise<[Row, File]> => {
  const b = await body();
  const f = s.files?.file;
  if (!f || f.size === 0 && !f.name) fail('Upload failed. ' + what + ' must be under ' + (MAX_UPLOAD_BYTES >> 20) + ' MB.');
  return [b, f!];
};

export function registerFiles(H: Record<string, Handler>): void {
  H.image_upload = async ({ s, body }) => {
    const u = await requirePerm(s, 'products');
    const b = await body();
    const pid = strIn(b.product_id ?? '', 40);
    const p = await first(s, 'SELECT name FROM products WHERE id = ?', pid);
    if (!p || !p.name) fail('Save the product first, then add photos.', 404);
    const [, f] = await upload(s, body, 'Photos');
    const path = await saving(storeImage(s, f, pid));
    await s.db.prepare('INSERT INTO product_images (product_id, path, sort) VALUES (?, ?, (SELECT COALESCE(MAX(sort), -1) + 1 FROM product_images WHERE product_id = ?))').bind(pid, path, pid).run();
    const act = await logActivity(s, u, 'Added photo', String(p!.name));
    // Kept as PHP did it (feature freeze): lastInsertId() after the activity line, so the id returned is that line's.
    return { id: phpInt(act.meta.last_row_id), path };
  };

  H.image_delete = async ({ s, body }) => {
    const u = await requirePerm(s, 'products');
    const id = phpInt((await body()).id ?? 0);
    const r = await first(s, 'SELECT path FROM product_images WHERE id = ?', id);
    if (!r || !r.path) fail('Photo not found.', 404);
    await s.db.prepare('DELETE FROM product_images WHERE id = ?').bind(id).run();
    await deleteUpload(s, String(r!.path));
    await logActivity(s, u, 'Removed photo');
    return { ok: true };
  };

  H.order_file_upload = async ({ s, body }) => {
    const u = await requirePerm(s, 'orders');
    const b = await body();
    const id = phpInt(b.order_id ?? 0);
    const o = await first(s, 'SELECT * FROM orders WHERE id = ?', id);
    if (!o) fail('Order not found.', 404);
    if (!accessible(u, o!)) fail('Order not found.', 404);
    const [, f] = await upload(s, body, 'Files');
    const kind = ['Logo', 'Design proof', 'Final design', 'Other'].includes(String(b.kind ?? '')) ? String(b.kind) : 'Other';
    const path = await saving(storeOrderFile(s, f, kind === 'Logo' ? 'logo' : 'file'));
    let files: Row[] = [];
    try { files = JSON.parse(String(o!.files ?? '')) || []; } catch { files = []; }
    files.push({ path, name: strIn(f.name, 120), kind, by: u.name, at: utcStamp(new Date()) });
    await s.db.prepare('UPDATE orders SET files = ? WHERE id = ?').bind(phpJsonU(files), id).run();
    await logActivity(s, u, 'Added ' + kind.toLowerCase(), orderNumber(id));
    return { files };
  };

  H.order_file_delete = async ({ s, body }) => {
    const u = await requirePerm(s, 'orders');
    const b = await body();
    const id = phpInt(b.order_id ?? 0);
    const o = await first(s, 'SELECT * FROM orders WHERE id = ?', id);
    if (!o) fail('Order not found.', 404);
    if (!accessible(u, o!)) fail('Order not found.', 404);
    let files: Row[] = [];
    try { files = JSON.parse(String(o!.files ?? '')) || []; } catch { files = []; }
    const keep: Row[] = [];
    for (const file of files) {
      if (file.path === (b.path ?? '')) {
        if (String(file.path).startsWith('uploads/orders/')) await bucket(s.env).delete('uploads/orders/' + String(file.path).split('/').pop()).catch(() => {});
        continue;
      }
      keep.push(file);
    }
    await s.db.prepare('UPDATE orders SET files = ? WHERE id = ?').bind(phpJsonU(keep), id).run();
    return { files: keep };
  };

  H.brand_logo = async ({ s, body }) => {
    const u = await requirePerm(s, 'products');
    const b = await body();
    const id = phpInt(b.brand_id ?? 0);
    const brand = await brandGet(s, id);
    if (!brand) fail('Save the brand first, then add its logo.', 404);
    const [, f] = await upload(s, body, 'Photos');
    const path = await saving(storeImage(s, f, 'brand' + id));
    if (brand!.logo) await deleteUpload(s, String(brand!.logo));
    await s.db.prepare('UPDATE brands SET logo = ? WHERE id = ?').bind(path, id).run();
    await logActivity(s, u, 'Updated brand', brand!.name + ' · logo');
    return { logo: path };
  };
}
