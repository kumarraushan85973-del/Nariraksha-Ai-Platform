-- NariRaksha AI — PostgreSQL Migration 003: Automatic Live Location Sharing During Active SOS
ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS auto_share_live_location BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS emergency_location_updates (
  id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL REFERENCES emergency_alerts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  accuracy DOUBLE PRECISION,
  maps_url TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'browser_gps',
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emergency_loc_alert ON emergency_location_updates(alert_id, recorded_at DESC);
