// Arabic / English for the team dashboard.
//
// Loaded before admin.js. It picks the language (the person's last choice on this device, else
// English), sets <html lang dir>, and translates the dashboard's English text as it appears —
// pages, drawers, messages and confirmations. Customer names, products and notes are left as typed.
// The switch: any element with data-lang-toggle (sign-in screen, side menu, phone top bar).
(function () {
  var KEY = 'wts_admin_lang';
  var lang = null;
  try {
    var q = new URLSearchParams(location.search).get('lang');
    if (q === 'ar' || q === 'en') { lang = q; localStorage.setItem(KEY, q); }
    else lang = localStorage.getItem(KEY);
  } catch (e) {}
  if (lang !== 'ar') lang = 'en';
  var AR = lang === 'ar';
  var html = document.documentElement;
  html.lang = lang;
  html.dir = AR ? 'rtl' : 'ltr';
  window.WTS_LANG = lang;

  function setLang(next) {
    try { localStorage.setItem(KEY, next); } catch (e) {}
    var u = new URL(location.href);
    u.searchParams.delete('lang');
    location.replace(u.pathname + u.search + u.hash);
  }

  // Arabic counts: forms = [one, two, 3–10, 11+], e.g. ['طلب واحد', 'طلبان', 'طلبات', 'طلبًا'].
  function n(c, f) { c = +c; return c === 1 ? f[0] : c === 2 ? f[1] : c >= 3 && c <= 10 ? c + ' ' + f[2] : c + ' ' + f[3]; }
  var ORD = ['طلب واحد', 'طلبان', 'طلبات', 'طلبًا'];
  var SHIP = ['شحنة واحدة', 'شحنتان', 'شحنات', 'شحنة'];
  var DAYS = ['يوم واحد', 'يومان', 'أيام', 'يومًا'];

  // Exact strings (whitespace is collapsed before lookup).
  var D = {
    // shell
    'Loading…': 'جارٍ التحميل…', 'Menu': 'القائمة', 'Team workspace': 'مساحة عمل الفريق', 'Search': 'بحث', 'Workspace': 'العمل', 'Shop': 'المتجر',
    'View shop': 'عرض المتجر', 'Install the app': 'تثبيت التطبيق', 'Password': 'كلمة المرور', 'Sign out': 'تسجيل الخروج', 'Close': 'إغلاق',
    'Dashboard': 'الرئيسية', 'Orders': 'الطلبات', 'Quotes': 'عروض الأسعار', 'Customers': 'العملاء', 'Products': 'المنتجات', 'Promo codes': 'أكواد الخصم',
    'Leads': 'العملاء المحتملون', 'Team': 'الفريق', 'Activity': 'سجل النشاط', 'Backups': 'النسخ الاحتياطية', 'Settings': 'الإعدادات',
    'owner': 'المالك', 'manager': 'مدير', 'sales': 'مبيعات', 'staff': 'موظف', 'telesales': 'مبيعات تليفونية',
    'Everything, including team, settings and revenue': 'كل شيء، بما فيه الفريق والإعدادات والإيرادات',
    'Products, orders, leads, activity and revenue': 'المنتجات والطلبات والعملاء المحتملون والنشاط والإيرادات',
    'Enters orders and leads · sees only their own orders and their money': 'يسجّل الطلبات والعملاء المحتملين · يرى طلباته فقط وقيمتها',
    'Orders only · sees only the orders they entered and their money': 'الطلبات فقط · يرى الطلبات التي سجّلها فقط وقيمتها',
    '→': '←', '←': '→', ',': '،', 'or': 'أو',

    // sign in
    'Can’t reach the server': 'تعذّر الوصول للخادم', 'Orders, leads and production,': 'الطلبات والعملاء والإنتاج،', 'in one place.': 'في مكان واحد.',
    'The Where To Spot team workspace.': 'مساحة عمل فريق Where To Spot.', 'Welcome back': 'أهلًا بعودتك',
    'Sign in to the Where To Spot team workspace.': 'سجّل الدخول لمساحة عمل فريق Where To Spot.', 'Email': 'البريد الإلكتروني', 'Sign in': 'تسجيل الدخول',
    'Create the owner account': 'إنشاء حساب المالك', 'Setup key': 'مفتاح الإعداد', 'Your name': 'اسمك', 'At least 8 characters': '8 أحرف على الأقل',
    'Create account': 'إنشاء الحساب', 'Change password': 'تغيير كلمة المرور', 'Current password': 'كلمة المرور الحالية', 'New password': 'كلمة المرور الجديدة',
    'Cancel': 'إلغاء', 'Save password': 'حفظ كلمة المرور', 'Password changed': 'تم تغيير كلمة المرور',
    'First-time setup. Enter the setup key from': 'إعداد لأول مرة. أدخل مفتاح الإعداد من',
    'on the server (open it in cPanel → File Manager). The key stops working once this account exists.': 'على الخادم (افتحه من cPanel ← File Manager). يتوقف المفتاح عن العمل بعد إنشاء هذا الحساب.',

    // dashboard
    '+ New order': '+ طلب جديد', 'Revenue': 'الإيرادات', 'excl. cancelled & returned': 'بدون الملغي والمرتجع', 'Waiting to confirm': 'في انتظار التأكيد',
    'Call them now →': 'اتصل بهم الآن ←', 'Shipped': 'تم الشحن', 'on the way now': 'في الطريق الآن', 'Delivered': 'تم التسليم', 'all time': 'منذ البداية',
    'Cancelled / returned': 'ملغي / مرتجع', 'To collect': 'المطلوب تحصيله', 'everything is paid': 'كل شيء مدفوع', 'Open quotes': 'عروض أسعار مفتوحة', 'Quotes issued': 'عروض الأسعار الصادرة', 'all quotes': 'كل العروض', 'Open': 'مفتوحة',
    'waiting for an answer': 'في انتظار الرد', 'Closed (accepted)': 'مغلقة (مقبولة)', 'declined or expired': 'مرفوضة أو منتهية',
    'View →': 'عرض ←', 'Make a quote →': 'اعمل عرض سعر ←', 'View pending →': 'عرض المعلّقة ←', 'orders': 'طلبات', 'New leads': 'عملاء محتملون جدد',
    'Open leads →': 'فتح العملاء المحتملين ←', 'Live products': 'منتجات معروضة', 'Manage →': 'إدارة ←', 'Daily revenue (EGP)': 'الإيرادات اليومية (ج.م)',
    'Orders per day': 'الطلبات في اليوم', 'Recent orders': 'أحدث الطلبات', 'All orders': 'كل الطلبات', 'No orders yet.': 'لا توجد طلبات بعد.', 'Manage': 'إدارة',
    'The first backup will be saved in a moment.': 'سيتم حفظ أول نسخة احتياطية بعد قليل.', 'Estimated profit': 'الربح التقديري',
    'Add a cost price to your products (Products → edit → Cost) and profit for this period appears here.': 'أضف سعر التكلفة لمنتجاتك (المنتجات ← تعديل ← التكلفة) وسيظهر ربح هذه الفترة هنا.',
    'Where leads come from': 'مصادر العملاء المحتملين', 'Orders by status': 'الطلبات حسب الحالة', 'Top products': 'المنتجات الأكثر مبيعًا',
    'No sales in this period.': 'لا توجد مبيعات في هذه الفترة.', 'Low stock': 'مخزون منخفض', '⚠ 5 or fewer': '⚠ 5 أو أقل', 'All products are well stocked.': 'كل المنتجات متوفرة بكمية كافية.',
    'Orders by source': 'الطلبات حسب المصدر', 'Follow up today': 'متابعة اليوم', 'View all': 'عرض الكل',
    'Nothing due. Set a follow-up date on a lead and it shows here on that day.': 'لا يوجد شيء مستحق. حدّد تاريخ متابعة للعميل المحتمل وسيظهر هنا في ذلك اليوم.',
    '✓ Target reached': '✓ تم تحقيق الهدف', 'No target set for this month': 'لا يوجد هدف لهذا الشهر', '🎯 Set targets': '🎯 تحديد الأهداف',
    'Team member': 'عضو الفريق', 'Sales (EGP)': 'المبيعات (ج.م)', 'Last order': 'آخر طلب',
    'No team orders yet this month. Add sales people in Team, set their targets, and orders they enter will show here.': 'لا توجد طلبات للفريق هذا الشهر بعد. أضف موظفي المبيعات في الفريق وحدد أهدافهم، وستظهر طلباتهم هنا.',
    'Orders count toward whoever they’re credited to: the person who entered them, or the referral code used on the website.': 'يُحسب الطلب لمن نُسب إليه: الشخص الذي سجّله، أو صاحب كود الإحالة المستخدم في الموقع.',
    'Monthly targets': 'الأهداف الشهرية', 'Month': 'الشهر', 'Orders target': 'هدف الطلبات', 'Sales target (EGP)': 'هدف المبيعات (ج.م)', 'So far': 'حتى الآن',
    'Leave a target empty or 0 for people who don’t sell.': 'اترك الهدف فارغًا أو 0 لمن لا يبيع.', 'Save targets': 'حفظ الأهداف', 'Targets saved': 'تم حفظ الأهداف',
    'Daily revenue bar chart': 'رسم الإيرادات اليومية',

    // order statuses, sources, payment
    'Awaiting payment': 'في انتظار الدفع', 'Pending': 'في انتظار التأكيد', 'Confirmed': 'مؤكد', 'Designing': 'قيد التصميم', 'Awaiting approval': 'في انتظار الموافقة',
    'In production': 'قيد التنفيذ', 'Ready': 'جاهز', 'Cancelled': 'ملغي', 'Returned': 'مرتجع',
    'Website': 'الموقع', 'Phone': 'الهاتف', 'WhatsApp': 'واتساب', 'Instagram': 'إنستجرام', 'Facebook': 'فيسبوك', 'TikTok': 'تيك توك', 'Walk-in': 'زيارة للمقر', 'Digital': 'منتج رقمي', 'Referral': 'إحالة', 'Other': 'أخرى',
    'Website chat': 'شات الموقع', 'Quote form': 'نموذج عرض السعر', 'Orders (customers)': 'الطلبات (عملاء)', 'Added by team': 'أضافه الفريق',
    'Unfinished online payment': 'دفع إلكتروني لم يكتمل', 'Home — bulk inquiry': 'الرئيسية — استفسار كميات', 'Shop — bulk inquiry': 'المتجر — استفسار كميات', 'chat': 'الشات',
    'Cash on delivery': 'الدفع عند الاستلام', 'Paid — bank transfer': 'مدفوع — تحويل بنكي', 'Paid — InstaPay / wallet': 'مدفوع — إنستاباي / محفظة',
    'Paid — cash in hand': 'مدفوع — نقدًا باليد', 'Online — card (Paymob)': 'أونلاين — بطاقة (Paymob)', 'Online — mobile wallet (Paymob)': 'أونلاين — محفظة موبايل (Paymob)',
    'Cash': 'نقدًا', 'Bank transfer': 'تحويل بنكي', 'InstaPay / wallet': 'إنستاباي / محفظة', 'Collected on delivery': 'تم التحصيل عند التسليم', 'Paid online (Paymob)': 'مدفوع أونلاين (Paymob)',
    '✓ Paid': '✓ مدفوع',

    // orders list
    'List': 'قائمة', 'Production board': 'لوحة الإنتاج', '↻ Sync Bosta': '↻ تحديث بوسطة', 'Syncing…': 'جارٍ التحديث…', 'Export CSV': 'تصدير CSV', 'All': 'الكل',
    'Ask Bosta for the latest state of every open shipment': 'اسأل بوسطة عن آخر حالة لكل شحنة مفتوحة',
    'Search name, phone, email or WTS-…': 'ابحث بالاسم أو الهاتف أو الإيميل أو WTS-…', '🚚 Create Bosta shipments': '🚚 إنشاء شحنات بوسطة', '🖨 Print waybills': '🖨 طباعة البوالص',
    'Delete': 'حذف', 'Show all orders': 'كل الطلبات', '✓ All on': '✓ كله شغال', '✕ Off': '✕ متوقف', 'Names come from the conversation while Meta reviews “Business Asset User Profile Access”. Photos arrive once it’s approved; until then each customer gets a sticker.': 'الأسماء بتيجي من المحادثة لحد ما ميتا تراجع «Business Asset User Profile Access». الصور هتظهر بعد الموافقة؛ لحد كده كل عميل له ملصق.', 'Delete chat and data': 'حذف المحادثة والبيانات', 'When the customer asks to delete their data': 'لما العميل يطلب حذف بياناته', 'Chat and data deleted': 'تم حذف المحادثة والبيانات', 'Suggested replies to the customer’s last message': 'ردود مقترحة على آخر رسالة من العميل', 'All settings': 'كل الإعدادات', 'Order updates': 'تحديثات الطلبات', 'Online payments': 'الدفع أونلاين', 'Last message from Messenger': 'آخر رسالة من ماسنجر', 'Last message from Instagram': 'آخر رسالة من إنستجرام', 'Meta hasn’t sent any Instagram message yet. Until App Review, only Instagram accounts with a role on the app (App roles → Instagram testers, invite accepted) reach us.': 'ميتا لم ترسل أي رسالة إنستجرام بعد. قبل مراجعة التطبيق تصلنا فقط رسائل حسابات إنستجرام التي لها دور في التطبيق (App roles ← Instagram testers مع قبول الدعوة).', 'Meta gave the name but no photo, so a sticker is shown instead.': 'ميتا أعطت الاسم بدون صورة، فيظهر ملصق بدلها.', 'Meta → your app → Messenger use case → Permissions and features: add “Business Asset User Profile Access”. For customers outside the app’s roles it needs Advanced access (App Review). Press Test again to retry.': 'ميتا ← تطبيقك ← Messenger ← Permissions and features: أضف «Business Asset User Profile Access». لعملاء خارج أدوار التطبيق يحتاج Advanced access (مراجعة التطبيق). اضغط «اختبار» مرة أخرى لإعادة المحاولة.', 'Refused': 'مرفوض', '✓ Delivered & paid': '✓ تم التسليم والدفع', 'Mark Delivered; the balance is recorded as collected': 'تحويلها إلى تم التسليم وتسجيل المتبقي كمُحصَّل', 'Orders not delivered yet with money still unpaid. Already delivered and paid? Select them and press “Delivered & paid”. Orders still with Bosta update by themselves.': 'طلبات لم تُسلَّم بعد وعليها مبالغ لم تُدفع. لو اتسلمت واتدفعت فعلًا، حددها واضغط «تم التسليم والدفع». طلبات بوسطة تتحدث لوحدها.', 'These orders are still with Bosta: they update by themselves once Bosta delivers them.': 'الطلبات دي لسه مع بوسطة: هتتحدث لوحدها لما بوسطة تسلمها.', 'Delete test or mistaken orders for good': 'حذف الطلبات التجريبية أو الخاطئة نهائيًا', 'Select all': 'تحديد الكل',
    'Order': 'الطلب', 'Customer': 'العميل', 'Items': 'المنتجات', 'Status': 'الحالة', 'Bosta': 'بوسطة', 'Date': 'التاريخ', 'Total': 'الإجمالي',
    'No orders match.': 'لا توجد طلبات مطابقة.', 'No orders': 'لا توجد طلبات', 'Move back': 'رجوع خطوة', 'Created': 'تم الإنشاء',
    'Delivered, cancelled and returned orders are in the List view. Bosta moves shipped orders forward automatically.': 'الطلبات المسلّمة والملغاة والمرتجعة موجودة في عرض القائمة. بوسطة تنقل الطلبات المشحونة تلقائيًا.',

    // Bosta
    'Package size': 'حجم الطرد', 'Pick up from': 'الاستلام من', 'SMALL': 'صغير', 'MEDIUM': 'متوسط', 'LARGE': 'كبير', 'no area': 'بدون منطقة',
    'Create shipments': 'إنشاء الشحنات', 'Creating…': 'جارٍ الإنشاء…', 'Done': 'تم',
    '🚚 Bosta shipping isn’t connected yet — add your Bosta API key in': '🚚 شحن بوسطة غير مربوط بعد — أضف مفتاح Bosta API في',
    '🚚 Bosta shipment': '🚚 شحنة بوسطة', 'Tracking number': 'رقم التتبع', '🖨 Print waybill': '🖨 طباعة البوليصة', '↻ Refresh status': '↻ تحديث الحالة',
    'Track on Bosta ↗': 'تتبّع على بوسطة ↗', 'Cancel shipment': 'إلغاء الشحنة', '🚚 Nothing to ship — this order only has marketing plans.': '🚚 لا يوجد ما يُشحن — هذا الطلب فيه خطط تسويق فقط.',
    '🚚 Cancelled orders can’t be shipped.': '🚚 لا يمكن شحن الطلبات الملغاة.', '🚚 Ship with Bosta': '🚚 الشحن مع بوسطة', 'Deliver to': 'التوصيل إلى',
    'Area not chosen yet': 'لم يتم اختيار المنطقة بعد', 'Courier collects': 'المندوب يحصّل', 'Nothing (paid)': 'لا شيء (مدفوع)', 'Create Bosta shipment': 'إنشاء شحنة بوسطة',
    'Change area, address or package': 'تغيير المنطقة أو العنوان أو الطرد', 'Choose the delivery area first': 'اختر منطقة التوصيل أولًا', 'Find area': 'ابحث عن المنطقة',
    'Type in English or Arabic, e.g. Nasr City / مدينة نصر': 'اكتب بالعربي أو الإنجليزي، مثل: مدينة نصر / Nasr City', '🔍 Search Bosta areas': '🔍 ابحث في مناطق بوسطة',
    'Governorate': 'المحافظة', 'Area': 'المنطقة', 'Choose governorate first': 'اختر المحافظة أولًا', 'Neighbourhood': 'الحي', 'Street address': 'عنوان الشارع',
    'More than 5 characters': 'أكثر من 5 أحرف', 'Building': 'العمارة', 'Floor': 'الدور', 'Apartment': 'الشقة', 'Nearby landmark': 'علامة مميزة قريبة',
    'Cash to collect (EGP)': 'المبلغ المطلوب تحصيله (ج.م)', 'Notes for the courier': 'ملاحظات للمندوب', 'e.g. Call before arriving': 'مثال: اتصل قبل الوصول',
    'Choose area': 'اختر المنطقة', 'Choose governorate': 'اختر المحافظة', 'Couldn’t load Bosta areas': 'تعذّر تحميل مناطق بوسطة', 'No match': 'لا توجد نتائج',
    '✨ From the address:': '✨ من العنوان:', 'Add the street address (at least 6 characters)': 'أضف عنوان الشارع (6 أحرف على الأقل)', 'Shipment cancelled': 'تم إلغاء الشحنة',
    'Pickup requested': 'طلب استلام', 'Waiting for route': 'في انتظار خط السير', 'Route assigned': 'تم تحديد خط السير', 'Picked up from business': 'تم الاستلام من المتجر',
    'Picking up from consignee': 'جارٍ الاستلام من العميل', 'Picked up from consignee': 'تم الاستلام من العميل', 'Received at warehouse': 'وصلت المخزن', 'Fulfilled': 'تم التجهيز',
    'In transit between hubs': 'في الطريق بين الفروع', 'Picking up': 'جارٍ الاستلام', 'Out for delivery': 'خرجت للتوصيل', 'Returned to business': 'رجعت للمتجر',
    'Exception': 'مشكلة في التوصيل', 'Terminated': 'تم الإنهاء', 'Canceled': 'ملغاة', 'Returned to stock': 'رجعت للمخزون', 'Lost': 'مفقودة', 'Damaged': 'تالفة',
    'Investigation': 'قيد التحقيق', 'Awaiting your action': 'في انتظار إجراء منك', 'Archived': 'مؤرشف', 'On hold': 'معلّقة', 'Deleted on Bosta': 'تم حذفها على بوسطة',

    // payments card
    'Payments': 'المدفوعات', '✓ Paid in full': '✓ مدفوع بالكامل', 'No payments recorded yet.': 'لم يتم تسجيل مدفوعات بعد.', 'Amount': 'المبلغ',
    'Amount received': 'المبلغ المستلم', 'Note (optional)': 'ملاحظة (اختياري)', 'Record payment': 'تسجيل دفعة', 'Delete payment': 'حذف الدفعة',
    'Deposit, transfer or cash received. Use a minus amount for a refund. When the order is marked Delivered, any balance is recorded as collected.': 'عربون أو تحويل أو نقدية مستلمة. اكتب المبلغ بالسالب للاسترداد. عند تحويل الطلب إلى "تم التسليم" يُسجَّل الباقي كمحصَّل.',
    'Delete this payment?': 'حذف هذه الدفعة؟', 'Payment recorded': 'تم تسجيل الدفعة',

    // order drawer
    'Subtotal': 'المجموع الفرعي', 'Free delivery': 'توصيل مجاني', 'Delivery': 'التوصيل', 'Free': 'مجاني', 'Loading payments…': 'جارٍ تحميل المدفوعات…',
    'Print details from the customer': 'بيانات الطباعة من العميل', 'logo, design proof…': 'اللوجو، بروفة التصميم…', 'Logo': 'اللوجو', 'Design proof': 'بروفة التصميم',
    'Final design': 'التصميم النهائي', '⬆ Upload file': '⬆ رفع ملف', 'JPG, PNG, WebP or PDF up to 5 MB': 'JPG أو PNG أو WebP أو PDF حتى 5 ميجا',
    'Cancelling or returning puts the items back in stock.': 'الإلغاء أو الإرجاع يعيد المنتجات للمخزون.',
    'Cancelling or returning puts the items back in stock. Bosta updates move this to Shipped, Delivered or Returned automatically.': 'الإلغاء أو الإرجاع يعيد المنتجات للمخزون. تحديثات بوسطة تنقل الطلب إلى تم الشحن أو تم التسليم أو مرتجع تلقائيًا.',
    'Internal notes': 'ملاحظات داخلية', 'e.g. Confirmed by phone': 'مثال: تم التأكيد بالتليفون', 'Invoice': 'الفاتورة', 'Save': 'حفظ', 'Order updated': 'تم تحديث الطلب',
    'No files yet.': 'لا توجد ملفات بعد.', 'Remove file': 'حذف الملف', 'File uploaded': 'تم رفع الملف', 'Files': 'الملفات',

    // new order
    'Order from quote': 'طلب من عرض السعر', '. Check the delivery area, then create it — the quote will be marked Accepted.': '. راجع منطقة التوصيل ثم أنشئ الطلب — سيتم اعتبار عرض السعر مقبولًا.',
    'Order for lead': 'طلب للعميل المحتمل', 'Quote for lead': 'عرض سعر للعميل المحتمل', '. The lead will move to Quoted.': '. سينتقل العميل المحتمل إلى "تم إرسال عرض".',
    '. The lead will be marked Won.': '. سيتم اعتبار العميل المحتمل "تم البيع".',
    'Type a phone or name — returning customers fill in automatically': 'اكتب رقم الهاتف أو الاسم — بيانات العملاء السابقين تُكمَّل تلقائيًا',
    'Phone / WhatsApp': 'الهاتف / واتساب', 'Name': 'الاسم', 'Search products…': 'ابحث عن منتج…', 'Browse all ▾': 'عرض الكل ▾', 'Close ▴': 'إغلاق ▴', 'Quantity': 'الكمية',
    'Add': 'إضافة', '＋ Custom item (anything not in the catalog)': '＋ منتج خاص (أي شيء غير موجود في الكتالوج)', 'Description, e.g. 30 mixed stands with logo': 'الوصف، مثال: 30 ستاند متنوع باللوجو',
    'Custom quantity': 'كمية المنتج الخاص', '× EGP': '× ج.م', 'each': 'للقطعة', 'Price each': 'سعر القطعة', 'needs delivery': 'يحتاج توصيل',
    'Tip: for "30 for EGP 7,000" enter 30 × 233.33 — totals round to whole pounds.': 'نصيحة: لـ "30 قطعة بـ 7,000 ج.م" اكتب 30 × 233.33 — الإجمالي يُقرَّب لأقرب جنيه.',
    'optional on a quote': 'اختياري في عرض السعر', 'Street, building, floor, apartment': 'الشارع، العمارة، الدور، الشقة', 'Search in English or Arabic, e.g. Nasr City / مدينة نصر': 'ابحث بالعربي أو الإنجليزي، مثل: مدينة نصر / Nasr City',
    'Payment': 'الدفع', 'More options': 'خيارات أكثر', 'email, source, status, deposit, discount, delivery fee, notes': 'الإيميل، المصدر، الحالة، العربون، الخصم، رسوم التوصيل، ملاحظات',
    'Optional — for the invoice': 'اختياري — للفاتورة', 'Source': 'المصدر', 'Paid now (EGP)': 'المدفوع الآن (ج.م)', 'Deposit, or leave empty': 'العربون، أو اتركه فارغًا',
    'Deposit paid by': 'طريقة دفع العربون', 'Discount (EGP)': 'الخصم (ج.م)', 'Delivery fee (EGP)': 'رسوم التوصيل (ج.م)', 'auto': 'تلقائي', 'Credit this sale to': 'تُحسب هذه البيعة لـ',
    'Notes': 'ملاحظات', 'e.g. Customer wants delivery after 5pm': 'مثال: العميل يريد التوصيل بعد 5 مساءً', 'Quote details': 'تفاصيل عرض السعر', 'Customer email': 'إيميل العميل',
    'Optional': 'اختياري', 'Valid until': 'صالح حتى', 'Terms': 'الشروط', 'Printed on the quote': 'تُطبع على عرض السعر', 'Not printed': 'لا تُطبع',
    'Save quote': 'حفظ عرض السعر', 'Create quote': 'إنشاء عرض سعر', 'Create order': 'إنشاء الطلب', 'New quote': 'عرض سعر جديد', 'New order': 'طلب جديد',
    'Auto: free': 'تلقائي: مجاني', 'Discount': 'الخصم', 'Customer pays on delivery': 'العميل يدفع عند الاستلام', 'Already paid — courier collects nothing': 'مدفوع بالفعل — المندوب لا يحصّل شيئًا',
    'custom': 'خاص', 'Remove': 'حذف', 'No products yet.': 'لم تتم إضافة منتجات بعد.', 'No product matches.': 'لا يوجد منتج مطابق.', 'Size': 'المقاس',
    'Choose a product first': 'اختر منتجًا أولًا', 'Enter a description and a price for the custom item': 'اكتب وصفًا وسعرًا للمنتج الخاص', 'Change': 'تغيير',
    '🔍 Type the area': '🔍 اكتب المنطقة', 'No match — try another spelling': 'لا توجد نتائج — جرّب كتابة أخرى', 'Existing customers — tap to fill in': 'عملاء سابقون — اضغط لإكمال البيانات',
    'account': 'حساب', 'lead': 'عميل محتمل', 'website account': 'حساب على الموقع', 'from leads': 'من العملاء المحتملين', 'from a quote': 'من عرض سعر', 'quote': 'عرض سعر', 'address filled in': 'تم إكمال العنوان',
    'Add at least one product': 'أضف منتجًا واحدًا على الأقل', 'Choose the delivery area': 'اختر منطقة التوصيل', 'Saving…': 'جارٍ الحفظ…',
    'customer added to Leads': 'تمت إضافة العميل للعملاء المحتملين', 'existing lead updated': 'تم تحديث العميل المحتمل', 'Saved area': 'منطقة محفوظة', '/ month': '/ شهريًا',

    // products
    'Categories': 'الفئات', '+ Add product': '+ إضافة منتج', 'All categories': 'كل الفئات', 'Search name, SKU, brand': 'ابحث بالاسم أو SKU أو الماركة', 'Product': 'المنتج',
    'Category': 'الفئة', 'Price': 'السعر', 'Stock': 'المخزون', 'Active': 'نشط', 'Draft': 'مسودة', 'No products here yet.': 'لا توجد منتجات هنا بعد.', 'Add one': 'أضف منتجًا',
    'Product name': 'اسم المنتج', 'Name in Arabic': 'الاسم بالعربي', 'Shown on the Arabic shop': 'يظهر في المتجر العربي', 'Only Active products show in the shop.': 'المنتجات النشطة فقط تظهر في المتجر.',
    'Price (EGP)': 'السعر (ج.م)', 'Price for one piece': 'سعر القطعة الواحدة', 'Discount %': 'الخصم %', 'Ignored for plans': 'لا يُستخدم للخطط', 'Needs personalisation': 'يحتاج تخصيص',
    'Checkout asks for business name, review link, logo and design notes': 'صفحة الدفع تطلب اسم النشاط ورابط التقييم واللوجو وملاحظات التصميم', 'Cost (EGP)': 'التكلفة (ج.م)',
    'Private — not shown in shop': 'خاص — لا يظهر في المتجر', 'Brand / vendor': 'الماركة / المورد', 'Short line': 'سطر قصير', 'e.g. 150ml, hydrating cleanser': 'مثال: 150 مل، غسول مرطب',
    'Badge': 'شارة', 'e.g. 3+1 Free, New': 'مثال: 3+1 مجانًا، جديد', 'Short line in Arabic': 'السطر القصير بالعربي', 'Description': 'الوصف', 'Description in Arabic': 'الوصف بالعربي',
    'Qty': 'الكمية', 'Price each (EGP)': 'سعر القطعة (ج.م)', 'Price each': 'سعر القطعة', 'Item title': 'عنوان المنتج',
    'Description (optional) — shows under the item on the PDF': 'الوصف (اختياري) — يظهر تحت المنتج في ملف الـ PDF',
    'Item title, e.g. Vinyl wall branding with installation': 'عنوان المنتج، مثلًا: فينيل حائط مطبوع مع التركيب',
    'Description (optional) — size, material, what’s included… Shows under the title on the quote': 'الوصف (اختياري) — المقاس، الخامة، ما يشمله… يظهر تحت العنوان في عرض السعر',
    'Add item': 'إضافة المنتج', 'Item added': 'تمت إضافة المنتج', 'Enter a price above 0': 'اكتب سعرًا أكبر من صفر',
    'Enter a title and a price for the custom item': 'اكتب عنوانًا وسعرًا للمنتج المخصص', 'Give every custom item a title': 'اكتب عنوانًا لكل منتج مخصص',
    'Unread': 'غير مقروءة', 'No unread messages.': 'لا توجد رسائل غير مقروءة.', 'Mine': 'محادثاتي', 'Unassigned': 'غير مُسندة', 'Waiting': 'في الانتظار', 'Closed': 'مغلقة', 'Search name or number': 'ابحث بالاسم أو الرقم', 'Taking chats': 'أستقبل محادثات', 'Mark all read': 'تحديد الكل كمقروء', '↺ Start from zero': '↺ ابدأ من الصفر', 'Change date': 'غيّر التاريخ', 'Count everything again': 'احسب كل حاجة تاني', '· older orders, leads and quotes are kept in their pages and reports, just not counted here': '· الطلبات والعملاء والعروض القديمة محفوظة في صفحاتها والتقارير، بس مش محسوبة هنا', 'Clear the unread count on your chats and unassigned chats': 'امسح عدد غير المقروء من محادثاتك والمحادثات غير المسندة', 'Get a notification for new messages and orders': 'استقبل إشعار بالرسائل والطلبات الجديدة', 'New orders since you last opened Orders': 'طلبات جديدة من آخر مرة فتحت فيها الطلبات', 'Open Orders in the dashboard': 'افتح الطلبات في لوحة التحكم', 'Not connected': 'غير متصل', 'Choose a chat': 'اختر محادثة', 'No chats for you right now.': 'لا توجد محادثات لك الآن.', 'No chats here.': 'لا توجد محادثات هنا.', 'You:': 'أنت:', 'Take this chat': 'استلم المحادثة', 'Close chat': 'إغلاق المحادثة', 'Reopen': 'إعادة فتح', 'Came from ad': 'جاء من إعلان', 'Add a note (e.g. call back Thursday)': 'أضف ملاحظة (مثلًا: نكلمه الخميس)', 'More than 24 hours since the customer’s last message, so WhatsApp only allows an approved template here (coming soon). The chat opens again as soon as the customer writes.': 'مر أكثر من 24 ساعة على آخر رسالة من العميل، لذلك يسمح واتساب هنا فقط برسالة قالب معتمد (قريبًا). تُفتح المحادثة مرة أخرى فور أن يكتب العميل.', 'Write a message': 'اكتب رسالة', 'Chats': 'المحادثات', 'Search name, number or @username': 'ابحث بالاسم أو الرقم أو اسم المستخدم', 'Messenger': 'ماسنجر', 'New message': 'رسالة جديدة', 'Open Chats in the dashboard': 'افتح المحادثات في لوحة التحكم', 'More than 24 hours since the customer’s last message, so Instagram and Messenger don’t allow a reply. The chat opens again as soon as the customer writes.': 'مرّ أكتر من 24 ساعة على آخر رسالة من العميل، فإنستجرام وماسنجر مش بيسمحوا بالرد. المحادثة هتتفتح تاني أول ما العميل يكتب.', 'Instagram app': 'تطبيق إنستجرام', 'Meta Business Suite': 'Meta Business Suite', 'Instagram &amp; Messenger': 'إنستجرام وماسنجر', 'Instagram & Messenger': 'إنستجرام وماسنجر', 'Instagram Direct messages and Facebook Messenger chats come into the same Chats page as WhatsApp, each marked with its app’s logo. They’re handed out, timed and alerted on Telegram just like WhatsApp chats.': 'رسايل إنستجرام دايركت وماسنجر فيسبوك بتوصل في نفس صفحة المحادثات مع واتساب، وكل محادثة عليها لوجو التطبيق بتاعها. بتتوزّع على الفريق وبتتحسب أوقات الرد وتنبيهات تيليجرام زي محادثات واتساب بالظبط.', 'Facebook Page ID': 'رقم صفحة فيسبوك (Page ID)', 'Page access key (token)': 'مفتاح الوصول للصفحة (Token)', 'App secret (WhatsApp’s, unless the Page uses another Meta app)': 'App secret (نفس بتاع واتساب، إلا لو الصفحة على تطبيق Meta تاني)', 'Page': 'الصفحة', 'Instagram account linked to the Page': 'حساب إنستجرام المربوط بالصفحة', 'None': 'لا يوجد', 'Last message from Instagram or Messenger': 'آخر رسالة من إنستجرام أو ماسنجر', 'Chats so far': 'المحادثات لحد دلوقتي', 'Meta accepts the Page ID and access key': 'Meta قابلة رقم الصفحة ومفتاح الوصول', 'Your Instagram account is linked to the Page': 'حساب إنستجرام مربوط بالصفحة', 'Messages are sent to this dashboard': 'الرسايل بتوصل للوحة التحكم دي', 'A real message arrived': 'وصلت رسالة حقيقية', 'Test Instagram &amp; Messenger': 'اختبار إنستجرام وماسنجر', 'Test Instagram & Messenger': 'اختبار إنستجرام وماسنجر', 'Webhook address (Meta → your app → Webhooks → Page and Instagram)': 'عنوان الـ Webhook (Meta ← التطبيق ← Webhooks ← Page و Instagram)', 'Connect': 'ربط', 'All pages': 'كل الصفحات', 'Came in through this Page': 'وصلت عن طريق الصفحة دي', 'Other Pages in this inbox': 'صفحات تانية في نفس المحادثات', 'Last message': 'آخر رسالة', 'Press Test': 'اضغط اختبار', '⭐ Review': '⭐ التقييم', 'not asked yet': 'لم يُطلب بعد', 'Ask on WhatsApp': 'اطلب على واتساب', 'Copy link': 'نسخ الرابط', 'Abandoned checkouts': 'سلات متروكة', 'Left without ordering': 'خرجوا بدون طلب', 'Recovered after a follow-up': 'رجعوا وطلبوا بعد المتابعة', 'Follow them up in Leads': 'تابعهم في العملاء المحتملين', 'Abandoned checkout': 'سلة متروكة', 'Problems': 'المشاكل', '✓ Nothing wrong': '✓ لا توجد مشاكل', 'Clear the list (fixed)': 'امسح القائمة (تم الإصلاح)', 'Clear the problems list?': 'مسح قائمة المشاكل؟', 'Cleared': 'تم المسح', 'Copy off the server': 'نسخة خارج السيرفر', '✓ Weekly on Telegram': '✓ أسبوعيًا على تيليجرام', 'Not sent yet': 'لم تُرسل بعد', '✕ Not set up': '✕ غير مفعّلة', 'Goes to': 'تُرسل إلى', 'Last sent': 'آخر إرسال', 'To switch it on': 'لتفعيلها', 'Send to Telegram now': 'أرسل لتيليجرام الآن', 'Sending…': 'جارٍ الإرسال…', 'Ad tracking': 'تتبع الإعلانات', 'Checking ad tracking…': 'جارٍ فحص تتبع الإعلانات…', '(in the browser: views, add to cart, checkout, purchases, leads)': '(في المتصفح: المشاهدات، الإضافة للسلة، الدفع، المشتريات، العملاء المحتملون)', 'Meta Conversions API': 'Meta Conversions API', '(purchases sent from our server)': '(المشتريات تُرسل من السيرفر)', 'Test code on': 'كود الاختبار مفعّل', 'Purchases sent to Meta from the server': 'مشتريات أُرسلت لميتا من السيرفر', 'Send a test event to Meta': 'أرسل حدث اختبار لميتا', 'Not set': 'غير مضبوط', 'Record a voice note': 'سجّل رسالة صوتية', 'Recording…': 'جارٍ التسجيل…', 'Sending voice note…': 'جارٍ إرسال الرسالة الصوتية…', 'Message copied': 'تم نسخ الرسالة', 'Reply': 'رد', 'Reply or react': 'رد أو تفاعل', 'Cancel reply': 'إلغاء الرد', 'Play': 'تشغيل', 'Pause': 'إيقاف', 'Speed': 'السرعة', 'Voice message': 'رسالة صوتية', 'This browser can’t play it — tap to download': 'المتصفح ده مش بيشغلها — اضغط للتحميل', 'This voice note can’t be played here. Try another browser, or download it.': 'الرسالة الصوتية دي مش بتشتغل هنا. جرّب متصفح تاني أو حمّلها.', 'Reactions work in WhatsApp chats only.': 'التفاعلات في محادثات واتساب فقط.', 'This message can’t be answered or reacted to yet. Try again in a moment.': 'لا يمكن الرد أو التفاعل على هذه الرسالة بعد. حاول بعد لحظات.', 'Choose one emoji.': 'اختر إيموجي واحد.', '📷 Photo': '📷 صورة', '🎥 Video': '🎥 فيديو', '🎤 Voice message': '🎤 رسالة صوتية', 'This browser can’t record voice notes.': 'هذا المتصفح لا يدعم تسجيل الرسائل الصوتية.', 'Allow the microphone to record a voice note.': 'اسمح باستخدام الميكروفون لتسجيل رسالة صوتية.', 'Could not prepare the voice note. Try again.': 'تعذّر تجهيز الرسالة الصوتية. حاول مرة أخرى.', 'Enter sends · Shift+Enter adds a new line': 'Enter للإرسال · Shift+Enter لسطر جديد', 'Edit quick replies': 'تعديل الردود السريعة', 'Quick replies': 'الردود السريعة', 'New quick reply': 'رد سريع جديد', 'Name, e.g. Prices': 'الاسم، مثلًا: الأسعار', 'The message': 'الرسالة', 'Delete this quick reply?': 'حذف هذا الرد السريع؟', 'The chat is yours': 'المحادثة أصبحت معك', 'Chat unassigned': 'تم إلغاء إسناد المحادثة', 'Chat closed — it reopens if the customer writes again': 'تم إغلاق المحادثة — تُفتح تلقائيًا إذا كتب العميل مرة أخرى', 'Chat reopened': 'تمت إعادة فتح المحادثة', 'You’ll get new chats': 'ستصلك محادثات جديدة', 'No new chats will be given to you': 'لن تُسند لك محادثات جديدة', 'No messages yet.': 'لا توجد رسائل بعد.', 'view': 'عرض', 'Ad': 'إعلان', 'New WhatsApp message': 'رسالة واتساب جديدة', 'Open the WhatsApp inbox': 'افتح صندوق واتساب', 'Photo': 'صورة', 'Sticker': 'ملصق', '✓ Connected': '✓ متصل', 'Not connected yet': 'غير متصل بعد', 'Access key (token)': 'مفتاح الوصول (token)', 'Phone number ID': 'معرّف رقم الهاتف (Phone number ID)', 'App secret (checks that messages really come from Meta)': 'App secret (للتأكد أن الرسائل قادمة فعلًا من Meta)', 'Verify token (for the webhook)': 'Verify token (للـ webhook)', 'Number': 'الرقم', 'Connection': 'الاتصال', 'Webhook address (paste in Meta → WhatsApp → Configuration)': 'عنوان الـ Webhook (الصقه في Meta ← WhatsApp ← Configuration)', 'Copy': 'نسخ', 'Copied': 'تم النسخ', 'Test connection': 'اختبار الاتصال', 'Add the “whatsapp” block to api/config.local.php on the server (see config.local.example.php). Secret values are never shown here.': 'أضف قسم “whatsapp” إلى ملف api/config.local.php على السيرفر (راجع config.local.example.php). القيم السرية لا تظهر هنا أبدًا.', 'Who takes WhatsApp chats': 'من يستقبل محادثات واتساب', 'New chats go to these people in turn. “Away” skips someone (they can also switch it themselves in the inbox).': 'المحادثات الجديدة تُوزَّع على هؤلاء بالدور. “غير متاح” يتخطى الشخص (ويمكنه تغييرها بنفسه من صندوق واتساب).', 'Takes chats': 'يستقبل محادثات', 'Away': 'غير متاح', 'Keep videos for (days)': 'الاحتفاظ بالفيديوهات (أيام)', '0 = keep forever. Photos, voice notes and documents are always kept.': '0 = الاحتفاظ دائمًا. الصور والرسائل الصوتية والملفات تُحفظ دائمًا.', 'Space used by chat files': 'المساحة المستخدمة لملفات المحادثات', 'Save WhatsApp settings': 'حفظ إعدادات واتساب', 'WhatsApp settings saved': 'تم حفظ إعدادات واتساب', 'Write a message first.': 'اكتب رسالة أولًا.', 'Only a manager can give a chat to someone else.': 'المدير فقط يمكنه إسناد المحادثة لشخص آخر.', 'More than 24 hours have passed since the customer’s last message. Only an approved template can be sent now.': 'مر أكثر من 24 ساعة على آخر رسالة من العميل. يمكن الآن إرسال رسالة قالب معتمد فقط.', 'Sent in the customer’s WhatsApp chat ✓': 'تم الإرسال في محادثة واتساب مع العميل ✓',
    'Telegram alerts': 'تنبيهات تيليجرام', 'Telegram': 'تيليجرام', 'Connect Telegram': 'ربط تيليجرام', 'Waiting for Start…': 'في انتظار الضغط على Start…', 'Telegram connected': 'تم ربط تيليجرام', 'Send a test': 'إرسال تجربة', 'Turn off': 'إيقاف', 'Test sent — check Telegram': 'تم إرسال التجربة — افتح تيليجرام', 'Telegram alerts are off': 'تم إيقاف تنبيهات تيليجرام', 'Connected': 'متصل',
    'Telegram alerts aren’t set up yet. The owner adds the bot token to api/config.local.php on the server (see config.local.example.php).': 'تنبيهات تيليجرام غير مفعّلة بعد. يضيف المالك رمز البوت (bot token) في ملف api/config.local.php على السيرفر (راجع config.local.example.php).',
    'You get every new WhatsApp message on Telegram straight away (not while the dashboard is open on your screen), and a reminder when a customer has had no reply for 15 minutes.': 'هيوصلك على تيليجرام كل رسالة واتساب جديدة فورًا (إلا وأنت فاتح لوحة التحكم على الشاشة)، وتذكير لو عميل فضل 15 دقيقة من غير رد.',
    '15-minute reminders · cPanel → Cron Jobs, every minute (* * * * *)': 'تذكير الـ 15 دقيقة · cPanel ← Cron Jobs، كل دقيقة (* * * * *)', 'Last run:': 'آخر تشغيل:', 'Send a product': 'إرسال منتج', 'Search products': 'ابحث في المنتجات', 'Sends the photo with name, price and the link to order.': 'يرسل الصورة مع الاسم والسعر ورابط الطلب.', 'No products found.': 'لا توجد منتجات.', 'Product sent': 'تم إرسال المنتج', 'Monthly reports': 'التقارير الشهرية', 'This month': 'هذا الشهر', 'Last month': 'الشهر الماضي', '7 days': '7 أيام', '30 days': '30 يومًا', '90 days': '90 يومًا', 'Each month in Cairo time, from your orders, payments, expenses and the team’s pay. The month that just ended is saved on the 1st.': 'كل شهر بتوقيت القاهرة، من الطلبات والمدفوعات والمصروفات ورواتب الفريق. الشهر اللي خلص بيتحفظ يوم 1.', 'Collected': 'المحصّل', 'Net profit': 'صافي الربح', 'Sales vs month before': 'المبيعات مقارنة بالشهر السابق', 'Export for the accountant (CSV)': 'تصدير للمحاسب (CSV)', 'Sales (orders placed)': 'المبيعات (الطلبات المسجلة)', 'Money collected': 'المبالغ المحصّلة', 'Gross profit': 'إجمالي الربح', 'How the profit adds up': 'إزاي اتحسب الربح', 'Sales by category': 'المبيعات حسب الفئة', 'Where orders came from': 'مصادر الطلبات', 'By salesperson': 'حسب البائع', 'Money collected by method': 'المحصّل حسب طريقة الدفع', 'Expenses by category': 'المصروفات حسب الفئة', 'Customers & leads': 'العملاء والعملاء المحتملون', 'Nothing this month.': 'لا شيء هذا الشهر.', 'Sales (orders placed, without cancelled and returned)': 'المبيعات (الطلبات المسجلة بدون الملغية والمرتجعة)', '− Cost of products sold (cost prices)': '− تكلفة المنتجات المباعة (سعر التكلفة)', '− Supplier bills for custom orders': '− فواتير الموردين للطلبات الخاصة', '= Gross profit': '= إجمالي الربح', '− Expenses (ads, shipping, packaging, transport…)': '− المصروفات (إعلانات، شحن، تغليف، مواصلات…)', '− Salaries': '− الرواتب', '− Commissions': '− العمولات', '= Net profit': '= صافي الربح', 'Customers who ordered': 'العملاء اللي طلبوا', '· new (first order ever)': '· جدد (أول طلب)', '· returning': '· عملاء متكررون', 'Cancelled or returned (placed this month)': 'ملغية أو مرتجعة (من طلبات الشهر)', 'New WhatsApp chats': 'محادثات واتساب جديدة', 'No salesperson (website)': 'بدون بائع (الموقع)', 'Changed since the month closed': 'اتغيّر من بعد قفل الشهر', 'Reviews': 'التقييمات', 'Product reviews': 'تقييمات المنتجات', 'Only customers whose order with the product was delivered can review it. Hidden reviews don’t show on the site.': 'التقييم متاح بس للعملاء اللي طلبهم بالمنتج اتسلّم. التقييمات المخفية ما بتظهرش على الموقع.', 'Show on site': 'إظهار على الموقع', 'Hide': 'إخفاء', 'Hidden': 'مخفي', 'No reviews yet.': 'لا توجد تقييمات بعد.', 'Delete this review?': 'حذف هذا التقييم؟', 'Send a template': 'إرسال رسالة قالب', 'Message templates': 'رسائل القوالب', 'Marketing': 'تسويقية', 'Utility': 'خدمية', 'Send': 'إرسال', 'Meta charges for each template message. The customer’s name and order are filled in.': 'Meta تحاسب على كل رسالة قالب. اسم العميل وطلبه يُملآن تلقائيًا.', 'More than 24 hours since the customer’s last message, so WhatsApp only allows an approved template. The chat opens again as soon as the customer writes.': 'مر أكثر من 24 ساعة على آخر رسالة من العميل، لذلك يسمح واتساب فقط برسالة قالب معتمد. تُفتح المحادثة مرة أخرى فور أن يكتب العميل.', 'Asking Meta…': 'جاري سؤال Meta…', 'Template': 'القالب', 'Status at Meta': 'الحالة عند Meta', '✓ Approved': '✓ معتمد', 'Waiting for Meta': 'في انتظار Meta', 'In appeal': 'قيد الاستئناف', '✕ Rejected': '✕ مرفوض', 'Paused': 'متوقف مؤقتًا', 'Disabled': 'معطّل', 'Not submitted': 'لم يُرسل', 'Submitting…': 'جاري الإرسال…', 'Sent to Meta for review': 'تم الإرسال إلى Meta للمراجعة', 'Nothing was sent': 'لم يُرسل شيء', 'Follow-up': 'متابعة', 'Payment reminder': 'تذكير بالدفع', 'Order shipped': 'تم شحن الطلب', 'Order delivered': 'تم توصيل الطلب', 'No unpaid online order for this customer.': 'لا يوجد طلب أونلاين غير مدفوع لهذا العميل.', 'No shipped order with a tracking number.': 'لا يوجد طلب مشحون برقم تتبع.', 'No delivered order.': 'لا يوجد طلب تم توصيله.', 'Not submitted to Meta yet (Settings → WhatsApp).': 'لم يُرسل إلى Meta بعد (الإعدادات ← واتساب).', 'Daily summary on Telegram at 9 pm to owners and managers (sales, payments, chats, reply times, who is waiting)': 'ملخص يومي على تيليجرام الساعة 9 مساءً للمالك والمديرين (المبيعات، المدفوعات، المحادثات، سرعة الرد، ومن ينتظر ردًا)', 'Send it to me now': 'أرسله لي الآن', 'Sent — check Telegram': 'تم الإرسال — افتح تيليجرام', 'Connect Telegram first (✈️ in the WhatsApp inbox).': 'اربط تيليجرام أولًا (✈️ في صندوق واتساب).', 'Has bought before': 'اشترى من قبل', 'Came from an ad': 'جاء من إعلان', 'New customer (first message in the last 24 hours)': 'عميل جديد (أول رسالة خلال آخر 24 ساعة)', 'paid': 'مدفوع', 'Write {name} where the customer’s first name should go, e.g. أهلًا يا {name} 👋': 'اكتب {name} مكان اسم العميل الأول، مثلًا: أهلًا يا {name} 👋', 'Sending product…': 'جاري إرسال المنتج…', 'Send payment link': 'إرسال رابط الدفع', 'Payment link sent': 'تم إرسال رابط الدفع', 'due': 'متبقي', 'That product isn’t in the shop (it may be a draft or archived).': 'هذا المنتج غير موجود في المتجر (قد يكون مسودة أو مؤرشف).', 'That order isn’t this customer’s.': 'هذا الطلب ليس لهذا العميل.', 'Online payment isn’t set up (Settings → Online payments).': 'الدفع أونلاين غير مفعّل (الإعدادات ← الدفع أونلاين).', 'This order is already paid.': 'هذا الطلب مدفوع بالفعل.', 'Closes in': 'تُغلق خلال', 'Reply window closed': 'انتهت مدة الرد المجاني', 'Free replies end then': 'ينتهي الرد المجاني وقتها', 'WhatsApp name:': 'اسم واتساب:', 'Handled by': 'المسؤول', 'Owners and managers also get the 15-minute reminders for everyone’s chats': 'المالك والمديرين يستلموا كمان تذكير الـ 15 دقيقة لمحادثات كل الفريق',
    'Not running yet. Until it is, reminders only go out while someone has the dashboard open or new WhatsApp messages arrive.': 'لم يعمل بعد. حتى يتم إعداده، التذكيرات تُرسل فقط وأحد الفريق فاتح لوحة التحكم أو عند وصول رسائل واتساب جديدة.',
    'Get a Telegram message on your phone when a WhatsApp customer is waiting for you, even when the dashboard is closed.': 'استقبل تنبيه على تيليجرام في موبايلك لما عميل واتساب يكون مستني ردك، حتى لو لوحة التحكم مقفولة.',
    'Telegram opens.': 'هيفتح تيليجرام.', 'Press': 'اضغط', 'in the bot.': 'في البوت.', 'Come back here: it says Connected.': 'ارجع هنا: هيظهر “متصل”.',
    'Telegram alerts: each person taps ✈️ Telegram in the WhatsApp inbox to connect their own phone.': 'تنبيهات تيليجرام: كل شخص يضغط ✈️ تيليجرام في صندوق واتساب لربط موبايله.',
    'Telegram alerts are off: add the “telegram” bot token to api/config.local.php (see config.local.example.php).': 'تنبيهات تيليجرام متوقفة: أضف رمز بوت “telegram” في ملف api/config.local.php (راجع config.local.example.php).',
    'Connect Telegram first.': 'اربط تيليجرام أولًا.', 'Telegram didn’t deliver the test. Connect Telegram again.': 'تيليجرام لم يوصّل التجربة. اربط تيليجرام مرة أخرى.', 'Telegram isn’t set up yet (no bot token in api/config.local.php).': 'تيليجرام غير مفعّل بعد (لا يوجد bot token في api/config.local.php).',
    'Google search': 'نتيجة جوجل', 'English': 'إنجليزي', 'Arabic': 'عربي', 'Search title': 'عنوان البحث', 'Search description': 'وصف البحث', 'automatic': 'تلقائي',
    'How this product shows on Google. Leave a box empty to use the automatic text (shown faded). Best: title up to 60 characters, description up to 160.': 'شكل المنتج في نتائج جوجل. اترك الخانة فارغة لاستخدام النص التلقائي (الظاهر باهتًا). الأفضل: العنوان حتى 60 حرفًا، والوصف حتى 160.',
    'The automatic text is written when you save.': 'يُكتب النص التلقائي عند الحفظ.',
    'Add the Arabic name and description above: without them the Arabic page shows English text, which Google ranks lower.': 'أضف الاسم والوصف بالعربي بالأعلى: بدونهما تظهر الصفحة العربية بنص إنجليزي، وجوجل يرتّبها أقل.',
    'Features / bullet points': 'المميزات / النقاط', 'One per line (shown on plan cards)': 'واحدة في كل سطر (تظهر في كروت الخطط)', 'Photos': 'الصور',
    'First photo is the cover. JPG, PNG or WebP up to 5 MB — big photos are resized automatically.': 'أول صورة هي الغلاف. JPG أو PNG أو WebP حتى 5 ميجا — الصور الكبيرة يتم تصغيرها تلقائيًا.',
    'Save the product first, then add photos.': 'احفظ المنتج أولًا، ثم أضف الصور.', 'Create product': 'إنشاء المنتج', 'Save changes': 'حفظ التغييرات', 'Add product': 'إضافة منتج',
    'Product created — now add photos': 'تم إنشاء المنتج — أضف الصور الآن', 'Saved': 'تم الحفظ', 'Product deleted': 'تم حذف المنتج',
    'Quantity prices': 'أسعار الكميات', 'price per piece from that quantity — e.g. 3 for EGP 1,000 → 333.33': 'سعر القطعة من هذه الكمية — مثال: 3 بـ 1,000 ج.م ← 333.33', 'From': 'من',
    'pcs → EGP': 'قطعة ← ج.م', 'Remove price': 'حذف السعر', '+ Price break': '+ سعر كمية', 'Sizes & prices': 'المقاسات والأسعار', 'Comes in sizes': 'له مقاسات',
    'Size, e.g. 15×10 cm': 'المقاس، مثال: 15×10 سم', 'Remove size': 'حذف المقاس', '+ Add size': '+ إضافة مقاس', 'Extras': 'الإضافات',
    'Choices like Standard / Custom design. The first option is the default.': 'اختيارات مثل تصميم عادي / تصميم خاص. الاختيار الأول هو الافتراضي.', 'Group name, e.g. Design': 'اسم المجموعة، مثال: التصميم',
    'Remove group': 'حذف المجموعة', 'Option, e.g. Custom design': 'الاختيار، مثال: تصميم خاص', '+ EGP': '+ ج.م', 'per piece': 'للقطعة', 'once per order': 'مرة واحدة للطلب',
    'Remove option': 'حذف الاختيار', '+ Option': '+ اختيار', '+ Extras group': '+ مجموعة إضافات', '+ Standard / Custom design': '+ تصميم عادي / خاص',
    'Remove all sizes and their prices and stock?': 'حذف كل المقاسات وأسعارها ومخزونها؟', 'Optional — the lowest size / quantity price is used': 'اختياري — يُستخدم أقل سعر مقاس / كمية',
    'Cover': 'الغلاف', 'Move left': 'تحريك لليسار', 'Remove photo': 'حذف الصورة', 'Move right': 'تحريك لليمين', '＋ Add photos': '＋ إضافة صور', 'or drop them here': 'أو اسحبها هنا',
    'Photos saved': 'تم حفظ الصور', 'Remove this photo?': 'حذف هذه الصورة؟',
    'Categories with at least one Active product appear in the shop. Order sets their position.': 'الفئات التي بها منتج نشط واحد على الأقل تظهر في المتجر. الترتيب يحدد مكانها.',
    'New category': 'فئة جديدة', 'Short description': 'وصف قصير', 'Add category': 'إضافة فئة', 'Category saved': 'تم حفظ الفئة', 'Delete this category?': 'حذف هذه الفئة؟',
    'Category deleted': 'تم حذف الفئة', 'Category added': 'تمت إضافة الفئة', 'Design': 'التصميم', 'Standard design': 'تصميم عادي', 'Custom design': 'تصميم خاص',

    // leads
'Enquiries from the website chat and quote form, customers from orders, and leads your team adds.': 'استفسارات من شات الموقع ونموذج عرض السعر، وعملاء من الطلبات، وعملاء يضيفهم فريقك.',
    'Board': 'لوحة', '+ Add lead': '+ إضافة عميل محتمل', 'New': 'جديد', 'Contacted': 'تم التواصل', 'Quoted': 'تم إرسال عرض', 'Won': 'تم البيع', 'Follow up due': 'متابعة مستحقة',
    'Search name, phone, interest…': 'ابحث بالاسم أو الهاتف أو الاهتمام…', 'Contact': 'التواصل', 'Interest': 'الاهتمام', 'Follow up': 'المتابعة', 'Assigned': 'المسؤول',
    'Received': 'تاريخ الوصول', 'No follow-ups due. Nice work.': 'لا توجد متابعات مستحقة. عمل رائع.', 'No leads here.': 'لا يوجد عملاء محتملون هنا.', 'No leads': 'لا يوجد',
    '◷ Today': '◷ اليوم', '— Nobody —': '— لا أحد —', 'Call': 'اتصال', 'Convert to order': 'تحويل إلى طلب', 'Email or phone': 'الإيميل أو الهاتف', 'Interested in': 'مهتم بـ',
    'e.g. NFC cards for 3 branches': 'مثال: كروت NFC لـ 3 فروع', 'Assigned to': 'مسؤول المتابعة', 'Follow up on': 'تاريخ المتابعة',
    'It shows on the dashboard from that day until the lead is moved on or the date is cleared': 'يظهر في الرئيسية من ذلك اليوم حتى يتم تحريك العميل المحتمل أو مسح التاريخ',
    'Tomorrow': 'غدًا', 'In 3 days': 'بعد 3 أيام', 'Next week': 'الأسبوع القادم', 'Clear': 'مسح', 'Add lead': 'إضافة عميل محتمل', 'Lead': 'عميل محتمل',
    'Lead saved': 'تم حفظ العميل المحتمل', 'Delete this lead?': 'حذف هذا العميل المحتمل؟', 'Lead deleted': 'تم حذف العميل المحتمل',
    'NFC review cards & stands': 'كروت وستاندات تقييم NFC', 'skincare & cosmetics': 'العناية بالبشرة ومستحضرات التجميل', 'exhibition stands': 'ستاندات المعارض', 'marketing services': 'خدمات التسويق',

    // quotes
    'Prices you offer before an order. Nothing is taken from stock or counted as a sale until the customer accepts.': 'أسعار تعرضها قبل الطلب. لا يُخصم شيء من المخزون ولا يُحسب كبيع حتى يوافق العميل.',
    '+ New quote': '+ عرض سعر جديد', 'Accepted': 'مقبول', 'no answers yet': 'لا توجد ردود بعد', 'Sent': 'تم الإرسال', 'Declined': 'مرفوض', 'Expired': 'منتهي',
    'Quote': 'عرض السعر', 'No quotes yet. Create one here, or from a lead with “Create quote”.': 'لا توجد عروض أسعار بعد. أنشئ واحدًا هنا، أو من عميل محتمل بزر "إنشاء عرض سعر".',
    'Accepted — became order': 'مقبول — أصبح الطلب', 'Open order': 'فتح الطلب', 'Next step': 'الخطوة التالية', 'Open PDF': 'فتح PDF', 'Send on WhatsApp': 'إرسال على واتساب',
    '➜ Mark as sent': '➜ تم الإرسال', 'Customer accepted — create order': 'العميل وافق — إنشاء الطلب', '✕ Declined': '✕ مرفوض',
    'Send the PDF with WhatsApp: open the PDF, save it, then attach it in the chat that opens. Sending marks the quote as Sent.': 'أرسل الـ PDF على واتساب: افتح الـ PDF واحفظه، ثم أرفقه في المحادثة التي تفتح. الإرسال يجعل حالة العرض "تم الإرسال".',
    'Reopen as draft': 'إعادة فتح كمسودة', 'Duplicate': 'نسخ', 'Edit': 'تعديل', 'Quote sent': 'تم إرسال عرض السعر', 'Quote declined': 'تم رفض عرض السعر', 'Quote draft': 'عرض السعر أصبح مسودة',
    'Quote deleted': 'تم حذف عرض السعر',

    // customers
    'With shop account': 'لديهم حساب', 'No account': 'بدون حساب', 'Want offers': 'يريدون العروض', 'Repeat': 'متكرر', 'Search name, phone, business, area…': 'ابحث بالاسم أو الهاتف أو النشاط أو المنطقة…',
    'Spent': 'المصروف', 'Balance due': 'المتبقي', '● Account': '● حساب', '↻ Repeat': '↻ متكرر', 'Signed up on the website': 'سجّل على الموقع', 'No customers match.': 'لا يوجد عملاء مطابقون.',
    'Customers appear here once orders come in.': 'يظهر العملاء هنا عند وصول الطلبات.', 'Total spent': 'إجمالي المصروف', 'still to collect': 'لم يُحصَّل بعد', 'nothing owed': 'لا يوجد مستحق',
    'Shop account': 'حساب المتجر', '● Signed up': '● مسجّل', 'Since': 'منذ', 'Last signed in': 'آخر دخول', 'Contact about orders by': 'التواصل بخصوص الطلبات عن طريق',
    'Phone call': 'مكالمة', 'Offers': 'العروض', '✓ Wants offers': '✓ يريد العروض', 'No': 'لا', 'Language': 'اللغة',
    'No shop account yet — they check out as a guest. After their next order the shop offers to create one.': 'لا يوجد حساب بعد — يطلب كزائر. بعد طلبه القادم سيعرض عليه المتجر إنشاء حساب.',
    'No notes.': 'لا توجد ملاحظات.',

    // install, search
    'Install the team app': 'تثبيت تطبيق الفريق', 'On iPhone or iPad (Safari)': 'على آيفون أو آيباد (Safari)', 'Tap the': 'اضغط على زر', 'Share': 'مشاركة',
    'button (the square with an arrow).': '(المربع الذي به سهم).', 'Choose': 'اختر', 'Add to Home Screen': 'إضافة إلى الشاشة الرئيسية', 'Tap': 'اضغط',
    '. “WTS Team” appears on your home screen.': '. سيظهر "WTS Team" على الشاشة الرئيسية.', 'On Android (Chrome)': 'على أندرويد (Chrome)', 'menu.': '.', 'Install app': 'تثبيت التطبيق',
    'Add to Home screen': 'إضافة إلى الشاشة الرئيسية', 'The app opens full-screen, signs you in like the website, and always shows live data.': 'التطبيق يفتح بملء الشاشة، ويسجّل دخولك مثل الموقع، ويعرض البيانات المباشرة دائمًا.',
    'App installed — find “WTS Team” on your home screen': 'تم تثبيت التطبيق — ستجد "WTS Team" على الشاشة الرئيسية',
    'Search orders, customers, phone numbers, leads, products…': 'ابحث في الطلبات والعملاء وأرقام الهواتف والمنتجات…', 'Esc': 'Esc',
    'Type a name, phone number, order number (e.g. 1001) or product.': 'اكتب اسمًا أو رقم هاتف أو رقم طلب (مثل 1001) أو منتجًا.', 'Type at least 2 characters.': 'اكتب حرفين على الأقل.',
    'Nothing found.': 'لا توجد نتائج.',

    // settings
    'Checks for the parts of the shop that are configured on the server.': 'فحص أجزاء المتجر المضبوطة على الخادم.', 'Checking…': 'جارٍ الفحص…', 'Online payments (Paymob)': 'الدفع الإلكتروني (Paymob)',
    '✓ Active at checkout': '✓ مفعّل في صفحة الدفع', '✕ Not active': '✕ غير مفعّل', 'Settings file (api/config.local.php)': 'ملف الإعدادات (api/config.local.php)', '“paymob” block': 'قسم "paymob"',
    'Secret key': 'المفتاح السري', 'Public key': 'المفتاح العام', 'Card integration ID': 'رقم ربط البطاقات', 'Wallet integration ID': 'رقم ربط المحافظ', 'Shown at checkout': 'يظهر في صفحة الدفع',
    'Card': 'بطاقة', 'Mobile wallet': 'محفظة موبايل', 'not set (wallets hidden)': 'غير مضبوط (المحافظ مخفية)', 'Connection to Paymob': 'الاتصال بـ Paymob', '✓ Keys accepted by Paymob': '✓ Paymob قبل المفاتيح',
    'To fix': 'المطلوب إصلاحه', 'Check again': 'افحص مرة أخرى', 'Test connection with Paymob': 'اختبار الاتصال بـ Paymob', '✓ Test key': '✓ مفتاح تجريبي', '✓ Live key': '✓ مفتاح حقيقي',
    '✓ Set': '✓ مضبوط', '✕ Doesn’t look like a Paymob key': '✕ لا يبدو كمفتاح Paymob', '✕ Missing': '✕ غير موجود',
    'Secret values are never shown here. The connection test asks Paymob to prepare a EGP 1 payment that nobody pays — nothing is charged.': 'القيم السرية لا تظهر هنا أبدًا. اختبار الاتصال يطلب من Paymob تجهيز دفعة بـ 1 ج.م لا يدفعها أحد — لا يتم خصم أي مبلغ.',

    // promos
    'Codes customers type at checkout. Changes work on the shop straight away.': 'أكواد يكتبها العملاء في صفحة الدفع. التغييرات تعمل في المتجر فورًا.', '+ New promo code': '+ كود خصم جديد',
    'Live codes': 'أكواد مفعّلة', 'Orders with a code': 'طلبات بكود', 'Discounts given': 'إجمالي الخصومات', 'Code': 'الكود', 'Rules': 'الشروط', 'Used': 'الاستخدام', 'Sales': 'المبيعات',
    'No limits': 'بدون حدود', 'Off': 'متوقف', 'Used up': 'انتهى الاستخدام', 'Live': 'مفعّل', 'No promo codes yet. Press “New promo code”.': 'لا توجد أكواد خصم بعد. اضغط "كود خصم جديد".',
    'New promo code': 'كود خصم جديد', 'Case-sensitive: customers must type it exactly, e.g. Ramadan15': 'حساس لحالة الأحرف: يجب أن يكتبه العميل كما هو تمامًا، مثل Ramadan15', 'Type': 'النوع',
    'Percentage off (%)': 'خصم بالنسبة (%)', 'Fixed amount off (EGP)': 'خصم مبلغ ثابت (ج.م)', 'Minimum order (EGP)': 'الحد الأدنى للطلب (ج.م)', 'No minimum': 'بدون حد أدنى', 'Max uses': 'أقصى عدد استخدامات',
    'Optional, all customers together': 'اختياري، لكل العملاء معًا', 'Unlimited': 'غير محدود', 'Starts': 'يبدأ', 'Ends (last day)': 'ينتهي (آخر يوم)', 'Note for the team': 'ملاحظة للفريق',
    'Optional, e.g. Instagram campaign': 'اختياري، مثال: حملة إنستجرام', 'Active (customers can use it)': 'مفعّل (يمكن للعملاء استخدامه)', 'Amount off (EGP)': 'مبلغ الخصم (ج.م)', 'Percent off (%)': 'نسبة الخصم (%)',
    'Promo code saved': 'تم حفظ كود الخصم', 'Deleted': 'تم الحذف', 'The customer pays no delivery fee.': 'العميل لا يدفع رسوم توصيل.',

    // backups
    'Back up now': 'نسخ احتياطي الآن', 'Last backup': 'آخر نسخة', 'None yet': 'لا يوجد بعد', 'Copies kept': 'النسخ المحفوظة', 'Keep a copy off the server': 'احتفظ بنسخة خارج الخادم',
    'These copies live on the hosting server, outside the website folder. Once a week, download the latest one and keep it somewhere safe (Google Drive or your computer). If the server is ever lost, that file restores the whole shop.': 'هذه النسخ محفوظة على خادم الاستضافة خارج مجلد الموقع. مرة كل أسبوع، نزّل أحدث نسخة واحفظها في مكان آمن (Google Drive أو جهازك). لو فُقد الخادم، هذا الملف يعيد المتجر بالكامل.',
    'Download': 'تنزيل', 'No backups yet. Press “Back up now”.': 'لا توجد نسخ بعد. اضغط "نسخ احتياطي الآن".', 'How to restore a backup': 'طريقة استرجاع نسخة احتياطية',
    'Reload the dashboard.': 'أعد تحميل لوحة التحكم.', 'In cPanel → File Manager, open the': 'من cPanel ← File Manager افتح مجلد', 'folder.': '.', 'Rename': 'غيّر اسم',
    'to': 'إلى', '(keep it until you’re sure).': '(احتفظ به حتى تتأكد).', 'Upload the backup file and rename it to': 'ارفع ملف النسخة الاحتياطية وغيّر اسمه إلى', '. Delete any': '. واحذف أي ملفات',
    'and': 'و', 'files.': '.',
    'The file api/config.local.php was not found on the server.': 'الملف api/config.local.php غير موجود على الخادم.',
    'api/config.local.php has a typing error (a missing comma, quote or bracket), so none of its settings load. Check the last lines you added.': 'في الملف api/config.local.php خطأ كتابة (فاصلة أو علامة تنصيص أو قوس ناقص)، لذلك لا يتم تحميل أي إعداد. راجع آخر سطور أضفتها.',
    'secret_key: copy the Secret Key (starts with egy_sk_) from Paymob → Settings → Account Info.': 'secret_key: انسخ الـ Secret Key (يبدأ بـ egy_sk_) من Paymob ← Settings ← Account Info.',
    'public_key: copy the Public Key (starts with egy_pk_).': 'public_key: انسخ الـ Public Key (يبدأ بـ egy_pk_).',
    'hmac_secret: copy the HMAC from Paymob → Settings → Account Info.': 'hmac_secret: انسخ الـ HMAC من Paymob ← Settings ← Account Info.',
    'One key is a test key and the other a live key — both must be test, or both live.': 'مفتاح تجريبي والآخر حقيقي — يجب أن يكونا تجريبيين معًا أو حقيقيين معًا.',
    'card_integration_id is 0. Put the Online Card integration ID number (Paymob → Developers → Payment Integrations) — without quotes.': 'card_integration_id قيمته 0. ضع رقم ربط Online Card (Paymob ← Developers ← Payment Integrations) — بدون علامات تنصيص.',
    'The file is correct but the server still uses the old copy. Reload this page in a minute.': 'الملف صحيح لكن الخادم ما زال يستخدم النسخة القديمة. أعد تحميل الصفحة بعد دقيقة.', 'Backup saved': 'تم حفظ النسخة الاحتياطية',

    // team
    'Who can sign in to this dashboard, and what they can do.': 'من يمكنه الدخول إلى لوحة التحكم، وماذا يمكنه أن يفعل.', '🎯 Monthly targets': '🎯 الأهداف الشهرية',
    'Send test alert to me': 'أرسل لي تنبيهًا تجريبيًا', '+ Add team member': '+ إضافة عضو', 'Role': 'الدور', 'Referral code': 'كود الإحالة', 'Order alerts': 'تنبيهات الطلبات',
    'Last sign-in': 'آخر دخول', 'You': 'أنت', '✉ Email': '✉ إيميل', '✉ Email · Telegram': '✉ إيميل · تيليجرام', '✓ Active': '✓ نشط', '✕ Disabled': '✕ موقوف',
    'Referral codes: when a customer enters a team member’s code at checkout, the order is credited to them. Orders a team member enters in the dashboard are credited to them too, and count toward their monthly target.': 'أكواد الإحالة: عندما يكتب العميل كود أحد أعضاء الفريق في صفحة الدفع، يُحسب الطلب له. والطلبات التي يسجّلها العضو في لوحة التحكم تُحسب له أيضًا وتدخل في هدفه الشهري.',
    'Used to sign in': 'يُستخدم لتسجيل الدخول', 'Optional, for sales reps (e.g. AHMED10)': 'اختياري، لموظفي المبيعات (مثل AHMED10)', 'At least 8 characters — share it with them privately': '8 أحرف على الأقل — أرسلها له بشكل خاص',
    'Leave blank to keep the current one': 'اتركها فارغة للإبقاء على الحالية', 'Alert me about new orders (email and Telegram) and enquiries (email)': 'نبّهني بالطلبات الجديدة (إيميل وتيليجرام) والاستفسارات (إيميل)', 'Can sign in': 'يمكنه الدخول',
    'Add team member': 'إضافة عضو للفريق', 'Team member saved': 'تم حفظ عضو الفريق',

    // activity
    'The latest 300 changes by your team and the website.': 'آخر 300 تغيير من فريقك والموقع.', 'When': 'الوقت', 'Who': 'مَن', 'What': 'ماذا', 'Details': 'التفاصيل', 'Nothing yet.': 'لا يوجد شيء بعد.',
    'Added lead': 'أضاف عميلًا محتملًا', 'Added photo': 'أضاف صورة', 'Backed up the database': 'نسخ قاعدة البيانات', 'Bosta shipment cancelled': 'ألغى شحنة بوسطة', 'Bosta shipment created': 'أنشأ شحنة بوسطة',
    'Changed password': 'غيّر كلمة المرور', 'Created order': 'أنشأ طلبًا', 'Created owner account': 'أنشأ حساب المالك', 'Created promo code': 'أنشأ كود خصم', 'Created quote': 'أنشأ عرض سعر',
    'Deleted a payment': 'حذف دفعة', 'Deleted category': 'حذف فئة', 'Deleted lead': 'حذف عميلًا محتملًا', 'Deleted order': 'حذف طلبًا', 'Deleted product': 'حذف منتجًا', 'Deleted promo code': 'حذف كود خصم',
    'Deleted quote': 'حذف عرض سعر', 'Downloaded a backup': 'نزّل نسخة احتياطية', 'New lead': 'عميل محتمل جديد', 'Online payment could not start': 'تعذّر بدء الدفع الإلكتروني',
    'Online payment failed': 'فشل الدفع الإلكتروني', 'Online payment not matched': 'دفعة إلكترونية غير مطابقة', 'Online payment received': 'تم استلام دفعة إلكترونية', 'Removed photo': 'حذف صورة',
    'Saved category': 'حفظ فئة', 'Signed in': 'سجّل الدخول', 'Updated lead': 'حدّث عميلًا محتملًا', 'Updated promo code': 'حدّث كود خصم', 'Updated quote': 'حدّث عرض سعر', 'Updated targets': 'حدّث الأهداف',
    'Updated order': 'حدّث طلبًا', 'Saved product': 'حفظ منتجًا', 'Recorded payment': 'سجّل دفعة', 'Updated team member': 'حدّث عضوًا بالفريق', 'Added team member': 'أضاف عضوًا للفريق',

    // partner brands
    'Partner brands': 'العلامات الشريكة', 'Brands whose products you sell under their logo. Each sale earns your commission; the rest is theirs.': 'علامات تبيع منتجاتها بشعارها. كل بيعة لك فيها عمولتك، والباقي لصاحب العلامة.',
    '+ Add brand': '+ إضافة علامة', 'commission not set': 'العمولة غير محددة', '✓ On': '✓ ظاهرة', 'Your commission': 'عمولتك', 'Owed to the brand now': 'المستحق للعلامة الآن',
    'delivered orders only': 'الطلبات المسلّمة فقط', 'Edit brand': 'تعديل العلامة', 'Statement & payments': 'كشف الحساب والمدفوعات', '+ Add product': '+ إضافة منتج',
    'No partner brands yet. Press “Add brand”.': 'لا توجد علامات شريكة بعد. اضغط "إضافة علامة".',
    'Brand name': 'اسم العلامة', 'Commission (%)': 'العمولة (%)', 'Your share of each item’s price': 'نسبتك من سعر كل منتج', 'Instagram or website': 'إنستجرام أو الموقع',
    'Under the name, e.g. Specialty coffee roasters': 'تحت الاسم، مثال: محمصة قهوة مختصة', 'About the brand': 'عن العلامة', 'Shown on its products': 'يظهر على منتجاتها', 'About, in Arabic': 'نبذة بالعربي',
    'Show the brand in the shop': 'إظهار العلامة في المتجر', 'Logo': 'الشعار', 'Save the brand first, then add its logo.': 'احفظ العلامة أولًا، ثم أضف شعارها.', '⬆ Upload logo': '⬆ رفع الشعار',
    'PNG with a plain or clear background works best': 'الأفضل PNG بخلفية سادة أو شفافة', 'Add brand': 'إضافة علامة', 'Brand saved': 'تم حفظ العلامة', 'Logo saved': 'تم حفظ الشعار', 'Brand deleted': 'تم حذف العلامة',
    'Statement to share': 'كشف حساب للمشاركة', 'Sold': 'المبيعات', 'Brand’s share': 'نصيب العلامة', 'Nothing sold this month.': 'لا توجد مبيعات هذا الشهر.', 'Payments to the brand': 'المدفوع للعلامة',
    '✓ Nothing owed': '✓ لا يوجد مستحق', 'No payments yet.': 'لا توجد مدفوعات بعد.', 'Amount paid': 'المبلغ المدفوع', 'Paid on': 'تاريخ الدفع', 'Note, e.g. InstaPay': 'ملاحظة، مثال: إنستاباي',
    'Partner brand': 'العلامة الشريكة',
    'Order notes': 'ملاحظات الطلب', 'Deposit paid now (EGP)': 'العربون المدفوع الآن (ج.م)', 'Optional. The deposit is taken off what the courier collects.': 'اختياري. العربون يُخصم من المبلغ الذي يحصّله المندوب.', 'Deposit paid': 'العربون المدفوع', 'Order notes:': 'ملاحظات الطلب:', 'For whoever packs the order — shown on the Bosta shipment and the waybill': 'لمن يجهّز الطلب — تظهر على شحنة بوسطة والبوليصة',
    'e.g. Gift wrap it, add 2 extra stickers, the logo must be gold': 'مثال: تغليف هدية، أضف 2 ستيكر زيادة، اللوجو لازم يكون ذهبي',
    'Sent to Bosta with the shipment (on the order page and the waybill) for whoever packs it': 'تُرسل لبوسطة مع الشحنة (في صفحة الطلب والبوليصة) لمن يجهّزها',
    'e.g. Gift wrap it, check the colour is black': 'مثال: تغليف هدية، تأكد أن اللون أسود',
    'Price from the brand': 'السعر من العلامة', 'Brand’s price (EGP)': 'سعر العلامة (ج.م)', 'What the brand charges for the main size, before your commission': 'سعر العلامة للحجم الأساسي، قبل عمولتك',
    'Your margin (%)': 'هامش ربحك (%)', 'Enter the brand’s price to work out the shop price automatically.': 'اكتب سعر العلامة ليُحسب سعر المتجر تلقائيًا.',
    'Worked out from the brand’s price + your margin': 'محسوب من سعر العلامة + هامش ربحك', 'The main price — sizes can follow it (e.g. 250 g = ¼)': 'السعر الأساسي — المقاسات يمكن أن تتبعه (مثال: 250 جم = ¼)',
    'Same as the main price': 'نفس السعر الأساسي', '½ of the main price': '½ السعر الأساسي', '⅓ of the main price': '⅓ السعر الأساسي', '¼ of the main price': '¼ السعر الأساسي',
    '2× the main price': 'ضعف السعر الأساسي', 'Its own price': 'سعر خاص به', 'Price of this size': 'سعر هذا المقاس', 'You keep': 'تحتفظ بـ',
    'Added on top of the brand’s price for all its products (a product can have its own)': 'يُضاف فوق سعر العلامة لكل منتجاتها (ويمكن تحديد هامش خاص لمنتج)', 'Where To Spot (our own product)': 'Where To Spot (منتجنا)',
    'Shows the brand’s logo on this product in the shop. Its sales go on the brand’s statement, with your commission.': 'يظهر شعار العلامة على المنتج في المتجر. مبيعاته تُسجَّل في كشف حساب العلامة مع عمولتك.',
    'Enter the brand name.': 'اكتب اسم العلامة.', 'Brand not found.': 'العلامة غير موجودة.', 'Enter the amount you paid the brand.': 'اكتب المبلغ الذي دفعته للعلامة.',
    'Move this brand’s products to another brand (or delete them) first. To hide the brand, switch it off instead.': 'انقل منتجات هذه العلامة أو احذفها أولًا. لإخفاء العلامة، أوقفها بدلًا من الحذف.',
    'This brand has sales on record, so it is kept for its statements. Switch it off instead.': 'هذه العلامة لها مبيعات مسجّلة، لذلك تُحفظ لكشوف الحساب. أوقفها بدلًا من الحذف.',
    'Added brand': 'أضاف علامة', 'Updated brand': 'حدّث علامة', 'Deleted brand': 'حذف علامة', 'Paid brand': 'دفع لعلامة', 'Deleted a brand payment': 'حذف دفعة لعلامة',

    // messages from the server
    'Could not reach the server — check your internet connection and try again.': 'تعذّر الوصول للخادم — تأكد من الإنترنت وحاول مرة أخرى.',
    'Not signed in': 'لم يتم تسجيل الدخول', 'You do not have access to this': 'ليس لديك صلاحية لهذا', 'Session expired, please reload': 'انتهت الجلسة، أعد تحميل الصفحة',
    'This isn’t available for your role.': 'هذا غير متاح لدورك.', 'Not found': 'غير موجود', 'Too many sign-in attempts. Wait 15 minutes.': 'محاولات دخول كثيرة. انتظر 15 دقيقة.',
    'Too many attempts. Wait 15 minutes.': 'محاولات كثيرة. انتظر 15 دقيقة.', 'Wrong email or password.': 'الإيميل أو كلمة المرور غير صحيحة.', 'Setup key is wrong.': 'مفتاح الإعداد غير صحيح.',
    'Current password is wrong.': 'كلمة المرور الحالية غير صحيحة.', 'New password must be at least 8 characters.': 'كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل.',
    'Password must be at least 8 characters.': 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.', 'Product name is required.': 'اسم المنتج مطلوب.', 'Pick a category.': 'اختر فئة.',
    'Enter a price, or add sizes / quantity prices.': 'اكتب السعر، أو أضف مقاسات / أسعار كميات.', 'Product not found.': 'المنتج غير موجود.', 'Photo not found.': 'الصورة غير موجودة.',
    'Category name is required.': 'اسم الفئة مطلوب.', 'Move or delete the products in this category first.': 'انقل أو احذف منتجات هذه الفئة أولًا.', 'Order not found.': 'الطلب غير موجود.',
    'This order has no Bosta shipment.': 'هذا الطلب ليس له شحنة بوسطة.', 'Choose up to 50 orders to delete.': 'اختر حتى 50 طلبًا للحذف.', 'None of these orders has a Bosta shipment yet.': 'لا يوجد لأي من هذه الطلبات شحنة بوسطة بعد.',
    'Print up to 50 waybills at a time.': 'اطبع حتى 50 بوليصة في المرة.', 'Name and contact are required.': 'الاسم ووسيلة التواصل مطلوبان.', 'Unknown status': 'حالة غير معروفة', 'Nothing to change': 'لا يوجد ما يتغير',
    'Enter the amount received (use a minus amount for a refund).': 'اكتب المبلغ المستلم (بالسالب للاسترداد).', 'Payment not found.': 'الدفعة غير موجودة.', 'Customer not found.': 'العميل غير موجود.',
    'This quote was accepted and turned into an order, so it can’t be changed.': 'هذا العرض تم قبوله وتحويله لطلب، لذلك لا يمكن تعديله.', 'Enter the customer’s name.': 'اكتب اسم العميل.',
    'That email doesn’t look right — fix it or leave it empty.': 'الإيميل غير صحيح — صححه أو اتركه فارغًا.', 'This quote is already accepted.': 'هذا العرض مقبول بالفعل.', 'Accepted quotes are kept with their order.': 'العروض المقبولة تبقى مع طلبها.',
    'Use 3 to 30 letters or numbers for the code (no spaces).': 'استخدم من 3 إلى 30 حرفًا أو رقمًا للكود (بدون مسافات).', 'Enter the discount amount.': 'اكتب قيمة الخصم.', 'A percentage can be at most 100.': 'النسبة لا تزيد عن 100.',
    'Promo code not found.': 'كود الخصم غير موجود.', 'Quote not found.': 'عرض السعر غير موجود.', 'At least one active owner is required.': 'يجب وجود مالك نشط واحد على الأقل.',
    'You cannot remove your own owner access.': 'لا يمكنك إزالة صلاحية المالك عن نفسك.', 'That email or referral code is already used by another team member.': 'هذا الإيميل أو كود الإحالة مستخدم بالفعل لعضو آخر.',
    'Enter a name and a valid email.': 'اكتب الاسم وإيميل صحيح.', 'Only JPG, PNG or WebP photos are allowed.': 'مسموح بصور JPG أو PNG أو WebP فقط.', 'Only JPG, PNG, WebP or PDF files are allowed.': 'مسموح بملفات JPG أو PNG أو WebP أو PDF فقط.',
    'That image file looks damaged.': 'ملف الصورة يبدو تالفًا.', 'Could not save the file on the server.': 'تعذّر حفظ الملف على الخادم.', 'Could not save the photo on the server.': 'تعذّر حفظ الصورة على الخادم.',
    'This code was used on orders, so it is kept for the records. Switch it off instead.': 'هذا الكود استُخدم في طلبات، لذلك يُحفظ للسجلات. أوقفه بدلًا من حذفه.',
    'Add at least one product.': 'أضف منتجًا واحدًا على الأقل.', 'Custom items need a description and a price.': 'المنتج الخاص يحتاج وصفًا وسعرًا.',
    'Choose the customer’s city and area (Bosta needs an exact district).': 'اختر محافظة العميل ومنطقته (بوسطة تحتاج حيًا محددًا).', 'The street address must be longer than 5 characters for Bosta.': 'عنوان الشارع يجب أن يكون أطول من 5 أحرف لبوسطة.',
    'Cash to collect must be between 0 and 30,000 EGP (Bosta limit).': 'مبلغ التحصيل يجب أن يكون بين 0 و 30,000 ج.م (حد بوسطة).', 'This order has no physical products to ship.': 'هذا الطلب ليس فيه منتجات للشحن.',
    'Bosta did not return a tracking number.': 'بوسطة لم ترسل رقم تتبع.', 'Bosta is not set up yet. Add the API key to api/config.local.php.': 'بوسطة غير مضبوطة بعد. أضف مفتاح API في api/config.local.php.',
    'A product in the order is no longer available. Please refresh.': 'منتج في الطلب لم يعد متاحًا. أعد تحميل الصفحة.', 'A product in the quote is no longer available.': 'منتج في عرض السعر لم يعد متاحًا.',
    'Referral code not recognised — check it or leave it blank.': 'كود الإحالة غير معروف — راجعه أو اتركه فارغًا.', 'Please enter a valid email.': 'اكتب إيميل صحيح.',
    'Commissions': 'العمولات', 'What each person sold, and the commission they earned in the month. Check it at the end of the month.': 'مبيعات كل شخص والعمولة التي استحقها في الشهر. راجعها في آخر الشهر.',
    'Salaries & commissions': 'المرتبات والعمولات', 'Each person’s salary, what they sold, and the commission they earned in the month. Check it at the end of the month.': 'مرتب كل شخص ومبيعاته والعمولة التي استحقها في الشهر. راجعها في آخر الشهر.',
    'Total to pay': 'الإجمالي المستحق', 'Salary': 'المرتب', 'Salary saved': 'تم حفظ المرتب', 'salaries + commission': 'مرتبات + عمولة',
    'Test connection with WhatsApp': 'اختبار الاتصال بواتساب', 'Checked': 'تم الفحص',
    'The test asks Meta about your number, access key and webhook. Nothing is sent to customers.': 'الاختبار بيسأل ميتا عن الرقم ومفتاح الوصول والـ webhook. مفيش أي رسالة بتتبعت للعملاء.',
    'Add the “whatsapp” block to api/config.local.php on the server (see config.local.example.php), then press Check again.': 'أضف جزء “whatsapp” في ملف api/config.local.php على السيرفر (شوف config.local.example.php)، وبعدين اضغط افحص تاني.',
    'Secret values are never shown here.': 'القيم السرية مش بتظهر هنا أبدًا.', 'Go-live checklist': 'خطوات التشغيل الفعلي', 'Last message from Meta': 'آخر رسالة من ميتا', 'none yet': 'لسه مفيش',
    'Expenses & suppliers': 'المصروفات والموردين', 'Write down what you pay — Bosta, packaging, transport, suppliers — and what you still owe your suppliers.': 'سجّل اللي بتدفعه — بوسطة، التغليف، المواصلات، الموردين — واللي لسه عليك للموردين.',
    '+ Add expense': '+ إضافة مصروف', 'Add expense': 'إضافة مصروف', 'Edit expense': 'تعديل مصروف', 'Spent this month': 'المصروف هذا الشهر', 'Sales this month': 'المبيعات هذا الشهر',
    'orders placed, without cancelled & returned': 'الطلبات بدون الملغي والمرتجع', 'Left after expenses': 'المتبقي بعد المصروفات', 'sales − expenses': 'المبيعات − المصروفات',
    'Owed to suppliers': 'مستحق للموردين', 'Expenses': 'المصروفات', 'Suppliers': 'الموردين', '+ Add supplier': '+ إضافة مورد', 'Add supplier': 'إضافة مورد', 'Edit supplier': 'تعديل مورد',
    'For': 'البند', 'Amount (EGP)': 'المبلغ (ج.م)', 'What was it for?': 'المصروف ده كان على إيه؟', 'Choose one or type your own': 'اختار أو اكتب بند جديد',
    'Supplier': 'المورد', 'Only for bills from someone who produces for you': 'لفواتير اللي بيصنّع أو بيطبع لك بس', '— none —': '— بدون —',
    'Leave 0 if you haven’t paid yet; the rest stays as owed': 'سيبه 0 لو لسه مدفعتش؛ الباقي يفضل مستحق',
    'Optional — e.g. WTS-1015 for a Bosta return fee': 'اختياري — مثلًا WTS-1015 لمصاريف مرتجع بوسطة', 'Note': 'ملاحظة',
    'Bosta shipping': 'شحن بوسطة', 'Bosta extra fees': 'رسوم بوسطة الإضافية', 'Packaging': 'التغليف', 'Transport (Uber / inDrive)': 'مواصلات (أوبر / إن درايف)', 'Supplier / production': 'مورد / تصنيع', 'Ads': 'إعلانات',
    'Billed (all time)': 'إجمالي الفواتير', 'Paid': 'المدفوع', 'Still owed': 'المتبقي عليك', 'Paid in advance': 'مدفوع مقدمًا', 'to pay': 'للدفع', 'all settled': 'متسدد بالكامل', 'Not used now': 'متوقف حاليًا',
    '+ Bill': '+ فاتورة', 'Pay': 'ادفع', 'Statement': 'كشف الحساب', 'Bill': 'فاتورة', 'Owed after': 'المتبقي بعدها',
    'What they make': 'بيصنّع إيه', 'Still working with them': 'لسه بنشتغل معاه',
    'Expense added': 'تمت إضافة المصروف', 'Expense saved': 'تم حفظ المصروف', 'Expense deleted': 'تم حذف المصروف', 'Supplier saved': 'تم حفظ المورد', 'Payment deleted': 'تم حذف الدفعة',
    'No bills or payments yet.': 'لا توجد فواتير أو دفعات بعد.', 'Nothing owed right now — a payment now counts as paid in advance.': 'مفيش مستحقات دلوقتي — أي دفعة هتتحسب مقدّم.',
    'No suppliers yet. Add the people who print and produce for you, then record their bills and what you pay them.': 'لا يوجد موردين بعد. أضف اللي بيطبع ويصنّع لك، وسجّل فواتيرهم واللي بتدفعه لهم.',
    'A supplier’s bill counts as an expense in the month of the bill; paying it only lowers what you owe (it isn’t counted twice). “Left after expenses” is a quick cash view: this month’s sales minus this month’s expenses.': 'فاتورة المورد بتتحسب مصروف في شهر الفاتورة؛ ودفعها بيقلل المستحق بس (مش بيتحسب مرتين). “المتبقي بعد المصروفات” نظرة سريعة: مبيعات الشهر ناقص مصروفات الشهر.',
    'Devices': 'الأجهزة', 'This device': 'هذا الجهاز', 'Signed out': 'تم تسجيل الخروج', 'Device signed out': 'تم تسجيل خروج الجهاز', 'Unknown device': 'جهاز غير معروف',
    'No sign-ins recorded yet — devices show up from the next time they sign in or open the dashboard.': 'لا توجد تسجيلات دخول بعد — الأجهزة هتظهر من أول مرة يسجل دخول أو يفتح لوحة التحكم.',
    'Sign-in checks': 'فحوصات تسجيل الدخول', 'Ask team members for their location when they sign in': 'اطلب من الفريق موقعهم عند تسجيل الدخول',
    'Their phone asks “Allow location?” and the answer is saved with that sign-in (Team → person → Recent sign-ins, with a map). Everyone is asked, owners too. Tell your team before turning it on.': 'الموبايل هيسأل “السماح بالموقع؟” والإجابة بتتحفظ مع تسجيل الدخول ده (الفريق ← الشخص ← آخر تسجيلات الدخول، مع خريطة). الكل بيتسأل، والمالك كمان. بلّغ فريقك قبل ما تشغلها.',
    'Always on: every sign-in records the device, city and internet provider, and you get an email when someone signs in from a new device.': 'شغالة دايمًا: كل تسجيل دخول بيسجل الجهاز والمدينة ومزود الإنترنت، وبيوصلك إيميل لما حد يسجل دخول من جهاز جديد.',
    'Location will be asked at sign-in': 'هيتطلب الموقع عند تسجيل الدخول', 'Location won’t be asked': 'مش هيتطلب الموقع', 'Please allow your location — it’s saved once with your sign-in.': 'من فضلك اسمح بالموقع — بيتحفظ مرة واحدة مع تسجيل دخولك.',
    'Location not allowed': 'الموقع غير مسموح', 'Location unavailable': 'الموقع غير متاح', 'Location timed out': 'انتهت مهلة الموقع', '📍 Map': '📍 الخريطة',
    'Open in Google Maps ↗': 'افتح في خرائط جوجل ↗',
   
    'Try again': 'حاول تاني', 'Skip': 'تخطي', 'Skipped sharing location': 'تخطى مشاركة الموقع',
   
   
   
    'Meta is sending, but the app secret in api/config.local.php doesn’t match: copy it again from App settings → Basic → App secret.': 'ميتا بتبعت، بس الـ App secret في api/config.local.php مش مطابق: انسخه تاني من App settings ← Basic ← App secret.',
    '✓ Saved as a chat': '✓ اتحفظت كمحادثة', '✕ Couldn’t save': '✕ مقدرناش نحفظها', 'Sample · skipped': 'عينة · اتخطت',
    'Working hours': 'ساعات العمل', 'Recent sign-ins': 'آخر تسجيلات الدخول', 'Working days': 'أيام العمل', 'New device': 'جهاز جديد', 'Day by day': 'يوم بيوم',
    'First and last use of the dashboard each day, and how long it was open (last 14 days).': 'أول وآخر استخدام للوحة التحكم كل يوم، ومدة فتحها (آخر 14 يوم).',
    'Based on when each person has the dashboard open: first and last use each day, and the time it was open (breaks over 15 minutes don’t count).': 'حسب وقت فتح كل شخص للوحة التحكم: أول وآخر استخدام كل يوم، ومدة فتحها (الاستراحات أكتر من 15 دقيقة مش بتتحسب).',
    'Days': 'الأيام', 'Total open': 'إجمالي المدة', 'Per day': 'في اليوم', 'Usual start': 'البداية المعتادة', 'Day': 'اليوم', 'Start': 'البداية', 'End': 'النهاية', 'Dashboard open': 'مدة الفتح',
    'No sign-ins recorded yet.': 'لا توجد تسجيلات دخول بعد.', 'No activity in the last 14 days.': 'لا يوجد نشاط في آخر 14 يوم.', 'New devices this week': 'أجهزة جديدة هذا الأسبوع',
    'No activity recorded yet. It starts counting from the next time people use the dashboard.': 'لا يوجد نشاط مسجل بعد. العد بيبدأ من أول مرة الفريق يستخدم لوحة التحكم.',
    'Seller requests': 'طلبات البيع', 'Brands': 'العلامات', 'Brands and makers who asked to sell with you from the “Sell with us” page.': 'البراندات وأصحاب المنتجات اللي طلبوا يبيعوا معاك من صفحة “بيع معانا”.',
    'Open the page': 'افتح الصفحة', 'Copy share link': 'انسخ رابط المشاركة', 'Link copied': 'تم نسخ الرابط', 'Team note': 'ملاحظة الفريق', 'Approve…': 'موافقة…', 'Approve': 'موافقة',
    'Open Brands': 'افتح العلامات', 'Rejected': 'مرفوض', 'Approved': 'تمت الموافقة', 'Shop category': 'فئة المتجر',
    'Your share of each sale, as agreed with them': 'نصيبك من كل بيعة، زي ما اتفقتوا', 'No requests yet. Share shop.wheretospot.com/sell with brands and makers you’d like to sell for.': 'لا توجد طلبات بعد. ابعت رابط shop.wheretospot.com/sell للبراندات وأصحاب المنتجات اللي حابب تبيع لهم.',
    'Edit →': 'تعديل ←', 'out of stock': 'نفد من المخزن',
    'All brands': 'كل العلامات', 'Our own products': 'منتجاتنا', 'All statuses': 'كل الحالات', 'Live in the shop': 'ظاهر في المتجر', 'Hidden (draft / archived)': 'مخفي (مسودة / مؤرشف)',
    'Out of stock': 'نفد من المخزن', 'Low stock (5 or fewer)': 'مخزون قليل (5 أو أقل)', 'Sort: shop order': 'الترتيب: ترتيب المتجر', 'Sort: name': 'الترتيب: الاسم',
    'Sort: price, low first': 'الترتيب: السعر، الأقل أولًا', 'Sort: price, high first': 'الترتيب: السعر، الأعلى أولًا', 'Sort: stock, lowest first': 'الترتيب: المخزون، الأقل أولًا',
    'Clear filters': 'مسح الفلاتر', 'No products match these filters.': 'لا توجد منتجات بهذه الفلاتر.', '✓ All in stock': '✓ كل المنتجات متوفرة', 'Open in Products': 'افتح في المنتجات',
    'Download sheet': 'تحميل الشيت', 'Commission to pay': 'العمولة المستحقة', 'Delivered sales': 'مبيعات تم تسليمها', 'Sold this month': 'المبيعات هذا الشهر', 'Rate': 'النسبة',
    'Delivered this month': 'تم تسليمه هذا الشهر', 'Commission': 'العمولة', 'Still on the way': 'لسه في الطريق', 'set a rate': 'حدد النسبة', 'Rate saved': 'تم حفظ النسبة', 'left': 'غادر',
    'No sales people yet. Add them in Team.': 'لا يوجد موظفو مبيعات بعد. أضفهم من الفريق.', 'No delivered orders this month.': 'لا توجد طلبات تم تسليمها هذا الشهر.',
    'orders this month': 'طلبات هذا الشهر',
    'How it’s worked out: an order counts once it’s delivered, in the month it was delivered, on what the customer paid for the products (shipping not included). If a delivered order comes back in a later month, it comes off that month. Orders count toward whoever they’re credited to. A salary or rate applies from the month you set it on, and carries on until you change it. Click a person to see their orders.':
      'طريقة الحساب: الطلب يُحسب بعد تسليمه، في الشهر الذي تم تسليمه فيه، على قيمة المنتجات التي دفعها العميل (بدون الشحن). لو طلب تم تسليمه رجع في شهر لاحق، يُخصم من ذلك الشهر. الطلبات تُحسب لمن تُنسب إليه. المرتب أو النسبة يسري من الشهر الذي حددته فيه ويستمر حتى تغيّره. اضغط على أي شخص لترى طلباته.',
    'Something went wrong. Please try again.': 'حدث خطأ. حاول مرة أخرى.', 'Error': 'خطأ', 'Too many tries. Please wait a while.': 'محاولات كثيرة. انتظر قليلًا.',
    // Chat bot (Settings → Chat bot, inbox)
    'Chat bot': 'الرد الآلي', 'Loading the chat bot…': 'جارٍ تحميل الرد الآلي…', '✓ On': '✓ شغّال', 'Off': 'متوقف', 'Answers new WhatsApp, Instagram and Messenger chats with a menu and your ready answers, so the team only gets the chats that need a person. It hands a chat to the team when the customer picks “Talk to us”, sends a voice note or photo, uses words like “complaint”, or isn’t understood twice. While the bot has a chat it isn’t waiting and nobody is alerted (inbox → 🤖 Bot).': 'بيرد على محادثات واتساب وإنستجرام وماسنجر الجديدة بقائمة وردودك الجاهزة، فالفريق يوصله بس المحادثات اللي محتاجة شخص. بيحوّل المحادثة للفريق لما العميل يختار «كلّم فريقنا»، أو يبعت فويس أو صورة، أو يكتب كلمات زي «شكوى»، أو لما مايفهموش مرتين. طول ما الرد الآلي ماسك المحادثة مش بتتحسب في الانتظار ومحدش بيوصله تنبيه (المحادثات ← 🤖 الرد الآلي).', 'Last 7 days:': 'آخر 7 أيام:', 'chats answered by the bot': 'محادثة ردّ عليها الرد الآلي', 'handed to the team': 'اتحوّلت للفريق', 'The bot answers new chats': 'الرد الآلي يرد على المحادثات الجديدة', 'First message': 'أول رسالة', 'Welcome': 'الترحيب', 'Menu button (WhatsApp)': 'زرار القائمة (واتساب)', 'Menu': 'القائمة', 'Each item is a button (up to 20 characters, Instagram’s limit). Keywords catch the same question when it’s typed instead.': 'كل اختيار هو زرار (لحد 20 حرف، ده حد إنستجرام). الكلمات المفتاحية بتفهم نفس السؤال لو العميل كتبه بدل ما يدوس.', '{prices:nfc,stands} becomes today’s prices of those categories, {shop} the shop’s link.': '{prices:nfc,stands} بتتحول لأسعار النهارده للأقسام دي، و{shop} لرابط المتجر.', 'Categories:': 'الأقسام:', '+ Add an item': '+ أضف اختيار', 'Handing to the team': 'التحويل للفريق', 'When the bot didn’t understand': 'لما الرد الآلي مايفهمش', 'When it hands the chat to the team': 'لما يحوّل المحادثة للفريق', 'Words that call a person (comma between them)': 'كلمات بتطلب شخص من الفريق (بينهم فاصلة)', 'Hand over after this many messages it didn’t understand': 'يحوّل للفريق بعد عدد الرسايل دي اللي مافهمهاش', 'Bot stays quiet after someone from the team writes (hours)': 'الرد الآلي يسكت بعد ما حد من الفريق يكتب (ساعات)', 'A chat that comes from an ad starts with the ad’s product (photo, price, order link), then the menu.': 'المحادثة اللي جاية من إعلان بتبدأ بمنتج الإعلان (صورة وسعر ورابط الطلب)، وبعدها القائمة.', 'Chats': 'المحادثات', 'Product': 'المنتج', 'Save the chat bot': 'حفظ الرد الآلي', 'Start from the suggested texts': 'ابدأ من النصوص المقترحة', 'Try it': 'جرّبه', 'Write like a customer. Nothing is sent to anyone; it uses what’s on this page, saved or not.': 'اكتب كأنك عميل. مفيش حاجة بتتبعت لحد؛ بيستخدم اللي في الصفحة دي، محفوظ أو لأ.', 'Send': 'إرسال', 'Start over': 'ابدأ من جديد', 'e.g. بكام الكارت؟': 'مثلًا: بكام الكارت؟', 'Sends the answer': 'يبعت الرد', 'Hands the chat to the team': 'يحوّل المحادثة للفريق', 'Button': 'الزرار', 'Answer': 'الرد', 'Message before handing over (optional)': 'رسالة قبل التحويل (اختياري)', 'Keywords (comma between them)': 'الكلمات المفتاحية (بينهم فاصلة)', 'Up': 'لفوق', 'Down': 'لتحت', 'Remove': 'حذف', 'Handed to the team: the chat now waits for a person, who gets the Telegram alert.': 'اتحوّلت للفريق: المحادثة دلوقتي مستنية حد من الفريق، واللي ماسكها بيوصله تنبيه تيليجرام.', 'No reply needed (a thank-you or a sticker).': 'مش محتاجة رد (شكر أو ملصق).', 'The bot doesn’t answer this.': 'الرد الآلي مش بيرد على دي.', 'The team has this chat now, so the bot stays quiet.': 'المحادثة مع الفريق دلوقتي، فالرد الآلي ساكت.', '🤖 Bot': '🤖 الرد الآلي', 'Bot': 'الرد الآلي', 'The bot is answering this chat': 'الرد الآلي بيرد على المحادثة دي', 'The bot is answering this chat. Writing here takes it over.': 'الرد الآلي بيرد على المحادثة دي. لو كتبت هنا هتستلمها انت.', 'Put back the suggested texts and menu? Your changes on this page are replaced (nothing is saved until you press Save).': 'ترجع النصوص والقائمة المقترحة؟ تعديلاتك في الصفحة دي هتتبدّل (مفيش حاجة بتتحفظ غير لما تدوس حفظ).', 'Chat bot saved · it answers new chats now': 'تم حفظ الرد الآلي · بيرد على المحادثات الجديدة دلوقتي', 'Chat bot saved · it’s off': 'تم حفظ الرد الآلي · متوقف', 'Every menu item needs a button in Arabic and in English.': 'كل اختيار في القائمة محتاج زرار بالعربي وبالإنجليزي.', 'Add at least one menu item.': 'أضف اختيار واحد على الأقل في القائمة.',
    // Order updates on WhatsApp
    'Looks up their orders': 'يدوّر على طلباته', 'When it can’t find their orders, it asks': 'لو مالقاش طلباته، بيسأل', 'Order updates on WhatsApp': 'تحديثات الطلبات على واتساب', 'The customer hears about their order without anyone writing, from Bosta’s updates and the status you set. While their chat is open (they wrote in the last 24 hours) it’s a normal message and free. Otherwise WhatsApp only allows an approved template, which Meta charges for, so that has its own switch.': 'العميل بيعرف حالة طلبه من غير ما حد يكتب، من تحديثات بوسطة والحالة اللي بتحطها. لو المحادثة مفتوحة (كتب في آخر 24 ساعة) بتروح رسالة عادية ومجانية. غير كده واتساب بيسمح بس برسالة قالب معتمد وMeta بتحاسب عليها، فليها اختيار لوحدها.', 'WhatsApp isn’t connected yet, so nothing is sent.': 'واتساب لسه مش متوصل، فمفيش حاجة بتتبعت.', 'sent': 'اتبعتت', 'not sent': 'ماتبعتتش', 'Send order updates on WhatsApp': 'ابعت تحديثات الطلبات على واتساب', 'Update': 'التحديث', 'Template (Arabic · English)': 'القالب (عربي · إنجليزي)', 'With the Bosta tracking link and what to pay on delivery.': 'مع رابط تتبع بوسطة والمبلغ المطلوب عند الاستلام.', 'Keep your phone close, the courier will call.': 'خلي موبايلك جنبك، المندوب هيكلمك.', 'Delivery attempt failed': 'محاولة توصيل فشلت', 'Reply with a time or address; their answer goes to the team.': 'يرد بالوقت أو العنوان المناسب؛ رده بيروح للفريق.', 'Only as a template: an open chat already gets the review request.': 'كقالب بس: المحادثة المفتوحة بيوصلها طلب التقييم أصلًا.', 'Also when the chat is closed, as an approved template (Meta charges per message)': 'كمان لو المحادثة مقفولة، كقالب معتمد (Meta بتحاسب على كل رسالة)', 'Templates not approved yet: Settings → WhatsApp → Message templates → Submit to Meta.': 'القوالب اللي لسه مش معتمدة: الإعدادات ← واتساب ← قوالب الرسائل ← إرسال لـ Meta.', 'Save order updates': 'حفظ تحديثات الطلبات', 'Order updates saved': 'تم حفظ تحديثات الطلبات', 'Latest': 'الأحدث', 'Sent as template': 'اتبعتت كقالب', 'Not sent': 'ماتبعتتش', '📦 Order update': '📦 تحديث الطلب', 'No WhatsApp number on the order': 'مفيش رقم واتساب على الطلب', 'The review request covers it': 'طلب التقييم بيغطيها', 'Chat closed (templates are off)': 'المحادثة مقفولة (القوالب متوقفة)', 'Template not approved by Meta yet': 'القالب لسه مش معتمد من Meta', 'No tracking number for the template’s button': 'مفيش رقم تتبع لزرار القالب', 'Out for delivery already': 'خرج للتوصيل بالفعل',
    // Automatic messages
    'Automatic messages': 'الرسايل التلقائية', 'Messages that go out by themselves, each with its own switch. Each one is marked in the chat (⏰ 🌙 🛒 🔁) so the team sees what was sent.': 'رسايل بتتبعت لوحدها، كل واحدة ليها زرار تشغيل. كل رسالة عليها علامة في المحادثة (⏰ 🌙 🛒 🔁) عشان الفريق يشوف اتبعت إيه.', 'follow-ups': 'متابعة', 'after-hours replies': 'رد خارج المواعيد', 'cart reminders': 'تذكير بالسلة', 'reorder reminders': 'تذكير بإعادة الطلب', '⏰ Follow up customers who go quiet': '⏰ تابع العملاء اللي سكتوا', 'After we sent prices, a product or the shop’s link and the customer didn’t answer: one friendly nudge, always inside the free 24 hours. Not if they ordered or the lead is Won or Lost.': 'بعد ما بعتنا أسعار أو منتج أو رابط المتجر والعميل مردش: رسالة متابعة واحدة لطيفة، دايمًا جوه الـ 24 ساعة المجانية. مش بتتبعت لو طلب أو لو العميل المحتمل اتقفل (Won أو Lost).', 'Hours after our last message': 'عدد الساعات بعد آخر رسالة لينا', 'Also chats the team answered (not only the bot’s)': 'كمان المحادثات اللي الفريق رد عليها (مش بس الرد الآلي)', 'Message': 'الرسالة', '🌙 After-hours reply': '🌙 رد خارج مواعيد العمل', 'A message for the team outside working hours gets this reply (once every 12 hours), so nobody waits in silence. Chats the bot answers don’t need it.': 'الرسالة اللي للفريق خارج مواعيد العمل بياخد صاحبها الرد ده (مرة كل 12 ساعة)، عشان محدش يستنى من غير رد. المحادثات اللي الرد الآلي بيرد عليها مش محتاجاه.', '{hours} becomes your hours.': '{hours} بتتحول لمواعيد عملك.', 'Cairo time now:': 'الوقت في القاهرة دلوقتي:', 'Sun': 'الأحد', 'Mon': 'الاتنين', 'Tue': 'التلات', 'Wed': 'الأربع', 'Thu': 'الخميس', 'Fri': 'الجمعة', 'Sat': 'السبت', 'Opens at': 'بيفتح الساعة', 'Closes at': 'بيقفل الساعة', '🛒 Remind abandoned checkouts': '🛒 فكّر اللي سابوا الدفع', '30 minutes after someone leaves checkout without ordering: an email with the “complete your order” link (their cart as they left it), and WhatsApp while their chat is open. The team’s follow-up in Leads moves to the next day.': 'بعد 30 دقيقة من خروج حد من صفحة الدفع من غير ما يطلب: إيميل فيه رابط «كمّل طلبك» (والسلة زي ما سابها)، وواتساب لو محادثته مفتوحة. متابعة الفريق في العملاء المحتملين بتتأجل لليوم اللي بعده.', 'Also on WhatsApp when the chat is closed, as a template (Meta charges per message)': 'كمان على واتساب لو المحادثة مقفولة، كقالب (Meta بتحاسب على كل رسالة)', '🔁 Reorder reminders': '🔁 تذكير بإعادة الطلب', 'This many days after delivery, customers who bought from these categories get an email with the product’s link (daytime only), unless they already ordered again. Leave empty for categories that don’t run out.': 'بعد عدد الأيام ده من التسليم، العملاء اللي اشتروا من الأقسام دي بيوصلهم إيميل برابط المنتج (بالنهار بس)، إلا لو طلبوا تاني. سيب الخانة فاضية للأقسام اللي مش بتخلص.', '(days)': '(أيام)', 'Also on WhatsApp (a template when the chat is closed; Meta charges per message)': 'كمان على واتساب (قالب لو المحادثة مقفولة؛ Meta بتحاسب على كل رسالة)', 'Save automatic messages': 'حفظ الرسايل التلقائية', 'Automatic messages saved': 'تم حفظ الرسايل التلقائية', 'Pick at least one working day.': 'اختار يوم عمل واحد على الأقل.', 'Working hours start and end at the same time.': 'مواعيد العمل بتبدأ وبتخلص في نفس الوقت.', '⏰ Follow-up': '⏰ متابعة', '🌙 After hours': '🌙 خارج المواعيد', '🛒 Cart reminder': '🛒 تذكير بالسلة', '🔁 Reorder reminder': '🔁 تذكير بإعادة الطلب', 'Cart reminder': 'تذكير بالسلة', 'Reorder reminder': 'تذكير بإعادة الطلب',
    // Chat insights
    'Chat insights': 'تحليل المحادثات', 'What customers ask, which chats turn into orders, and where we lose them. From the chats, the bot and the orders (no AI).': 'العملاء بيسألوا عن إيه، أنهي محادثات بتتحول لطلبات، وبنخسرهم فين. من المحادثات والرد الآلي والطلبات (من غير ذكاء اصطناعي).', 'Download Excel': 'تحميل Excel', 'new customers': 'عميل جديد', 'Ordered': 'طلبوا', 'Answered by the bot alone': 'ردّ عليهم الرد الآلي لوحده', 'Team’s first reply (median)': 'أول رد من الفريق (المتوسط)', 'quiet after the price': 'سكتوا بعد السعر', 'Top questions': 'أكتر الأسئلة', 'Menu items customers tapped, or the same question typed (the bot’s keywords). How many of those chats ordered.': 'الاختيارات اللي العملاء داسوا عليها، أو نفس السؤال مكتوب (بالكلمات المفتاحية للرد الآلي). وكام محادثة منهم طلبت.', 'Question': 'السؤال', 'What customers write most': 'أكتر حاجات العملاء بيكتبوها', 'Their own words, counted once per chat. New questions show up here before they’re in the bot’s menu.': 'كلامهم هما، بيتحسب مرة واحدة في كل محادثة. الأسئلة الجديدة بتظهر هنا قبل ما تتضاف لقائمة الرد الآلي.', 'Single words': 'كلمات لوحدها', 'Reply speed and buying': 'سرعة الرد والشراء', 'How fast the team first answered, and how many of those chats ordered.': 'الفريق ردّ أول مرة بسرعة قد إيه، وكام محادثة منهم طلبت.', 'First reply': 'أول رد', 'Under 5 min': 'أقل من 5 دقايق', '5–30 min': '5–30 دقيقة', '30 min – 2 h': '30 دقيقة – ساعتين', 'Over 2 hours': 'أكتر من ساعتين', 'Bot only': 'الرد الآلي بس', 'No reply from the team': 'الفريق مردش', 'Quiet after the price': 'سكتوا بعد السعر', 'Got prices or a product, didn’t answer for a day, no order yet. Worth a message or a call.': 'خدوا الأسعار أو منتج، ومردوش من يوم، ولسه ماطلبوش. يستاهلوا رسالة أو مكالمة.', '⏰ follow-up sent': '⏰ اتبعتت متابعة', 'Open chat': 'افتح المحادثة', 'Busy hours': 'أوقات الزحمة', 'Customer messages by day and hour (Cairo). Have someone online at the dark times.': 'رسايل العملاء حسب اليوم والساعة (القاهرة). خلي حد متاح في الأوقات الغامقة.', 'By app': 'حسب التطبيق', 'App': 'التطبيق', 'Order value': 'قيمة الطلبات', 'By ad': 'حسب الإعلان', 'Chats that came from an ad, and how many ordered.': 'المحادثات اللي جت من إعلان، وكام منهم طلب.', 'By team member': 'حسب الموظف', 'First reply (median)': 'أول رد (المتوسط)', 'Why chats went to the team': 'ليه المحادثات اتحولت للفريق', 'Reason': 'السبب', 'Tapped “Talk to us”': 'داس «كلّم فريقنا»', 'Asked for a person': 'طلب حد من الفريق', 'Not understood twice': 'متفهمش مرتين', 'Sent a voice note': 'بعت فويس', 'Sent a photo': 'بعت صورة', 'Sent a video': 'بعت فيديو', 'Sent a file': 'بعت ملف', 'Sent a location': 'بعت لوكيشن', 'Order number not found': 'رقم الطلب مش موجود', 'Tapped a menu item': 'داس على اختيار', 'Asked about their order': 'سأل عن طلبه', 'Weekly report on Telegram to owners and managers (Saturday 10:00)': 'تقرير أسبوعي على تيليجرام للملاك والمديرين (السبت 10:00)', 'Weekly report on': 'التقرير الأسبوعي شغال', 'Weekly report off': 'التقرير الأسبوعي متوقف', 'Summary': 'الملخص', 'Started': 'البداية', 'Messages': 'الرسايل', 'Asked about': 'سأل عن', 'Products sent': 'منتجات اتبعتت', 'Price sent': 'اتبعت السعر', 'Handed over': 'اتحولت للفريق', 'Automatic': 'تلقائي', 'Waiting for us': 'مستني ردنا', 'Quiet after price': 'سكت بعد السعر', 'With the bot': 'مع الرد الآلي', 'Talking': 'في محادثة',
    // Chat bot: WhatsApp buttons
    'WhatsApp: buttons right in the chat (WhatsApp allows 3: the first two menu items and “More options”), instead of one Menu button': 'واتساب: أزرار ظاهرة في المحادثة على طول (واتساب بيسمح بـ 3: أول اختيارين في القائمة و«اختيارات تانية»)، بدل زرار قائمة واحد', '“More options” button (WhatsApp)': 'زرار «اختيارات تانية» (واتساب)',
    // Chat bot: smarter
    'Show “typing…” and wait a moment before answering, like a person': 'إظهار «بيكتب…» والانتظار لحظة قبل الرد، زي أي شخص', 'Messages it didn’t understand': 'رسايل ماقدرش يفهمها', 'What customers wrote when the bot had to say “I didn’t get that” (last 60 days). Add one to a menu item and the bot understands it next time; then press Save.': 'اللي العملاء كتبوه لما الرد الآلي قال «معلش مافهمتش» (آخر 60 يوم). أضفه لاختيار في القائمة والرد الآلي هيفهمه المرة الجاية؛ وبعدين دوس حفظ.', 'Add as keyword': 'أضفها ككلمة مفتاحية', 'Choose the menu item first': 'اختار الاختيار من القائمة الأول', 'Added — press Save': 'اتضافت — دوس حفظ', 'It recognised a product in the message.': 'فهم إن الرسالة عن منتج.',
    // Chat bot: hidden answers
    'Hidden (answers when typed, no button)': 'مخفي (بيرد لما يتكتب، من غير زرار)', 'At most 10 menu buttons (WhatsApp’s limit). Make some of them hidden: they still answer when typed.': 'أقصى حاجة 10 أزرار في القائمة (حد واتساب). خلّي بعضها مخفي: هيفضل يرد لما العميل يكتبه.', 'Add at least one menu item that shows as a button.': 'أضف اختيار واحد على الأقل يظهر كزرار.',
    // Chat bot: AI answers
    '🧠 Answered by AI (Claude Haiku).': '🧠 الرد من الذكاء الاصطناعي (Claude Haiku).', 'AI': 'ذكاء اصطناعي', 'Paused: monthly limit reached': 'متوقف: وصل للحد الشهري', '✓ Answering': '✓ شغّال', 'When the menus and keywords don’t understand a message, Claude reads the chat and answers in one to three short lines from your products, prices and the answers above. When it doesn’t know, or the customer wants a person, a design, a big quantity or has a problem, it hands the chat to the team. Phone numbers and emails are removed before the chat is sent to Anthropic.': 'لما القوائم والكلمات المفتاحية ماتفهمش رسالة، Claude بيقرا المحادثة ويرد في سطر لـ 3 سطور قصيرة من منتجاتك وأسعارك والردود اللي فوق. لو مايعرفش، أو العميل عايز حد من الفريق أو تصميم أو كمية كبيرة أو عنده مشكلة، بيحوّل المحادثة للفريق. أرقام التليفونات والإيميلات بتتشال قبل ما المحادثة تتبعت لـ Anthropic.', 'Server PHP version': 'نسخة PHP على السيرفر', 'OK': 'تمام', 'Needs 8.1 or newer: cPanel → MultiPHP Manager': 'محتاج 8.1 أو أحدث: cPanel ← MultiPHP Manager', 'AI library (api/lib/vendor)': 'مكتبة الذكاء الاصطناعي (api/lib/vendor)', 'Installed': 'متثبتة', 'Not on the server yet': 'لسه مش على السيرفر', 'Anthropic API key (api/config.local.php → anthropic)': 'مفتاح Anthropic API (api/config.local.php ← anthropic)', 'Set': 'موجود', 'Missing': 'ناقص', 'answers': 'رد', 'errors': 'أخطاء', 'Monthly limit (US$)': 'الحد الشهري (دولار)', 'Save AI settings': 'حفظ إعدادات الذكاء الاصطناعي', 'AI settings saved': 'تم حفظ إعدادات الذكاء الاصطناعي', 'At the limit the AI pauses until next month and the bot carries on without it. Set a spend limit in console.anthropic.com too.': 'لما يوصل للحد بيقف لحد الشهر الجاي والرد الآلي بيكمل من غيره. حط حد للصرف في console.anthropic.com كمان.', 'e.g. عندي كافيه صغير ومحتاج حاجة الناس تقيّم بيها': 'مثلًا: عندي كافيه صغير ومحتاج حاجة الناس تقيّم بيها', 'Test with a question': 'جرّبه بسؤال', 'Asking Claude…': 'جارٍ سؤال Claude…', 'It would hand this chat to the team.': 'كان هيحوّل المحادثة للفريق.', 'Product:': 'المنتج:', 'The AI passed it to the team': 'الذكاء الاصطناعي حوّلها للفريق',
    // Chat bot: ads
    'Most chats start from an ad, with a ready-made question (“سعر الباكدج؟”, “الأسعار والمقاسات”). The first answer is the ad’s product: its photo, every size with its price, the offer below, and “which size?”. Choose the product of each ad (else the bot reads it from the ad’s text when it can), and write the ad’s offer.': 'أغلب المحادثات بتبدأ من إعلان بسؤال جاهز («سعر الباكدج؟»، «الأسعار والمقاسات»). أول رد بيكون منتج الإعلان: صورته، وكل مقاس بسعره، والعرض اللي تحت، و«تحب أنهي مقاس؟». اختار منتج كل إعلان (وإلا الرد الآلي بيقراه من نص الإعلان لو يقدر)، واكتب عرض الإعلان.', 'Offer': 'العرض', 'chats': 'محادثة', 'Order request in the chat': 'طلب من الشات',
    // Chat insights: funnel
    'Sales funnel': 'مسار البيع', 'How many chats got to each step. The biggest drop is where customers are lost.': 'كام محادثة وصلت لكل خطوة. أكبر نزول هو المكان اللي بنخسر فيه العملاء.', 'Saw a price or a product': 'شاف سعر أو منتج', 'Started ordering': 'بدأ يطلب', 'Sent an order request in the chat': 'بعت طلب في الشات',
  };

  var PAT = [
    // dashboard
    [/^Hello (.+?) — here’s (your work in )?the last (\d+) days\.$/, function (m, a, y, d) { return 'أهلًا ' + a + ' — ' + (y ? 'هذا عملك في' : 'هذه نظرة على') + ' آخر ' + n(d, DAYS) + '.'; }],
    [/^(\d+) days$/, function (m, d) { return n(d, DAYS); }],
    [/^My orders · (.+)$/, function (m, a) { return 'طلباتي · ' + a; }], [/^My sales · (.+)$/, function (m, a) { return 'مبيعاتي · ' + a; }],
    [/^My delivered · (.+)$/, function (m, a) { return 'ما تم تسليمه · ' + a; }], [/^Team this month · (.+)$/, function (m, a) { return 'الفريق هذا الشهر · ' + a; }],
    [/^(\d+) cancelled or returned$/, '$1 ملغي أو مرتجع'], [/^avg (.+)$/, 'المتوسط $1'], [/^last (\d+) days, excl\. cancelled$/, function (m, d) { return 'آخر ' + n(d, DAYS) + '، بدون الملغي'; }],
    [/^Customers’ names and photos · (.+)$/, 'أسماء العملاء وصورهم · $1'],
    [/^(\d) of 3 on$/, '$1 من 3 شغالين'],
    [/^(\d+) orders? with a balance →$/, function (m, c) { return n(c, ORD) + ' عليها مبالغ متبقية ←'; }], [/^(\d+) orders marked delivered & paid$/, function (m, c) { return n(c, ORD) + ' تم تسليمها ودفعها'; }],
    [/^(\d+) orders? with a balance$/, function (m, c) { return n(c, ORD) + ' عليها مبالغ متبقية'; }], [/^(.+) waiting ·$/, '$1 في الانتظار ·'],
    [/^Last copy saved (.+)$/, function (m, a) { return 'آخر نسخة حُفظت ' + (split(a) || a); }], [/^(\d+)% margin$/, 'هامش $1%'],
    [/^from (.+) sales − (.+) cost$/, 'من مبيعات $1 − تكلفة $2'],
    [/^Covers (\d+)% of sales\. Add cost prices to the remaining products for a full picture\.$/, 'يغطي $1% من المبيعات. أضف أسعار التكلفة لباقي المنتجات لصورة كاملة.'],
    [/^(\d+) leads?$/, function (m, c) { return n(c, ['عميل واحد', 'عميلان', 'عملاء', 'عميلًا']); }], [/^won · (\d+)%$/, 'تم البيع · $1%'],
    [/^(\d+) pcs$/, '$1 قطعة'], [/^(-?\d+) left$/, 'متبقي $1'], [/^(\d+) orders?$/, function (m, c) { return n(c, ORD); }],
    [/^(\d+)% of target · (.+) to go$/, '$1% من الهدف · متبقي $2'],
    [/^(\d+(?:\.\d+)?)% of (.+) delivered$/, '$1% من $2 تم تسليمها'],
    [/^(\d+(?:\.\d+)?)% of (.+)$/, '$1% من $2'], [/^(\d+) orders? delivered$/, function (m, c) { return n(c, ORD) + ' تم تسليمها'; }], [/^without shipping$/, 'بدون الشحن'],
    [/^(\d+) orders? taken$/, function (m, c) { return n(c, ORD); }], [/^(\d+) cancelled \/ returned$/, '$1 ملغي / مرتجع'], [/^−(.+) returned$/, '−$1 مرتجع'],
    [/^(Returned|Cancelled) (.+)$/, function (m, s, d) { return (s === 'Returned' ? 'مرتجع ' : 'ملغي ') + d; }], [/^(delivered|ordered) (.+)$/, function (m, s, d) { return (s === 'delivered' ? 'تم التسليم ' : 'تاريخ الطلب ') + d; }],
    [/^\+ (.+) shipping$/, '+ $1 شحن'],
    [/^salaries (.+)$/, 'المرتبات $1'], [/^Approve (.+)$/, 'موافقة على $1'], [/^Approved · (\d+) draft products$/, 'تمت الموافقة · $1 منتج كمسودة'], [/^Approved · (.+)% commission$/, 'تمت الموافقة · عمولة $1%'], [/^Last message result · (.+)$/, 'نتيجة آخر رسالة · $1'],
    [/^It was for another number(.*), like the sample from Meta’s Test button, so no chat was made\. Send a real message to your business number\.$/, 'كانت لرقم تاني$1، زي العينة من زرار Test في ميتا، فمفيش محادثة اتعملت. ابعت رسالة حقيقية لرقم البيزنس.'], [/^Message from Meta rejected · (.+)$/, 'رسالة من ميتا اترفضت · $1'], [/^(\d+)h (\d+)m$/, '$1 س $2 د'], [/^(\d+)m$/, '$1 د'], [/^(\d+) devices? in use$/, '$1 جهاز مستخدم'], [/^(\d+) signed out$/, '$1 تم تسجيل خروجه'], [/^Last used (.+)$/, 'آخر استخدام $1'], [/^first (.+)$/, 'أول مرة $1'], [/^(\d+) sign-ins?$/, '$1 تسجيل دخول'],
    [/^Phones and computers (.+) signed in from\. Android shows the exact model; iPhones only show the likely models \(Apple hides it\)\.$/, 'الموبايلات والكمبيوترات اللي $1 سجل منها. أندرويد بيظهر الموديل بالظبط؛ الآيفون بيظهر الموديلات المحتملة بس (أبل بتخفيه).'],
    [/^Sign (.+) out on this device\? They can sign in again with their password\. To stop them completely, untick “Can sign in”\.$/, 'تسجيل خروج $1 من الجهاز ده؟ يقدر يسجل دخول تاني بكلمة السر. لو عايز توقفه نهائيًا، شيل علامة “يمكنه تسجيل الدخول”.'], [/^View products \((\d+)\) →$/, 'عرض المنتجات ($1) ←'], [/^⚠ (\d+) out of stock$/, '⚠ $1 نفد من المخزن'], [/^(\d+) low stock$/, '$1 مخزون قليل'], [/^(\d+) hidden$/, '$1 مخفي'],
    [/^Showing (\d+) of (\d+) ·$/, 'عرض $1 من $2 ·'], [/^(.+) \((\d+)\)$/, function (m, a, c) { var t = tr(a, true); return t ? t + ' (' + c + ')' : null; }], [/^(\d+) sizes$/, '$1 مقاسات'], [/^(\d+) entr(?:y|ies)$/, '$1 بند'], [/^Where the money went · (.+)$/, 'المصروفات راحت فين · $1'], [/^Nothing written down for (.+) yet\. Press “Add expense”\.$/, 'لسه مفيش مصروفات مسجلة في $1. اضغط “إضافة مصروف”.'],
    [/^paid (.+) this month$/, 'اتدفع $1 الشهر ده'], [/^(.+) this month$/, '$1 هذا الشهر'], [/^Supplier: (.+)$/, 'المورد: $1'], [/^Order (WTS-\d+)$/, 'طلب $1'], [/^by (.+)$/, 'بواسطة $1'],
    [/^New bill · (.+)$/, 'فاتورة جديدة · $1'], [/^Pay (.+)$/, 'دفع لـ $1'], [/^(.+) · statement$/, '$1 · كشف حساب'], [/^last (\d+) days · $/, function (m, d) { return 'آخر ' + n(d, DAYS) + ' · '; }],
    [/^View suppliers →$/, 'الموردين ←'], [/^You owe (.+)\.$/, 'عليك $1.'], [/^My commission · (.+)$/, function (m, a) { return 'عمولتي · ' + a; }], [/^(.+) delivered$/, '$1 تم تسليمها'], [/^(.+) more on the way$/, '$1 أخرى في الطريق'], [/^salary (.+) \+ commission$/, 'المرتب $1 + العمولة'],
    // orders
    [/^(\d+) shown$/, 'عدد الطلبات: $1'], [/^(\d+) open orders$/, function (m, c) { return n(c, ORD) + ' مفتوحة'; }], [/^only orders credited to you$/, 'طلباتك فقط'],
    [/^(\d+) selected$/, 'تم تحديد $1'], [/^Select (.+)$/, 'تحديد $1'], [/^(\d+) of (\d+) shipments updated$/, 'تم تحديث $1 من $2 شحنة'],
    [/^All (\d+) open shipments are up to date$/, 'كل الشحنات المفتوحة ($1) محدّثة'], [/^Deleted (.+)$/, 'تم حذف $1'],
    [/^(.+) paid · refund\?$/, 'مدفوع $1 · استرداد؟'], [/^Deposit · (.+) due$/, 'عربون · متبقي $1'], [/^(.+) due$/, 'متبقي $1'], [/^◐ (.+) due$/, '◐ متبقي $1'],
    [/^(.+) to collect$/, '$1 للتحصيل'], [/^Paid (.+)$/, 'المدفوع $1'], [/^Total (.+)$/, 'الإجمالي $1'],
    [/^📎 (\d+) files?$/, function (m, c) { return '📎 ' + n(c, ['ملف واحد', 'ملفان', 'ملفات', 'ملفًا']); }], [/^Moved to (.+)$/, function (m, a) { return 'تم النقل إلى ' + (tr(a) || a); }],
    [/^Move back to (.+)$/, function (m, a) { return 'رجوع إلى ' + (tr(a) || a); }],
    [/^Delete (\d+) orders? for good\?\n\n([\s\S]*)\n\nUse this only for test or mistaken orders\. Stock goes back, their payments are removed, and any Bosta shipment still open is cancelled\. This can’t be undone\.$/,
      function (m, c, l) { return 'حذف ' + n(c, ORD) + ' نهائيًا؟\n\n' + l + '\n\nاستخدم هذا للطلبات التجريبية أو الخاطئة فقط. المخزون يرجع، والمدفوعات تُحذف، وأي شحنة بوسطة مفتوحة تُلغى. لا يمكن التراجع.'; }],
    [/^Create (\d+) Bosta shipments?$/, function (m, c) { return 'إنشاء ' + n(c, SHIP) + ' بوسطة'; }],
    [/^Each order uses the customer’s saved area and address, and collects its full order total in cash\. Orders without an area will be skipped — open them to choose one\.(?: (\d+) already shipped order\(s\) are left out\.)?$/,
      function (m, c) { return 'كل طلب يستخدم منطقة وعنوان العميل المحفوظين، ويحصّل المبلغ المتبقي نقدًا. الطلبات بدون منطقة سيتم تخطيها — افتحها لاختيار المنطقة.' + (c ? ' تم استبعاد ' + n(c, ORD) + ' مشحونة بالفعل.' : ''); }],
    [/^🖨 Print (\d+) waybills?$/, '🖨 طباعة $1 بوليصة'], [/^(\d+) shipments? created$/, function (m, c) { return 'تم إنشاء ' + n(c, SHIP); }],
    [/^· collect (.+)$/, '· تحصيل $1'], [/^Updated (.+) · status changes arrive automatically$/, 'آخر تحديث $1 · تغييرات الحالة تصل تلقائيًا'],
    [/^General \/ not sure \((.*)\)$/, 'عام / غير متأكد ($1)'], [/^Shipment created · #(.+)$/, 'تم إنشاء الشحنة · #$1'], [/^Bosta: (.+)$/, function (m, a) { return 'بوسطة: ' + (tr(a) || a); }],
    [/^Cancel Bosta shipment (.+)\? The courier won’t pick it up\.$/, 'إلغاء شحنة بوسطة $1؟ المندوب لن يستلمها.'], [/^🚚 (.+)$/, function (m, a) { var t = tr(a); return t ? '🚚 ' + t : null; }],
    [/^Order (WTS-\d+)$/, 'الطلب $1'], [/^Placed (.+)$/, 'تاريخ الطلب $1'], [/^Source: (.+)$/, function (m, a) { return 'المصدر: ' + (tr(a) || a); }],
    [/^credited to (.+)$/, 'محسوب لـ $1'], [/^entered by (.+)$/, 'سجّله $1'], [/^Promo (\S+)$/, 'كود الخصم $1'], [/^Files(?: \((\d+)\))?$/, function (m, c) { return 'الملفات' + (c ? ' (' + c + ')' : ''); }],
    [/^Remove (.+)\?$/, 'حذف $1؟'],
    // new order
    [/^Auto: (.+)$/, 'تلقائي: $1'], [/^(.+) each$/, '$1 للقطعة'], [/^(\d+) × (.+) = (.+) \((.+) each\)$/, '$1 × $2 = $3 ($4 للقطعة)'],
    [/^(-?\d+) in stock$/, 'متوفر $1'], [/^(.+) \/ month$/, function (m, a) { return (tr(a, true) || a) + ' / شهريًا'; }], [/^from (.+)$/, function (m, a) { return 'من ' + (tr(a, true) || a); }], [/^(.+) \(\+(.+) (each|once)\)$/, function (m, l, p, k) { return l + ' (+' + p + (k === 'once' ? ' مرة واحدة' : ' للقطعة') + ')'; }],
    [/^(\d+) earlier orders?$/, function (m, c) { return n(c, ['طلب واحد سابق', 'طلبان سابقان', 'طلبات سابقة', 'طلبًا سابقًا']); }], [/^(.+) \((owner|manager|sales|staff|telesales)\)$/, function (m, a, r) { return a + ' (' + D[r] + ')'; }],
    [/^(\d+) item\(s\) from the quote are no longer in the catalog — add them again$/, '$1 منتج من عرض السعر لم يعد في الكتالوج — أضفه مرة أخرى'],
    [/^Edit quote (.*)$/, 'تعديل عرض السعر $1'], [/^Quote (.+) saved$/, 'تم حفظ عرض السعر $1'], [/^Order (.+) created$/, 'تم إنشاء الطلب $1'],
    // products
    [/^(\d+) products$/, function (m, c) { return n(c, ['منتج واحد', 'منتجان', 'منتجات', 'منتجًا']); }], [/^(\d+) categories$/, function (m, c) { return n(c, ['فئة واحدة', 'فئتان', 'فئات', 'فئة']); }],
    [/^(\d+) photos?$/, function (m, c) { return n(c, ['صورة واحدة', 'صورتان', 'صور', 'صورة']); }], [/^(\d+) sizes$/, function (m, c) { return n(c, ['مقاس واحد', 'مقاسان', 'مقاسات', 'مقاسًا']); }],
    [/^Delete "(.+)" and its photos\? This cannot be undone\. Tip: set status to Archived to hide it instead\.$/, 'حذف "$1" وصوره؟ لا يمكن التراجع. نصيحة: اجعل الحالة "مؤرشف" لإخفائه بدلًا من الحذف.'],
    [/^Upload failed\. (Photos|Files) must be under (.+)\.?$/, function (m, k, s) { return 'فشل الرفع. ' + (k === 'Photos' ? 'الصور' : 'الملفات') + ' يجب أن تكون أقل من ' + s; }],
    // leads, quotes, customers
    [/^! Overdue · (.+)$/, '! متأخر · $1'], [/^WhatsApp (.+)$/, 'واتساب $1'], [/^\+ (\d+) more in the List view$/, '+ $1 آخرين في عرض القائمة'],
    [/^This number or email already belongs to “(.+)” \((.+)\)(.*)$/, function (m, a, s, r) { return 'هذا الرقم أو الإيميل مسجّل بالفعل لـ "' + a + '" (' + (tr(s) || s) + ')' + r; }],
    [/^Free replies for about 1 more hour$/, 'الرد مجاني لمدة ساعة تقريبًا'], [/^Free replies for about (\d+) more hours$/, 'الرد مجاني لمدة $1 ساعة تقريبًا'],
    [/^Chat given to (.+)$/, 'تم إسناد المحادثة إلى $1'], [/^Sending (\d+) files…$/, function (m, c) { return 'جارٍ إرسال ' + c + ' ملفات…'; }], [/^(\d+) files sent$/, function (m, c) { return 'تم إرسال ' + c + ' ملفات'; }], [/^Sending (.+)…$/, 'جارٍ إرسال $1…'], [/^Reacted (.+)$/, 'تفاعل بـ $1'], [/^Ad ID (.+)$/, 'رقم الإعلان $1'],
    [/^(.+) \(away\)$/, '$1 (غير متاح)'], [/^📣 From ad:$/, '📣 من إعلان:'], [/^⏱ (\d+) min$/, '⏱ $1 د'], [/^⏱ (\d+) h$/, '⏱ $1 س'], [/^⏱ (\d+) d$/, '⏱ $1 ي'],
    [/^(\d+)% of answered quotes$/, '$1% من العروض التي تم الرد عليها'], [/^(\d+)% win rate$/, 'نسبة النجاح $1%'], [/^(.+) waiting for an answer$/, '$1 في انتظار الرد'],
    [/^No (draft|sent|accepted|declined|expired) quotes\.$/, function (m, s) { return 'لا توجد عروض أسعار (' + D[s[0].toUpperCase() + s.slice(1)] + ').'; }],
    [/^Created (.+?)(?: by (.+))?$/, function (m, a, b) { return 'أُنشئ ' + a + (b ? ' بواسطة ' + b : ''); }], [/^sent (.+)$/, 'أُرسل $1'], [/^valid until (.+)$/, 'صالح حتى $1'],
    [/^Quote (\S+)$/, 'عرض السعر $1'], [/^Delete quote (.+)\?$/, 'حذف عرض السعر $1؟'], [/^since (.+)$/, 'منذ $1'],
    [/^(\d+) customers$/, function (m, c) { return n(c, ['عميل واحد', 'عميلان', 'عملاء', 'عميلًا']); }], [/^(\d+) with a shop account$/, '$1 لديهم حساب'],
    [/^(\d+) ordered more than once$/, '$1 طلبوا أكثر من مرة'], [/^your orders only$/, 'طلباتك فقط'],
    // promos
    [/^Min\. (.+)$/, 'الحد الأدنى $1'], [/^Max (\d+) uses$/, 'أقصى $1 استخدام'], [/^Until (.+)$/, 'حتى $1'], [/^Starts (.+)$/, 'يبدأ $1'], [/^Promo code (\S+)$/, 'كود الخصم $1'],
    [/^EGP ([\d,]+) off$/, 'خصم $1 ج.م'], [/^([\d.]+)% off$/, 'خصم $1%'], [/^Delete promo code (.+)\?$/, 'حذف كود الخصم $1؟'],
    [/^The customer pays no delivery fee on orders of (.+) or more\.$/, 'العميل لا يدفع رسوم توصيل على الطلبات من $1 فأكثر.'],
    [/^On an (.+) order the customer saves (.+)\.$/, 'على طلب بقيمة $1 يوفر العميل $2.'],
    [/^There is already a promo code called (.+)$/, 'يوجد بالفعل كود خصم باسم $1'], [/^This code needs an order of (.+)$/, 'هذا الكود يحتاج طلبًا بقيمة $1'],
    // backups, team
    [/^A full copy of the database \(orders, leads, products, team\) is saved automatically every day\. The last (\d+) days are kept\.$/, 'يتم حفظ نسخة كاملة من قاعدة البيانات (الطلبات والعملاء والمنتجات والفريق) تلقائيًا كل يوم. يتم الاحتفاظ بآخر $1 يومًا.'],
    [/^of (\d+) days$/, 'من $1 يومًا'], [/^Counting from (.+)$/, 'العدّ من $1'], [/^since (.+)$/, 'من $1'], [/^(\d+) chats? marked read$/, 'تم تحديد $1 محادثة كمقروءة'], [/^New order (WTS-\d+)$/, 'طلب جديد $1'], [/^🛒 New order (WTS-\d+) — open Orders again to see it$/, '🛒 طلب جديد $1 — افتح الطلبات تاني عشان تشوفه'], [/^Test sent to (.+) via (.+)$/, 'تم إرسال التجربة إلى $1 عبر $2'],
    [/^Test sent to (.+) — but you are NOT subscribed to order alerts\. Edit your row and tick “Alert me about new orders”\.$/, 'تم إرسال التجربة إلى $1 — لكنك غير مشترك في تنبيهات الطلبات. عدّل بياناتك وفعّل "أرسل لي الطلبات الجديدة".'],
    [/^(owner|manager|sales|staff|telesales) — (.+)$/, function (m, r, i) { return D[r] + ' — ' + (D[i] || i); }, true],
    [/^Request failed \((\d+)\)$/, 'فشل الطلب ($1)'], [/^Bosta did not return a printable waybill\.(.*)$/, 'بوسطة لم ترسل بوليصة قابلة للطباعة.$1'],
    [/^Could not reach Bosta: (.+)$/, 'تعذّر الوصول لبوسطة: $1'], [/^This order already has a Bosta shipment \((.+)\)\.?$/, 'هذا الطلب له شحنة بوسطة بالفعل ($1).'],
    [/^Choose an option for (.+)$/, 'اختر اختيارًا لـ $1'], [/^(.+): only (\d+) left in stock\.?$/, '$1: متبقي $2 فقط في المخزون.'],
    [/^Lead saved · also updated (.+)$/, 'تم حفظ العميل المحتمل · وتم تحديث $1'],
    [/^Orders updated: (.+)\. (.+) already has a Bosta shipment, so tell Bosta the new number\.$/, 'تم تحديث الطلبات: $1. الطلب $2 له شحنة بوسطة بالفعل، لذلك أبلغ بوسطة بالرقم الجديد.', true],
    [/^Leave empty to use (.+)’s margin \((.+)\)$/, 'اتركه فارغًا لاستخدام هامش $1 ($2)'], [/^([\d.]+)% margin$/, 'هامش $1%'],
    [/^(.+) commission \+ (.+) margin$/, '$1 عمولة + $2 هامش'], [/^Sold ([\d,.]+ ج\.م)$/, 'المباع $1'], [/^brand price ([\d,.]+ ج\.م)$/, 'سعر العلامة $1'], [/^You keep (.+)$/, 'تحتفظ بـ $1'], [/^brand ([\d,.]+ ج\.م)$/, 'العلامة $1'],
    [/^Brand saved · (\d+) product prices updated$/, 'تم حفظ العلامة · تم تحديث أسعار $1 منتج'],
    [/^Example: the brand’s price is (.+) → the shop sells it for (.+)\. You keep (.+) and owe the brand (.+)\.$/, 'مثال: سعر العلامة $1 ← المتجر يبيعه بـ $2. تحتفظ بـ $3 وتدفع للعلامة $4.'],
    [/^(\d+) live of (\d+) products$/, '$1 معروض من $2 منتج'], [/^([\d.]+)% commission$/, 'عمولة $1%'], [/^([\d.]+)% now$/, '$1% حاليًا'],
    [/^Sold in (.+)$/, 'المبيعات في $1'], [/^Items sold in (.+)$/, 'المنتجات المباعة في $1'], [/^(.+) more once delivered$/, '$1 إضافية بعد التسليم'],
    [/^(.+) delivered$/, '$1 تم تسليمه'], [/^(.+) owed$/, '$1 مستحق'], [/^Their share of delivered orders (.+)$/, 'نصيبهم من الطلبات المسلّمة $1'],
    [/^(.+) · statement$/, '$1 · كشف الحساب'], [/^Delete the brand (.+)\?$/, 'حذف العلامة $1؟'], [/^(.+) \(off\)$/, '$1 (متوقفة)'],
    [/^On an item sold for (.+), you keep (.+) and owe the brand (.+)\.$/, 'على منتج بيع بـ $1، تحتفظ بـ $2 وتدفع للعلامة $3.'],
    [/^How it works: (.+)$/, 'طريقة العمل: حدّد علامة كل منتج من المنتجات ← تعديل ← العلامة الشريكة. يظهر شعار العلامة في المتجر مع علامة "شريك رسمي". العمولة نسبة من سعر المنتج؛ رسوم التوصيل وخصومات أكواد الخصم عليك. تُحسب البيعة ضمن مستحقات العلامة عندما يصبح الطلب "تم التسليم".'],
    [/^(.+) →$/, function (m, a) { var t = tr(a); return t ? t + ' ←' : null; }], [/^→ (.+)$/, '← $1'],
    // a status badge: "● Pending", "✓ Delivered"
    [/^([^\w\s]{1,2}) (.+)$/, function (m, ic, a) { var t = tr(a); return t ? ic + ' ' + t : null; }],
  ];

  // "A · B · C": translate the parts we know (statuses, sources, short phrases), keep names and dates.
  function split(key) {
    if (key.indexOf(' · ') < 0 && key.indexOf('· ') !== 0) return null;
    var lead = key.indexOf('· ') === 0 ? '· ' : '';
    var parts = (lead ? key.slice(2) : key).split(' · ');
    var hit = false;
    var out = parts.map(function (p) { var t = p ? tr(p, true) : null; if (t != null) { hit = true; return t; } return p; });
    return hit ? lead + out.join(' · ') : null;
  }

  function tr(s, noSplit) {
    var key = String(s).replace(/[ \t]+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (!key) return null;
    if (key.indexOf('\n') < 0) key = key.replace(/\s+/g, ' ');
    if (Object.prototype.hasOwnProperty.call(D, key)) return D[key];
    // "A · B" lines go part by part, unless a pattern is written for the whole line (has "·" or is marked true).
    var dotted = key.indexOf('· ') >= 0;
    for (var i = 0; i < PAT.length; i++) {
      if (dotted && PAT[i][0].source.indexOf('·') < 0 && !PAT[i][2]) continue;
      var m = key.match(PAT[i][0]);
      if (!m) continue;
      var out = typeof PAT[i][1] === 'function' ? PAT[i][1].apply(null, m) : key.replace(PAT[i][0], PAT[i][1]);
      if (out != null) return out;
    }
    return noSplit ? null : split(key);
  }
  window.WTS_T = function (s) { return AR ? (tr(s) || s) : s; };
  window.WTS_I18N = { lang: lang, ar: AR, set: setLang, t: window.WTS_T };

  function wireToggles() {
    var els = document.querySelectorAll('[data-lang-toggle]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.__wtsLang) continue;
      el.__wtsLang = true;
      el.setAttribute('translate', 'no');
      el.setAttribute('aria-label', AR ? 'Switch to English' : 'التحويل للعربية');
      el.addEventListener('click', function (e) { e.preventDefault(); setLang(AR ? 'en' : 'ar'); });
    }
  }

  var css = '[data-lang-toggle]{cursor:pointer}' +
    '.langbtn{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line,#E4DED5);background:var(--surface,#fff);color:var(--ink,#1C1B19);border-radius:999px;padding:6px 12px;font:inherit;font-weight:650;font-size:13px}' +
    '.auth-card .langbtn{align-self:flex-start}' +
    '.mobilebar .langbtn{margin-inline-start:auto;width:auto!important;height:34px!important;padding:0 12px!important;border-radius:999px!important}';
  if (AR) {
    css += 'html[lang=ar] body,html[lang=ar] button,html[lang=ar] input,html[lang=ar] select,html[lang=ar] textarea{font-family:"IBM Plex Sans Arabic",Inter,system-ui,sans-serif}' +
      'html[lang=ar] *{letter-spacing:0!important}html[lang=ar] th,html[lang=ar] .nav-label{text-transform:none}' +
      'html[lang=ar] .auth-side h2{font-family:"IBM Plex Sans Arabic",sans-serif;font-weight:700;line-height:1.25}html[lang=ar] em{font-style:normal}' +
      'html[lang=ar] body{font-size:14.5px}html[lang=ar] .small{font-size:13px}' +
      // mirror what the stylesheet places with left/right
      '[dir=rtl] .side{border-right:none;border-left:1px solid var(--line)}' +
      '[dir=rtl] .side a.nav.on::before{left:auto;right:-14px;border-radius:3px 0 0 3px}' +
      '[dir=rtl] .side a.nav .count{margin-left:0;margin-right:auto}' +
      '[dir=rtl] th,[dir=rtl] td{text-align:right}[dir=rtl] td.num,[dir=rtl] th.num{text-align:left}' +
      '[dir=rtl] .drawer{right:auto;left:10px;animation-name:slideInR}@keyframes slideInR{from{transform:translateX(-30px);opacity:0}to{transform:none;opacity:1}}' +
      '@media (max-width:820px){[dir=rtl] .drawer{left:0}[dir=rtl] .side{box-shadow:-20px 0 60px rgba(0,0,0,.2)}}' +
      '[dir=rtl] .photo .cover{left:auto;right:6px}' +
      '[dir=rtl] .pick .results button,[dir=rtl] .searchbtn,[dir=rtl] .pal-item,[dir=rtl] .side button.nav,[dir=rtl] .pp,[dir=rtl] .cust-hits button{text-align:right}' +
      '[dir=rtl] .it-q{margin-right:0;margin-left:2px}' +
      '[dir=rtl] .otable .o-tot,[dir=rtl] .otable .o-date{text-align:left}' +
      '[dir=rtl] .ship-sum > div:last-child{text-align:left}@media (max-width:760px){[dir=rtl] .ship-sum > div:last-child{text-align:right}}' +
      '[dir=rtl] [style*="text-align:right"]{text-align:left!important}[dir=rtl] [style*="text-align:left"]{text-align:right!important}' +
      '[dir=rtl] [style*="padding-left:18px"]{padding-left:0!important;padding-right:18px}' +
      '[dir=rtl] .chart{direction:ltr}' +
      // phone numbers, emails, codes and amounts typed in stay left-to-right
      '[dir=rtl] input[type=tel],[dir=rtl] input[type=email],[dir=rtl] input[type=url],[dir=rtl] input[type=number],[dir=rtl] input[name=code],[dir=rtl] input[name=ref_code]{direction:ltr;text-align:right}' +
      '[dir=rtl] a[href^="tel:"],[dir=rtl] code{unicode-bidi:plaintext;direction:ltr;display:inline-block}[dir=rtl] .o-phone{unicode-bidi:plaintext}';
    var fl = document.createElement('link');
    fl.rel = 'stylesheet';
    fl.href = 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap';
    (document.head || html).appendChild(fl);
  }
  var st = document.createElement('style');
  st.textContent = css;
  (document.head || html).appendChild(st);

  if (!AR) {
    document.addEventListener('DOMContentLoaded', wireToggles);
    new MutationObserver(wireToggles).observe(html, { childList: true, subtree: true });
    return;
  }

  // Confirmation boxes say the same in Arabic.
  var nativeConfirm = window.confirm;
  window.confirm = function (msg) { return nativeConfirm.call(window, tr(msg) || msg); };

  // ---- translate the page as it appears ----
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, CODE: 1, NOSCRIPT: 1 };
  var ATTRS = ['placeholder', 'aria-label', 'title'];

  function doText(nd) {
    var p = nd.parentNode;
    if (!p || SKIP[p.nodeName] || (p.closest && p.closest('[translate=no],[data-no-i18n]'))) return;
    var v = nd.nodeValue;
    // Text we already translated stays as it is (otherwise "→" ⇄ "←" would flip forever).
    if (!v || v === nd.__wts || !/[A-Za-z→←,]/.test(v)) return;
    var out = tr(v);
    if (out == null || out === v.trim()) return;
    var lead = v.match(/^\s*/)[0], tail = v.match(/\s*$/)[0];
    nd.__wts = lead + out + tail;
    nd.nodeValue = nd.__wts;
  }
  function doAttrs(el) {
    if (el.closest && el.closest('[translate=no],[data-no-i18n]')) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var a = el.getAttribute(ATTRS[i]);
      if (!a || !/[A-Za-z]/.test(a) || (el.__wtsA && el.__wtsA[ATTRS[i]] === a)) continue;
      var o = tr(a);
      if (o != null && o !== a) { (el.__wtsA = el.__wtsA || {})[ATTRS[i]] = o; el.setAttribute(ATTRS[i], o); }
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 || SKIP[root.nodeName]) return;
    doAttrs(root);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
    var nd;
    while ((nd = w.nextNode())) {
      if (nd.nodeType === 3) doText(nd);
      else doAttrs(nd); // textarea placeholders too
    }
  }
  document.title = 'Where To Spot — لوحة تحكم الفريق';

  new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
    }
    wireToggles();
  }).observe(html, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  document.addEventListener('DOMContentLoaded', function () { walk(document.body); wireToggles(); });
})();
