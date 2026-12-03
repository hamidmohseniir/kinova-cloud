-- Kinova core API schema (phase 2). Additive migration: keeps the existing
-- files table from 0001_files untouched. Statements are plain DDL/DML so the
-- deployment engine's statement splitter can apply them in order.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS family_members (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users (id),
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'restricted')),
  status TEXT NOT NULL CHECK (status IN ('active', 'invited', 'suspended')),
  joined_at TEXT NOT NULL,
  last_active_at TEXT,
  note TEXT
);

CREATE INDEX IF NOT EXISTS family_members_status_idx ON family_members (status, joined_at DESC);

CREATE TABLE IF NOT EXISTS admin_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users (id),
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS used_bootstrap_tokens (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  used_at TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id)
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES family_members (id),
  name TEXT NOT NULL,
  os TEXT NOT NULL,
  model TEXT,
  current_key_id TEXT,
  registered_at TEXT NOT NULL,
  last_active_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  revoked_at TEXT,
  revoked_by_user_id TEXT
);

CREATE INDEX IF NOT EXISTS devices_member_status_idx ON devices (member_id, status);

CREATE TABLE IF NOT EXISTS device_keys (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices (id),
  version INTEGER NOT NULL,
  public_key TEXT NOT NULL,
  alg TEXT NOT NULL,
  created_at TEXT NOT NULL,
  retired_at TEXT,
  UNIQUE (device_id, version)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  device_id TEXT,
  device_label TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  access_token_hash TEXT NOT NULL UNIQUE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  access_expires_at TEXT NOT NULL,
  refresh_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_reason TEXT
);

CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sessions_device_idx ON sessions (device_id);

CREATE TABLE IF NOT EXISTS login_history (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  email TEXT NOT NULL,
  at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  result TEXT NOT NULL CHECK (result IN ('success', 'failed')),
  note TEXT
);

CREATE INDEX IF NOT EXISTS login_history_email_idx ON login_history (email, at DESC);

CREATE TABLE IF NOT EXISTS reauth_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  session_id TEXT NOT NULL REFERENCES sessions (id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  created_by_user_id TEXT NOT NULL REFERENCES users (id),
  target_user_id TEXT REFERENCES users (id),
  note TEXT,
  expires_at TEXT NOT NULL,
  max_uses INTEGER NOT NULL CHECK (max_uses >= 1),
  uses INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS invitations_status_idx ON invitations (revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('direct', 'group')),
  encryption_mode TEXT NOT NULL CHECK (encryption_mode IN ('managed', 'e2ee')),
  created_by_member_id TEXT NOT NULL REFERENCES family_members (id),
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id TEXT NOT NULL REFERENCES conversations (id),
  member_id TEXT NOT NULL REFERENCES family_members (id),
  role TEXT NOT NULL CHECK (role IN ('member', 'admin')),
  joined_at TEXT NOT NULL,
  left_at TEXT,
  PRIMARY KEY (conversation_id, member_id)
);

CREATE INDEX IF NOT EXISTS conversation_members_member_idx ON conversation_members (member_id, left_at);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations (id),
  sender_member_id TEXT NOT NULL REFERENCES family_members (id),
  sender_device_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('text', 'image', 'file', 'voice', 'system')),
  ciphertext TEXT NOT NULL,
  encryption_mode TEXT NOT NULL CHECK (encryption_mode IN ('managed', 'e2ee')),
  key_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS message_key_envelopes (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages (id),
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('device', 'admin_key')),
  recipient_id TEXT NOT NULL,
  wrapped_key TEXT NOT NULL,
  alg TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (message_id, recipient_type, recipient_id)
);

CREATE INDEX IF NOT EXISTS message_key_envelopes_recipient_idx
  ON message_key_envelopes (recipient_type, recipient_id);

CREATE TABLE IF NOT EXISTS message_receipts (
  message_id TEXT NOT NULL REFERENCES messages (id),
  device_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('delivered', 'read')),
  at TEXT NOT NULL,
  PRIMARY KEY (message_id, device_id, status)
);

CREATE TABLE IF NOT EXISTS storage_providers (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('googleDrive', 'r2', 'sftp', 's3')),
  name TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('connected', 'disconnected', 'error', 'unsupported')),
  is_default INTEGER NOT NULL DEFAULT 0,
  path TEXT NOT NULL DEFAULT '',
  config_json TEXT NOT NULL DEFAULT '{}',
  secret_ref TEXT,
  error TEXT,
  last_check_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT REFERENCES messages (id),
  conversation_id TEXT REFERENCES conversations (id),
  uploaded_by_member_id TEXT NOT NULL REFERENCES family_members (id),
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio', 'document', 'archive', 'other')),
  provider_id TEXT REFERENCES storage_providers (id),
  storage_key TEXT,
  encryption_mode TEXT NOT NULL CHECK (encryption_mode IN ('managed', 'e2ee')),
  checksum_sha256 TEXT,
  checksum_source TEXT NOT NULL DEFAULT 'none' CHECK (checksum_source IN ('server', 'client', 'none')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'stored', 'archived', 'orphan', 'deleted')),
  created_at TEXT NOT NULL,
  stored_at TEXT,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS attachments_status_idx ON attachments (status, created_at DESC);
CREATE INDEX IF NOT EXISTS attachments_conversation_idx ON attachments (conversation_id);

CREATE TABLE IF NOT EXISTS storage_objects (
  id TEXT PRIMARY KEY,
  attachment_id TEXT NOT NULL REFERENCES attachments (id),
  provider_id TEXT NOT NULL REFERENCES storage_providers (id),
  object_key TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  checksum TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_migrations (
  id TEXT PRIMARY KEY,
  attachment_id TEXT NOT NULL REFERENCES attachments (id),
  from_provider_id TEXT NOT NULL,
  to_provider_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
  error TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS backup_policies (
  id TEXT PRIMARY KEY,
  schedule_cron TEXT,
  scope_json TEXT NOT NULL,
  destination_provider_id TEXT,
  keep_copies INTEGER NOT NULL CHECK (keep_copies >= 1),
  include_settings INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backup_jobs (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('manual', 'scheduled')),
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  destination_provider_id TEXT,
  size_bytes INTEGER,
  checksum TEXT,
  error TEXT,
  scope_json TEXT NOT NULL,
  created_by_user_id TEXT
);

CREATE INDEX IF NOT EXISTS backup_jobs_started_idx ON backup_jobs (started_at DESC);

CREATE TABLE IF NOT EXISTS backup_versions (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES backup_jobs (id),
  version INTEGER NOT NULL,
  storage_key TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  checksum TEXT NOT NULL,
  created_at TEXT NOT NULL,
  verified_at TEXT
);

CREATE TABLE IF NOT EXISTS admin_key_versions (
  id TEXT PRIMARY KEY,
  admin_account_id TEXT NOT NULL REFERENCES admin_accounts (id),
  version INTEGER NOT NULL,
  public_key TEXT NOT NULL,
  alg TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'retired')),
  created_at TEXT NOT NULL,
  retired_at TEXT,
  UNIQUE (admin_account_id, version)
);

CREATE INDEX IF NOT EXISTS admin_key_versions_active_idx ON admin_key_versions (status);

CREATE TABLE IF NOT EXISTS key_recovery_records (
  id TEXT PRIMARY KEY,
  admin_key_version_id TEXT NOT NULL REFERENCES admin_key_versions (id),
  status TEXT NOT NULL CHECK (status IN ('recorded', 'verified', 'missing')),
  location TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  last_verified_at TEXT
);

CREATE TABLE IF NOT EXISTS admin_access_logs (
  id TEXT PRIMARY KEY,
  admin_account_id TEXT NOT NULL REFERENCES admin_accounts (id),
  conversation_id TEXT NOT NULL REFERENCES conversations (id),
  message_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('view_messages', 'view_file', 'export')),
  reason TEXT NOT NULL,
  device_id TEXT,
  key_version_id TEXT,
  at TEXT NOT NULL,
  ip TEXT
);

CREATE INDEX IF NOT EXISTS admin_access_logs_at_idx ON admin_access_logs (at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  at TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('admin', 'member', 'device', 'system', 'anonymous')),
  actor_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  result TEXT NOT NULL CHECK (result IN ('success', 'failure', 'denied')),
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  detail_json TEXT NOT NULL DEFAULT '{}',
  ip TEXT,
  prev_hash TEXT,
  hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS audit_logs_at_idx ON audit_logs (at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx ON audit_logs (action, at DESC);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  group_name TEXT NOT NULL,
  sensitive INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT
);

CREATE TABLE IF NOT EXISTS setting_history (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  old_value_json TEXT,
  new_value_json TEXT,
  actor_user_id TEXT,
  at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS setting_history_key_idx ON setting_history (key, at DESC);

CREATE TABLE IF NOT EXISTS encryption_mode_history (
  id TEXT PRIMARY KEY,
  from_mode TEXT NOT NULL,
  to_mode TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_errors (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL,
  code TEXT NOT NULL,
  detail TEXT
);

CREATE INDEX IF NOT EXISTS api_errors_at_idx ON api_errors (at DESC);
