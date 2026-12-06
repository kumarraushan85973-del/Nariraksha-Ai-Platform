import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../config/logger';
import { getDb } from '../db';
import {
  type MessageLifecycleStatus,
  MessageModel,
  type MessageRecord,
  type MessagingChannel,
  type MessagingMessageType,
} from '../models/Message';
import {
  assertUserExists,
  computeAlertDispatchStatus,
  getLatestLocation,
  getUserSettings,
  insertAlertDelivery,
} from './emergencyService';
import { notificationService } from './notifications/notificationService';
import type { NotificationChannel, NotificationContact } from './notifications/types';
import {
  buildSmsPayloadPreview,
  fetchSmsProviderStatus,
  getGlobalSmsHealth,
  mapSmsWebhookStatus,
  sendGlobalSms,
} from './smsService';
import { emitToUser } from './socketService';
import {
  buildWhatsAppTemplatePayload,
  getWhatsAppHealth,
  mapMetaWebhookStatus,
  sendTemplateViaWhatsAppCloud,
} from './whatsappService';

export interface DirectRecipientInput {
  phone: string;
  countryCode?: string;
  name?: string | null;
  consentConfirmed?: boolean;
}

export interface SendDirectMessagingInput {
  userId: string;
  userName: string;
  recipients: DirectRecipientInput[];
  messageType: MessagingMessageType;
  customMessage?: string;
  templateId?: string;
  templateName?: string;
  parameters?: Record<string, string>;
  location?: string | null;
  consentConfirmed?: boolean;
  within24hSessionWindow?: boolean;
  preferredSmsProvider?: 'auto' | 'twilio' | 'msg91' | 'vonage';
  testMode?: boolean;
  alertId?: string | null;
  batchId?: string;
  idempotencyKey?: string;
  allowDuplicate?: boolean;
}

export interface ActivateSosMessagingInput {
  userId: string;
  userName: string;
  latitude?: number | null;
  longitude?: number | null;
  locationLabel?: string | null;
  contactIds?: string[];
  additionalRecipients?: Array<{
    phone: string;
    countryCode?: string;
    name?: string | null;
    channels?: Array<'sms' | 'whatsapp'>;
    consentConfirmed: boolean;
  }>;
  messageType?: MessagingMessageType;
  testMode?: boolean;
  force?: boolean;
}

function summarizeMessages(messages: MessageRecord[]) {
  return {
    total: messages.length,
    acceptedOrSent: messages.filter(
      (m) => m.status === 'ACCEPTED' || m.status === 'SENT' || m.status === 'QUEUED'
    ).length,
    deliveredConfirmed: messages.filter((m) => m.status === 'DELIVERED' || m.status === 'READ')
      .length,
    sandboxSimulated: messages.filter((m) => m.status === 'SANDBOX_SIMULATED').length,
    notConfigured: messages.filter((m) => m.status === 'NOT_CONFIGURED').length,
    failed: messages.filter((m) => m.status === 'FAILED').length,
  };
}

function buildDedupeKey(
  channel: MessagingChannel,
  phone: string,
  messageType: MessagingMessageType,
  content: string,
  testMode: boolean,
  explicitKey?: string
): string {
  if (explicitKey && explicitKey.trim()) {
    return `${channel}:${testMode ? 'test' : 'live'}:${explicitKey.trim()}`;
  }
  const digest = crypto
    .createHash('sha256')
    .update(`${channel}|${testMode ? 'test' : 'live'}|${phone.replace(/[\s()-]/g, '')}|${messageType}|${content}`)
    .digest('hex')
    .slice(0, 24);
  return `${channel}:${digest}`;
}

async function resolveLocationText(userId: string, provided?: string | null): Promise<string> {
  if (provided && provided.trim().length > 0) {
    return provided.trim();
  }
  const latest = await getLatestLocation(userId);
  if (!latest) {
    return 'Location unavailable';
  }
  return latest.addressLabel ? `${latest.addressLabel} (${latest.mapsUrl})` : latest.mapsUrl;
}

export function getMessagingPreview(params: {
  messageType: MessagingMessageType;
  userName: string;
  location: string;
  customMessage?: string;
  templateName?: string;
  parameters?: Record<string, string>;
}) {
  const sms = buildSmsPayloadPreview({
    messageType: params.messageType,
    userName: params.userName,
    location: params.location,
    customMessage: params.customMessage,
    parameters: params.parameters,
  });
  const whatsapp = buildWhatsAppTemplatePayload({
    messageType: params.messageType,
    userName: params.userName,
    location: params.location,
    templateName: params.templateName,
    parameters: params.parameters,
    customMessage: params.customMessage,
  });

  return {
    messageType: params.messageType,
    sms: {
      templateId: sms.templateId,
      variables: sms.variables,
      preview: sms.renderedPreview,
    },
    whatsapp: {
      templateName: whatsapp.templateName,
      languageCode: whatsapp.languageCode,
      variables: whatsapp.variables,
      preview: whatsapp.renderedPreview,
    },
  };
}

export function getProviderHealthSummary() {
  return {
    sms: getGlobalSmsHealth(),
    whatsapp: getWhatsAppHealth(),
  };
}

export async function sendDirectSms(input: SendDirectMessagingInput) {
  const settings = await getUserSettings(input.userId);
  const testMode = input.testMode ?? settings.testMode;
  const locationText = await resolveLocationText(input.userId, input.location);
  const batchId = input.batchId || uuidv4();

  const effectiveType: MessagingMessageType =
    input.customMessage && input.messageType === 'SOS' ? 'CUSTOM' : input.messageType;

  const recipientsToSend: DirectRecipientInput[] = [];
  const persisted: MessageRecord[] = [];
  let deduplicatedCount = 0;

  for (const r of input.recipients) {
    const key = buildDedupeKey(
      'sms',
      r.phone,
      effectiveType,
      input.customMessage || locationText,
      testMode,
      input.idempotencyKey
    );
    if (!input.allowDuplicate) {
      const existing = await MessageModel.findRecentDuplicate(input.userId, key, 4000);
      if (existing) {
        persisted.push(existing);
        deduplicatedCount += 1;
        continue;
      }
    }
    recipientsToSend.push(r);
  }

  if (recipientsToSend.length > 0) {
    const dispatchResults = await sendGlobalSms({
      recipients: recipientsToSend.map((r) => ({
        phone: r.phone,
        countryCode: r.countryCode,
        name: r.name,
      })),
      payload: {
        messageType: effectiveType,
        userName: input.userName,
        location: locationText,
        customMessage: input.customMessage,
        templateId: input.templateId,
        parameters: input.parameters,
        preferredProvider: input.preferredSmsProvider,
      },
      testMode,
    });

    for (const res of dispatchResults) {
      const key = buildDedupeKey(
        'sms',
        res.recipientPhone,
        effectiveType,
        input.customMessage || locationText,
        testMode,
        input.idempotencyKey
      );
      const rec = await MessageModel.create({
        userId: input.userId,
        alertId: input.alertId ?? null,
        batchId,
        channel: 'sms',
        provider: res.provider,
        messageType: effectiveType,
        recipientPhone: res.recipientPhone,
        countryCode: res.countryCode,
        dialingCode: res.dialingCode,
        recipientName: res.recipientName,
        templateId: res.templateId,
        templateVariables: res.templateVariables,
        renderedPreview: res.renderedPreview,
        consentConfirmed: Boolean(input.consentConfirmed ?? true),
        testMode,
        status: res.status,
        providerMessageId: res.providerMessageId,
        providerStatusRaw: res.providerStatusRaw,
        errorMessage: res.errorMessage,
        retryCount: res.retryCount,
        idempotencyKey: key,
        rawPayload: res.rawPayload,
      });
      persisted.push(rec);
    }
  }

  emitToUser(input.userId, 'messaging:batch_created', {
    batchId,
    channel: 'sms',
    messages: persisted,
  });

  return {
    batchId,
    channel: 'sms' as const,
    testMode,
    deduplicatedCount,
    messages: persisted,
    summary: summarizeMessages(persisted),
  };
}

export async function sendDirectWhatsApp(input: SendDirectMessagingInput) {
  const settings = await getUserSettings(input.userId);
  const testMode = input.testMode ?? settings.testMode;
  const locationText = await resolveLocationText(input.userId, input.location);
  const batchId = input.batchId || uuidv4();

  const recipientsToSend: DirectRecipientInput[] = [];
  const persisted: MessageRecord[] = [];
  let deduplicatedCount = 0;

  for (const r of input.recipients) {
    const key = buildDedupeKey(
      'whatsapp',
      r.phone,
      input.messageType,
      `${input.templateName || ''}|${JSON.stringify(input.parameters || {})}|${locationText}`,
      testMode,
      input.idempotencyKey
    );
    if (!input.allowDuplicate) {
      const existing = await MessageModel.findRecentDuplicate(input.userId, key, 4000);
      if (existing) {
        persisted.push(existing);
        deduplicatedCount += 1;
        continue;
      }
    }
    recipientsToSend.push(r);
  }

  if (recipientsToSend.length > 0) {
    const dispatchResults = await sendTemplateViaWhatsAppCloud({
      recipients: recipientsToSend.map((r) => ({
        phone: r.phone,
        countryCode: r.countryCode,
        name: r.name,
        consentConfirmed: r.consentConfirmed,
      })),
      template: {
        messageType: input.messageType,
        userName: input.userName,
        location: locationText,
        templateName: input.templateName,
        parameters: input.parameters,
        customMessage: input.customMessage,
        within24hSessionWindow: input.within24hSessionWindow,
      },
      testMode,
      defaultConsentConfirmed: Boolean(input.consentConfirmed),
    });

    for (const res of dispatchResults) {
      const matchingInput = recipientsToSend.find(
        (r) =>
          r.phone.replace(/[^\d]/g, '').slice(-10) ===
          res.recipientPhone.replace(/[^\d]/g, '').slice(-10)
      );
      const consent = Boolean(matchingInput?.consentConfirmed ?? input.consentConfirmed);
      const key = buildDedupeKey(
        'whatsapp',
        res.recipientPhone,
        input.messageType,
        `${input.templateName || ''}|${JSON.stringify(input.parameters || {})}|${locationText}`,
        testMode,
        input.idempotencyKey
      );

      const rec = await MessageModel.create({
        userId: input.userId,
        alertId: input.alertId ?? null,
        batchId,
        channel: 'whatsapp',
        provider: res.provider,
        messageType: input.messageType,
        recipientPhone: res.recipientPhone,
        countryCode: res.countryCode,
        dialingCode: res.dialingCode,
        recipientName: res.recipientName,
        templateId: res.templateId,
        templateVariables: res.templateVariables,
        renderedPreview: res.renderedPreview,
        consentConfirmed: consent,
        testMode,
        status: res.status,
        providerMessageId: res.providerMessageId,
        providerStatusRaw: res.providerStatusRaw,
        errorMessage: res.errorMessage,
        retryCount: res.retryCount,
        idempotencyKey: key,
        rawPayload: res.rawPayload,
      });
      persisted.push(rec);
    }
  }

  emitToUser(input.userId, 'messaging:batch_created', {
    batchId,
    channel: 'whatsapp',
    messages: persisted,
  });

  return {
    batchId,
    channel: 'whatsapp' as const,
    testMode,
    deduplicatedCount,
    messages: persisted,
    summary: summarizeMessages(persisted),
  };
}

export async function sendDirectBoth(
  input: SendDirectMessagingInput & { channels?: Array<'sms' | 'whatsapp'> }
) {
  const batchId = input.batchId || uuidv4();
  const channels = input.channels && input.channels.length > 0 ? input.channels : ['sms', 'whatsapp'];
  const sendSmsFlag = channels.includes('sms');
  const sendWaFlag = channels.includes('whatsapp');

  // Execute SMS and WhatsApp independently so one provider failure never blocks the other
  const [smsOutcome, whatsappOutcome] = await Promise.allSettled([
    sendSmsFlag ? sendDirectSms({ ...input, batchId }) : Promise.resolve(null),
    sendWaFlag ? sendDirectWhatsApp({ ...input, batchId }) : Promise.resolve(null),
  ]);

  const smsValue = smsOutcome.status === 'fulfilled' ? smsOutcome.value : null;
  const waValue = whatsappOutcome.status === 'fulfilled' ? whatsappOutcome.value : null;

  const smsMessages = smsValue ? smsValue.messages : [];
  const whatsappMessages = waValue ? waValue.messages : [];
  const allMessages = [...smsMessages, ...whatsappMessages];

  const settings = await getUserSettings(input.userId);
  const testMode = input.testMode ?? settings.testMode;

  return {
    batchId,
    channel: (channels.length === 1 ? channels[0] : 'both') as 'sms' | 'whatsapp' | 'both',
    testMode,
    sms: sendSmsFlag
      ? smsValue || {
          batchId,
          channel: 'sms' as const,
          testMode,
          messages: [] as MessageRecord[],
          error:
            smsOutcome.status === 'rejected' && smsOutcome.reason instanceof Error
              ? smsOutcome.reason.message
              : 'SMS dispatch error',
        }
      : null,
    whatsapp: sendWaFlag
      ? waValue || {
          batchId,
          channel: 'whatsapp' as const,
          testMode,
          messages: [] as MessageRecord[],
          error:
            whatsappOutcome.status === 'rejected' && whatsappOutcome.reason instanceof Error
              ? whatsappOutcome.reason.message
              : 'WhatsApp dispatch error',
        }
      : null,
    messages: allMessages,
    summary: summarizeMessages(allMessages),
  };
}

export async function activateSosMessaging(input: ActivateSosMessagingInput) {
  const db = getDb();
  await assertUserExists(input.userId);

  // Prevent accidental duplicate SOS activations within 5 seconds
  if (!input.force) {
    const recentSos = await db.query<{ id: string; triggered_at: string; status: string }>(
      `SELECT id, triggered_at, status FROM emergency_alerts
       WHERE user_id = $1 AND detected_keyword = 'sos_activate'
       ORDER BY triggered_at DESC LIMIT 1`,
      [input.userId]
    );
    if (recentSos.rows.length > 0) {
      const ageMs = Date.now() - new Date(recentSos.rows[0].triggered_at).getTime();
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 5000) {
        return {
          error: 'DUPLICATE_SOS_PREVENTED' as const,
          message: 'An SOS alert was just activated moments ago. Duplicate request prevented.',
          existingAlertId: recentSos.rows[0].id,
        };
      }
    }
  }

  const settings = await getUserSettings(input.userId);
  const testMode = input.testMode ?? settings.testMode;
  const latestLoc = await getLatestLocation(input.userId);

  const latitude = input.latitude ?? latestLoc?.latitude ?? null;
  const longitude = input.longitude ?? latestLoc?.longitude ?? null;
  const mapsUrl =
    latitude !== null && longitude !== null
      ? `https://www.google.com/maps?q=${latitude},${longitude}`
      : latestLoc?.mapsUrl ?? null;

  const now = new Date().toISOString();
  if (
    input.latitude !== undefined &&
    input.latitude !== null &&
    input.longitude !== undefined &&
    input.longitude !== null
  ) {
    const locId = uuidv4();
    await db.query(
      `INSERT INTO locations (id, user_id, latitude, longitude, accuracy, address_label, maps_url, source, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        locId,
        input.userId,
        input.latitude,
        input.longitude,
        null,
        input.locationLabel || 'SOS Activation GPS',
        mapsUrl,
        'browser_gps',
        now,
      ]
    );
  }

  const contactsRes = await db.query<{
    id: string;
    name: string;
    phone: string;
    email: string;
    preferred_method: NotificationChannel;
    is_test_contact: boolean | number;
  }>(
    'SELECT id, name, phone, email, preferred_method, is_test_contact FROM trusted_contacts WHERE user_id = $1',
    [input.userId]
  );

  const allContacts: NotificationContact[] = contactsRes.rows.map((c) => ({
    id: c.id,
    name: c.name,
    phone: c.phone,
    email: c.email,
    preferredMethod: c.preferred_method,
    isTestContact: Boolean(c.is_test_contact),
  }));

  const selectedContacts =
    input.contactIds && input.contactIds.length > 0
      ? allContacts.filter((c) => input.contactIds!.includes(c.id))
      : allContacts;

  const extraRecipients = input.additionalRecipients || [];

  if (selectedContacts.length === 0 && extraRecipients.length === 0) {
    return {
      error: 'NO_RECIPIENTS' as const,
      message: 'No registered emergency contacts or manual recipients provided.',
    };
  }

  const alertId = uuidv4();
  const batchId = uuidv4();
  const messageType: MessagingMessageType = input.messageType || 'SOS';
  const locationText =
    input.locationLabel && mapsUrl
      ? `${input.locationLabel} (${mapsUrl})`
      : mapsUrl || input.locationLabel || 'Location unavailable';

  await db.query(
    `INSERT INTO emergency_alerts (
      id, user_id, detection_event_id, trigger_type, detected_keyword, sound_category,
      confidence, status, countdown_seconds, test_mode, latitude, longitude, maps_url,
      live_gps_contact_ids_json, triggered_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      alertId,
      input.userId,
      null,
      'manual_sos',
      'sos_activate',
      'manual_sos',
      1.0,
      'pending_countdown',
      0,
      testMode,
      latitude,
      longitude,
      mapsUrl,
      JSON.stringify(selectedContacts.map((c) => c.id)),
      now,
    ]
  );

  const smsRecipients: DirectRecipientInput[] = [];
  const whatsappRecipients: DirectRecipientInput[] = [];
  const otherContacts: NotificationContact[] = [];

  for (const c of selectedContacts) {
    if (c.phone) {
      smsRecipients.push({ phone: c.phone, name: c.name, consentConfirmed: true });
      whatsappRecipients.push({ phone: c.phone, name: c.name, consentConfirmed: true });
    }
    if (c.preferredMethod === 'email' || c.preferredMethod === 'webhook') {
      otherContacts.push(c);
    }
  }

  for (const extra of extraRecipients) {
    const channels = extra.channels && extra.channels.length > 0 ? extra.channels : ['sms', 'whatsapp'];
    if (channels.includes('sms')) {
      smsRecipients.push({
        phone: extra.phone,
        countryCode: extra.countryCode,
        name: extra.name || 'Manual SOS Recipient',
        consentConfirmed: extra.consentConfirmed,
      });
    }
    if (channels.includes('whatsapp')) {
      whatsappRecipients.push({
        phone: extra.phone,
        countryCode: extra.countryCode,
        name: extra.name || 'Manual SOS Recipient',
        consentConfirmed: extra.consentConfirmed,
      });
    }
  }

  // Run SMS, WhatsApp, and any email/webhook contacts independently
  const [smsOutcome, waOutcome, otherOutcome] = await Promise.allSettled([
    smsRecipients.length > 0
      ? sendDirectSms({
          userId: input.userId,
          userName: input.userName,
          recipients: smsRecipients,
          messageType,
          location: locationText,
          consentConfirmed: true,
          testMode,
          alertId,
          batchId,
          allowDuplicate: true,
        })
      : Promise.resolve(null),
    whatsappRecipients.length > 0
      ? sendDirectWhatsApp({
          userId: input.userId,
          userName: input.userName,
          recipients: whatsappRecipients,
          messageType,
          location: locationText,
          consentConfirmed: true,
          testMode,
          alertId,
          batchId,
          allowDuplicate: true,
        })
      : Promise.resolve(null),
    otherContacts.length > 0
      ? notificationService.dispatchBatch(otherContacts, {
          alertId,
          userName: input.userName,
          detectedKeyword: 'sos_activate',
          soundCategory: 'manual_sos',
          confidence: 1,
          latitude,
          longitude,
          mapsUrl,
          triggeredAt: now,
          testMode,
        })
      : Promise.resolve([]),
  ]);

  const smsMessages =
    smsOutcome.status === 'fulfilled' && smsOutcome.value ? smsOutcome.value.messages : [];
  const waMessages =
    waOutcome.status === 'fulfilled' && waOutcome.value ? waOutcome.value.messages : [];
  const otherDeliveries = otherOutcome.status === 'fulfilled' ? otherOutcome.value : [];

  const allMessages = [...smsMessages, ...waMessages];

  const deliveryRows: Array<{
    id: string;
    contactId: string | null;
    contactName: string;
    channel: string;
    provider: string;
    status: MessageLifecycleStatus;
    providerMessageId: string | null;
    errorMessage: string | null;
    attemptedAt: string;
    recipientPhone?: string;
  }> = [];

  for (const m of allMessages) {
    const matchedContact = selectedContacts.find(
      (c) =>
        c.phone.replace(/[^\d]/g, '').slice(-10) ===
        m.recipientPhone.replace(/[^\d]/g, '').slice(-10)
    );
    const contactName = m.recipientName || matchedContact?.name || m.recipientPhone;
    const deliveryId = await insertAlertDelivery({
      alertId,
      contactId: matchedContact?.id ?? null,
      contactName,
      channel: m.channel,
      provider: m.provider,
      status: m.status,
      providerMessageId: m.providerMessageId,
      errorMessage: m.errorMessage,
      attemptedAt: m.createdAt,
    });
    deliveryRows.push({
      id: deliveryId,
      contactId: matchedContact?.id ?? null,
      contactName,
      channel: m.channel,
      provider: m.provider,
      status: m.status,
      providerMessageId: m.providerMessageId,
      errorMessage: m.errorMessage,
      attemptedAt: m.createdAt,
      recipientPhone: m.recipientPhone,
    });
  }

  for (const d of otherDeliveries) {
    const deliveryId = await insertAlertDelivery({
      alertId,
      contactId: d.contactId,
      contactName: d.contactName,
      channel: d.channel,
      provider: d.provider,
      status: d.status,
      providerMessageId: d.providerMessageId,
      errorMessage: d.errorMessage,
      attemptedAt: d.attemptedAt,
    });
    deliveryRows.push({
      id: deliveryId,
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

  const finalStatus = computeAlertDispatchStatus(deliveryRows);

  const resolvedAt = new Date().toISOString();
  await db.query(
    `UPDATE emergency_alerts SET status = $1, resolved_at = $2 WHERE id = $3 AND user_id = $4`,
    [finalStatus, resolvedAt, alertId, input.userId]
  );

  const result = {
    alert: {
      id: alertId,
      status: finalStatus,
      testMode,
      latitude,
      longitude,
      mapsUrl,
      triggeredAt: now,
      resolvedAt,
      deliveries: deliveryRows,
    },
    batchId,
    messages: allMessages,
    summary: summarizeMessages(allMessages),
  };

  emitToUser(input.userId, 'emergency:confirmed', result.alert);
  logger.info('sos.activate', 'SOS messaging activated', {
    userId: input.userId,
    alertId,
    batchId,
    finalStatus,
    messageCount: allMessages.length,
    testMode,
  });

  return result;
}

export async function getMessageStatus(userId: string, messageId: string) {
  const msg = await MessageModel.findByIdForUser(messageId, userId);
  if (!msg) return null;

  if (
    msg.channel === 'sms' &&
    !msg.testMode &&
    msg.providerMessageId &&
    (msg.status === 'ACCEPTED' || msg.status === 'SENT' || msg.status === 'QUEUED')
  ) {
    const polled = await fetchSmsProviderStatus(
      msg.provider,
      msg.providerMessageId,
      msg.recipientPhone
    );
    if (polled.status && polled.status !== msg.status) {
      const updated = await MessageModel.updateStatus(msg.id, {
        status: polled.status,
        providerStatusRaw: polled.rawStatus,
        errorMessage: polled.errorMessage,
        source: 'status_poll',
        note: `Refreshed via ${msg.provider} status API`,
      });
      if (updated) {
        await syncAlertDeliveryStatus(updated);
        emitToUser(userId, 'messaging:status_updated', updated);
        const deliveryEvents = await MessageModel.listDeliveryEvents(updated.id);
        return { message: updated, deliveryEvents };
      }
    }
  }

  const deliveryEvents = await MessageModel.listDeliveryEvents(msg.id);
  return { message: msg, deliveryEvents };
}

export async function getMessageHistory(
  userId: string,
  filters?: {
    channel?: MessagingChannel;
    status?: MessageLifecycleStatus;
    messageType?: MessagingMessageType;
    countryCode?: string;
    alertId?: string;
    q?: string;
    limit?: number;
  }
) {
  const messages = await MessageModel.listForUser(userId, filters);
  return {
    messages,
    total: messages.length,
    summary: summarizeMessages(messages),
  };
}

export async function handleWhatsAppWebhookPayload(payload: Record<string, unknown>) {
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  let updatedCount = 0;

  for (const entry of entries) {
    const changes = Array.isArray((entry as Record<string, unknown>).changes)
      ? ((entry as Record<string, unknown>).changes as Array<Record<string, unknown>>)
      : [];

    for (const change of changes) {
      const value = (change.value || {}) as Record<string, unknown>;
      const statuses = Array.isArray(value.statuses)
        ? (value.statuses as Array<Record<string, unknown>>)
        : [];

      for (const st of statuses) {
        const wamid = typeof st.id === 'string' ? st.id : '';
        const rawStatus = typeof st.status === 'string' ? st.status : '';
        if (!wamid || !rawStatus) continue;

        const existing = await MessageModel.findByProviderMessageId(wamid);
        if (!existing) continue;

        const mappedStatus = mapMetaWebhookStatus(rawStatus);
        const errors = Array.isArray(st.errors)
          ? (st.errors as Array<{ title?: string; message?: string; code?: number }>)
          : [];
        const errText =
          mappedStatus === 'FAILED'
            ? errors[0]?.message || errors[0]?.title || 'WhatsApp delivery failed'
            : null;

        const tsSeconds = typeof st.timestamp === 'string' ? Number(st.timestamp) : NaN;
        const deliveredAt =
          (mappedStatus === 'DELIVERED' || mappedStatus === 'READ') && Number.isFinite(tsSeconds)
            ? new Date(tsSeconds * 1000).toISOString()
            : undefined;

        const updated = await MessageModel.updateStatus(existing.id, {
          status: mappedStatus,
          providerStatusRaw: rawStatus,
          errorMessage: errText,
          source: 'webhook',
          note: `Meta WhatsApp webhook status: ${rawStatus}`,
          deliveredAt,
          rawPayload: st,
        });

        if (updated) {
          updatedCount += 1;
          await syncAlertDeliveryStatus(updated);
          emitToUser(updated.userId, 'messaging:status_updated', updated);
        }
      }
    }
  }

  return { updatedCount };
}

export async function handleSmsStatusWebhookPayload(payload: Record<string, unknown>) {
  // Supports Twilio StatusCallback (MessageSid, MessageStatus, ErrorMessage),
  // Vonage DLR (messageId, status, err-code), and MSG91 webhook arrays/objects.
  const items = Array.isArray(payload.data)
    ? (payload.data as Array<Record<string, unknown>>)
    : Array.isArray(payload)
    ? (payload as Array<Record<string, unknown>>)
    : [payload];

  let updatedCount = 0;

  for (const item of items) {
    const providerMessageId =
      (typeof item.MessageSid === 'string' && item.MessageSid) ||
      (typeof item.SmsSid === 'string' && item.SmsSid) ||
      (typeof item.messageId === 'string' && item.messageId) ||
      (typeof item['message-id'] === 'string' && item['message-id']) ||
      (typeof item.requestId === 'string' && item.requestId) ||
      (typeof item.request_id === 'string' && item.request_id) ||
      (typeof item.reqId === 'string' && item.reqId) ||
      '';

    const rawStatus =
      (typeof item.MessageStatus === 'string' && item.MessageStatus) ||
      (typeof item.SmsStatus === 'string' && item.SmsStatus) ||
      (typeof item.status === 'string' && item.status) ||
      (typeof item.Status === 'string' && item.Status) ||
      (typeof item.desc === 'string' && item.desc) ||
      '';

    const mobile =
      (typeof item.To === 'string' && item.To) ||
      (typeof item.msisdn === 'string' && item.msisdn) ||
      (typeof item.mobile === 'string' && item.mobile) ||
      (typeof item.number === 'string' && item.number) ||
      '';

    if (!providerMessageId || !rawStatus) continue;

    const existing = mobile
      ? await MessageModel.findByProviderMessageIdAndPhone(
          providerMessageId,
          mobile.replace(/[^\d]/g, '')
        )
      : await MessageModel.findByProviderMessageId(providerMessageId);

    if (!existing) continue;

    const mappedStatus = mapSmsWebhookStatus(rawStatus);
    const errText =
      mappedStatus === 'FAILED'
        ? (typeof item.ErrorMessage === 'string' && item.ErrorMessage) ||
          (typeof item.reason === 'string' && item.reason) ||
          (typeof item.description === 'string' && item.description) ||
          (typeof item.ErrorCode === 'string' && `Provider error code ${item.ErrorCode}`) ||
          `SMS delivery failed (${rawStatus})`
        : null;

    const updated = await MessageModel.updateStatus(existing.id, {
      status: mappedStatus,
      providerStatusRaw: rawStatus,
      errorMessage: errText,
      source: 'webhook',
      note: `SMS webhook status: ${rawStatus}`,
      rawPayload: item,
    });

    if (updated) {
      updatedCount += 1;
      await syncAlertDeliveryStatus(updated);
      emitToUser(updated.userId, 'messaging:status_updated', updated);
    }
  }

  return { updatedCount };
}

async function syncAlertDeliveryStatus(msg: MessageRecord): Promise<void> {
  if (!msg.alertId || !msg.providerMessageId) return;
  const db = getDb();
  await db.query(
    `UPDATE alert_deliveries
     SET status = $1, error_message = $2
     WHERE alert_id = $3 AND provider_message_id = $4 AND channel = $5`,
    [msg.status, msg.errorMessage, msg.alertId, msg.providerMessageId, msg.channel]
  );
}
