<div dir="rtl">

# معماری بک‌اند و APIهای کینووا

> وضعیت: فاز ۲ اکنون یک بک‌اند واقعی و قابل استفاده در `services/core-api` پیاده‌سازی می‌کند. این سند رفتارِ کدِ موجود را توصیف می‌کند، نه طراحی آرمانی. برای مسیرهای HTTP به [مرجع API](../api/README.md) و برای مدل تهدید به [معماری امنیتی](../security/architecture.md) مراجعه کنید. مشخصات ماشین‌خوان در [openapi.yaml](../../api/openapi.yaml) است.

- [English](../../en/architecture/backend.md)
- [استقرار در Cloudflare](../deployment/cloudflare.md)

## لایه‌ها

```text
services/core-api/src/
├── index.ts            # ورودی Worker؛ health و اتصال به api/index.ts
├── api/
│   ├── index.ts        # ثبت همه‌ی مسیرها روی /api/v1
│   ├── router.ts       # تطبیق مسیر/متد، params، پاسخ 405/404
│   ├── http.ts         # CORS، پاکت success/error، اعتبارسنجی ورودی، pagination
│   ├── auth.ts         # توکن‌ها، نشست‌ها، requireAuth/requireAdmin/requireReauth
│   ├── db.ts           # کمکی‌های D1: queryAll/queryFirst/execute/batch/statement
│   ├── audit.ts        # زنجیره‌ی هش SHA-256 فقط-افزودنی
│   ├── settings-catalog.ts # کاتالوگ تنظیمات و اعتبارسنجی مقدار
│   ├── storage-providers.ts # کاتالوگ ارائه‌دهنده‌های ذخیره‌سازی
│   └── routes/         # ماژول‌های setup، auth، members، invitations، devices،
│                       # admin-keys، conversations، attachments، storage،
│                       # settings، backups، monitoring، audit
└── testing/            # هارنس: Worker واقعی + آداپتور D1 روی node:sqlite + R2 ساختگی
```

هر درخواست از این مسیر عبور می‌کند: CORS → وجود اتصال D1 → احراز هویت Bearer → بررسی عضویت/نقش → (برای عملیات حساس) توکن reauth → اعتبارسنجی صریح ورودی → (در پیام‌رسانی) idempotency → منطق تجاری روی D1 با `batch` تراکنشی → ثبت audit → پاسخ `{success,data,meta}` یا `{success:false,error}`.

مسیرهای گروه‌بندی‌شده زیر `/api/v1` قرار دارند: `setup`, `auth`, `members`, `invitations`, `devices`, `admin`, `conversations`, `messages`, `attachments`, `storage`, `settings`, `backups`, `monitoring`, `audit`.

## مدل داده (مهاجرت‌های نسخه‌دار)

مهاجرت‌ها افزایشی و غیرتخریبی‌اند: `0001_files.sql`، `0002_core_api.sql`، `0003_attachment_envelopes.sql`. جدول‌های فعلی:

| حوزه | جدول‌ها |
| ---- | ------- |
| هویت و نشست | `users`, `family_members`, `admin_accounts`, `sessions`, `login_history`, `reauth_tokens`, `rate_limits`, `used_bootstrap_tokens` |
| دعوت و دستگاه | `invitations`, `devices`, `device_keys` |
| پیام‌رسانی | `conversations`, `conversation_members`, `messages`, `message_key_envelopes`, `message_receipts`, `idempotency_keys` |
| رمزنگاری مدیریتی | `admin_key_versions`, `key_recovery_records`, `admin_access_logs`, `encryption_mode_history` |
| فایل و ذخیره‌سازی | `attachments`, `attachment_key_envelopes`, `storage_providers`, `storage_objects`, `storage_migrations`, `files` |
| تنظیمات و پشتیبان | `system_settings`, `setting_history`, `backup_jobs`, `backup_versions`, `backup_policies` |
| پایش و حسابرسی | `audit_logs`, `system_events`, `api_errors` |

کلیدهای خارجی، ایندکس‌ها و قیدهای یکتا در مهاجرت‌ها تعریف شده‌اند؛ D1 در آداپتور تست با `PRAGMA foreign_keys = ON` اجرا می‌شود. حجم زیادِ محتوا در D1 نگه‌داری نمی‌شود؛ D1 فقط متادیتا و پاکت‌های کلید را ذخیره می‌کند و بایت‌های رمزشده در ارائه‌دهنده‌ی ذخیره‌سازی می‌نشینند.

## هویت، نشست و توکن

- هویت کاربر (`users`) از عضویت خانوادگی (`family_members`) و از هویت مدیر (`admin_accounts`) جدا است؛ یک کاربر می‌تواند هم‌زمان عضو خانواده و مدیر باشد.
- ورود با ایمیل/گذرواژه، هش قوی (PBKDF2 از Web Crypto) و مقایسه‌ی زمان-ثابت انجام می‌شود؛ هیچ گذرواژه یا توکنی در لاگ‌ها نوشته نمی‌شود.
- توکن دسترسی پیش‌فرض ۳۰ دقیقه (`KINOVA_ACCESS_TTL_SECONDS`) و توکن تازه‌سازی پیش‌فرض ۳۰ روز (`KINOVA_REFRESH_TTL_SECONDS`) اعتبار دارد. هر بار تازه‌سازی، توکن چرخش می‌کند و نشست جدید صادر می‌شود.
- `logout` نشست جاری و `logout-all` همه‌ی نشست‌های کاربر را باطل می‌کند. تاریخچه‌ی ورود در `login_history` و محدودیت تلاش ناموفق در `rate_limits` ثبت می‌شود (پیش‌فرض ۸ تلاش در ۱۵ دقیقه، قابل تغییر با `security.failedLoginLimit`).
- عملیات حساس به توکن یک‌بارمصرف `x-kinova-reauth` نیاز دارند که از `POST /api/v1/auth/reauth` با گذرواژه گرفته می‌شود و پس از مصرف باطل می‌گردد.
- راه‌اندازی اولیه فقط از طریق توکن راه‌اندازی یک‌بارمصرفِ دارای انقضا انجام می‌شود؛ پس از استفاده، توکن در `used_bootstrap_tokens` باطل می‌شود و هیچ گذرواژه‌ی پیش‌فرضی وجود ندارد.

## پیام‌رسانی و پاکت‌های کلید

متن همیشه رمزشده است. سرور فقط پاکت کلید هر گیرنده را ذخیره می‌کند و کلید خصوصی مدیر هرگز در D1، Secretهای Worker یا API عمومی قرار نمی‌گیرد.

- **پوشش دقیق پاکت‌ها:** برای همه‌ی دستگاه‌های فعالِ اعضای گفتگو باید پاکت وجود داشته باشد (`envelope_coverage`). تکرار گیرنده رد می‌شود.
- **حالت Managed:** علاوه بر پاکت دستگاه‌ها، برای همه‌ی نسخه‌های فعال کلید مدیر نیز پاکت لازم است (`admin_envelope_coverage`). دسترسی مدیر به محتوا سمت کلاینت و با کلید خصوصی مدیر رمزگشایی می‌شود.
- **حالت E2EE:** ارسال پاکت مدیر ممنوع است (`e2ee_admin_envelope_forbidden`) و سرور/مدیر توان رمزگشایی ندارد. هرگونه دسترسی مدیریتی به محتوای E2EE با `403 admin_access_denied_e2ee` رد می‌شود.
- **هر پیام حالت و نسخه‌ی کلید خود را ثبت می‌کند.** تغییر حالت از طریق `POST /api/v1/settings/encryption-mode` (با reauth و دلیل) فقط روی پیام‌های جدید اثر دارد؛ پیام‌های قدیمی حالتِ ثبت‌شده‌ی خود را حفظ می‌کنند. تاریخچه در `encryption_mode_history` می‌ماند.
- **دسترسی مدیریتی Managed** نیازمند reauth، دلیل ۱۰ تا ۵۰۰ نویسه، عضویت در گفتگو و دستگاه فعال است؛ هر رخداد در `admin_access_logs` و در audit (`admin.content.view`) ثبت می‌شود. بازه‌ی انبوه فقط محتوای Managed را برمی‌گرداند و در غیر این صورت `409 no_managed_content` می‌دهد.
- **جستجوی سمت سرور پشتیبانی نمی‌شود** (چون محتوا رمز است) و `422 server_search_unsupported` برمی‌گرداند.
- ارسال پیام از هدر `Idempotency-Key` پشتیبانی می‌کند: اثر انگشت SHA-256 از متد، مسیر و بدنه ساخته می‌شود؛ درخواست تکراری همان پاسخ را برمی‌گرداند و بدنه‌ی متفاوت با همان کلید `409 idempotency_conflict` می‌گیرد.

## فایل‌ها و ذخیره‌سازی

- چرخه‌ی عمر پیوست: `pending` → `stored` → (`archived` | `orphan` | `deleted`). احراز مجوز آپلود، ثبت متادیتا، آپلود بایت با `Content-Length` اجباری و برابر با اندازه‌ی مجاز، بررسی checksum (سمت سرور تا ۸ مبی‌بایت، در غیر این صورت هدر کلاینت)، اتصال به پیام، آرشیو/بازیابی، حذف نرم، و مهاجرت میان ارائه‌دهنده‌ها.
- پیوست‌ها حالت رمزنگاری پیام را به ارث می‌برند؛ دسترسی مدیریتی به فایل E2EE مسدود است و فایل Managed با reauth، دلیل و دستگاه، همراه هدر `x-kinova-admin-envelopes` بازگردانده می‌شود.
- کاتالوگ ارائه‌دهنده‌ها: `sp-google-drive` (پیش‌فرض؛ بدون اعتبارنامه «متصل» نیست)، `sp-cloudflare-r2` (با اتصال `KINOVA_MEDIA` متصل می‌شود)، و `sp-sftp` / `sp-s3` که صریحاً `unsupported` گزارش می‌شوند. قابلیت‌های پشتیبانی‌نشده هرگز موفقیت جعلی برنمی‌گردانند؛ سهمیه‌ی نامعلوم R2 به‌صورت `null` گزارش می‌شود.
- اجبارهای اندازه در Worker: checksum سمت سرور تا ۸ مبی‌بایت، مهاجرت بافر‌شده تا ۲۰ مبی‌بایت. فایل‌های بزرگ‌تر باید در آینده از مسیر جریان‌محور عبور کنند؛ این محدودیت‌ها در [محدودیت‌ها](#محدودیت‌های-فعلی) آمده است.

## تنظیمات، پشتیبان، پایش و حسابرسی

- **تنظیمات:** کاتالوگ مرکزی با ۲۳ کلید در گروه‌های general، membership، devices، security، encryption، messaging، files، backup، retention، cleanup، transfer، notifications، quota و monitoring. `GET/PATCH /api/v1/settings` و مسیر تک‌کلیدی، اعتبارسنجی نوع/بازه/گزینه‌ها انجام می‌دهند و هر تغییر در `setting_history` و audit (`settings.change`) ثبت می‌شود. تغییر `encryption.mode` فقط از مسیر اختصاصی `settings/encryption-mode` مجاز است (`400 dedicated_endpoint_required` در PATCH عمومی).
- **پشتیبان‌گیری:** خروجی AES-256-GCM با `KINOVA_BACKUP_KEY` رمز می‌شود، checksum SHA-256 ثبت می‌گردد و verify/preview/restore وجود دارد. دامنه‌ها: settings، members، devices، conversations، audit، keys، files. بازیابی فقط برای دامنه‌ی `settings` و با reauth، دلیل و تأیید متنی `RESTORE` انجام می‌شود؛ سایر دامنه‌ها `422 restore_scope_unsupported` می‌گیرند. کلید خصوصی مدیر در هیچ پشتیبانی به‌صورت متن ساده نیست. زمان‌بند پشتیبان اجرا نمی‌شود (`scheduleRunner: false`)؛ سیاست ذخیره می‌شود ولی اجرای خودکار وجود ندارد.
- **پایش:** تنها داده‌های اندازه‌گیری‌شده نمایش داده می‌شوند (شمارنده‌های اعضا/گفتگوها، سلامت D1، وضعیت ارائه‌دهنده، هشدارهای مشتق‌شده). هشدار، رویداد، خطا و گزارش دسترسی مدیر از جدول‌های واقعی خوانده می‌شوند.
- **حسابرسی:** زنجیره‌ی هش فقط-افزودنی با `SHA-256(prevHash|id|at|actorType|actorId|action|targetType|targetId|result|severity|detailJson)`. `GET /api/v1/audit/verify` صحت زنجیره را برمی‌گرداند و در صورت دستکاری، `valid:false` و `brokenAt` می‌دهد. خروجی CSV با BOM ارائه می‌شود و خودِ خروجی نیز حسابرسی می‌گردد.

## محدودیت‌های فعلی

- صفحات پنل مدیریت هنوز به data mock وصل‌اند؛ کتابخانه‌ی کلاینت API با تفکیک mock/real ساخته و تست شده، اما جابه‌جایی صفحات به داده‌ی واقعی از دامنه‌ی این فاز بیرون گذاشته شده است.
- جستجوی پیام سمت سرور وجود ندارد (به‌عمد، چون محتوا رمز است).
- زمان‌بند خودکار پشتیبان وجود ندارد؛ فقط اجرای دستی.
- بازیابی فقط دامنه‌ی `settings` را پشتیبانی می‌کند.
- مهاجرت فایل بزرگ‌تر از ۲۰ مبی‌بایت از داخل Worker عبور داده نمی‌شود.
- ارائه‌دهنده‌های SFTP و S3 در این نسخه پشتیبانی نمی‌شوند و به‌صراحت `unsupported` گزارش می‌شوند.
- Google Drive بدون اعتبارنامه‌ی واقعی متصل نمی‌شود؛ در این فاز هیچ اعتبارنامه‌ی واقعی تنظیم نشده است.
- کانال realtime (WebSocket/SSE) و Push وجود ندارد؛ کلاینت پیام‌ها را با polling می‌گیرد.
- حمل‌ونقل ایمیل وجود ندارد؛ کلید `notifications.auditDigest` فعلاً اثری ندارد.
- اپ اندروید در این فاز بازنویسی نشده و ماژول رمزنگاری سمت کلاینت خارج از این مخزن است؛ سرور فقط پاکت‌های مجاز را توزیع می‌کند.
- هیچ استقرار واقعی Cloudflare یا انتشار npm در این فاز انجام نشده است.

## پیوندها

- [مرجع API](../api/README.md)
- [معماری امنیتی](../security/architecture.md)
- [استقرار در Cloudflare](../deployment/cloudflare.md)
- [openapi.yaml](../../api/openapi.yaml)

</div>
