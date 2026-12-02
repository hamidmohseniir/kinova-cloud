-- Kinova file index. Google Drive stores the bytes; this table stores only
-- metadata and the Drive file identifier used to fetch the private file again.
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  drive_file_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio', 'other')),
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS files_live_created_at_idx
  ON files (deleted_at, created_at DESC);
