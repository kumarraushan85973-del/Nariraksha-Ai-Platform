-- NariRaksha AI — PostgreSQL Migration 005: Global Universal Messaging (SMS + WhatsApp Cloud API)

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
  consent_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  test_mode BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL CHECK (
    status IN ('QUEUED', 'ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'SANDBOX_SIMULATED', 'NOT_CONFIGURED', 'FAILED')
  ),
  provider_message_id TEXT,
  provider_status_raw TEXT,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  status_history_json TEXT NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMPTZ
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
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_delivery_events_message ON message_delivery_events(message_id, recorded_at DESC);

ALTER TABLE alert_deliveries DROP CONSTRAINT IF EXISTS alert_deliveries_status_check;
ALTER TABLE alert_deliveries ADD CONSTRAINT alert_deliveries_status_check CHECK (
  status IN ('QUEUED', 'ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'SANDBOX_SIMULATED', 'NOT_CONFIGURED', 'FAILED')
);
