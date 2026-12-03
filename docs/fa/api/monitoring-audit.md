<div dir="rtl">

# API: پایش و حسابرسی

> همه‌ی مسیرهای این صفحه فقط برای مدیر خانواده هستند. هیچ عدد ساختگی نمایش داده نمی‌شود؛ همه از جدول‌های واقعی یا probe ارائه‌دهنده می‌آید. برای پاکت پاسخ [README](README.md) را ببینید.

- [English](../../en/api/monitoring-audit.md)

## پایش

### `GET /api/v1/monitoring/summary`

خلاصه‌ی اندازه‌گیری‌شده:

```json
{
  "generatedAt": "...",
  "database": { "status": "ok" },
  "members": { "active": 2, "invited": 1, "suspended": 0 },
  "devices": { "active": 3, "revoked": 1 },
  "sessions": { "active": 2 },
  "conversations": { "active": 1 },
  "messages": { "total": 12, "managed": 12, "e2ee": 0, "last24h": 4 },
  "attachments": { "stored": 2, "last24h": 1, "storedBytes": 4096 },
  "audit": { "last24h": 9 },
  "auth": { "failedLoginsLast24h": 1 },
  "errors": { "last24h": 0, "lastHour": 0 },
  "storage": { ... },
  "providers": [ ... ],
  "lastBackup": { "id": "...", "status": "success", "startedAt": "...", "finishedAt": "...", "error": null },
  "recentEvents": [ ... ],
  "failedLogins15m": 0
}
```

`lastBackup` در صورت نبود `null` است. `storage` نتیجه‌ی probe ارائه‌دهنده‌ی پیش‌فرض است؛ اگر ارائه‌دهنده‌ی متصلی نباشد، وضعیت واقعی گزارش می‌شود و عدد ساختگی نمی‌آید.

### `GET /api/v1/monitoring/alerts`

`{ generatedAt, alerts: [{ code, severity, message, ... }] }`. هشدارها از وضعیت واقعی مشتق می‌شوند (مثلاً `no_connected_provider` فقط وقتی هیچ ارائه‌دهنده‌ی متصلی نیست).

### `GET /api/v1/monitoring/events`

رویدادهای سیستمی؛ `page`/`pageSize` (حداکثر ۲۰۰). `items[]` با `id`، `type`، `severity`، `detail`، `createdAt`؛ `meta` شامل `{page,pageSize,total}`.

### `GET /api/v1/monitoring/errors`

خطاهای API؛ `items[]` با `id`، `at`، `method`، `path`، `status`، `code`، `detail`.

### `GET /api/v1/monitoring/access-logs`

گزارش دسترسی مدیر به محتوای Managed؛ `items[]` با `id`، `adminAccountId`، `conversationId`، `messageId`، `action`، `reason`، `deviceId`، `keyVersionId`، `at`، `ip`. دانلود فایل و صدور خروجی به‌عنوان رخدادهای جدا ثبت می‌شوند.

## حسابرسی

### `GET /api/v1/audit`

فیلترها: `actorId`، `action`، `result` (`success`|`failure`|`denied`)، `severity` (`info`|`warning`|`critical`)، `targetType`، `from`، `to` و `page`/`pageSize` (حداکثر ۱۰۰).

آیتم‌ها (جدیدترین اول): `seq`، `id`، `at`، `actorType`، `actorId`، `action`، `targetType`، `targetId`، `result`، `severity`، `detail`، `ip`، `prevHash`، `hash`.

### `GET /api/v1/audit/{id}`

جزئیات یک رکورد حسابرسی.

### `GET /api/v1/audit/verify`

بازمحاسبه‌ی زنجیره‌ی هش:

```json
{
  "checked": 120,
  "partial": false,
  "valid": true,
  "brokenAt": null,
  "firstSeq": 1,
  "lastSeq": 120
}
```

- پارامتر اختیاری `limit` (حداکثر ۲۰۰۰۰) بخش انتهایی زنجیره را بررسی می‌کند و `partial: true` می‌دهد.
- `brokenAt` در صورت دستکاری: `{ seq, id, reason }` با `reason` یکی از `hash_mismatch`، `broken_link`، `unexpected_first_link`.
- هش هر رکورد: `SHA-256(prevHash|id|at|actorType|actorId|action|targetType|targetId|result|severity|detailJson)`.

### `GET /api/v1/audit/export`

خروجی CSV (UTF-8 با BOM) با همان فیلترهای فهرست. سقف ردیف از `audit.exportMaxRows` (پیش‌فرض ۱۰۰۰۰). خودِ صدور خروجی با اکشن `audit.export` حسابرسی می‌شود.

</div>