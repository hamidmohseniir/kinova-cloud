<div dir="rtl">

# API: راه‌اندازی و احراز هویت

> گروه‌های `setup`، `auth` و `admin` (کلیدهای مدیر). برای قواعد کلی پاکت و خطا به [README](README.md) مراجعه کنید.

- [English](../../en/api/setup-auth.md)

## Setup

### `GET /api/v1/setup/status`

بدون احراز هویت. وضعیت راه‌اندازی اولیه را برمی‌گرداند (آیا مدیر اولیه ساخته شده و آیا راه‌اندازی پذیرفته می‌شود). هیچ توکن یا Secretی برنمی‌گردد.

### `GET /api/v1/setup/public-config`

بدون احراز هویت و ایمن حتی پیش از تکمیل راه‌اندازی. هویت عمومی پایدارِ نصب و فراداده‌ی قابلیت‌ها را برای تشخیص زمان‌اجرا (runtime discovery) برمی‌گرداند. هیچ توکن، اعتبارنامه، جزئیات ذخیره‌سازی، شناسه حساب، کلید خصوصی یا Secretی ندارد.

```json
{
  "success": true,
  "data": {
    "schemaVersion": 1,
    "installationId": "kin_7QpV4mS1rXa9ZtB2",
    "apiVersion": "v1",
    "apiBaseUrl": "https://cloud.example.test",
    "environment": "production",
    "setup": { "completed": false },
    "capabilities": {
      "messaging": true, "files": true, "backups": true, "audit": true,
      "adminContentAccess": true, "e2ee": true, "directUpload": false, "scheduledJobs": false
    },
    "auth": { "login": true, "refreshCookie": true, "reauth": true, "deviceHeader": true }
  }
}
```

- `installationId` با الگوی `^kin_[A-Za-z0-9_-]{16,}$` یک‌بار تولید و در به‌روزرسانی‌ها و استقرارهای بعدی حفظ می‌شود و مستقل از شناسه‌ی حساب Cloudflare است.
- `apiBaseUrl` همان Origin معتبر HTTPS از `KINOVA_PUBLIC_API_URL` است و اگر تنظیم نشده یا ناامن باشد (غیر HTTPS، دارای اعتبارنامه، query، مسیر یا fragment) مقدار `null` برمی‌گردد؛ API هیچ مقدار ناامنی را بازنمی‌تاباند.
- `environment` پیش‌فرض `production` است و از `KINOVA_ENVIRONMENT` پیروی می‌کند.
- CORS از `KINOVA_ALLOWED_ORIGINS` پیروی می‌کند؛ پنل مدیریت در دامنه‌ی جدا باید Origin خود را در آن فهرست ثبت کند.

### `POST /api/v1/setup/bootstrap`

بدون احراز هویت؛ فقط یک بار و فقط با توکن یک‌بارمصرفِ دارای انقضا.

```json
{
  "token": "<bootstrap-token>",
  "name": "Family Admin",
  "email": "admin@example.test",
  "password": "<strong-password>",
  "deviceLabel": "Admin MacBook"
}
```

- موفقیت: `201` با ساخت کاربر، عضو خانواده با نقش `admin`، هشدار مدیر، دستگاه و نشست (شکل مشابه login).
- خطاها: `400 validation_error`، `401` توکن نامعتبر/منقضی، `409` راه‌اندازی قبلاً انجام شده.
- توکن پس از استفاده باطل می‌شود؛ تکرار پذیرفته نمی‌شود.

## Auth

### `POST /api/v1/auth/login`

```json
{ "email": "admin@example.test", "password": "...", "deviceLabel": "MacBook" }
```

پاسخ:

```json
{
  "success": true,
  "data": {
    "user": { "id": "...", "displayName": "...", "email": "...", "status": "active" },
    "member": { "id": "...", "role": "admin", "status": "active", "joinedAt": "..." },
    "admin": { "id": "...", "status": "active" },
    "session": {
      "id": "...",
      "accessToken": "...",
      "refreshToken": "...",
      "accessExpiresAt": "...",
      "refreshExpiresAt": "..."
    }
  }
}
```

پاسخ همچنین کوکی چرخشی `kinova_refresh` را تنظیم می‌کند (`HttpOnly`، `Path=/api/v1/auth`، `SameSite=Strict` در همان دامنه و `None; Secure` در دامنه‌ی جدا، با انقضای توکن تازه‌سازی). کلاینت مرورگر فقط `accessToken` را در حافظه نگه می‌دارد و به این کوکی تکیه می‌کند.

- `401` برای اعتبارنامه‌ی نامعتبر (بدون افشای اینکه ایمیل وجود دارد)، `429 rate_limited` پس از عبور از سقف تلاش.

### `POST /api/v1/auth/refresh`

توکن تازه‌سازی می‌تواند در بدنه‌ی JSON **یا** در کوکی `kinova_refresh` فرستاده شود:

```json
{ "refreshToken": "..." }
```

توکن تازه‌سازی را می‌چرخاند و نشست جدید می‌دهد: `{ "session": { "id", "accessToken", "refreshToken", "accessExpiresAt", "refreshExpiresAt" } }` و کوکی جدید تنظیم می‌کند. استفاده از توکن چرخیده‌شده یا باطل `401`.

وقتی توکن از کوکی می‌آید، درخواست باید `Origin` مجاز داشته باشد؛ در غیر این صورت پیش از چرخش رد می‌شود:

- `403 origin_required` — نبود هدر `Origin` همراه توکن کوکی.
- `403 origin_not_allowed` — `Origin` نه همان Origin سرویس است و نه در `KINOVA_ALLOWED_ORIGINS`.

### `POST /api/v1/auth/logout`

نشست جاری را با توکن Bearer، یا نشستِ ارجاع‌شده در کوکی `kinova_refresh` را (بدون Bearer، با `Origin` مجاز) باطل می‌کند: `{ "revoked": true }`. کوکی همیشه پاک می‌شود. در حالت کوکی، نبودِ Origin مجاز `403 origin_required` / `403 origin_not_allowed` می‌دهد.

### `POST /api/v1/auth/logout-all`

همه‌ی نشست‌های کاربر را باطل می‌کند: `{ "revoked": true }`.

### `GET /api/v1/auth/me`

هویت فعلی را برمی‌گرداند: `user`، `member` (یا `null`)، `admin` (یا `null`) و اطلاعات خلاصه‌ی نشست.

### `GET /api/v1/auth/sessions`

فهرست نشست‌های فعال کاربر با `items[]` شامل `id`، `deviceLabel`، `ip`، `createdAt`، `lastActiveAt`، `accessExpiresAt`، `current`.

### `DELETE /api/v1/auth/sessions/{id}`

باطل‌سازی یک نشست متعلق به همان کاربر. نشست دیگر `404`. پاسخ `{ "revoked": true }`.

### `GET /api/v1/auth/login-history`

صفحه‌بندی‌شده: `items[]` شامل `id`، `at`، `ip`، `userAgent`، `result`، `note`؛ `meta` شامل `{page,pageSize,total}`.

### `POST /api/v1/auth/reauth`

```json
{ "password": "..." }
```

پاسخ: `{ "reauthToken": "...", "expiresAt": "..." }`. توکن یک‌بارمصرف است، پیش‌فرض ۵ دقیقه اعتبار دارد (`security.reauthTtlMinutes`) و باید در هدر `x-kinova-reauth` استفاده شود.

## Admin keys

### `GET /api/v1/admin/me`

پروفایل مدیر و شمارش کلیدهای فعال.

### `GET /api/v1/admin/keys`

فهرست نسخه‌های کلید مدیر (عمومی و بازنشسته) با `id`، `alg`، `createdAt`، `retiredAt`.

### `POST /api/v1/admin/keys`

```json
{ "publicKey": "<base64-public-key>", "alg": "x25519" }
```

- `alg`: `x25519` یا `p256`. کلید خصوصی هرگز فرستاده نمی‌شود.
- نسخه‌ی جدید فعال می‌شود و پیام‌های Managed جدید باید برای آن پاکت داشته باشند.

### `GET /api/v1/admin/keys/public`

برگشت `items[]` از کلیدهای عمومی مدیر برای اعضای فعال؛ کلاینت از آن برای ساخت پاکت مدیر در حالت Managed استفاده می‌کند.

### `POST /api/v1/admin/keys/{id}/retire`

نیازمند `x-kinova-reauth` و دلیل ۱۰ تا ۵۰۰ نویسه:

```json
{ "reason": "Rotating to a new hardware key" }
```

آخرین کلید فعال قابل بازنشسته‌شدن نیست (`409`).

### `GET /api/v1/admin/keys/{id}/recovery`

فهرست رکوردهای بازیابی (مکان و یادداشت؛ نه خود کلید).

### `POST /api/v1/admin/keys/{id}/recovery`

```json
{ "location": "Offline safe, envelope #3", "note": "Owner-only" }
```

فقط متادیتای مکان بازیابی را ثبت می‌کند.

</div>