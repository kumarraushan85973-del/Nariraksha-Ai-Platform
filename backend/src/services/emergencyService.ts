import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { getDb } from '../db';
import { AppError } from '../middleware/errorHandler';
import { MessageModel } from '../models/Message';
import { toIsoString } from '../utils/security';
import { TtlCache } from '../utils/ttlCache';
import { notificationService } from './notifications/notificationService';
import type { NotificationChannel, NotificationContact, NotificationDeliveryResult } from './notifications/types';
import { sendGlobalSms } from './smsService';
import { emitToUser } from './socketService';
import { sendTemplateViaWhatsAppCloud } from './whatsappService';

export interface UserSettingsDto {
  userId: string;
  customKeywords: string[];
  confidenceThreshold: number;
  countdownSeconds: number;
  activeAiProvider: string;
  consentCloudAudio: boolean;
  autoRecordSosEvidence: boolean;
  autoShareLiveLocation: boolean;
  sosRecordingDurationSeconds: number;
  testMode: boolean;
  preferredLanguage: 'en' | 'hi' | 'bilingual';
}

const userSettingsCache = new TtlCache<UserSettingsDto>(15_000, 1000);

export function invalidateUserSettingsCache(userId: string): void {
  userSettingsCache.delete(userId);
}

export async function assertUserExists(userId: string): Promise<void> {
  const db = getDb();
  const userRes = await db.query<{ id: string }>('SELECT id FROM users WHERE id = $1 LIMIT 1', [userId]);
  if (userRes.rows.length === 0) {
    logger.warn('auth', 'Blocked database write for non-existent userId', { userId });
    throw new AppError(
      'Your session is no longer valid because the user account does not exist in the current database. Please sign in again.',
      401,
      'AUTH_USER_NOT_FOUND'
    );
  }
}

const DISPATCH_SUCCESS_STATUSES = new Set([
  'QUEUED',
  'ACCEPTED',
  'SENT',
  'DELIVERED',
  'READ',
  'SANDBOX_SIMULATED',
]);

export function computeAlertDispatchStatus(
  deliveries: Array<{ status: string }>
): 'confirmed_dispatched' | 'dispatch_partial_failure' | 'dispatch_failed' {
  if (deliveries.length === 0) {
    return 'confirmed_dispatched';
  }
  const succeeded = deliveries.filter((d) => DISPATCH_SUCCESS_STATUSES.has(d.status)).length;
  if (succeeded === 0) return 'dispatch_failed';
  if (succeeded < deliveries.length) return 'dispatch_partial_failure';
  return 'confirmed_dispatched';
}

export async function insertAlertDelivery(params: {
  alertId: string;
  contactId: string | null;
  contactName: string;
  channel: string;
  provider: string;
  status: string;
  providerMessageId: string | null;
  errorMessage: string | null;
  attemptedAt: string;
}): Promise<string> {
  const db = getDb();
  const alertCheck = await db.query<{ id: string }>(
    'SELECT id FROM emergency_alerts WHERE id = $1 LIMIT 1',
    [params.alertId]
  );
  if (alertCheck.rows.length === 0) {
    logger.error('emergency', 'Cannot insert alert_deliveries: parent alert_id does not exist', {
      alertId: params.alertId,
    });
    throw new AppError('Emergency alert not found', 404, 'ALERT_NOT_FOUND');
  }

  let validContactId: string | null = params.contactId;
  if (validContactId) {
    const contactCheck = await db.query<{ id: string }>(
      'SELECT id FROM trusted_contacts WHERE id = $1 LIMIT 1',
      [validContactId]
    );
    if (contactCheck.rows.length === 0) {
      logger.warn('emergency', 'Clearing missing contact_id before inserting alert_deliveries', {
        alertId: params.alertId,
        contactId: validContactId,
      });
      validContactId = null;
    }
  }

  const deliveryId = uuidv4();
  await db.query(
    `INSERT INTO alert_deliveries (
      id, alert_id, contact_id, contact_name, channel, provider, status, provider_message_id, error_message, attempted_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      deliveryId,
      params.alertId,
      validContactId,
      params.contactName,
      params.channel,
      params.provider,
      params.status,
      params.providerMessageId,
      params.errorMessage,
      params.attemptedAt,
    ]
  );
  return deliveryId;
}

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

export async function getUserSettings(userId: string): Promise<UserSettingsDto> {
  const cached = userSettingsCache.get(userId);
  if (cached) {
    return cached;
  }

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
    sos_recording_duration_seconds?: number;
    test_mode: boolean | number;
    preferred_language: string;
    updated_at: string;
  }>('SELECT * FROM user_settings WHERE user_id = $1', [userId]);

  if (res.rows.length === 0) {
    return {
      userId,
      customKeywords: [] as string[],
      confidenceThreshold: env.defaultConfidenceThreshold,
      countdownSeconds: env.defaultCountdownSeconds,
      activeAiProvider: env.activeAiProvider,
      consentCloudAudio: false,
      autoRecordSosEvidence: true,
      autoShareLiveLocation: true,
      sosRecordingDurationSeconds: env.defaultSosRecordingSeconds,
      testMode: env.prototypeTestMode,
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

  const rawDuration = Number(row.sos_recording_duration_seconds);
  const sosRecordingDurationSeconds =
    Number.isFinite(rawDuration) && rawDuration >= 30 && rawDuration <= 600
      ? Math.round(rawDuration)
      : env.defaultSosRecordingSeconds;

  const dto: UserSettingsDto = {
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
    sosRecordingDurationSeconds,
    testMode: Boolean(row.test_mode),
    preferredLanguage: row.preferred_language as 'en' | 'hi' | 'bilingual',
  };
  userSettingsCache.set(userId, dto);
  return dto;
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
  await assertUserExists(input.userId);

  const settings = await getUserSettings(input.userId);
  const latestLoc = await getLatestLocation(input.userId);

  let validDetectionEventId: string | null = null;
  if (input.detectionEventId) {
    const evRes = await db.query<{ id: string }>(
      'SELECT id FROM detection_events WHERE id = $1 AND user_id = $2 LIMIT 1',
      [input.detectionEventId, input.userId]
    );
    if (evRes.rows.length > 0) {
      validDetectionEventId = evRes.rows[0].id;
    } else {
      logger.warn('emergency', 'Ignoring missing or cross-user detectionEventId during alert creation', {
        userId: input.userId,
        detectionEventId: input.detectionEventId,
      });
    }
  }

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

  const gpsContactsRes = await db.query<{ id: string; share_live_gps: boolean | number }>(
    'SELECT id, share_live_gps FROM trusted_contacts WHERE user_id = $1',
    [input.userId]
  );
  const ownedContactIds = new Set(gpsContactsRes.rows.map((c) => c.id));

  let liveGpsContactIds = input.liveGpsContactIds
    ? input.liveGpsContactIds.filter((id) => ownedContactIds.has(id))
    : undefined;
  if (!liveGpsContactIds) {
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
      validDetectionEventId,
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
    detectionEventId: validDetectionEventId,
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

export interface AdditionalSosRecipient {
  phone: string;
  countryCode?: string;
  name?: string | null;
  channels?: Array<'sms' | 'whatsapp'>;
  consentConfirmed: boolean;
}

export async function confirmEmergencyAlert(
  userId: string,
  userName: string,
  alertId: string,
  overrideLat?: number,
  overrideLng?: number,
  overrideContactIds?: string[],
  additionalRecipients?: AdditionalSosRecipient[]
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
  const deliveries: NotificationDeliveryResult[] = await notificationService.dispatchBatch(contacts, {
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

  // Also dispatch to any authorized manually entered SOS recipients (SMS / WhatsApp independently)
  if (additionalRecipients && additionalRecipients.length > 0) {
    const batchId = uuidv4();
    const locationText = mapsUrl || 'Location unavailable';
    const smsManual = additionalRecipients.filter(
      (r) => r.consentConfirmed && (!r.channels || r.channels.includes('sms'))
    );
    const waManual = additionalRecipients.filter(
      (r) => r.consentConfirmed && (!r.channels || r.channels.includes('whatsapp'))
    );

    const [smsRes, waRes] = await Promise.allSettled([
      smsManual.length > 0
        ? sendGlobalSms({
            recipients: smsManual.map((r) => ({
              phone: r.phone,
              countryCode: r.countryCode,
              name: r.name || 'Manual SOS Recipient',
            })),
            payload: {
              messageType: 'SOS',
              userName,
              location: locationText,
              timestamp: alert.triggered_at,
            },
            testMode,
          })
        : Promise.resolve([]),
      waManual.length > 0
        ? sendTemplateViaWhatsAppCloud({
            recipients: waManual.map((r) => ({
              phone: r.phone,
              countryCode: r.countryCode,
              name: r.name || 'Manual SOS Recipient',
              consentConfirmed: r.consentConfirmed,
            })),
            template: {
              messageType: 'SOS',
              userName,
              location: locationText,
              timestamp: alert.triggered_at,
            },
            testMode,
            defaultConsentConfirmed: true,
          })
        : Promise.resolve([]),
    ]);

    if (smsRes.status === 'fulfilled') {
      for (const item of smsRes.value) {
        const attemptedAt = new Date().toISOString();
        await MessageModel.create({
          userId,
          alertId: alert.id,
          batchId,
          channel: 'sms',
          provider: item.provider,
          messageType: 'SOS',
          recipientPhone: item.recipientPhone,
          countryCode: item.countryCode,
          dialingCode: item.dialingCode,
          recipientName: item.recipientName,
          templateId: item.templateId,
          templateVariables: item.templateVariables,
          renderedPreview: item.renderedPreview,
          consentConfirmed: true,
          testMode,
          status: item.status,
          providerMessageId: item.providerMessageId,
          providerStatusRaw: item.providerStatusRaw,
          errorMessage: item.errorMessage,
          retryCount: item.retryCount,
        });
        deliveries.push({
          contactId: null,
          contactName: item.recipientName || item.recipientPhone,
          channel: 'sms',
          provider: item.provider,
          status: item.status,
          providerMessageId: item.providerMessageId,
          errorMessage: item.errorMessage,
          attemptedAt,
        });
      }
    }

    if (waRes.status === 'fulfilled') {
      for (const item of waRes.value) {
        const attemptedAt = new Date().toISOString();
        await MessageModel.create({
          userId,
          alertId: alert.id,
          batchId,
          channel: 'whatsapp',
          provider: item.provider,
          messageType: 'SOS',
          recipientPhone: item.recipientPhone,
          countryCode: item.countryCode,
          dialingCode: item.dialingCode,
          recipientName: item.recipientName,
          templateId: item.templateId,
          templateVariables: item.templateVariables,
          renderedPreview: item.renderedPreview,
          consentConfirmed: true,
          testMode,
          status: item.status,
          providerMessageId: item.providerMessageId,
          providerStatusRaw: item.providerStatusRaw,
          errorMessage: item.errorMessage,
          retryCount: item.retryCount,
        });
        deliveries.push({
          contactId: null,
          contactName: item.recipientName || item.recipientPhone,
          channel: 'whatsapp',
          provider: item.provider,
          status: item.status,
          providerMessageId: item.providerMessageId,
          errorMessage: item.errorMessage,
          attemptedAt,
        });
      }
    }
  }

  for (const d of deliveries) {
    await insertAlertDelivery({
      alertId: alert.id,
      contactId: d.contactId,
      contactName: d.contactName,
      channel: d.channel,
      provider: d.provider,
      status: d.status,
      providerMessageId: d.providerMessageId,
      errorMessage: d.errorMessage,
      attemptedAt: d.attemptedAt,
    });
  }

  const finalStatus = computeAlertDispatchStatus(deliveries);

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

export interface EmergencyAlertRow {
  id: string;
  detection_event_id?: string | null;
  trigger_type: string;
  detected_keyword: string | null;
  sound_category: string;
  confidence: number;
  status: string;
  countdown_seconds: number;
  test_mode: boolean | number;
  latitude: number | null;
  longitude: number | null;
  maps_url: string | null;
  cancellation_reason: string | null;
  triggered_at: string | Date;
  resolved_at: string | Date | null;
}

/**
 * Hydrates emergency_alerts rows with deliveries, evidence, and live GPS trails using
 * 3 batched queries instead of 3*N per-alert queries (eliminates N+1 latency).
 */
export async function hydrateAlertsWithDetails(alertRows: EmergencyAlertRow[]) {
  if (alertRows.length === 0) return [];

  const db = getDb();
  const alertIds = alertRows.map((a) => String(a.id));
  const placeholders = alertIds.map((_, idx) => `$${idx + 1}`).join(', ');

  const [deliveriesRes, evidenceRes, trailRes] = await Promise.all([
    db.query<{
      id: string;
      alert_id: string;
      contact_id: string | null;
      contact_name: string;
      channel: string;
      provider: string;
      status: string;
      provider_message_id: string | null;
      error_message: string | null;
      attempted_at: string | Date;
    }>(
      `SELECT id, alert_id, contact_id, contact_name, channel, provider, status, provider_message_id, error_message, attempted_at
       FROM alert_deliveries WHERE alert_id IN (${placeholders})`,
      alertIds
    ),
    db.query<{
      id: string;
      alert_id: string;
      media_type: 'video_audio' | 'audio_only';
      mime_type: string;
      size_bytes: number;
      duration_ms: number;
      recorded_at: string | Date;
    }>(
      `SELECT id, alert_id, media_type, mime_type, size_bytes, duration_ms, recorded_at
       FROM emergency_evidence WHERE alert_id IN (${placeholders}) ORDER BY recorded_at DESC`,
      alertIds
    ),
    db.query<{
      id: string;
      alert_id: string;
      latitude: number;
      longitude: number;
      accuracy: number | null;
      maps_url: string;
      source: string;
      recorded_at: string | Date;
    }>(
      `SELECT id, alert_id, latitude, longitude, accuracy, maps_url, source, recorded_at
       FROM emergency_location_updates WHERE alert_id IN (${placeholders}) ORDER BY recorded_at DESC`,
      alertIds
    ),
  ]);

  const deliveriesByAlert = new Map<string, Array<Record<string, unknown>>>();
  for (const d of deliveriesRes.rows) {
    const list = deliveriesByAlert.get(d.alert_id) || [];
    list.push({
      id: d.id,
      contactId: d.contact_id,
      contactName: d.contact_name,
      channel: d.channel,
      provider: d.provider,
      status: d.status,
      providerMessageId: d.provider_message_id,
      errorMessage: d.error_message,
      attemptedAt: toIsoString(d.attempted_at),
    });
    deliveriesByAlert.set(d.alert_id, list);
  }

  const evidenceByAlert = new Map<string, Array<Record<string, unknown>>>();
  for (const e of evidenceRes.rows) {
    const list = evidenceByAlert.get(e.alert_id) || [];
    list.push({
      id: e.id,
      alertId: e.alert_id,
      mediaType: e.media_type,
      mimeType: e.mime_type,
      sizeBytes: Number(e.size_bytes),
      durationMs: Number(e.duration_ms),
      recordedAt: toIsoString(e.recorded_at),
    });
    evidenceByAlert.set(e.alert_id, list);
  }

  const trailByAlert = new Map<string, Array<Record<string, unknown>>>();
  for (const pt of trailRes.rows) {
    const list = trailByAlert.get(pt.alert_id) || [];
    if (list.length < 50) {
      list.push({
        id: pt.id,
        alertId: pt.alert_id,
        latitude: Number(pt.latitude),
        longitude: Number(pt.longitude),
        accuracy: pt.accuracy !== null ? Number(pt.accuracy) : null,
        mapsUrl: pt.maps_url,
        source: pt.source,
        recordedAt: toIsoString(pt.recorded_at),
      });
      trailByAlert.set(pt.alert_id, list);
    }
  }

  return alertRows.map((a) => ({
    id: a.id,
    detectionEventId: a.detection_event_id ?? null,
    triggerType: a.trigger_type,
    detectedKeyword: a.detected_keyword,
    soundCategory: a.sound_category,
    confidence: Number(a.confidence),
    status: a.status,
    countdownSeconds: Number(a.countdown_seconds),
    testMode: Boolean(a.test_mode),
    latitude: a.latitude !== null ? Number(a.latitude) : null,
    longitude: a.longitude !== null ? Number(a.longitude) : null,
    mapsUrl: a.maps_url,
    cancellationReason: a.cancellation_reason,
    triggeredAt: toIsoString(a.triggered_at),
    resolvedAt: a.resolved_at ? toIsoString(a.resolved_at) : null,
    evidence: evidenceByAlert.get(a.id) || [],
    locationTrail: trailByAlert.get(a.id) || [],
    deliveries: deliveriesByAlert.get(a.id) || [],
  }));
}
