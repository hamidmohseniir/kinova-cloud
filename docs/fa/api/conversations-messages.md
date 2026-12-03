<div dir="rtl">

# API: گفتگوها و پیام‌ها

> محتوا همیشه رمزشده است. سرور متن را نمی‌خواند و فقط پاکت‌های کلید را نگه می‌دارد. برای پاکت پاسخ و خطاها [README](README.md) را ببینید.

- [English](../../en/api/conversations-messages.md)

## گفتگوها

### `GET /api/v1/conversations`

گفتگوهای عضویت‌دار کاربر با `page`/`pageSize` (حداکثر ۱۰۰). هر آیتم: `id`، `title`، `kind` (`direct`|`group`)، `encryptionMode`، `status` (`active`|`archived`)، `createdByMemberId`، `createdAt`، `updatedAt`، `messageCount`، `lastMessageAt`، `members[]`.

### `POST /api/v1/conversations`

```json
{ "kind": "direct", "memberIds": ["<memberId>"] }
```

- `kind` پیش‌فرض `group`. `memberIds` باید غیرخالی و شامل اعضای فعال خانواده باشد.
- گفتگوی `direct` دقیقاً یک عضو دیگر دارد؛ تکرار گفتگوی مستقیم فعال `409 direct_exists` با `details.conversationId`.
- ساخت گفتگوی `group` فقط برای مدیر خانواده مجاز است.
- حالت رمزنگاری با تنظیم فعلی سرور تعیین می‌شود و در پاسخ ثبت می‌شود.
- پاسخ `201` با شیء گفتگو.

### `GET /api/v1/conversations/{id}`

جزئیات گفتگو برای عضو. غیرعضو `404` (نه `403`) تا وجود گفتگو افشا نشود.

### `PATCH /api/v1/conversations/{id}`

عضویت سپس نقش مدیر خانواده. فیلدها: `title` (۱ تا ۱۲۰ نویسه) و `status` (`active`|`archived`). آرشیو کردن ارسال پیام جدید را با `409 conversation_archived` متوقف می‌کند.

### `POST /api/v1/conversations/{id}/members`

مدیر خانواده و عضو گفتگو. `{ "memberIds": ["..."] }` اعضای فعال را اضافه می‌کند؛ پاکت‌های پیام‌های جدید باید آن‌ها را هم پوشش دهند.

### `DELETE /api/v1/conversations/{id}/members/{memberId}`

مدیر خانواده و عضو گفتگو. آخرین مدیر خانواده‌ی باقی‌مانده محافظت می‌شود (`409`).

## پیام‌ها

### `GET /api/v1/conversations/{id}/messages`

- پارامترها: `before` (ISO timestamp، برای صفحه‌بندی رو به عقب) و `limit` (پیش‌فرض ۵۰، حداکثر ۱۰۰). `meta` شامل `{ "hasMore": boolean }`.
- بدون هدر `x-kinova-device`: `ciphertext` برای هر آیتم `null` است و `envelope` هم `null`.
- با هدر دستگاهِ معتبر و عضو گفتگو: `ciphertext` و پاکت مخصوص همان دستگاه برمی‌گردد.
- آیتم: `id`، `conversationId`، `senderMemberId`، `senderName`، `senderDeviceId`، `kind`، `encryptionMode`، `keyVersion`، `createdAt`، `ciphertext`، `envelope` (`{ wrappedKey, alg }` یا `null`).

### `POST /api/v1/conversations/{id}/messages`

سرآیندها: `x-kinova-device` (الزامی)، در صورت تمایل `Idempotency-Key`.

```json
{
  "kind": "text",
  "ciphertext": "<base64 ciphertext>",
  "encryptionMode": "managed",
  "keyVersion": 1,
  "envelopes": [
    { "recipientType": "device", "recipientId": "<deviceId>", "wrappedKey": "<wrapped>", "alg": "x25519" },
    { "recipientType": "admin_key", "recipientId": "<adminKeyId>", "wrappedKey": "<wrapped>", "alg": "x25519" }
  ]
}
```

قواعد:

- `encryptionMode` باید دقیقاً برابر حالت فعلی سرور باشد (`400 encryption_mode_mismatch`).
- `ciphertext` بین ۱۶ و ۱٬۰۴۸٬۵۷۶ نویسه؛ سقف عملی از `messaging.maxMessageBytes` (پیش‌فرض ۶۵٬۵۳۶) خوانده می‌شود و عبور از آن `413 message_too_large`.
- پاکت‌ها باید همه‌ی دستگاه‌های فعالِ اعضای گفتگو را دقیقاً پوشش دهند (`400 envelope_coverage`)؛ تکرار گیرنده رد می‌شود.
- در Managed همه‌ی نسخه‌های فعال کلید مدیر هم پاکت لازم دارند (`400 admin_envelope_coverage`).
- در E2EE ارسال پاکت مدیر `400 e2ee_admin_envelope_forbidden`.
- `kind: "system"` فقط برای مدیران مجاز است (`403`).
- گفتگوی آرشیوشده `409 conversation_archived`.
- پاسخ `201`: `{ id, conversationId, senderMemberId, senderDeviceId, kind, encryptionMode, keyVersion, createdAt }`.
- ارسال با `Idempotency-Key` تکراری و بدنه‌ی یکسان همان پاسخ/`id` را می‌دهد؛ بدنه‌ی متفاوت `409 idempotency_conflict`.

### `GET /api/v1/conversations/{id}/keys`

کلیدهای عمومی دستگاه‌های فعال همه‌ی اعضای گفتگو (برای ساخت پاکت‌ها). آیتم‌ها شامل `deviceId`، `memberId`، `publicKey`، `alg`.

### `GET /api/v1/conversations/{id}/search?q=...`

در این نسخه پشتیبانی نمی‌شود؛ پاسخ `422 server_search_unsupported` (چون محتوا رمز است و جستجوی سمت سرور ممکن نیست).

## رسیدها

### `POST /api/v1/messages/{id}/receipts`

نیازمند `x-kinova-device` و عضویت در گفتگوی پیام.

```json
{ "status": "delivered" }
```

`status` فقط `delivered` یا `read`؛ مقدار دیگر `400`. پاسخ `200` با رسید ثبت‌شده.

## دسترسی مدیریتی (Managed)

### `POST /api/v1/conversations/{id}/admin-access`

سرآیند: `x-kinova-reauth` (الزامی). بدنه:

```json
{ "reason": "Legal request from owner", "deviceId": "<my device>", "messageId": "<optional>" }
```

- خودِ فراخوان باید مدیر فعال، عضو گفتگو و دارای دستگاه فعالِ داده‌شده باشد.
- `reason` بین ۱۰ تا ۵۰۰ نویسه.
- بدون `messageId`، حداکثر ۵۰ پیام Managed اخیر برمی‌گردد؛ در غیر این صورت همان پیام.
- پاسخ: `data.messages[]` با `ciphertext`، `encryptionMode` و `envelopes[]` (شامل پاکت مدیر).
- محتوای E2EE قابل دسترسی نیست: `403 admin_access_denied_e2ee`. اگر محتوای Managed در بازه نباشد: `409 no_managed_content`.
- هر دسترسی در `admin_access_logs` و audit (`admin.content.view`) با مدیر، گفتگو، زمان، دستگاه، نسخه‌ی کلید و دلیل ثبت می‌شود.

</div>