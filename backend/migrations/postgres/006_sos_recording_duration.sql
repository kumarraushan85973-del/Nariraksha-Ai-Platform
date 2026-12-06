-- NariRaksha AI — PostgreSQL Migration 006: Configurable Extended SOS Video/Audio Recording Duration
ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS sos_recording_duration_seconds INTEGER NOT NULL DEFAULT 180;
