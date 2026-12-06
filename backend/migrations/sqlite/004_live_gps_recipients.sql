-- NariRaksha AI — SQLite Migration 004: Selective Live GPS Recipients & Actual Sandbox Inbox
ALTER TABLE trusted_contacts
  ADD COLUMN share_live_gps INTEGER NOT NULL DEFAULT 1;

ALTER TABLE emergency_alerts
  ADD COLUMN live_gps_contact_ids_json TEXT NOT NULL DEFAULT '[]';

UPDATE user_settings SET test_mode = 0;

CREATE TABLE IF NOT EXISTS sandbox_inbox (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  alert_id TEXT,
  contact_id TEXT,
  contact_name TEXT NOT NULL,
  channel TEXT NOT NULL,
  recipient_target TEXT NOT NULL,
  message TEXT NOT NULL,
  maps_url TEXT,
  payload_json TEXT NOT NULL,
  secret_verified INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sandbox_inbox_received ON sandbox_inbox(received_at DESC);
