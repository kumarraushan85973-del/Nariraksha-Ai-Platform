-- NariRaksha AI — PostgreSQL Migration 004: Selective Live GPS Recipients & Actual Sandbox Inbox
ALTER TABLE trusted_contacts
  ADD COLUMN IF NOT EXISTS share_live_gps BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE emergency_alerts
  ADD COLUMN IF NOT EXISTS live_gps_contact_ids_json TEXT NOT NULL DEFAULT '[]';

UPDATE user_settings SET test_mode = FALSE;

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
  secret_verified BOOLEAN NOT NULL DEFAULT FALSE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sandbox_inbox_received ON sandbox_inbox(received_at DESC);
