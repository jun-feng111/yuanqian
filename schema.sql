CREATE TABLE IF NOT EXISTS couple_state (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS photo_chunks (
  photo_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (photo_id, idx)
);

CREATE INDEX IF NOT EXISTS idx_photo_chunks_pid ON photo_chunks(photo_id);
