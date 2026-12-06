import { v4 as uuidv4 } from 'uuid';
import { logger } from '../config/logger';
import { getDb } from '../db';
import { AppError } from '../middleware/errorHandler';

export type MessagingChannel = 'sms' | 'whatsapp';

export type MessagingMessageType =
  | 'SOS'
  | 'EMERGENCY_ALERT'
  | 'LIVE_LOCATION'
  | 'SAFE_CHECKIN'
  | 'CUSTOM';

export type MessageLifecycleStatus =
  | 'QUEUED'
  | 'ACCEPTED'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'SANDBOX_SIMULATED'
  | 'NOT_CONFIGURED'
  | 'FAILED';

export type StatusEventSource = 'api' | 'webhook' | 'status_poll' | 'sandbox' | 'retry' | 'fallback';

export interface StatusHistoryEntry {
  status: MessageLifecycleStatus;
  rawStatus?: string | null;
  source: StatusEventSource;
  note?: string | null;
  timestamp: string;
}

export interface MessageRecord {
  id: string;
  userId: string;
  alertId: string | null;
  batchId: string;
  channel: MessagingChannel;
  provider: string;
  messageType: MessagingMessageType;
  recipientPhone: string;
  countryCode: string | null;
  dialingCode: string | null;
  recipientName: string | null;
  templateId: string;
  templateVariables: Record<string, string>;
  renderedPreview: string;
  consentConfirmed: boolean;
  testMode: boolean;
  status: MessageLifecycleStatus;
  providerMessageId: string | null;
  providerStatusRaw: string | null;
  errorMessage: string | null;
  retryCount: number;
  idempotencyKey: string | null;
  statusHistory: StatusHistoryEntry[];
  createdAt: string;
  updatedAt: string;
  deliveredAt: string | null;
}

export interface CreateMessageInput {
  id?: string;
  userId: string;
  alertId?: string | null;
  batchId: string;
  channel: MessagingChannel;
  provider: string;
  messageType: MessagingMessageType;
  recipientPhone: string;
  countryCode?: string | null;
  dialingCode?: string | null;
  recipientName?: string | null;
  templateId: string;
  templateVariables: Record<string, string>;
  renderedPreview: string;
  consentConfirmed: boolean;
  testMode: boolean;
  status: MessageLifecycleStatus;
  providerMessageId?: string | null;
  providerStatusRaw?: string | null;
  errorMessage?: string | null;
  retryCount?: number;
  idempotencyKey?: string | null;
  statusHistory?: StatusHistoryEntry[];
  deliveredAt?: string | null;
  rawPayload?: Record<string, unknown>;
}

interface RawMessageRow {
  id: string;
  user_id: string;
  alert_id: string | null;
  batch_id: string;
  channel: string;
  provider: string;
  message_type: string;
  recipient_phone: string;
  country_code: string | null;
  dialing_code: string | null;
  recipient_name: string | null;
  template_id: string;
  template_variables_json: string;
  rendered_preview: string;
  consent_confirmed: boolean | number;
  test_mode: boolean | number;
  status: string;
  provider_message_id: string | null;
  provider_status_raw: string | null;
  error_message: string | null;
  retry_count: number;
  idempotency_key: string | null;
  status_history_json: string;
  created_at: string;
  updated_at: string;
  delivered_at: string | null;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapMessageRow(row: RawMessageRow): MessageRecord {
  return {
    id: row.id,
    userId: row.user_id,
    alertId: row.alert_id ?? null,
    batchId: row.batch_id,
    channel: row.channel as MessagingChannel,
    provider: row.provider,
    messageType: row.message_type as MessagingMessageType,
    recipientPhone: row.recipient_phone,
    countryCode: row.country_code ?? null,
    dialingCode: row.dialing_code ?? null,
    recipientName: row.recipient_name ?? null,
    templateId: row.template_id,
    templateVariables: safeJsonParse<Record<string, string>>(row.template_variables_json, {}),
    renderedPreview: row.rendered_preview,
    consentConfirmed: Boolean(row.consent_confirmed),
    testMode: Boolean(row.test_mode),
    status: row.status as MessageLifecycleStatus,
    providerMessageId: row.provider_message_id ?? null,
    providerStatusRaw: row.provider_status_raw ?? null,
    errorMessage: row.error_message ?? null,
    retryCount: Number(row.retry_count || 0),
    idempotencyKey: row.idempotency_key ?? null,
    statusHistory: safeJsonParse<StatusHistoryEntry[]>(row.status_history_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deliveredAt: row.delivered_at ?? null,
  };
}

export const MessageModel = {
  async create(input: CreateMessageInput): Promise<MessageRecord> {
    const db = getDb();
    const userCheck = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE id = $1 LIMIT 1',
      [input.userId]
    );
    if (userCheck.rows.length === 0) {
      throw new AppError(
        'User account not found for message record',
        401,
        'AUTH_USER_NOT_FOUND'
      );
    }

    let validAlertId: string | null = input.alertId ?? null;
    if (validAlertId) {
      const alertCheck = await db.query<{ id: string }>(
        'SELECT id FROM emergency_alerts WHERE id = $1 AND user_id = $2 LIMIT 1',
        [validAlertId, input.userId]
      );
      if (alertCheck.rows.length === 0) {
        logger.warn('messaging', 'Clearing missing or cross-user alertId before inserting message', {
          userId: input.userId,
          alertId: validAlertId,
        });
        validAlertId = null;
      }
    }

    const id = input.id || uuidv4();
    const now = new Date().toISOString();
    const source: StatusEventSource = input.testMode ? 'sandbox' : 'api';
    const history: StatusHistoryEntry[] =
      input.statusHistory && input.statusHistory.length > 0
        ? input.statusHistory
        : [
            {
              status: input.status,
              rawStatus: input.providerStatusRaw ?? null,
              source,
              note: input.errorMessage ?? null,
              timestamp: now,
            },
          ];

    await db.query(
      `INSERT INTO messages (
        id, user_id, alert_id, batch_id, channel, provider, message_type,
        recipient_phone, country_code, dialing_code, recipient_name,
        template_id, template_variables_json, rendered_preview,
        consent_confirmed, test_mode, status, provider_message_id,
        provider_status_raw, error_message, retry_count, idempotency_key,
        status_history_json, created_at, updated_at, delivered_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11,
        $12, $13, $14,
        $15, $16, $17, $18,
        $19, $20, $21, $22,
        $23, $24, $25, $26
      )`,
      [
        id,
        input.userId,
        validAlertId,
        input.batchId,
        input.channel,
        input.provider,
        input.messageType,
        input.recipientPhone,
        input.countryCode ?? null,
        input.dialingCode ?? null,
        input.recipientName ?? null,
        input.templateId,
        JSON.stringify(input.templateVariables),
        input.renderedPreview,
        input.consentConfirmed,
        input.testMode,
        input.status,
        input.providerMessageId ?? null,
        input.providerStatusRaw ?? null,
        input.errorMessage ?? null,
        input.retryCount ?? 0,
        input.idempotencyKey ?? null,
        JSON.stringify(history),
        now,
        now,
        input.deliveredAt ?? null,
      ]
    );

    await db.query(
      `INSERT INTO message_delivery_events (
        id, message_id, provider, provider_message_id, status, raw_status, source, note, raw_payload_json, recorded_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        uuidv4(),
        id,
        input.provider,
        input.providerMessageId ?? null,
        input.status,
        input.providerStatusRaw ?? null,
        source,
        input.errorMessage ?? null,
        JSON.stringify(input.rawPayload ?? {}),
        now,
      ]
    );

    const res = await db.query<RawMessageRow>('SELECT * FROM messages WHERE id = $1', [id]);
    return mapMessageRow(res.rows[0]);
  },

  async findRecentDuplicate(
    userId: string,
    idempotencyKey: string,
    windowMs = 5000
  ): Promise<MessageRecord | null> {
    if (!idempotencyKey) return null;
    const db = getDb();
    const res = await db.query<RawMessageRow>(
      `SELECT * FROM messages
       WHERE user_id = $1 AND idempotency_key = $2 AND status NOT IN ('FAILED', 'NOT_CONFIGURED')
       ORDER BY created_at DESC LIMIT 1`,
      [userId, idempotencyKey]
    );
    if (res.rows.length === 0) return null;
    const rec = mapMessageRow(res.rows[0]);
    const ageMs = Date.now() - new Date(rec.createdAt).getTime();
    return Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= windowMs ? rec : null;
  },

  async findByIdForUser(id: string, userId: string): Promise<MessageRecord | null> {
    const db = getDb();
    const res = await db.query<RawMessageRow>(
      'SELECT * FROM messages WHERE id = $1 AND user_id = $2 LIMIT 1',
      [id, userId]
    );
    return res.rows.length > 0 ? mapMessageRow(res.rows[0]) : null;
  },

  async findByProviderMessageId(providerMessageId: string): Promise<MessageRecord | null> {
    const db = getDb();
    const res = await db.query<RawMessageRow>(
      'SELECT * FROM messages WHERE provider_message_id = $1 ORDER BY created_at DESC LIMIT 1',
      [providerMessageId]
    );
    return res.rows.length > 0 ? mapMessageRow(res.rows[0]) : null;
  },

  async findByProviderMessageIdAndPhone(
    providerMessageId: string,
    recipientPhoneDigits: string
  ): Promise<MessageRecord | null> {
    const db = getDb();
    const res = await db.query<RawMessageRow>(
      'SELECT * FROM messages WHERE provider_message_id = $1 ORDER BY created_at DESC',
      [providerMessageId]
    );
    if (res.rows.length === 0) return null;
    const match = res.rows.find((r) =>
      r.recipient_phone.replace(/[^\d]/g, '').endsWith(recipientPhoneDigits.slice(-10))
    );
    return mapMessageRow(match || res.rows[0]);
  },

  async updateStatus(
    id: string,
    update: {
      status: MessageLifecycleStatus;
      providerMessageId?: string | null;
      providerStatusRaw?: string | null;
      errorMessage?: string | null;
      source: StatusEventSource;
      note?: string | null;
      deliveredAt?: string | null;
      rawPayload?: Record<string, unknown>;
    }
  ): Promise<MessageRecord | null> {
    const db = getDb();
    const existingRes = await db.query<RawMessageRow>('SELECT * FROM messages WHERE id = $1', [id]);
    if (existingRes.rows.length === 0) return null;

    const existing = mapMessageRow(existingRes.rows[0]);
    const now = new Date().toISOString();
    const nextHistory: StatusHistoryEntry[] = [
      ...existing.statusHistory,
      {
        status: update.status,
        rawStatus: update.providerStatusRaw ?? null,
        source: update.source,
        note: update.note ?? update.errorMessage ?? null,
        timestamp: now,
      },
    ];

    const deliveredAt =
      update.deliveredAt ??
      (update.status === 'DELIVERED' || update.status === 'READ'
        ? existing.deliveredAt || now
        : existing.deliveredAt);

    const nextProviderId = update.providerMessageId ?? existing.providerMessageId;
    const nextRaw = update.providerStatusRaw ?? existing.providerStatusRaw;
    const nextError =
      update.errorMessage !== undefined ? update.errorMessage : existing.errorMessage;

    await db.query(
      `UPDATE messages
       SET status = $1,
           provider_message_id = $2,
           provider_status_raw = $3,
           error_message = $4,
           status_history_json = $5,
           updated_at = $6,
           delivered_at = $7
       WHERE id = $8`,
      [
        update.status,
        nextProviderId,
        nextRaw,
        nextError,
        JSON.stringify(nextHistory),
        now,
        deliveredAt,
        id,
      ]
    );

    await db.query(
      `INSERT INTO message_delivery_events (
        id, message_id, provider, provider_message_id, status, raw_status, source, note, raw_payload_json, recorded_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        uuidv4(),
        id,
        existing.provider,
        nextProviderId,
        update.status,
        update.providerStatusRaw ?? null,
        update.source,
        update.note ?? update.errorMessage ?? null,
        JSON.stringify(update.rawPayload ?? {}),
        now,
      ]
    );

    const updatedRes = await db.query<RawMessageRow>('SELECT * FROM messages WHERE id = $1', [id]);
    return updatedRes.rows.length > 0 ? mapMessageRow(updatedRes.rows[0]) : null;
  },

  async listDeliveryEvents(messageId: string) {
    const db = getDb();
    const res = await db.query<{
      id: string;
      message_id: string;
      provider: string;
      provider_message_id: string | null;
      status: string;
      raw_status: string | null;
      source: string;
      note: string | null;
      recorded_at: string;
    }>(
      'SELECT id, message_id, provider, provider_message_id, status, raw_status, source, note, recorded_at FROM message_delivery_events WHERE message_id = $1 ORDER BY recorded_at ASC',
      [messageId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      messageId: r.message_id,
      provider: r.provider,
      providerMessageId: r.provider_message_id,
      status: r.status as MessageLifecycleStatus,
      rawStatus: r.raw_status,
      source: r.source as StatusEventSource,
      note: r.note,
      recordedAt: r.recorded_at,
    }));
  },

  async listForUser(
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
  ): Promise<MessageRecord[]> {
    const db = getDb();
    const limit = Math.min(Math.max(filters?.limit ?? 100, 1), 250);
    const res = await db.query<RawMessageRow>(
      `SELECT * FROM messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${limit}`,
      [userId]
    );

    let items = res.rows.map(mapMessageRow);
    if (filters?.channel) {
      items = items.filter((m) => m.channel === filters.channel);
    }
    if (filters?.status) {
      items = items.filter((m) => m.status === filters.status);
    }
    if (filters?.messageType) {
      items = items.filter((m) => m.messageType === filters.messageType);
    }
    if (filters?.countryCode) {
      items = items.filter(
        (m) => (m.countryCode || '').toUpperCase() === filters.countryCode!.toUpperCase()
      );
    }
    if (filters?.alertId) {
      items = items.filter((m) => m.alertId === filters.alertId);
    }
    if (filters?.q) {
      const q = filters.q.trim().toLowerCase();
      items = items.filter(
        (m) =>
          m.recipientPhone.toLowerCase().includes(q) ||
          (m.recipientName || '').toLowerCase().includes(q) ||
          (m.countryCode || '').toLowerCase().includes(q) ||
          (m.providerMessageId || '').toLowerCase().includes(q) ||
          m.renderedPreview.toLowerCase().includes(q)
      );
    }
    return items;
  },
};
