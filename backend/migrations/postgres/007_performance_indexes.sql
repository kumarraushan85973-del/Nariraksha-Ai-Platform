-- NariRaksha AI — PostgreSQL Migration 007: Query Performance Indexes
CREATE INDEX IF NOT EXISTS idx_voice_sessions_user_status
  ON voice_sessions(user_id, status, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_emergency_alerts_user_keyword
  ON emergency_alerts(user_id, detected_keyword, triggered_at DESC);

CREATE INDEX IF NOT EXISTS idx_trusted_contacts_user_test
  ON trusted_contacts(user_id, is_test_contact);

CREATE INDEX IF NOT EXISTS idx_sandbox_inbox_user_received
  ON sandbox_inbox(user_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_emergency_evidence_alert_recorded
  ON emergency_evidence(alert_id, recorded_at DESC);
