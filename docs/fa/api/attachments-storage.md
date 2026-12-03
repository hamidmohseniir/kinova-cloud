<div dir="rtl">

# API: پیوست‌ها و ذخیره‌سازی

> بایت‌های فایل همیشه رمزشده‌اند و سرور محتوای آن‌ها را نمی‌بیند. همه‌ی مسیرهای `storage` فقط برای مدیر هستند. برای پاکت پاسخ و خطاها [README](README.md) را ببینید.

- [English](../../en/api/attachments-storage.md)

## ارائه‌دهنده‌های ذخیره‌سازی

کاتالوگ شامل چهار ارائه‌دهنده است:

| شناسه | نوع | وضعیت پیش‌فرض | قابلیت‌ها |
| ----- | --- | ------------- | --------- |
| `sp-google-drive` | `googleDrive` | پیش‌فرض؛ بدون اعتبارنامه «متصل» نیست | `test`، `quota`، `supported` |
| `sp-cloudflare-r2` | `r2` | با تنظیم `KINOVA_MEDIA` متصل می‌شود | `test`، `supported` |
| `sp-sftp` | `sftp` | پشتیبانی نمی‌شود | `supported=false` |
| `sp-s3` | `s3` | پشتیبانی نمی‌شود | `supported=false` |

`directUpload` برای همه `false` است؛ آپلود از طریق Worker انجام می‌شود. سهمیه فقط برای Google Drive گزارش می‌شود؛ R2 سهمیه‌ی نامعلوم را `null` برمی‌گرداند (نه عدد ساختگی).

### `GET /api/v1/storage/providers`

فقط مدیر. `items[]` با `id`، `kind`، `name`، `status` (`connected`|`disconnected`|`error`|`unsupported`)`، `isDefault`، `path`، `error`، `lastCheckAt`، `capabilities`.

### `GET /api/v1/storage/overview`

فقط مدیر. `{ defaultProvider, providers[] }`. اگر هیچ ارائه‌دهنده‌ی متصلی نباشد `defaultProvider: null`.

### `POST /api/v1/storage/providers/{id}/test`

فقط مدیر. رفتار:

- ارائه‌دهنده‌ی پشتیبانی‌نشده → `409 unsupported`.
- اعتبارنامه‌ی تنظیم‌نشده → `503 provider_not_configured` و وضعیت `disconnected` ثبت می‌شود.
- موفقیت → `{ status: "connected", account, quota: { limitBytes, usageBytes, remainingBytes, usedPercent } }`؛ در R2 محدودیت `null` و درصد `null` است.
- خطای ارائه‌دهنده → کد و وضعیت نگاشت‌شده، وضعیت `error`.

### `POST /api/v1/storage/providers/{id}/connect`

همان رفتار `test`.

### `POST /api/v1/storage/providers/{id}/disconnect`

فقط مدیر + `x-kinova-reauth`. ارائه‌دهنده را `disconnected` می‌کند؛ اگر پیش‌فرض بود، اولین ارائه‌دهنده‌ی متصل دیگر (اولویت Google Drive سپس R2) پیش‌فرض می‌شود. پاسخ `{ "disconnected": true }`.

### `POST /api/v1/storage/providers/{id}/default`

فقط مدیر. فقط ارائه‌دهنده‌ی `connected` می‌تواند پیش‌فرض شود (`409 provider_not_connected`). پاسخ `{ "defaultProviderId": "..." }`.

> آپلود فایل نیازمند یک ارائه‌دهنده‌ی پیش‌فرضِ متصل است؛ در غیر این صورت `503 storage_not_configured`.

## چرخه‌ی پیوست

### `POST /api/v1/attachments/upload-authorize`

سرآیند `x-kinova-device` الزامی. بدنه:

```json
{
  "conversationId": "...",
  "name": "photo.jpg",
  "mimeType": "image/jpeg",
  "sizeBytes": 123456,
  "checksumSha256": "<optional hex sha256>",
  "encryptionMode": "managed"
}
```

- فراخوان باید عضو گفتگو باشد (در غیر این صورت `403`).
- `sizeBytes` مثبت و حداکثر `min(KINOVA_MAX_UPLOAD_BYTES` با پیش‌فرض ۲۵۰ مبی‌بایت، `files.maxUploadMb` با پیش‌فرض ۲۵۰)؛ عبور `413 file_too_large`.
- `encryptionMode` در صورت ارسال باید برابر حالت فعلی باشد (`400 encryption_mode_mismatch`).
- پاسخ `201`:

```json
{
  "attachmentId": "...",
  "encryptionMode": "managed",
  "provider": { "id": "sp-cloudflare-r2", "name": "...", "kind": "r2" },
  "upload": {
    "method": "worker",
    "path": "/api/v1/attachments/<id>/content",
    "headers": ["authorization", "x-kinova-device", "content-length"],
    "maxBytes": 262144000
  },
  "chunkSizeMb": 8,
  "expiresAt": "..."
}
```

### `POST /api/v1/attachments/{id}/content`

آپلود بایت‌ها (بدنه‌ی `application/octet-stream`).

- فقط آپلودکننده مجاز است (`403`).
- پیوست باید در وضعیت `pending` باشد؛ در غیر این صورت `409 already_uploaded`.
- `Content-Length` اجباری است (`411 length_required`) و باید دقیقاً برابر `sizeBytes` مجاز باشد (`400 size_mismatch`).
- تا ۸ مبی‌بایت، checksum سمت سرور محاسبه می‌شود؛ اگر هدر `x-kinova-checksum` بدهید و مغایرت داشته باشد `400 checksum_mismatch`.
- بالای ۸ مبی‌بایت، checksum ثبت‌شده از هدر کلاینت (در صورت وجود) می‌آید.
- پاسخ: `{ attachmentId, status: "stored", sizeBytes, checksum, checksumSource: "server"|"client"|"none" }`.

### `GET /api/v1/attachments/{id}/content`

دانلود بایت‌های رمزشده. فقط عضو مجازِ گفتگو (یا مدیر مطابق مجوزهای مشاهده). فایل `deleted` → `404`؛ `pending` → `409 not_stored`. سرآیندهای `Content-Disposition` و `x-content-type-options: nosniff` تنظیم می‌شوند.

### `GET /api/v1/attachments/{id}`

متادیتا: `id`، `messageId`، `conversationId`، `uploadedByMemberId`، `name`، `mimeType`، `sizeBytes`، `kind`، `encryptionMode`، `status`، `checksum` (`{value, source}`)، `createdAt`، `storedAt`. اگر هدر `x-kinova-device` معتبر بدهید، `envelope` مخصوص همان دستگاه نیز می‌آید.

### `GET /api/v1/attachments`

فهرست متادیتا با فیلتر اختیاری `conversationId` و `status` (`pending`|`stored`|`archived`|`orphan`|`deleted`).

### `POST /api/v1/attachments/{id}/keys`

ثبت پاکت‌های کلید پیوست. مشابه پیام: در Managed پوشش پاکت‌های مدیر لازم است؛ در E2EE پاکت مدیر ممنوع. پاسخ `{ "registered": n }`.

### `POST /api/v1/attachments/{id}/attach`

```json
{ "messageId": "..." }
```

فایل ذخیره‌شده را به پیامِ آپلودکننده در همان گفتگو و همان حالت رمزنگاری متصل می‌کند. پاسخ `{ "attached": true, "messageId": "..." }`.

### `POST /api/v1/attachments/{id}/archive` و `POST /api/v1/attachments/{id}/restore`

وضعیت را به `archived` و برگشت به `stored` تغییر می‌دهند: `{ "status": "..." }`.

### `DELETE /api/v1/attachments/{id}`

حذف نرم و پاک‌سازی بایت‌ها: `{ "deleted": true }`. پس از آن مسیرها `404` می‌دهند.

### `GET /api/v1/attachments/orphans`

فقط مدیر. پیوست‌های `pending`/`orphan` قدیمی‌تر از `cleanup.orphanAgeHours`.

### `POST /api/v1/attachments/cleanup`

فقط مدیر. `{ "delete": true|false }`. پیوست‌های کهنه را `orphan` می‌کند و در صورت `delete` بایت‌ها را پاک می‌کند. پاسخ `{ "markedAsOrphan": n, "deleted": n }`.

### `POST /api/v1/attachments/{id}/migrate`

مهاجرت بایت‌ها به ارائه‌دهنده‌ی دیگر. نیازمند `x-kinova-reauth`، بدنه `{ "targetProviderId": "..." }` و پیوست `stored|archived`. مهاجرت به SFTP/S3 پشتیبانی نمی‌شود (`409 unsupported`)؛ فایل بزرگ‌تر از ۲۰ مبی‌بایت `413 file_too_large_to_migrate` می‌گیرد و مغایرت checksum منبع `502 checksum_mismatch`.

### `POST /api/v1/attachments/{id}/admin-access`

دسترسی مدیریتی به فایل Managed. سرآیند `x-kinova-reauth`، بدنه `{ "reason": "...", "deviceId": "..." }`. مدیر باید عضو گفتگو و دارای دستگاه فعال باشد. پاسخ: جریان بایت فایل + هدر `x-kinova-admin-envelopes` (پاکت‌های کلید مدیر). فایل E2EE → `403 admin_access_denied_e2ee`؛ فایل بدون محتوا → `409 not_stored`. رخداد در `admin_access_logs` و audit ثبت می‌شود.

</div>