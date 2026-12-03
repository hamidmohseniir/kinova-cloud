<div dir="rtl">

# API: اعضا، دعوت‌ها و دستگاه‌ها

> برای پاکت پاسخ و کدهای خطا به [README](README.md) مراجعه کنید. عملیات حساس به `x-kinova-reauth` نیاز دارند.

- [English](../../en/api/members-devices.md)

## اعضا

### `GET /api/v1/members`

فقط مدیر. پارامترها: `status` (`active`|`invited`|`suspended`)، `q` (جستجو در نام/ایمیل)، `page`، `pageSize`.

هر آیتم: `id`، `userId`، `name`، `email`، `role` (`owner`|`admin`|`member`|`restricted`)، `status`، `joinedAt`، `lastActiveAt`، `deviceCount` و برای مدیر `note`.

### `POST /api/v1/members`

فقط مدیر. عضو را با وضعیت `invited` می‌سازد و دعوت همراه آن برمی‌گرداند.

```json
{
  "name": "Sara",
  "email": "sara@example.test",
  "role": "member"
}
```

`role` یکی از `member`، `admin`، `restricted`. پاسخ `201` شامل `member` و `invitation` (با `token` و `code` برای QR/ورود دستی). ایمیل تکراری `409 email_taken`.

### `GET /api/v1/members/{id}`

مدیر همه را می‌بیند؛ عضو فقط خودش را (و برای دیگران `404`). عضو معلق برای غیرمدیر پنهان است.

### `PATCH /api/v1/members/{id}`

فیلدهای مجاز: `name`، `note` (رشته یا `null`)، `role`، `status`.

- نقش `owner` محافظت‌شده است: آخرین مالک فعال قابل تنزل نیست (`409 last_owner`) و مالک قابل تعلیق نیست (`409 owner_required`).
- تعلیق (`status: "suspended"`) همه‌ی نشست‌های کاربر و دستگاه‌های فعالش را باطل می‌کند.
- فعال‌کردن دستیِ عضوِ `invited` مجاز نیست (`409 invite_pending`)؛ او با تکمیل دعوت فعال می‌شود.

### `GET /api/v1/members/{id}/devices`

دستگاه‌های یک عضو. مدیر برای هر عضو؛ عضو فقط برای خودش.

## دعوت‌ها

### `GET /api/v1/invitations`

فقط مدیر. آیتم‌ها شامل `id`، `token`، `code`، `expiresAt`، `maxUses`، `uses`، `status` (`active`|`expired`|`exhausted`|`revoked`)، `note`، `createdAt`، `createdBy` و `targetEmail`.

### `POST /api/v1/invitations`

فقط مدیر. دعوت بدون عضو از پیش ساخته:

```json
{ "maxUses": 1, "expiresInHours": 24, "note": "Guest" }
```

- `maxUses` بین ۱ تا ۵۰ (پیش‌فرض از `membership.maxUses`)؛ `expiresInHours` بین ۱ تا ۷۲۰ (پیش‌فرض از `membership.inviteTtlHours`).
- پاسخ `201` شامل `invitation` با `token` و `code`. سرور فقط هش توکن را ذخیره می‌کند.

### `GET /api/v1/invitations/validate/{token}`

بدون احراز هویت؛ `token` می‌تواند توکن یا کد دستی باشد. پاسخ:

```json
{ "valid": true, "reason": null, "expiresAt": "...", "remainingUses": 1, "requiresProfile": true }
```

`requiresProfile` یعنی دعوت به کاربر موجود متصل نیست و ایمیل/نام لازم است. محدودیت نرخ دارد (`429`).

### `POST /api/v1/invitations/redeem/{token}`

بدون احراز هویت؛ مصرف اتمی یک استفاده.

```json
{
  "password": "<strong-password>",
  "email": "new@example.test",
  "name": "New Member",
  "device": {
    "name": "Pixel",
    "os": "Android 16",
    "model": "Pixel 9",
    "publicKey": "<client-public-key>",
    "alg": "x25519"
  }
}
```

- برای دعوت متصل به کاربر موجود، `email`/`name` لازم نیست و گذرواژه تنظیم/بازنشانی می‌شود؛ حساب با گذرواژه‌ی قبلی `409 account_exists`.
- پاسخ `201`: `user`، `member`، `device` و `session` (توکن‌ها).
- خطاها: `404 invite_not_found`، `410 invite_exhausted` (منقضی/تمام‌شده)، `409 email_taken`، `409 device_limit`، `429`.

### `POST /api/v1/invitations/{id}/revoke`

فقط مدیر. `{ "revoked": true }`. دعوت باطل‌شده قابل استفاده نیست.

## دستگاه‌ها

### `GET /api/v1/devices`

مدیر همه‌ی دستگاه‌ها را می‌بیند؛ عضو فقط دستگاه‌های خودش. فیلترهای `status` (`active`|`revoked`) و `memberId` (برای غیرمدیر فقط شناسه‌ی خودش). هر آیتم: `id`، `memberId`، `memberName`، `name`، `os`، `model`، `keyAlg`، `registeredAt`، `lastActiveAt`، `status`، `revokedAt`، `activeSessions`.

### `POST /api/v1/devices/register`

```json
{
  "device": {
    "name": "MacBook",
    "os": "macOS 16",
    "model": "MacBook Pro",
    "publicKey": "<client-public-key>",
    "alg": "x25519"
  }
}
```

- کلید عمومی تولیدشده در دستگاه فرستاده می‌شود؛ کلید خصوصی هرگز از دستگاه خارج نمی‌شود.
- سقف دستگاه فعال از `devices.maxPerMember` (پیش‌فرض ۵) خوانده می‌شود؛ عبور از آن `409 device_limit`.
- پاسخ `201` شامل `device` با `activeSessions` و جزئیات کلید.

### `GET /api/v1/devices/{id}`

جزئیات دستگاه. مدیر همه؛ عضو فقط دستگاه خودش. غیرمجاز `404`.

### `POST /api/v1/devices/{id}/revoke`

نیازمند `x-kinova-reauth` و دلیل ۳ تا ۳۰۰ نویسه:

```json
{ "reason": "Lost phone" }
```

- اثر فوری: دستگاه `revoked` می‌شود، همه‌ی نشست‌های فعال آن باطل می‌شوند، و دستگاه از پوشش پاکت پیام‌های جدید خارج می‌شود.
- پاسخ `{ "revoked": true, "deviceId": "...", "revokedSessions": true }`؛ رخداد `device.revoke` با شدت `critical` حسابرسی می‌شود.
- دستگاه قبلاً باطل‌شده `409 device_already_revoked`.

</div>