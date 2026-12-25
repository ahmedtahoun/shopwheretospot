// Digital products ("kits"): bought on their own page (/kit/<slug>), paid online only, opened from a private link.
// They never go through the cart: no address, no delivery fee, no stock, no Bosta. An order is saved like a QR pack
// (source "Digital", one "custom" line in the services category), so the dashboard and the reports count it as usual.
// The files are in the private R2 folder digital/<slug>/ (tools/kits/upload.sh). This repo is public: never commit them.
import { esc, phpInt, phpJsonU, validEmail } from './php';
import { money, type Row } from './catalog';
import { type Shop, ShopError, orderNumber, orderPaid, strIn, opsError, logActivity } from './shop';
import { sendMail, emailShell, btn } from './mail';
import { currentCustomer } from './customers';
import { paymobVisible, paymobCheckoutUrl } from './paymob';
import { setOrderStatus } from './orders';
import { metaRememberOrder } from './meta';

export interface KitFile { file: string; label: string; type: string; hint: string; view?: boolean }
export interface Kit { slug: string; name: string; nameEn: string; price: number; files: KitFile[] }

export const KITS: Record<string, Kit> = {
  'cafe-month': {
    slug: 'cafe-month', name: 'شهر سوشيال ميديا لكافيهك', nameEn: 'Café social media month (digital kit)', price: 199,
    files: [
      { file: 'kit-app.html', label: 'افتح صفحة الموبايل', type: 'text/html; charset=utf-8', hint: 'الخطة، والتصميمات، والبرومبتات. ابدأ من هنا', view: true },
      { file: '1-guide.pdf', label: 'الدليل', type: 'application/pdf', hint: '14 صفحة PDF' },
      { file: '2-month-plan-A4.pdf', label: 'خطة الشهر للطباعة', type: 'application/pdf', hint: 'ورقة A4' },
      { file: '3-captions.txt', label: 'كلام الـ30 يوم', type: 'text/plain; charset=utf-8', hint: 'ملف نص للنسخ' },
      { file: '4-prompts.txt', label: 'الـ20 برومبت', type: 'text/plain; charset=utf-8', hint: 'ملف نص للنسخ' },
    ],
  },
  'ramadan': {
    slug: 'ramadan', name: 'رمضان في مكانك', nameEn: 'Ramadan for cafés and restaurants (digital kit)', price: 149,
    files: [
      { file: 'kit-app.html', label: 'افتح صفحة الموبايل', type: 'text/html; charset=utf-8', hint: 'الـ30 يوم، والتصميمات، والردود. ابدأ من هنا', view: true },
      { file: '1-guide.pdf', label: 'الدليل', type: 'application/pdf', hint: '11 صفحة PDF' },
      { file: '2-ramadan-hours-A4.pdf', label: 'مواعيد رمضان للباب', type: 'application/pdf', hint: 'ورقة A4' },
      { file: '3-booking-sheet-A4.pdf', label: 'كشف الحجز', type: 'application/pdf', hint: 'ورقة A4' },
      { file: '4-captions.txt', label: 'الكلام والردود', type: 'text/plain; charset=utf-8', hint: 'ملف نص للنسخ' },
    ],
  },
  'google-reviews': {
    slug: 'google-reviews', name: 'اطلب التقييم صح', nameEn: 'Google reviews done right (digital kit)', price: 149,
    files: [
      { file: 'kit-app.html', label: 'افتح صفحة الموبايل', type: 'text/html; charset=utf-8', hint: 'الرسايل، والردود، والتصميمات. ابدأ من هنا', view: true },
      { file: '1-guide.pdf', label: 'الدليل', type: 'application/pdf', hint: '11 صفحة PDF' },
      { file: '2-cashier-card-A4.pdf', label: 'كارت الكاشير', type: 'application/pdf', hint: 'ورقة A4' },
      { file: '3-weekly-sheet-A4.pdf', label: 'متابعة كل أسبوع', type: 'application/pdf', hint: 'ورقة A4' },
      { file: '4-messages.txt', label: 'الرسايل والردود', type: 'text/plain; charset=utf-8', hint: 'ملف نص للنسخ' },
    ],
  },
  'store-month': {
    slug: 'store-month', name: 'شهر سوشيال ميديا لمتجرك', nameEn: 'Online store social media month (digital kit)', price: 199,
    files: [
      { file: 'kit-app.html', label: 'افتح صفحة الموبايل', type: 'text/html; charset=utf-8', hint: 'الخطة، والتصميمات، والردود. ابدأ من هنا', view: true },
      { file: '1-guide.pdf', label: 'الدليل', type: 'application/pdf', hint: '12 صفحة PDF' },
      { file: '2-month-plan-A4.pdf', label: 'خطة الشهر للطباعة', type: 'application/pdf', hint: 'ورقة A4' },
      { file: '3-order-sheet-A4.pdf', label: 'متابعة الطلبات', type: 'application/pdf', hint: 'ورقة A4' },
      { file: '4-captions.txt', label: 'الكلام والردود', type: 'text/plain; charset=utf-8', hint: 'ملف نص للنسخ' },
    ],
  },
  'price-your-work': {
    slug: 'price-your-work', name: 'سعّر شغلك', nameEn: 'Price your work (digital kit)', price: 199,
    files: [
      { file: 'kit-app.html', label: 'افتح صفحة الموبايل', type: 'text/html; charset=utf-8', hint: 'الحاسبة، والورق، والرسايل. ابدأ من هنا', view: true },
      { file: '1-guide.pdf', label: 'الدليل', type: 'application/pdf', hint: '11 صفحة PDF' },
      { file: '2-job-log-A4.pdf', label: 'سجل الشغل', type: 'application/pdf', hint: 'ورقة A4' },
      { file: '3-messages.txt', label: 'الـ12 رسالة', type: 'text/plain; charset=utf-8', hint: 'ملف نص للنسخ' },
    ],
  },
  'ai-10-jobs': {
    slug: 'ai-10-jobs', name: '10 شغلانات بالـAI', nameEn: '10 jobs to finish with AI (digital kit)', price: 149,
    files: [
      { file: 'kit-app.html', label: 'افتح صفحة الموبايل', type: 'text/html; charset=utf-8', hint: 'البرومبتات، ونقط المراجعة. ابدأ من هنا', view: true },
      { file: '1-guide.pdf', label: 'الدليل', type: 'application/pdf', hint: '15 صفحة PDF' },
      { file: '2-one-page-A4.pdf', label: 'ورقة جنب المكتب', type: 'application/pdf', hint: 'ورقة A4' },
      { file: '3-prompts.txt', label: 'البرومبتات', type: 'text/plain; charset=utf-8', hint: 'ملف نص للنسخ' },
    ],
  },
};
export const KIT_REFUND_DAYS = 14;
export const kitKey = (k: Kit, f: KitFile): string => 'digital/' + k.slug + '/' + f.file;

// The private link: the order's id and an HMAC of it with the shop's SETUP_KEY, so nobody can guess another order's.
async function openKey(s: Shop, orderId: number): Promise<string> {
  if (!s.env.SETUP_KEY) throw new ShopError('Kits aren’t set up yet.');
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(s.env.SETUP_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('kit-open:' + orderId)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
export const kitOpenUrl = async (s: Shop, orderId: number): Promise<string> => s.site + '/kit/open/' + orderId + '-' + await openKey(s, orderId);

export function kitOf(o: Row): Kit | null {
  let items: Row[] = []; try { items = JSON.parse(String(o.items)) || []; } catch { /* none */ }
  const slug = String(items.find((i) => i.kit)?.kit ?? '');
  return Object.hasOwn(KITS, slug) ? KITS[slug] : null;
}
const isOpen = (o: Row): boolean => !['Cancelled', 'Returned', 'Awaiting payment'].includes(String(o.status));

// The order behind a private link, only while it is paid and not cancelled or refunded.
export async function kitOrderByLink(s: Shop, id: number, key: string): Promise<{ o: Row; kit: Kit } | null> {
  if (id <= 0 || !s.env.SETUP_KEY || key !== await openKey(s, id)) return null;
  const o = await s.db.prepare("SELECT * FROM orders WHERE id = ? AND source = 'Digital'").bind(id).first<Row>();
  const kit = o ? kitOf(o) : null;
  if (!o || !kit || !isOpen(o) || await orderPaid(s, id) < Number(o.total) - 0.5) return null;
  return { o, kit };
}

export async function kitBuy(s: Shop, kit: Kit, b: Row): Promise<string> {
  const name = strIn(b.name, 120), email = strIn(b.email, 160).toLowerCase(), phone = strIn(b.phone, 40);
  if (name === '') throw new ShopError('اكتب اسمك.');
  if (!validEmail(email)) throw new ShopError('الإيميل مش مظبوط. اللينك هيتبعت عليه، فراجعه.');
  if (phone.replace(/\D/g, '').length < 10) throw new ShopError('اكتب رقم موبايل صحيح.');
  const methods = paymobVisible(s);
  let method = strIn(b.method, 20);
  if (!Object.keys(methods).length) throw new ShopError('الدفع أونلاين مش متاح دلوقتي. ابعتلنا على واتساب.');
  if (!(method in methods)) method = Object.keys(methods)[0];
  const item = { id: 'custom', name: kit.name, qty: 1, price: kit.price, total: kit.price, cat: 'services', kit: kit.slug };
  const c = await currentCustomer(s);
  const r = await s.db.prepare(`INSERT INTO orders (customer, email, phone, address, city, items, subtotal, discount, shipping, total, promo, payment, source, status, notes, customer_id)
    VALUES (?, ?, ?, '', '', ?, ?, 0, 0, ?, '', ?, 'Digital', 'Awaiting payment', ?, ?) RETURNING id`)
    .bind(name, email, phone, phpJsonU([item]), kit.price, kit.price, method, 'Digital: nothing to ship. The private link is emailed when it’s paid.', c ? phpInt(c.id) : null).first<Row>();
  const id = Number(r!.id);
  await s.db.prepare("UPDATE orders SET lang = 'ar' WHERE id = ?").bind(id).run();
  try { await metaRememberOrder(s, id); } catch (e) { await opsError(s, 'Ad tracking', 'An order’s tracking details could not be saved', e); }
  return paymobCheckoutUrl(s, id, method);
}

async function kitEmail(s: Shop, orders: { o: Row; kit: Kit }[]): Promise<boolean> {
  let inner = '<div dir="rtl" style="text-align:right;font-size:16px;line-height:1.7">', text = '';
  for (const { o, kit } of orders) {
    const url = await kitOpenUrl(s, Number(o.id));
    inner += '<p style="margin:0 0 6px">أهلاً ' + esc(o.customer) + '،</p><p style="margin:0 0 14px"><b>' + esc(kit.name) + '</b> جاهز. افتحه من الزرار ده، من الموبايل أو الكمبيوتر:</p>'
      + '<p style="margin:0 0 14px">' + btn(url, 'افتح الكيت') + '</p><p style="margin:0 0 18px;color:#6B6660;font-size:14px">اللينك ده ليك انت. احتفظ بالإيميل عشان ترجعله. طلب رقم ' + orderNumber(Number(o.id)) + ' · ' + money(o.total) + '</p>';
    text += kit.name + '\n' + url + '\nطلب رقم ' + orderNumber(Number(o.id)) + '\n\n';
  }
  inner += '<p style="margin:0">فيه حاجة مش شغالة، أو الكيت مش مناسب ليك؟ رد على الإيميل ده خلال ' + KIT_REFUND_DAYS + ' يوم وفلوسك ترجعلك.</p></div>';
  return sendMail(s, [String(orders[0].o.email)], 'الكيت بتاعك جاهز: ' + orders[0].kit.name, emailShell(s, orders[0].kit.name, inner, 'customer'), text);
}

// Paymob confirmed the payment (its notice and the customer's return can arrive together: only one of them does this).
export async function kitOrderPaid(s: Shop, orderId: number): Promise<void> {
  const o = await s.db.prepare("SELECT * FROM orders WHERE id = ? AND source = 'Digital'").bind(orderId).first<Row>();
  const kit = o ? kitOf(o) : null;
  if (!o || !kit || o.status === 'Returned') return;
  const first = await s.db.prepare('UPDATE orders SET delivered_at = datetime(\'now\') WHERE id = ? AND delivered_at IS NULL').bind(orderId).run();
  if (!first.meta.changes) return;
  await setOrderStatus(s, orderId, 'Delivered', null, null, true); // quiet: no "your parcel arrived" message
  await logActivity(s, null, 'Digital kit sent', orderNumber(orderId) + ' · ' + kit.nameEn + ' · ' + o.email);
  s.later((async () => { if (!await kitEmail(s, [{ o, kit }])) await opsError(s, 'Email', 'The kit link for ' + orderNumber(orderId) + ' wasn’t emailed. The customer can ask for it again on /kit/' + kit.slug); })());
}

// "I lost my link": emails every open kit of this address to that address, and never says whether it has any.
export async function kitResend(s: Shop, email: string): Promise<void> {
  if (!validEmail(email)) throw new ShopError('الإيميل مش مظبوط.');
  const { results } = await s.db.prepare("SELECT * FROM orders WHERE source = 'Digital' AND lower(email) = ? ORDER BY id DESC LIMIT 10").bind(email.toLowerCase()).all<Row>();
  const list: { o: Row; kit: Kit }[] = [];
  for (const o of results) { const kit = kitOf(o); if (kit && isOpen(o) && await orderPaid(s, Number(o.id)) >= Number(o.total) - 0.5) list.push({ o, kit }); }
  if (list.length) s.later(kitEmail(s, list));
}
