-- NariRaksha AI — SQLite Migration 005: Global Universal Messaging (SMS + WhatsApp Cloud API)

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alert_id TEXT REFERENCES emergency_alerts(id) ON DELETE SET NULL,
  batch_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'whatsapp')),
  provider TEXT NOT NULL,
  message_type TEXT NOT NULL CHECK (message_type IN ('SOS', 'EMERGENCY_ALERT', 'LIVE_LOCATION', 'SAFE_CHECKIN', 'CUSTOM')),
  recipient_phone TEXT NOT NULL,
  country_code TEXT,
  dialing_code TEXT,
  recipient_name TEXT,
  template_id TEXT NOT NULL,
  template_variables_json TEXT NOT NULL DEFAULT '{}',
  rendered_preview TEXT NOT NULL DEFAULT '',
  consent_confirmed INTEGER NOT NULL DEFAULT 0,
  test_mode INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (
    status IN ('QUEUED', 'ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'SANDBOX_SIMULATED', 'NOT_CONFIGURED', 'FAILED')
  ),
  provider_message_id TEXT,
  provider_status_raw TEXT,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  status_history_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  delivered_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_messages_user_created ON messages(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_provider_id ON messages(provider_message_id);
CREATE INDEX IF NOT EXISTS idx_messages_batch_id ON messages(batch_id);
CREATE INDEX IF NOT EXISTS idx_messages_alert_id ON messages(alert_id);
CREATE INDEX IF NOT EXISTS idx_messages_idempotency ON messages(user_id, idempotency_key, created_at DESC);

CREATE TABLE IF NOT EXISTS message_delivery_events (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL CHECK (
    status IN ('QUEUED', 'ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'SANDBOX_SIMULATED', 'NOT_CONFIGURED', 'FAILED')
  ),
  raw_status TEXT,
  source TEXT NOT NULL CHECK (source IN ('api', 'webhook', 'status_poll', 'sandbox', 'retry', 'fallback')),
  note TEXT,
  raw_payload_json TEXT NOT NULL DEFAULT '{}',
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_delivery_events_message ON message_delivery_events(message_id, recorded_at DESC);

-- Expand alert_deliveries status constraint to distinguish ACCEPTED/SENT from provider-confirmed DELIVERED
CREATE TABLE IF NOT EXISTS alert_deliveries_new (
  id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL REFERENCES emergency_alerts(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES trusted_contacts(id) ON DELETE SET NULL,
  contact_name TEXT NOT NULL,
  channel TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('QUEUED', 'ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'SANDBOX_SIMULATED', 'NOT_CONFIGURED', 'FAILED')
  ),
  provider_message_id TEXT,
  error_message TEXT,
  attempted_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO alert_deliveries_new (
  id, alert_id, contact_id, contact_name, channel, provider, status, provider_message_id, error_message, attempted_at
)
SELECT
  id, alert_id, contact_id, contact_name, channel, provider, status, provider_message_id, error_message, attempted_at
FROM alert_deliveries;

DROP TABLE alert_deliveries;
ALTER TABLE alert_deliveries_new RENAME TO alert_deliveries;
CREATE INDEX IF NOT EXISTS idx_alert_deliveries_alert ON alert_deliveries(alert_id);
