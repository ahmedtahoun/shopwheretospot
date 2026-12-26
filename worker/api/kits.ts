// Digital kits: the page that sells one (/kit/<slug>), buying, "send my link again", and the buyer's private pages
// (/kit/open/<order>-<key>). See worker/lib/kits.ts.
import { esc, phpInt, numberFormat } from '../lib/php';
import { MARKET } from '../lib/catalog';
import { makeShop, readBody, tooManyAttempts, recordAttempt, strIn, opsError, logActivity, orderNumber, ShopError, type Shop } from '../lib/shop';
import { KITS, KIT_REFUND_DAYS, kitBuy, kitKey, kitOpenUrl, kitOrderByLink, kitResend, type Kit } from '../lib/kits';
import { KIT_PAGES } from '../lib/kit-pages';
import { paymobVisible, PaymobError } from '../lib/paymob';
import type { Env } from '../index';

const PRIVATE = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
const WA = 'https://wa.me/' + MARKET.phone_display.replace(/\D/g, '');
const html = (body: string, status = 200, headers: Record<string, string> = {}) => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers } });
const json = (v: unknown, status = 200) => Response.json(v, { status, headers: { 'Cache-Control': 'no-store' } });

export async function kitRoute(request: Request, env: Env, url: URL, ec: ExecutionContext): Promise<Response> {
  const s = makeShop(request, env, ec);
  const parts = url.pathname.replace(/^\/kit\/?/, '').replace(/\/$/, '').split('/');
  if (parts[0] === '') return html(listPage(s), 200, { 'Cache-Control': 'no-cache' });
  if (parts[0] === 'open') return openPage(s, parts[1] ?? '', parts[2] ?? '');
  const kit = Object.hasOwn(KITS, parts[0]) ? KITS[parts[0]] : null;
  if (!kit || parts.length > 2) return html(shell('الصفحة مش موجودة', '<main class="one"><h1>الصفحة مش موجودة</h1><p><a class="btn" href="/">ارجع للمتجر</a></p></main>'), 404);
  if (request.method === 'POST' && (parts[1] === 'buy' || parts[1] === 'resend')) return kitPost(s, kit, parts[1]);
  if (parts[1]) return new Response(null, { status: 302, headers: { Location: '/kit/' + kit.slug } });
  return html(salesPage(s, kit, url.searchParams.get('pay') ?? ''), 200, { 'Cache-Control': 'no-cache' });
}

async function kitPost(s: Shop, kit: Kit, action: string): Promise<Response> {
  try {
    const bucket = action === 'buy' ? 'kitbuy' : 'kitlink';
    if (await tooManyAttempts(s, bucket, action === 'buy' ? 15 : 6, 3600)) return json({ error: 'محاولات كتير. جرّب بعد ساعة، أو ابعتلنا على واتساب.' }, 429);
    await recordAttempt(s, bucket);
    const b = await readBody(s);
    if (action === 'buy') return json({ payUrl: await kitBuy(s, kit, b) });
    await kitResend(s, strIn(b.email, 160));
    return json({ ok: true });
  } catch (e) {
    if (e instanceof PaymobError) {
      await opsError(s, 'Paymob', 'Online payment could not start for a kit — ' + e.detail.slice(0, 200), e);
      await logActivity(s, null, 'Online payment could not start', kit.nameEn);
      return json({ error: 'الدفع ما بدأش. جرّب تاني كمان دقيقة، أو ابعتلنا على واتساب.' }, 502);
    }
    if (e instanceof ShopError) return json({ error: e.message }, 400);
    await opsError(s, 'Server', 'Kit page error (' + action + ')', e);
    return json({ error: 'حصلت مشكلة عندنا. جرّب تاني.' }, 500);
  }
}

// Where Paymob's return goes: a paid kit opens at once, anything else goes back to its page with a message.
export async function kitReturnUrl(s: Shop, orderId: number, slug: string, valid: boolean, success: boolean): Promise<string> {
  if (valid && success) return kitOpenUrl(s, orderId);
  return s.site + '/kit/' + slug + '?pay=' + (valid ? 'failed' : 'check') + '#buy';
}

async function openPage(s: Shop, ref: string, file: string): Promise<Response> {
  const m = ref.match(/^(\d{1,9})-([a-f0-9]{32})$/);
  const found = m ? await kitOrderByLink(s, phpInt(m[1]), m[2]) : null;
  if (!found) return html(shell('اللينك مش شغال', '<main class="one"><h1>اللينك ده مش شغال</h1><p>يمكن ناقص منه حتة، أو الطلب اترجع. اطلب لينك جديد من صفحة الكيت، أو ابعتلنا على واتساب.</p><p><a class="btn" href="/kit#again">ابعتولي اللينك تاني</a> <a class="btn alt" href="' + WA + '">واتساب</a></p></main>'), 404, PRIVATE);
  const { o, kit } = found, base = '/kit/open/' + ref;
  if (file) {
    const f = kit.files.find((x) => x.file === file);
    const obj = f && s.env.FILES ? await s.env.FILES.get(kitKey(kit, f)) : null;
    if (!f || !obj) {
      if (f) await opsError(s, 'Files', 'A kit file is missing in storage: ' + kitKey(kit, f) + ' (run tools/kits/upload.sh)');
      return html(shell('الملف مش موجود', '<main class="one"><h1>الملف مش موجود دلوقتي</h1><p>المشكلة من عندنا ووصلتنا. ابعتلنا على واتساب ونبعتهولك.</p><p><a class="btn" href="' + WA + '">واتساب</a></p></main>'), 404, PRIVATE);
    }
    return new Response(obj.body, { headers: { ...PRIVATE, 'Content-Type': f.type, 'Content-Length': String(obj.size), 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': (f.view ? 'inline' : 'attachment') + '; filename="' + f.file + '"' } });
  }
  const [first, ...rest] = kit.files;
  return html(shell(kit.name, '<main class="one"><img src="/images/kits/' + kit.slug + '/page-1.jpg" alt="" width="150" height="188"><h1>الكيت بتاعك جاهز</h1><p>أهلاً ' + esc(o.customer) + '. الصفحة دي ليك، ولينكها اتبعت على <b dir="ltr">' + esc(o.email) + '</b>. احفظه عشان ترجعله.</p>'
    + '<p><a class="btn big" href="' + base + '/' + first.file + '">' + esc(first.label) + '</a></p><p class="mut">' + esc(first.hint) + '</p><ul class="files">'
    + rest.map((f) => '<li><a href="' + base + '/' + f.file + '"><b>' + esc(f.label) + '</b><span>' + esc(f.hint) + '</span></a></li>').join('')
    + '</ul><p class="mut">طلب رقم <span dir="ltr">' + orderNumber(Number(o.id)) + '</span>. فيه حاجة مش شغالة أو مش مناسبة ليك؟ <a href="' + WA + '">ابعتلنا على واتساب</a> خلال ' + KIT_REFUND_DAYS + ' يوم.</p></main>'), 200, PRIVATE);
}

const CSS = `*{box-sizing:border-box;margin:0;min-width:0}[hidden]{display:none!important}body{font:500 18px/1.65 Cairo,Tahoma,sans-serif;color:#2a1610;background:#fffdf8;overflow-x:clip}h1,h2{font:400 44px/1.08 Lalezar,Cairo,Tahoma,sans-serif}h2{font-size:36px}a{color:inherit}img{max-width:100%;height:auto;display:block}
.w{max-width:1080px;margin:auto;padding-inline:max(18px,env(safe-area-inset-left,0px)) max(18px,env(safe-area-inset-right,0px))}.top{background:var(--kb,#ffc42e);color:var(--kf,#2a1610);padding-block:14px 0}.bar{display:flex;justify-content:space-between;align-items:center;font-weight:800;font-size:16px}.bar a{text-decoration:none;display:flex;gap:8px;align-items:center;min-height:44px}
.hero{display:grid;gap:26px;padding-block:18px 0;align-items:end}.hero .t{padding-bottom:30px}.hero h1{font-size:clamp(46px,8.4vw,84px);line-height:1}.hero p{margin-top:12px;max-width:34em;font-size:20px}.pr{font-weight:900;font-size:22px;margin-inline-start:14px;white-space:nowrap}
.btn{display:inline-block;border:0;border-radius:99px;background:#2a1610;color:#fff;font:800 18px/1.3 Cairo,Tahoma,sans-serif;padding:14px 30px;text-decoration:none;cursor:pointer;margin-top:8px}.btn.alt{background:#ffc42e;color:#2a1610}.big{font-size:22px;padding:18px 40px}
.pic{height:400px;overflow:hidden;display:flex;justify-content:center;align-items:flex-start;gap:0;direction:ltr}.pic img{border-radius:22px 22px 0 0;box-shadow:12px 12px 0 var(--ks,#d99a10)}.pic .ph{width:250px;border:8px solid var(--pf,#2a1610);border-bottom:0;border-radius:32px 32px 0 0;z-index:1;flex:none}.pic .s{width:200px;margin-top:86px;flex:none}.pic .a{margin-inline-end:-46px;transform:rotate(-5deg)}.pic .b{margin-inline-start:-46px;transform:rotate(5deg)}
section{padding-block:52px}.get{list-style:none;padding:0;margin-top:20px;display:grid;gap:0 44px}.get li{padding:16px 0;border-top:3px solid #eadfca}.get b{font-weight:900;font-size:21px;display:block}
.strip{display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x mandatory;margin-top:22px;padding-bottom:12px}.strip img{width:min(66vw,250px);border-radius:16px;flex:none;scroll-snap-align:start}.blue{background:#3f4ff0;color:#fff}.pink{background:#ff8fa3}.dark{background:#2a1610;color:#fff}
form{display:grid;gap:14px;margin-top:18px}label{font-weight:800;display:block}input{width:100%;font:500 18px Cairo,Tahoma,sans-serif;padding:13px 16px;border:2px solid #2a1610;border-radius:14px;margin-top:4px;background:#fff;color:#2a1610}fieldset{border:0;padding:0;display:flex;flex-wrap:wrap;gap:10px}legend{font-weight:800;margin-bottom:6px;padding:0}.m{display:flex;align-items:center;gap:10px;border:2px solid #2a1610;border-radius:14px;padding:10px 18px;background:#fff;min-height:52px}.m input{width:20px;height:20px;margin:0;accent-color:#3f4ff0}.m:has(:checked){background:#ffc42e}
.err{background:#e8472f;color:#fff;border-radius:14px;padding:12px 18px;font-weight:700}.buy{display:grid;gap:36px}.sum{background:#2a1610;color:#fff;border-radius:26px;padding:28px;align-self:start}.sum strong{font:400 60px/1.1 Lalezar,Cairo;color:#ffc42e;display:block}.sum p{margin-top:8px}
details{border-top:3px solid #eadfca;padding:14px 0}summary{font-weight:900;font-size:20px;cursor:pointer;min-height:36px}details p{margin-top:6px;max-width:44em}.mut{font-size:16px;opacity:.85}
.one{max-width:600px;margin:auto;padding:40px 18px 60px;text-align:center}.one h1{margin-top:20px}.one p{margin-top:12px}.one>img{margin:auto;border-radius:12px}.files{list-style:none;padding:0;margin:28px 0;text-align:right}.files a{display:flex;justify-content:space-between;gap:14px;align-items:center;text-decoration:none;border-top:3px solid #eadfca;padding:15px 4px}.files span{font-size:16px;opacity:.8}
ul.all{list-style:none;padding:0;margin-top:26px;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:30px 24px}.all a{display:block;text-decoration:none}.all .cv{border-radius:20px;overflow:hidden;aspect-ratio:4/3;display:flex;justify-content:center;align-items:flex-start;padding-top:22px}.all .cv img{width:58%;border-radius:12px 12px 0 0}.all b{font-weight:900;font-size:22px;display:block;margin-top:12px;line-height:1.35}.all .p{font-weight:900}
footer{background:#2a1610;color:#fff;padding-block:26px;font-size:16px}footer .w{display:flex;flex-wrap:wrap;gap:8px 22px}:focus-visible{outline:3px solid #3f4ff0;outline-offset:3px}
@media(min-width:820px){.hero{grid-template-columns:1.02fr 1fr}.hero .t{padding-bottom:64px;align-self:center}.pic{height:500px}.pic .ph{width:290px}.get{grid-template-columns:1fr 1fr}.buy{grid-template-columns:1.25fr 1fr}}`;

const shell = (title: string, body: string, head = '<meta name="robots" content="noindex">') => '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>' + esc(title) + '</title>' + head
  + '<link rel="icon" href="/favicon.ico?v=3"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lalezar&amp;family=Cairo:wght@500;700;800;900&amp;display=swap"><style>' + CSS + '</style></head><body>' + body + '</body></html>';

const vars = (slug: string) => { const g = KIT_PAGES[slug]; return '--kb:' + g.bg + ';--kf:' + g.fg + ';--ks:' + g.shade + (g.bg === '#1c1a4d' ? ';--pf:#38348a' : ''); };
const metaTags = (o: { title: string; desc: string; page: string; img: string; type: string; ld: unknown }) => '<meta name="description" content="' + esc(o.desc) + '"><link rel="canonical" href="' + esc(o.page) + '"><meta property="og:type" content="' + o.type + '"><meta property="og:title" content="' + esc(o.title) + '"><meta property="og:description" content="' + esc(o.desc) + '"><meta property="og:url" content="' + esc(o.page) + '"><meta property="og:image" content="' + esc(o.img) + '"><meta name="twitter:card" content="summary_large_image"><script type="application/ld+json">' + JSON.stringify(o.ld).replace(/</g, '\\u003c') + '</script><script src="/api/track.php" defer></script>';
const priceOf = (k: Kit) => numberFormat(k.price) + ' جنيه';
const cards = (kits: Kit[]) => '<ul class="all">' + kits.map((k) => { const g = KIT_PAGES[k.slug]; return '<li><a href="/kit/' + k.slug + '"><div class="cv" style="background:' + g.shade + '"><img src="/images/kits/' + k.slug + '/page-1.jpg" alt="" width="880" height="1100" loading="lazy"></div><b>' + esc(g.title) + '</b><span>' + esc(g.who) + '. ' + esc(g.line) + '.</span><br><span class="p">' + priceOf(k) + '</span></a></li>'; }).join('') + '</ul>';
const again = '<section class="w" id="again" style="padding-top:0"><h2>اشتريته قبل كده؟</h2><p>اكتب الإيميل اللي اشتريت بيه، ونبعتلك اللينك تاني.</p><form id="r" style="max-width:480px"><label>الإيميل<input name="email" id="r-email" type="email" dir="ltr" autocomplete="email" maxlength="160" required></label><p id="rm" role="status" hidden></p><div><button class="btn">ابعتولي اللينك</button></div></form></section>';
const footer = '<footer><div class="w"><a href="/kit">كل الكتب</a><a href="/?lang=ar">المتجر</a><a href="' + WA + '">واتساب</a><a href="/terms.html?lang=ar">الشروط</a><a href="/privacy-policy.html?lang=ar">الخصوصية</a></div></footer>';
const bar = '<div class="bar"><a href="/?lang=ar"><img src="/images/logo-mark.png?v=3" alt="" width="34" height="34">Where To Spot</a><a href="#again">اشتريته قبل كده؟</a></div>';
// The ad pixel (/api/track.php): someone looked at this kit, or started to pay. The purchase itself is sent by lib/meta.ts.
const script = (kit: Kit, sells = true) => { const slug = kit.slug, item = JSON.stringify({ currency: MARKET.currency, value: kit.price, contents: [{ id: 'kit-' + slug, name: kit.nameEn, quantity: 1, item_price: kit.price }] }); return '<script>{const seen=e=>(window.wtsQ=window.wtsQ||[]).push([e,' + item + ']);' + (sells ? 'seen("ViewContent");' : '') + 'let started=0;const post=async(a,f)=>{const r=await fetch("/kit/' + slug + '/"+a,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(Object.fromEntries(new FormData(f)))});return r.json()},f=document.getElementById("f"),r=document.getElementById("r");'
  + 'if(f)f.onsubmit=async e=>{e.preventDefault();const b=document.getElementById("go"),m=document.getElementById("e"),t=b.textContent;m.hidden=true;b.disabled=true;b.textContent="ثواني...";if(!started){started=1;seen("InitiateCheckout")}let d;try{d=await post("buy",f)}catch{d={error:"النت قطع. جرّب تاني."}}if(d.payUrl){location.href=d.payUrl;return}m.textContent=d.error||"حصلت مشكلة. جرّب تاني.";m.hidden=false;b.disabled=false;b.textContent=t};addEventListener("pageshow",e=>{if(e.persisted)location.reload()});'
  + 'r.onsubmit=async e=>{e.preventDefault();const m=document.getElementById("rm");let d;try{d=await post("resend",r)}catch{d={error:"النت قطع. جرّب تاني."}}m.textContent=d.error||"لو الإيميل ده اشترى مننا، اللينك هيوصله خلال دقايق. بص في الـSpam كمان.";m.hidden=false}}</script>'; };

// /kit: all of them.
function listPage(s: Shop): string {
  const kits = Object.values(KITS), title = 'كتب رقمية وكيتات جاهزة', desc = 'كيتات عملية بالعامية المصرية لأصحاب الكافيهات والمتاجر والفريلانسرز. تدفع أونلاين وتفتح على طول.';
  return shell(title + ' | Where To Spot', '<div class="top"><div class="w">' + bar + '<div class="hero" style="grid-template-columns:1fr"><div class="t"><h1>كتب رقمية<br>وكيتات جاهزة</h1><p>كلام جاهز، وتصميمات تعدّلها، وأدوات على موبايلك. تدفع أونلاين، وتفتح على طول.</p></div></div></div></div><section class="w">' + cards(kits) + '</section>' + again + footer + script(KITS['cafe-month'], false),
    metaTags({ title, desc, page: s.site + '/kit', img: s.site + '/images/kits/cafe-month/page-1.jpg', type: 'website', ld: { '@context': 'https://schema.org', '@type': 'ItemList', name: title, itemListElement: kits.map((k, i) => ({ '@type': 'ListItem', position: i + 1, url: s.site + '/kit/' + k.slug, name: k.name })) } }));
}

function salesPage(s: Shop, kit: Kit, pay: string): string {
  const g = KIT_PAGES[kit.slug], img = '/images/kits/' + kit.slug + '/', price = priceOf(kit), page = s.site + '/kit/' + kit.slug;
  const desc = g.desc + ' ' + price + '، وبيوصلك بعد الدفع على طول.';
  const methods = Object.keys(paymobVisible(s));
  const label: Record<string, string> = { paymob_card: 'بطاقة بنكية', paymob_wallet: 'محفظة موبايل' };
  const note = pay === 'failed' ? 'الدفع ما تمش، وما اتخصمش منك حاجة عندنا. جرّب تاني أو اختار طريقة تانية.' : pay === 'check' ? 'لسه بنتأكد من الدفع. لو اتخصم منك، اللينك هيوصلك على الإيميل خلال دقايق. لو ما وصلش، ابعتلنا على واتساب.' : '';
  const faq: [string, string][] = [
    ['بيوصلني إزاي؟', 'بعد الدفع بتفتح صفحة الكيت على طول، ولينكها بيتبعت على إيميلك. مفيش شحن.'], ...g.faq,
    ['لو ما عجبنيش؟', 'ابعتلنا خلال ' + KIT_REFUND_DAYS + ' يوم من الدفع، وفلوسك ترجعلك بنفس الطريقة. ساعتها لينك الكيت بيقفل.'],
    ['أقدر أشاركه مع حد؟', 'الكيت لشخص أو مكان واحد، بكل فروعه. لو صاحبك عايزه، ابعتله الصفحة دي.'],
  ];
  const strip = (h: string, what: string, names: string[], kind: string, w: number, hgt: number) => '<div class="w"><h2>' + h + '</h2><div class="strip" tabindex="0" role="group" aria-label="' + what + '">' + names.map((d, i) => '<img src="' + img + kind + '-' + (i + 1) + '.jpg" alt="' + esc(d) + '" width="' + w + '" height="' + hgt + '" loading="lazy">').join('') + '</div></div>';
  const head = metaTags({ title: kit.name, desc, page, img: s.site + img + 'page-1.jpg', type: 'product', ld: { '@context': 'https://schema.org', '@type': 'Product', name: kit.name, description: desc, image: [s.site + img + 'page-1.jpg', s.site + img + 'phone.jpg'], brand: { '@type': 'Brand', name: 'Where To Spot' }, inLanguage: 'ar',
    offers: { '@type': 'Offer', price: kit.price, priceCurrency: MARKET.currency, availability: 'https://schema.org/InStock', url: page } } });
  return shell(kit.name + ' | Where To Spot', '<div class="top" style="' + vars(kit.slug) + '"><div class="w">' + bar
    + '<div class="hero"><div class="t"><h1>' + esc(g.title) + '</h1><p>' + esc(g.lead) + '</p><p><a class="btn big' + (g.fg === '#fffdf8' ? ' alt' : '') + '" href="#buy">اشتري الكيت</a><span class="pr">' + price + '</span></p></div>'
    + '<div class="pic"><img class="s a" src="' + img + g.side[0] + '.jpg" alt="" width="480" height="600"><img class="ph" src="' + img + 'phone.jpg" alt="صفحة الكيت على الموبايل" width="600" height="1200"><img class="s b" src="' + img + g.side[1] + '.jpg" alt="" width="480" height="600"></div></div></div></div>'
    + '<section class="w"><h2>اللي هيوصلك</h2><ul class="get">' + g.get.map(([t, d]) => '<li><b>' + esc(t) + '</b>' + esc(d) + '</li>').join('') + '</ul></section>'
    + (g.designs.length ? '<section class="dark">' + strip(g.designsTitle ?? 'الـ' + g.designs.length + ' تصميمات', 'التصميمات', g.designs, 'design', 480, 600) + '</section>' : '')
    + '<section style="background:' + (g.bg === '#ff8fa3' ? '#ffc42e' : '#ff8fa3') + '">' + strip('صفحات من الدليل', 'صفحات من الدليل', g.pages, 'page', 880, 1100) + '</section>'
    + '<section class="blue" id="buy"><div class="w buy"><div><h2>اشتري الكيت</h2>' + (note ? '<p class="err" style="margin-top:14px">' + note + '</p>' : '')
    + (methods.length ? '<form id="f"><label>اسمك أو اسم شغلك<input name="name" id="k-name" autocomplete="name" maxlength="120" required></label><label>الإيميل (اللينك هيتبعت عليه)<input name="email" id="k-email" type="email" dir="ltr" autocomplete="email" maxlength="160" required></label><label>رقم الموبايل<input name="phone" id="k-phone" type="tel" dir="ltr" autocomplete="tel" maxlength="20" required></label>'
      + '<fieldset style="color:#fff"><legend>الدفع</legend>' + methods.map((m, i) => '<label class="m" style="color:#2a1610"><input type="radio" name="method" id="k-' + m + '" value="' + m + '"' + (i ? '' : ' checked') + '>' + (label[m] ?? m) + '</label>').join('') + '</fieldset><p class="err" id="e" role="alert" hidden></p><div><button class="btn alt big" id="go">ادفع ' + price + '</button></div></form>'
      : '<p style="margin-top:14px">الدفع أونلاين مش متاح دلوقتي.</p><p><a class="btn alt" href="' + WA + '">اطلبه على واتساب</a></p>')
    + '</div><div class="sum"><p style="margin:0">الكيت كامل، مرة واحدة</p><strong>' + price + '</strong><p>من غير شحن ومن غير اشتراك.</p><p>الدفع آمن عن طريق Paymob. بيانات كارتك ما بتعدّيش علينا.</p><p>مش مناسب ليك؟ فلوسك ترجعلك خلال ' + KIT_REFUND_DAYS + ' يوم من الدفع.</p></div></div></section>'
    + '<section class="w"><h2>أسئلة</h2><div style="margin-top:18px">' + faq.map(([q, a]) => '<details><summary>' + q + '</summary><p>' + a + '</p></details>').join('') + '</div></section>'
    + '<section class="w" style="padding-top:0"><h2>كتب تانية</h2>' + cards(Object.values(KITS).filter((k) => k.slug !== kit.slug).slice(0, 3)) + '</section>'
    + again + footer + script(kit), head);
}
