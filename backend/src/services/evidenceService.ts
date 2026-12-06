import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../config/logger';
import { getDb } from '../db';
import {
  decodeBase64Media,
  isAllowedMediaMimeType,
  isPathInsideRoot,
  resolveSafeStoragePath,
} from '../utils/security';
import { emitToUser } from './socketService';

export const MAX_EVIDENCE_BYTES = 48 * 1024 * 1024; // ~48 MB binary (supports up to 10 min compressed video+audio)

export interface SaveEvidenceInput {
  userId: string;
  alertId: string;
  mediaType: 'video_audio' | 'audio_only';
  mimeType: string;
  dataBase64: string;
  durationMs: number;
}

export interface EvidenceRecord {
  id: string;
  alertId: string;
  userId: string;
  mediaType: 'video_audio' | 'audio_only';
  mimeType: string;
  sizeBytes: number;
  durationMs: number;
  recordedAt: string;
}

const EVIDENCE_ROOT = path.resolve(process.cwd(), 'data', 'evidence');

export async function saveSosEvidence(input: SaveEvidenceInput): Promise<EvidenceRecord> {
  const db = getDb();
  const alertRes = await db.query<{ id: string; status: string }>(
    'SELECT id, status FROM emergency_alerts WHERE id = $1 AND user_id = $2',
    [input.alertId, input.userId]
  );

  if (alertRes.rows.length === 0) {
    throw new Error('ALERT_NOT_FOUND');
  }
  if (alertRes.rows[0].status === 'cancelled_false_alarm') {
    throw new Error('ALERT_CANCELLED');
  }

  if (!isAllowedMediaMimeType(input.mimeType)) {
    throw new Error('UNSUPPORTED_MEDIA_TYPE');
  }

  const buffer = decodeBase64Media(input.dataBase64, MAX_EVIDENCE_BYTES);

  const evidenceId = uuidv4();
  const normalizedMime = input.mimeType.trim().toLowerCase();
  const ext = normalizedMime.includes('mp4') ? 'mp4' : normalizedMime.includes('ogg') ? 'ogg' : 'webm';
  const filePath = resolveSafeStoragePath(EVIDENCE_ROOT, input.userId, `${evidenceId}.${ext}`);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);

  const recordedAt = new Date().toISOString();
  await db.query(
    `INSERT INTO emergency_evidence (
      id, alert_id, user_id, media_type, mime_type, file_path, size_bytes, duration_ms, recorded_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      evidenceId,
      input.alertId,
      input.userId,
      input.mediaType,
      input.mimeType,
      filePath,
      buffer.length,
      Math.max(0, Math.round(input.durationMs)),
      recordedAt,
    ]
  );

  const record: EvidenceRecord = {
    id: evidenceId,
    alertId: input.alertId,
    userId: input.userId,
    mediaType: input.mediaType,
    mimeType: input.mimeType,
    sizeBytes: buffer.length,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    recordedAt,
  };

  emitToUser(input.userId, 'emergency:evidence', record);
  logger.info('evidence', 'Saved SOS camera/audio evidence clip', {
    evidenceId,
    alertId: input.alertId,
    mediaType: input.mediaType,
    sizeBytes: buffer.length,
  });

  return record;
}

export async function getEvidenceForAlert(alertId: string) {
  const db = getDb();
  const res = await db.query<{
    id: string;
    alert_id: string;
    user_id: string;
    media_type: 'video_audio' | 'audio_only';
    mime_type: string;
    size_bytes: number;
    duration_ms: number;
    recorded_at: string;
  }>('SELECT id, alert_id, user_id, media_type, mime_type, size_bytes, duration_ms, recorded_at FROM emergency_evidence WHERE alert_id = $1 ORDER BY recorded_at DESC', [
    alertId,
  ]);

  return res.rows.map((r) => ({
    id: r.id,
    alertId: r.alert_id,
    mediaType: r.media_type,
    mimeType: r.mime_type,
    sizeBytes: Number(r.size_bytes),
    durationMs: Number(r.duration_ms),
    recordedAt: r.recorded_at,
  }));
}

export async function getEvidenceFile(userId: string, evidenceId: string) {
  const db = getDb();
  const res = await db.query<{
    id: string;
    mime_type: string;
    file_path: string;
    media_type: string;
  }>('SELECT id, mime_type, file_path, media_type FROM emergency_evidence WHERE id = $1 AND user_id = $2', [
    evidenceId,
    userId,
  ]);

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  if (!isPathInsideRoot(EVIDENCE_ROOT, row.file_path) || !fs.existsSync(row.file_path)) {
    return null;
  }

  const safeMimeType = isAllowedMediaMimeType(row.mime_type)
    ? row.mime_type
    : row.media_type === 'video_audio'
    ? 'video/webm'
    : 'audio/webm';

  return {
    id: row.id,
    mimeType: safeMimeType,
    filePath: path.resolve(row.file_path),
    mediaType: row.media_type,
  };
}

export async function listAllEvidenceForUser(userId: string) {
  const db = getDb();
  const res = await db.query<{
    id: string;
    alert_id: string;
    media_type: 'video_audio' | 'audio_only';
    mime_type: string;
    size_bytes: number;
    duration_ms: number;
    recorded_at: string;
    trigger_type: string | null;
    detected_keyword: string | null;
    sound_category: string | null;
    alert_status: string | null;
    maps_url: string | null;
  }>(
    `SELECT e.id, e.alert_id, e.media_type, e.mime_type, e.size_bytes, e.duration_ms, e.recorded_at,
            a.trigger_type, a.detected_keyword, a.sound_category, a.status as alert_status, a.maps_url
     FROM emergency_evidence e
     LEFT JOIN emergency_alerts a ON a.id = e.alert_id
     WHERE e.user_id = $1
     ORDER BY e.recorded_at DESC
     LIMIT 100`,
    [userId]
  );

  return res.rows.map((r) => ({
    id: r.id,
    alertId: r.alert_id,
    mediaType: r.media_type,
    mimeType: r.mime_type,
    sizeBytes: Number(r.size_bytes),
    durationMs: Number(r.duration_ms),
    recordedAt: r.recorded_at,
    triggerType: r.trigger_type,
    detectedKeyword: r.detected_keyword,
    soundCategory: r.sound_category,
    alertStatus: r.alert_status,
    mapsUrl: r.maps_url,
  }));
}

export async function deleteEvidence(userId: string, evidenceId: string): Promise<boolean> {
  const db = getDb();
  const res = await db.query<{ id: string; file_path: string }>(
    'SELECT id, file_path FROM emergency_evidence WHERE id = $1 AND user_id = $2',
    [evidenceId, userId]
  );

  if (res.rows.length === 0) {
    return false;
  }

  const filePath = res.rows[0].file_path;
  await db.query('DELETE FROM emergency_evidence WHERE id = $1 AND user_id = $2', [
    evidenceId,
    userId,
  ]);

  try {
    if (filePath && isPathInsideRoot(EVIDENCE_ROOT, filePath) && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore disk cleanup failure after DB row removal
  }

  return true;
}
