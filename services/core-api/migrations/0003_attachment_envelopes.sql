-- Attachment key envelopes keep the per-file content key wrapped for recipient
-- devices (and for active admin key versions under Managed encryption).
-- Additive migration; no existing table is altered.

CREATE TABLE IF NOT EXISTS attachment_key_envelopes (
  id TEXT PRIMARY KEY,
  attachment_id TEXT NOT NULL REFERENCES attachments (id),
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('device', 'admin_key')),
  recipient_id TEXT NOT NULL,
  wrapped_key TEXT NOT NULL,
  alg TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (attachment_id, recipient_type, recipient_id)
);

CREATE INDEX IF NOT EXISTS attachment_key_envelopes_recipient_idx
  ON attachment_key_envelopes (recipient_type, recipient_id);
