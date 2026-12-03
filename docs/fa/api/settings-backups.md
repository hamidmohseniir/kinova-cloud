<div dir="rtl">

# API: تنظیمات و پشتیبان‌گیری

> همه‌ی مسیرهای این صفحه فقط برای مدیر خانواده هستند. تغییرات حساس در audit ثبت می‌شوند. برای پاکت پاسخ و خطاها [README](README.md) را ببینید.

- [English](../../en/api/settings-backups.md)

## تنظیمات

### `GET /api/v1/settings`

کاتالوگ و مقادیر فعلی:

```json
{
  "items": [
    {
      "key": "general.appName",
      "group": "general",
      "title": "Family name",
      "description": "...",
      "control": "text",
      "value": "Kinova Family",
      "defaultValue": "Kinova Family",
      "sensitive": false,
      "updatedAt": "..."
    }
  ],
  "groups": [{ "group": "general", "items": ["..."] }],
  "catalogVersion": 23
}
```

`control` یکی از `toggle`، `select`، `number`، `text` است؛ برای عدد `min`/`max`/`unit` و برای انتخاب `options` می‌آید.

### `PATCH /api/v1/settings`

به‌روزرسانی انبوه تا ۵۰ کلید:

```json
{ "settings": { "general.appName": "Our Family", "devices.maxPerMember": 6 } }
```

- کلید ناشناس `400 unknown_setting`؛ مقدار نامعتبر `400 validation_error`.
- `encryption.mode` از این مسیر پذیرفته نمی‌شود (`400 dedicated_endpoint_required`).
- هر تغییر در `setting_history` و audit (`settings.change`) ثبت می‌شود؛ تغییرات حساس شدت بالاتری دارند.

### `PATCH /api/v1/settings/{key}`

به‌روزرسانی یک کلید: `{ "value": ... }`. کلید ناشناس `404 unknown_setting`؛ حالت رمزنگاری `400 dedicated_endpoint_required`.

### `GET /api/v1/settings/{key}/history`

آخرین ۱۰۰ تغییر: `items[]` با `id`، `key`، `from`، `to`، `actorUserId`، `at` (جدیدترین اول).

### `POST /api/v1/settings/encryption-mode`

تغییر حالت رمزنگاری فقط برای محتوای جدید. نیازمند `x-kinova-reauth`:

```json
{ "mode": "e2ee", "reason": "Strengthen privacy for new chats" }
```

- `mode`: `managed` یا `e2ee`؛ `reason` ۱۰ تا ۵۰۰ نویسه.
- پاسخ: `{ "mode": "e2ee", "changed": true }` و رخداد در `encryption_mode_history`.
- پیام‌های قبلی حالتِ ثبت‌شده‌ی خود را حفظ می‌کنند؛ محتوای قدیمی Managed همچنان برای مدیرِ مجاز قابل دسترسی است و محتوای E2EE هرگز باز نمی‌شود.

## پشتیبان‌گیری

پشتیبان با AES-256-GCM و کلید `KINOVA_BACKUP_KEY` (base64، ۳۲ بایت) رمز می‌شود. بدون این کلید، اجرا `503 backup_key_missing` می‌دهد؛ هیچ خروجی متن ساده نوشته نمی‌شود.

### `GET /api/v1/backups`

```json
{
  "backupKeyConfigured": true,
  "scheduleRunner": false,
  "jobs": [
    {
      "id": "...",
      "mode": "manual",
      "status": "success",
      "startedAt": "...",
      "finishedAt": "...",
      "destinationProviderId": "sp-cloudflare-r2",
      "sizeBytes": 1234,
      "checksum": "<sha256>",
      "error": null,
      "scope": ["settings", "members", "devices"],
      "versions": [{ "id": "...", "version": 1, "sizeBytes": 1234, "checksum": "...", "verifiedAt": null }]
    }
  ]
}
```

### `POST /api/v1/backups/run`

بدنه‌ی اختیاری:

```json
{ "scope": ["settings", "members", "devices"], "destinationProviderId": "sp-cloudflare-r2" }
```

- دامنه‌ها: `settings`، `members`، `devices` (پیش‌فرض همین سه).
- مقصد باید متصل باشد؛ در غیر این صورت `409 provider_not_connected` یا `503`.
- پاسخ `201`: `{ jobId, status: "success", version, checksum, sizeBytes, destinationProviderId, scope }`.
- checksum روی بایت‌های رمزشده‌شده محاسبه می‌شود.

### `GET /api/v1/backups/{id}`

جزئیات job و نسخه‌ها.

### `POST /api/v1/backups/{id}/verify`

بازخوانی نسخه‌ی آخر و مقایسه‌ی checksum: `{ valid, checksum, expectedChecksum, verifiedAt }`. عدم تطابق یعنی پشتیبان سالم نیست.

### `POST /api/v1/backups/{id}/restore/preview`

پیش‌نمایش بدون تغییر داده:

```json
{
  "backupVersion": 1,
  "createdAt": "...",
  "scope": ["settings", "members", "devices"],
  "counts": { "system_settings": 24 },
  "settingsChanges": [{ "key": "general.appName", "from": "...", "to": "..." }],
  "restorableScopes": ["settings"],
  "unsupportedScopeNote": "Only settings are restored through this API. Full data restore uses D1 Time Travel in the Cloudflare dashboard."
}
```

### `POST /api/v1/backups/{id}/restore`

نیازمند `x-kinova-reauth`:

```json
{ "reason": "Roll back mistaken rename", "confirmation": "RESTORE", "scope": ["settings"] }
```

- `confirmation` باید دقیقاً `RESTORE` باشد (`400 confirmation_required`).
- فقط دامنه‌ی `settings` مجاز است؛ غیر آن `422 restore_scope_unsupported`.
- پاسخ: `{ restored: true, appliedSettings: [...], scope }` و رخداد در audit.

### `DELETE /api/v1/backups/{id}`

حذف job، نسخه‌ها و اشیای ذخیره‌شده: `{ "deleted": true }`.

### `GET /api/v1/backups/policy`

`{ policy: { scheduleCron, scope, destinationProviderId, keepCopies, includeSettings, updatedAt, updatedByUserId }, scheduleRunner: false }`.

### `PUT /api/v1/backups/policy`

```json
{
  "scheduleCron": "0 3 * * *",
  "scope": ["settings"],
  "destinationProviderId": "sp-cloudflare-r2",
  "keepCopies": 7,
  "includeSettings": true
}
```

- `scheduleCron` در صورت ارسال باید پنج فیلد داشته باشد؛ مقدار نامعتبر `400`.
- `keepCopies` بین ۱ تا ۹۰.
- مقصد باید متصل باشد.
- پاسخ `{ updated: true, scheduleRunner: false }`. **زمان‌بند اجرا نمی‌شود**؛ سیاست فقط ذخیره می‌شود و پشتیبان باید دستی اجرا شود.

</div>