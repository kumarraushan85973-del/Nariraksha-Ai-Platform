import { v4 as uuidv4 } from 'uuid';
import { logger } from '../config/logger';
import { getDb } from '../db';
import { notificationService } from './notifications/notificationService';
import type { NotificationChannel, NotificationContact } from './notifications/types';
import { emitToUser } from './socketService';

export interface EmergencyTriggerInput {
  userId: string;
  userName: string;
  detectionEventId?: string | null;
  triggerType: 'voice_ai' | 'manual_sos' | 'test_simulation';
  detectedKeyword: string | null;
  soundCategory: string;
  confidence: number;
  countdownSeconds?: number;
  testMode?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  liveGpsContactIds?: string[];
}

export async function getUserSettings(userId: string) {
  const db = getDb();
  const res = await db.query<{
    user_id: string;
    custom_keywords_json: string;
    confidence_threshold: number;
    countdown_seconds: number;
    active_ai_provider: string;
    consent_cloud_audio: boolean | number;
    auto_record_sos_evidence?: boolean | number;
    auto_share_live_location?: boolean | number;
    test_mode: boolean | number;
    preferred_language: string;
    updated_at: string;
  }>('SELECT * FROM user_settings WHERE user_id = $1', [userId]);

  if (res.rows.length === 0) {
    return {
      userId,
      customKeywords: [] as string[],
      confidenceThreshold: 0.68,
      countdownSeconds: 10,
      activeAiProvider: 'local_fallback' as const,
      consentCloudAudio: false,
      autoRecordSosEvidence: true,
      autoShareLiveLocation: true,
      testMode: true,
      preferredLanguage: 'bilingual' as const,
    };
  }

  const row = res.rows[0];
  let customKeywords: string[] = [];
  try {
    customKeywords = JSON.parse(row.custom_keywords_json || '[]');
  } catch {
    customKeywords = [];
  }

  return {
    userId: row.user_id,
    customKeywords,
    confidenceThreshold: Number(row.confidence_threshold),
    countdownSeconds: Number(row.countdown_seconds),
    activeAiProvider: row.active_ai_provider,
    consentCloudAudio: Boolean(row.consent_cloud_audio),
    autoRecordSosEvidence:
      row.auto_record_sos_evidence === undefined ? true : Boolean(row.auto_record_sos_evidence),
    autoShareLiveLocation:
      row.auto_share_live_location === undefined ? true : Boolean(row.auto_share_live_location),
    testMode: Boolean(row.test_mode),
    preferredLanguage: row.preferred_language as 'en' | 'hi' | 'bilingual',
  };
}

export async function getLatestLocation(userId: string) {
  const db = getDb();
  const res = await db.query<{
    id: string;
    latitude: number;
    longitude: number;
    accuracy: number | null;
    address_label: string | null;
    maps_url: string;
    source: string;
    recorded_at: string;
  }>('SELECT * FROM locations WHERE user_id = $1 ORDER BY recorded_at DESC LIMIT 1', [userId]);

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  return {
    id: row.id,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    accuracy: row.accuracy !== null ? Number(row.accuracy) : null,
    addressLabel: row.address_label,
    mapsUrl: row.maps_url,
    source: row.source,
    recordedAt: row.recorded_at,
  };
}

export async function createEmergencyAlert(input: EmergencyTriggerInput) {
  const db = getDb();
  const settings = await getUserSettings(input.userId);
  const latestLoc = await getLatestLocation(input.userId);

  const latitude = input.latitude ?? latestLoc?.latitude ?? null;
  const longitude = input.longitude ?? latestLoc?.longitude ?? null;
  const mapsUrl =
    latitude !== null && longitude !== null
      ? `https://www.google.com/maps?q=${latitude},${longitude}`
      : latestLoc?.mapsUrl ?? null;

  const countdownSeconds = input.countdownSeconds ?? settings.countdownSeconds;
  const testMode = input.testMode ?? settings.testMode;
  const alertId = uuidv4();
  const triggeredAt = new Date().toISOString();

  let liveGpsContactIds = input.liveGpsContactIds;
  if (!liveGpsContactIds) {
    const gpsContactsRes = await db.query<{ id: string; share_live_gps: boolean | number }>(
      'SELECT id, share_live_gps FROM trusted_contacts WHERE user_id = $1',
      [input.userId]
    );
    const preferred = gpsContactsRes.rows
      .filter((c) => c.share_live_gps === undefined || Boolean(c.share_live_gps))
      .map((c) => c.id);
    liveGpsContactIds = preferred.length > 0 ? preferred : gpsContactsRes.rows.map((c) => c.id);
  }

  await db.query(
    `INSERT INTO emergency_alerts (
      id, user_id, detection_event_id, trigger_type, detected_keyword, sound_category,
      confidence, status, countdown_seconds, test_mode, latitude, longitude, maps_url,
      live_gps_contact_ids_json, triggered_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      alertId,
      input.userId,
      input.detectionEventId ?? null,
      input.triggerType,
      input.detectedKeyword,
      input.soundCategory,
      input.confidence,
      'pending_countdown',
      countdownSeconds,
      testMode,
      latitude,
      longitude,
      mapsUrl,
      JSON.stringify(liveGpsContactIds),
      triggeredAt,
    ]
  );

  const alertRecord = {
    id: alertId,
    userId: input.userId,
    detectionEventId: input.detectionEventId ?? null,
    triggerType: input.triggerType,
    detectedKeyword: input.detectedKeyword,
    soundCategory: input.soundCategory,
    confidence: input.confidence,
    status: 'pending_countdown' as const,
    countdownSeconds,
    testMode,
    latitude,
    longitude,
    mapsUrl,
    liveGpsContactIds,
    triggeredAt,
  };

  emitToUser(input.userId, 'emergency:detected', alertRecord);
  logger.warn('emergency', 'Emergency countdown started', {
    alertId,
    triggerType: input.triggerType,
    confidence: input.confidence,
    testMode,
  });

  return alertRecord;
}

export async function confirmEmergencyAlert(
  userId: string,
  userName: string,
  alertId: string,
  overrideLat?: number,
  overrideLng?: number,
  overrideContactIds?: string[]
) {
  const db = getDb();
  const alertRes = await db.query<{
    id: string;
    user_id: string;
    detected_keyword: string | null;
    sound_category: string;
    confidence: number;
    status: string;
    test_mode: boolean | number;
    latitude: number | null;
    longitude: number | null;
    maps_url: string | null;
    live_gps_contact_ids_json?: string;
    triggered_at: string;
  }>('SELECT * FROM emergency_alerts WHERE id = $1 AND user_id = $2', [alertId, userId]);

  if (alertRes.rows.length === 0) {
    return null;
  }

  const alert = alertRes.rows[0];
  if (alert.status === 'cancelled_false_alarm') {
    return { alreadyCancelled: true, alert };
  }

  const latestLoc = await getLatestLocation(userId);
  const latitude = overrideLat ?? alert.latitude ?? latestLoc?.latitude ?? null;
  const longitude = overrideLng ?? alert.longitude ?? latestLoc?.longitude ?? null;
  const mapsUrl =
    latitude !== null && longitude !== null
      ? `https://www.google.com/maps?q=${latitude},${longitude}`
      : alert.maps_url ?? latestLoc?.mapsUrl ?? null;

  const contactsRes = await db.query<{
    id: string;
    name: string;
    phone: string;
    email: string;
    preferred_method: NotificationChannel;
    is_test_contact: boolean | number;
    share_live_gps?: boolean | number;
  }>(
    'SELECT id, name, phone, email, preferred_method, is_test_contact, share_live_gps FROM trusted_contacts WHERE user_id = $1',
    [userId]
  );

  let selectedIds = overrideContactIds;
  if (!selectedIds) {
    try {
      const parsed = JSON.parse(alert.live_gps_contact_ids_json || '[]') as string[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        selectedIds = parsed;
      }
    } catch {
      selectedIds = undefined;
    }
  }

  const allContacts: NotificationContact[] = contactsRes.rows.map((c) => ({
    id: c.id,
    name: c.name,
    phone: c.phone,
    email: c.email,
    preferredMethod: c.preferred_method,
    isTestContact: Boolean(c.is_test_contact),
  }));

  const contacts =
    selectedIds && selectedIds.length > 0
      ? allContacts.filter((c) => selectedIds!.includes(c.id))
      : allContacts;

  const testMode = Boolean(alert.test_mode);
  const deliveries = await notificationService.dispatchBatch(contacts, {
    alertId: alert.id,
    userName,
    detectedKeyword: alert.detected_keyword,
    soundCategory: alert.sound_category,
    confidence: Number(alert.confidence),
    latitude,
    longitude,
    mapsUrl,
    triggeredAt: alert.triggered_at,
    testMode,
  });

  for (const d of deliveries) {
    await db.query(
      `INSERT INTO alert_deliveries (
        id, alert_id, contact_id, contact_name, channel, provider, status, provider_message_id, error_message, attempted_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        uuidv4(),
        alert.id,
        d.contactId,
        d.contactName,
        d.channel,
        d.provider,
        d.status,
        d.providerMessageId,
        d.errorMessage,
        d.attemptedAt,
      ]
    );
  }

  let finalStatus: 'confirmed_dispatched' | 'dispatch_partial_failure' | 'dispatch_failed' =
    'confirmed_dispatched';
  if (deliveries.length > 0) {
    const succeeded = deliveries.filter(
      (d) => d.status === 'DELIVERED' || d.status === 'SANDBOX_SIMULATED'
    ).length;
    if (succeeded === 0) {
      finalStatus = 'dispatch_failed';
    } else if (succeeded < deliveries.length) {
      finalStatus = 'dispatch_partial_failure';
    }
  }

  const resolvedAt = new Date().toISOString();
  const finalRecipientIds = contacts.map((c) => c.id);
  await db.query(
    `UPDATE emergency_alerts
     SET status = $1, latitude = $2, longitude = $3, maps_url = $4,
         live_gps_contact_ids_json = $5, resolved_at = $6
     WHERE id = $7 AND user_id = $8`,
    [
      finalStatus,
      latitude,
      longitude,
      mapsUrl,
      JSON.stringify(finalRecipientIds),
      resolvedAt,
      alert.id,
      userId,
    ]
  );

  const result = {
    id: alert.id,
    status: finalStatus,
    testMode,
    latitude,
    longitude,
    mapsUrl,
    liveGpsContactIds: finalRecipientIds,
    resolvedAt,
    deliveries,
  };

  emitToUser(userId, 'emergency:confirmed', result);
  logger.info('emergency', 'Emergency alert processed', {
    alertId: alert.id,
    finalStatus,
    deliveryCount: deliveries.length,
    testMode,
  });

  return result;
}

export async function cancelEmergencyAlert(userId: string, alertId: string, reason = 'Cancelled by user') {
  const db = getDb();
  const alertRes = await db.query<{ id: string; status: string }>(
    'SELECT id, status FROM emergency_alerts WHERE id = $1 AND user_id = $2',
    [alertId, userId]
  );

  if (alertRes.rows.length === 0) {
    return null;
  }

  const resolvedAt = new Date().toISOString();
  await db.query(
    `UPDATE emergency_alerts
     SET status = 'cancelled_false_alarm', cancellation_reason = $1, resolved_at = $2
     WHERE id = $3 AND user_id = $4`,
    [reason, resolvedAt, alertId, userId]
  );

  const result = {
    id: alertId,
    status: 'cancelled_false_alarm' as const,
    cancellationReason: reason,
    resolvedAt,
  };

  emitToUser(userId, 'emergency:cancelled', result);
  logger.info('emergency', 'Emergency alert cancelled as false alarm', { alertId, reason });
  return result;
}

export async function recordLiveSosLocation(input: {
  userId: string;
  alertId: string;
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  source?: string;
}) {
  const db = getDb();
  const alertRes = await db.query<{ id: string; status: string }>(
    'SELECT id, status FROM emergency_alerts WHERE id = $1 AND user_id = $2',
    [input.alertId, input.userId]
  );

  if (alertRes.rows.length === 0) {
    return { error: 'ALERT_NOT_FOUND' as const };
  }
  if (alertRes.rows[0].status === 'cancelled_false_alarm') {
    return { error: 'ALERT_CANCELLED' as const };
  }

  const mapsUrl = `https://www.google.com/maps?q=${input.latitude},${input.longitude}`;
  const recordedAt = new Date().toISOString();
  const pointId = uuidv4();
  const locId = uuidv4();
  const source = input.source || 'browser_gps';

  await db.query(
    `INSERT INTO emergency_location_updates (
      id, alert_id, user_id, latitude, longitude, accuracy, maps_url, source, recorded_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      pointId,
      input.alertId,
      input.userId,
      input.latitude,
      input.longitude,
      input.accuracy ?? null,
      mapsUrl,
      source,
      recordedAt,
    ]
  );

  await db.query(
    `INSERT INTO locations (id, user_id, latitude, longitude, accuracy, address_label, maps_url, source, recorded_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      locId,
      input.userId,
      input.latitude,
      input.longitude,
      input.accuracy ?? null,
      'Live SOS Tracking Ping',
      mapsUrl,
      source === 'manual_fallback' ? 'manual_fallback' : 'browser_gps',
      recordedAt,
    ]
  );

  await db.query(
    'UPDATE emergency_alerts SET latitude = $1, longitude = $2, maps_url = $3 WHERE id = $4 AND user_id = $5',
    [input.latitude, input.longitude, mapsUrl, input.alertId, input.userId]
  );

  const point = {
    id: pointId,
    alertId: input.alertId,
    latitude: input.latitude,
    longitude: input.longitude,
    accuracy: input.accuracy ?? null,
    mapsUrl,
    source,
    recordedAt,
  };

  emitToUser(input.userId, 'location:updated', {
    id: locId,
    latitude: input.latitude,
    longitude: input.longitude,
    accuracy: input.accuracy ?? null,
    addressLabel: 'Live SOS Tracking Ping',
    mapsUrl,
    source: source === 'manual_fallback' ? 'manual_fallback' : 'browser_gps',
    recordedAt,
  });
  emitToUser(input.userId, 'emergency:location_trail', point);

  return { point };
}

export async function getSosLocationTrail(alertId: string) {
  const db = getDb();
  const res = await db.query<{
    id: string;
    alert_id: string;
    latitude: number;
    longitude: number;
    accuracy: number | null;
    maps_url: string;
    source: string;
    recorded_at: string;
  }>(
    'SELECT id, alert_id, latitude, longitude, accuracy, maps_url, source, recorded_at FROM emergency_location_updates WHERE alert_id = $1 ORDER BY recorded_at DESC LIMIT 50',
    [alertId]
  );

  return res.rows.map((r) => ({
    id: r.id,
    alertId: r.alert_id,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    accuracy: r.accuracy !== null ? Number(r.accuracy) : null,
    mapsUrl: r.maps_url,
    source: r.source,
    recordedAt: r.recorded_at,
  }));
}

export async function updateEmergencyGpsRecipients(
  userId: string,
  alertId: string,
  contactIds: string[]
) {
  const db = getDb();
  const res = await db.query(
    'UPDATE emergency_alerts SET live_gps_contact_ids_json = $1 WHERE id = $2 AND user_id = $3',
    [JSON.stringify(contactIds), alertId, userId]
  );
  if (res.rowCount === 0) return null;
  return { alertId, liveGpsContactIds: contactIds };
}
