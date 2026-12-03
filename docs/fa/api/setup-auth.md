<div dir="rtl">

# API: راه‌اندازی و احراز هویت

> گروه‌های `setup`، `auth` و `admin` (کلیدهای مدیر). برای قواعد کلی پاکت و خطا به [README](README.md) مراجعه کنید.

- [English](../../en/api/setup-auth.md)

## Setup

### `GET /api/v1/setup/status`

بدون احراز هویت. وضعیت راه‌اندازی اولیه را برمی‌گرداند (آیا مدیر اولیه ساخته شده و آیا راه‌اندازی پذیرفته می‌شود). هیچ توکن یا Secretی برنمی‌گردد.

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

- `401` برای اعتبارنامه‌ی نامعتبر (بدون افشای اینکه ایمیل وجود دارد)، `429 rate_limited` پس از عبور از سقف تلاش.

### `POST /api/v1/auth/refresh`

```json
{ "refreshToken": "..." }
```

توکن تازه‌سازی را می‌چرخاند و نشست جدید می‌دهد: `{ "session": { "id", "accessToken", "refreshToken", "accessExpiresAt", "refreshExpiresAt" } }`. استفاده از توکن چرخیده‌شده یا باطل `401`.

### `POST /api/v1/auth/logout`

نشست جاری را باطل می‌کند: `{ "revoked": true }`.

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