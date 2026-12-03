<div dir="rtl">

# مرجع API کینووا

> وضعیت: این مسیرها در `services/core-api` پیاده‌سازی و با آزمون‌های یکپارچه پوشش داده شده‌اند. مشخصات ماشین‌خوان: [openapi.yaml](../../api/openapi.yaml). نمای کلی معماری: [backend.md](../architecture/backend.md). امنیت: [architecture.md](../security/architecture.md).

- [English](../../en/api/README.md)

## پایه

- پیشوند همه‌ی نسخه‌ها: `/api/v1`
- محتوا: `application/json` (به‌جز آپلود/دانلود پیوست و خروجی CSV)
- پاکت موفق: `{ "success": true, "data": ..., "meta"?: ... }`
- پاکت خطا: `{ "success": false, "error": { "code": "...", "message": "...", "details"?: ... } }`

## سرآیندهای احراز هویت

| سرآیند | کاربرد |
| ------ | ------ |
| `Authorization: Bearer <accessToken>` | تقریباً همه‌ی مسیرها به‌جز setup/login/refresh/redeem |
| `x-kinova-device: <deviceId>` | خواندن متن رمز پیام و پاکت، ارسال پیام، ثبت رسید، آپلود پیوست |
| `x-kinova-reauth: <reauthToken>` | عملیات حساس؛ توکن یک‌بارمصرف از `POST /auth/reauth` |
| `Idempotency-Key: <8..128 chars>` | ارسال پیام؛ الگوی `A-Za-z0-9._:-` |
| `Content-Length` | اجباری برای `POST /attachments/{id}/content` |

## کدهای وضعیت و خطا

| وضعیت | معنا | نمونه کد |
| ----- | ---- | -------- |
| 200/201 | موفق | — |
| 400 | ورودی نامعتبر | `validation_error`, `size_mismatch` |
| 401 | احراز هویت نامعتبر/باطل | `session_revoked`, `invalid_token` |
| 403 | مجاز نیست | `forbidden`, `reauth_required`, `admin_access_denied_e2ee` |
| 404 | یافت نشد یا پنهان برای کاربر | `not_found` |
| 409 | تعارض وضعیت | `envelope_coverage`, `conversation_archived`, `idempotency_conflict` |
| 410 | دعوت منقضی/تمام‌شده | `invitation_expired` |
| 411 | Content-Length لازم است | `length_required` |
| 413 | بزرگ‌تر از حد | `payload_too_large` |
| 422 | پشتیبانی‌نشده | `server_search_unsupported`, `restore_scope_unsupported` |
| 429 | محدودیت نرخ | `rate_limited` |
| 503 | وابستگی/اعتبارنامه آماده نیست | `provider_not_connected` |

## صفحه‌بندی

- فهرست‌ها: `page` (از ۱) و `pageSize` (۱ تا ۲۰۰، پیش‌فرض ۵۰). `meta` شامل `{page,pageSize,total}` است.
- پیام‌ها: `before` (timestamp) و `limit` (حداکثر ۱۰۰).
- فهرست‌های محدودشده (مثل دستگاه‌ها) سقف ثابت دارند و `total` را گزارش نمی‌کنند.

## Idempotency

ارسال پیام با `Idempotency-Key` اثر انگشت SHA-256 از `METHOD pathname body` می‌سازد. درخواست تکراری با همان کلید و بدنه، همان پاسخ ذخیره‌شده را برمی‌گرداند (همان `id`). بدنه‌ی متفاوت با همان کلید `409 idempotency_conflict` می‌گیرد.

## گروه‌های مسیر

| سند | گروه‌ها |
| --- | ------- |
| [setup-auth.md](setup-auth.md) | setup، auth، admin keys |
| [members-devices.md](members-devices.md) | members، invitations، devices |
| [conversations-messages.md](conversations-messages.md) | conversations، messages، keys، receipts، admin-access |
| [attachments-storage.md](attachments-storage.md) | storage providers، attachments |
| [settings-backups.md](settings-backups.md) | settings، backups |
| [monitoring-audit.md](monitoring-audit.md) | monitoring، audit |

## نکات رفتاری مهم

- محتوای پیام و فایل همیشه رمزشده است؛ سرور آن را نمی‌خواند.
- بدون هدر دستگاه، متن رمز پیام `null` برمی‌گردد حتی برای عضو گفتگو.
- جستجوی سمت سرور وجود ندارد (`422`).
- حالت رمزنگاری (Managed/E2EE) در هر پیام ثبت می‌شود و فقط بر پیام‌های جدید اثر می‌گذارد.
- دسترسی مدیریتی به محتوای Managed با reauth/دلیل/دستگاه و حسابرسی ممکن است؛ به محتوای E2EE ممکن نیست.
- پیوست بزرگ‌تر از ۸ مبی‌بایت به checksum کلاینتی و بالاتر از ۲۰ مبی‌بایت برای مهاجرت محدودیت دارد.

</div>