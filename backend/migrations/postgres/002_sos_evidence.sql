-- NariRaksha AI — PostgreSQL Migration 002: Automatic SOS Camera & Audio Evidence Recording
ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS auto_record_sos_evidence BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS emergency_evidence (
  id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL REFERENCES emergency_alerts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK (media_type IN ('video_audio', 'audio_only')),
  mime_type TEXT NOT NULL,
  file_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emergency_evidence_alert ON emergency_evidence(alert_id);
CREATE INDEX IF NOT EXISTS idx_emergency_evidence_user ON emergency_evidence(user_id, recorded_at DESC);
