-- NariRaksha AI — SQLite Migration 003: Automatic Live Location Sharing During Active SOS
ALTER TABLE user_settings
  ADD COLUMN auto_share_live_location INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS emergency_location_updates (
  id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL REFERENCES emergency_alerts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  accuracy REAL,
  maps_url TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'browser_gps',
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_emergency_loc_alert ON emergency_location_updates(alert_id, recorded_at DESC);
