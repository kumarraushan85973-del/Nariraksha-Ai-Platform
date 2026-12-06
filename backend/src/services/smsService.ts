import crypto from 'node:crypto';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env';
import { logger } from '../config/logger';
import type { MessageLifecycleStatus, MessagingMessageType } from '../models/Message';
import { withTransientRetry } from '../utils/httpRetry';
import {
  type CountrySmsPolicy,
  type NormalizedGlobalPhone,
  normalizeGlobalPhone,
} from '../utils/phoneUtils';

export interface SmsRecipientInput {
  phone: string;
  countryCode?: string;
  name?: string | null;
}

export interface SmsDispatchPayload {
  messageType: MessagingMessageType;
  userName: string;
  location: string;
  customMessage?: string;
  templateId?: string;
  parameters?: Record<string, string>;
  timestamp?: string;
  preferredProvider?: 'auto' | 'twilio' | 'msg91' | 'vonage';
}

export interface SmsRecipientDispatchResult {
  recipientPhone: string;
  countryCode: string | null;
  dialingCode: string | null;
  recipientName: string | null;
  provider: 'twilio_sms' | 'msg91_sms' | 'vonage_sms' | 'sandbox_simulator';
  status: MessageLifecycleStatus;
  providerMessageId: string | null;
  providerStatusRaw: string | null;
  templateId: string;
  templateVariables: Record<string, string>;
  renderedPreview: string;
  errorMessage: string | null;
  retryCount: number;
  countryPolicy: CountrySmsPolicy | null;
  rawPayload?: Record<string, unknown>;
}

const MESSAGE_TYPE_LABELS: Record<MessagingMessageType, string> = {
  SOS: 'SOS EMERGENCY',
  EMERGENCY_ALERT: 'EMERGENCY ALERT',
  LIVE_LOCATION: 'LIVE LOCATION SHARE',
  SAFE_CHECKIN: 'SAFE CHECK-IN',
  CUSTOM: 'EMERGENCY NOTICE',
};

const TEMPLATE_TEXT_MAP: Record<MessagingMessageType, (vars: Record<string, string>) => string> = {
  SOS: (v) =>
    `[NariRaksha AI SOS] ${v.userName} triggered an emergency SOS alert. Location: ${v.location}. Time: ${v.timestamp}. Please respond immediately.`,
  EMERGENCY_ALERT: (v) =>
    `[NariRaksha AI Alert] ${v.userName} may need urgent assistance. Location: ${v.location}. Time: ${v.timestamp}.`,
  LIVE_LOCATION: (v) =>
    `[NariRaksha AI Location] ${v.userName} shared live safety location: ${v.location}. Updated: ${v.timestamp}.`,
  SAFE_CHECKIN: (v) =>
    `[NariRaksha AI Check-In] ${v.userName} marked themselves safe at ${v.location}. Time: ${v.timestamp}.`,
  CUSTOM: (v) => v.customMessage || `[NariRaksha AI] Emergency alert from ${v.userName}. Location: ${v.location}.`,
};

export function isTwilioConfigured(): boolean {
  return Boolean(
    env.twilioAccountSid &&
      env.twilioAuthToken &&
      (env.twilioFromNumber || env.twilioMessagingServiceSid)
  );
}

export function isVonageConfigured(): boolean {
  return Boolean(env.vonageApiKey && env.vonageApiSecret);
}

export function resolveMsg91TemplateId(
  messageType: MessagingMessageType,
  explicitTemplateId?: string
): string {
  if (explicitTemplateId && explicitTemplateId.trim()) return explicitTemplateId.trim();
  switch (messageType) {
    case 'SOS':
      return env.msg91SosTemplateId || env.msg91TemplateId;
    case 'EMERGENCY_ALERT':
      return env.msg91AlertTemplateId || env.msg91TemplateId;
    case 'LIVE_LOCATION':
      return env.msg91LocationTemplateId || env.msg91TemplateId;
    case 'SAFE_CHECKIN':
      return env.msg91CheckinTemplateId || env.msg91TemplateId;
    default:
      return env.msg91TemplateId;
  }
}

export function isMsg91Configured(messageType: MessagingMessageType = 'SOS'): boolean {
  const templateId = resolveMsg91TemplateId(messageType);
  return Boolean(env.msg91AuthKey && env.msg91SenderId && templateId);
}

export function getGlobalSmsHealth() {
  const twilioOk = isTwilioConfigured();
  const msg91Ok = isMsg91Configured('SOS');
  const vonageOk = isVonageConfigured();
  const anyConfigured = twilioOk || msg91Ok || vonageOk;

  const activeList: string[] = [];
  if (twilioOk) activeList.push('Twilio Global');
  if (msg91Ok) activeList.push('MSG91 DLT (IN)');
  if (vonageOk) activeList.push('Vonage Global');

  return {
    channel: 'sms' as const,
    provider: twilioOk ? 'twilio_sms' : msg91Ok ? 'msg91_sms' : vonageOk ? 'vonage_sms' : 'global_sms',
    configured: anyConfigured,
    status: anyConfigured ? ('healthy' as const) : ('not_configured' as const),
    message: anyConfigured
      ? `Global SMS active: ${activeList.join(', ')}.`
      : 'Configure Twilio (global), MSG91 (India DLT), or Vonage credentials in backend environment.',
    providers: {
      twilio: twilioOk,
      msg91: msg91Ok,
      vonage: vonageOk,
    },
  };
}

export function buildSmsPayloadPreview(payload: SmsDispatchPayload): {
  templateId: string;
  variables: Record<string, string>;
  renderedPreview: string;
} {
  const safeUser = (payload.parameters?.name || payload.userName || 'NariRaksha User').trim().slice(0, 40);
  const safeLocation = (payload.parameters?.location || payload.location || 'Location unavailable')
    .trim()
    .slice(0, 140);
  const safeTime = (
    payload.timestamp ||
    new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: true })
  )
    .trim()
    .slice(0, 40);
  const alertLabel = MESSAGE_TYPE_LABELS[payload.messageType] || 'EMERGENCY ALERT';

  const templateId =
    payload.messageType === 'CUSTOM' && payload.customMessage
      ? payload.templateId || 'CUSTOM_GLOBAL_SMS'
      : resolveMsg91TemplateId(payload.messageType, payload.templateId) ||
        `TEMPLATE_${payload.messageType}`;

  const variables: Record<string, string> = {
    var1: safeUser,
    var2: safeLocation,
    var3: alertLabel,
    var4: safeTime,
    userName: safeUser,
    location: safeLocation,
    messageType: alertLabel,
    timestamp: safeTime,
    ...(payload.parameters || {}),
  };

  const renderedPreview =
    payload.customMessage && payload.customMessage.trim().length > 0
      ? payload.customMessage.trim().slice(0, 640)
      : TEMPLATE_TEXT_MAP[payload.messageType]({
          userName: safeUser,
          location: safeLocation,
          timestamp: safeTime,
          customMessage: payload.customMessage || '',
        });

  return { templateId, variables, renderedPreview };
}

function selectProviderOrder(
  normalized: NormalizedGlobalPhone,
  payload: SmsDispatchPayload
): Array<'twilio' | 'msg91' | 'vonage'> {
  if (payload.preferredProvider && payload.preferredProvider !== 'auto') {
    return [payload.preferredProvider];
  }

  const isIndia = normalized.countryCode === 'IN';
  const hasCustomFreeText = Boolean(payload.customMessage && payload.customMessage.trim().length > 0);

  const candidates: Array<'twilio' | 'msg91' | 'vonage'> = [];

  if (env.smsPrimaryProvider === 'msg91') {
    candidates.push('msg91', 'twilio', 'vonage');
  } else if (env.smsPrimaryProvider === 'vonage') {
    candidates.push('vonage', 'twilio', 'msg91');
  } else if (env.smsPrimaryProvider === 'twilio') {
    candidates.push('twilio', 'msg91', 'vonage');
  } else {
    // Auto routing: India templates prefer MSG91 DLT if configured; global/custom prefers Twilio then Vonage
    if (isIndia && !hasCustomFreeText && isMsg91Configured(payload.messageType)) {
      candidates.push('msg91', 'twilio', 'vonage');
    } else {
      candidates.push('twilio', 'vonage', ...(isIndia ? (['msg91'] as const) : []));
    }
  }

  return candidates.filter((p) => {
    if (p === 'twilio') return isTwilioConfigured();
    if (p === 'msg91') return isIndia && isMsg91Configured(payload.messageType);
    if (p === 'vonage') return isVonageConfigured();
    return false;
  });
}

async function sendViaTwilio(
  normalized: NormalizedGlobalPhone,
  textBody: string,
  templateId: string,
  variables: Record<string, string>
): Promise<SmsRecipientDispatchResult> {
  const params = new URLSearchParams({
    To: normalized.e164,
    Body: textBody,
  });

  // Respect country-specific Sender ID rules (US/CA prohibit alphanumeric Sender IDs)
  if (env.twilioMessagingServiceSid) {
    params.set('MessagingServiceSid', env.twilioMessagingServiceSid);
  } else if (
    normalized.policy?.supportsAlphanumericSender &&
    env.twilioAlphaSenderId &&
    normalized.countryCode !== 'IN'
  ) {
    params.set('From', env.twilioAlphaSenderId);
  } else {
    params.set('From', env.twilioFromNumber.replace(/[\s()-]/g, ''));
  }

  const callbackUrl =
    env.twilioStatusCallbackUrl ||
    (env.publicBaseUrl ? `${env.publicBaseUrl.replace(/\/$/, '')}/api/webhooks/sms-status` : '');
  if (callbackUrl) {
    params.set('StatusCallback', callbackUrl);
  }

  const authHeader = Buffer.from(`${env.twilioAccountSid}:${env.twilioAuthToken}`).toString('base64');
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
    env.twilioAccountSid
  )}/Messages.json`;

  const { result: response, retries } = await withTransientRetry(
    () =>
      axios.post<{ sid?: string; status?: string; message?: string; error_message?: string }>(
        url,
        params.toString(),
        {
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          timeout: env.smsRequestTimeoutMs,
        }
      ),
    env.smsMaxRetries
  );

  const data = response.data || {};
  if (!data.sid) {
    return {
      recipientPhone: normalized.e164,
      countryCode: normalized.countryCode,
      dialingCode: normalized.dialingCode,
      recipientName: null,
      provider: 'twilio_sms',
      status: 'FAILED',
      providerMessageId: null,
      providerStatusRaw: data.status || 'rejected',
      templateId,
      templateVariables: variables,
      renderedPreview: textBody,
      errorMessage: data.error_message || data.message || 'Twilio did not return a message SID.',
      retryCount: retries,
      countryPolicy: normalized.policy,
      rawPayload: data as Record<string, unknown>,
    };
  }

  // Never mark as DELIVERED upon API submission; Twilio returns queued/accepted/sent
  return {
    recipientPhone: normalized.e164,
    countryCode: normalized.countryCode,
    dialingCode: normalized.dialingCode,
    recipientName: null,
    provider: 'twilio_sms',
    status: mapSmsWebhookStatus(data.status || 'queued'),
    providerMessageId: data.sid,
    providerStatusRaw: data.status || 'queued',
    templateId,
    templateVariables: variables,
    renderedPreview: textBody,
    errorMessage: null,
    retryCount: retries,
    countryPolicy: normalized.policy,
    rawPayload: data as Record<string, unknown>,
  };
}

async function sendViaVonage(
  normalized: NormalizedGlobalPhone,
  textBody: string,
  templateId: string,
  variables: Record<string, string>
): Promise<SmsRecipientDispatchResult> {
  const from = normalized.policy?.supportsAlphanumericSender
    ? env.vonageFromNumber
    : env.twilioFromNumber || env.vonageFromNumber;

  const { result: response, retries } = await withTransientRetry(
    () =>
      axios.post<{
        messages?: Array<{
          status?: string;
          'message-id'?: string;
          'error-text'?: string;
        }>;
      }>(
        'https://rest.nexmo.com/sms/json',
        {
          api_key: env.vonageApiKey,
          api_secret: env.vonageApiSecret,
          to: normalized.digitsOnly,
          from,
          text: textBody,
        },
        {
          headers: { 'Content-Type': 'application/json' },
          timeout: env.smsRequestTimeoutMs,
        }
      ),
    env.smsMaxRetries
  );

  const msg = response.data?.messages?.[0];
  if (!msg || msg.status !== '0' || !msg['message-id']) {
    return {
      recipientPhone: normalized.e164,
      countryCode: normalized.countryCode,
      dialingCode: normalized.dialingCode,
      recipientName: null,
      provider: 'vonage_sms',
      status: 'FAILED',
      providerMessageId: null,
      providerStatusRaw: msg?.status || 'error',
      templateId,
      templateVariables: variables,
      renderedPreview: textBody,
      errorMessage: msg?.['error-text'] || 'Vonage SMS submission failed.',
      retryCount: retries,
      countryPolicy: normalized.policy,
      rawPayload: (response.data || {}) as Record<string, unknown>,
    };
  }

  return {
    recipientPhone: normalized.e164,
    countryCode: normalized.countryCode,
    dialingCode: normalized.dialingCode,
    recipientName: null,
    provider: 'vonage_sms',
    status: 'ACCEPTED',
    providerMessageId: msg['message-id'],
    providerStatusRaw: 'submitted',
    templateId,
    templateVariables: variables,
    renderedPreview: textBody,
    errorMessage: null,
    retryCount: retries,
    countryPolicy: normalized.policy,
    rawPayload: (response.data || {}) as Record<string, unknown>,
  };
}

async function sendViaMsg91(
  normalized: NormalizedGlobalPhone,
  payload: SmsDispatchPayload,
  templateId: string,
  variables: Record<string, string>,
  renderedPreview: string
): Promise<SmsRecipientDispatchResult> {
  if (normalized.countryCode !== 'IN') {
    return {
      recipientPhone: normalized.e164,
      countryCode: normalized.countryCode,
      dialingCode: normalized.dialingCode,
      recipientName: null,
      provider: 'msg91_sms',
      status: 'FAILED',
      providerMessageId: null,
      providerStatusRaw: 'unsupported_destination',
      templateId,
      templateVariables: variables,
      renderedPreview,
      errorMessage: `MSG91 DLT route is restricted to India (+91). Destination ${normalized.countryCode || 'unknown'} requires Twilio or Vonage.`,
      retryCount: 0,
      countryPolicy: normalized.policy,
    };
  }

  // Enforce DLT template requirement: arbitrary free-text cannot bypass DLT templates on MSG91
  if (payload.customMessage && !payload.templateId && !env.msg91TemplateId) {
    return {
      recipientPhone: normalized.e164,
      countryCode: normalized.countryCode,
      dialingCode: normalized.dialingCode,
      recipientName: null,
      provider: 'msg91_sms',
      status: 'FAILED',
      providerMessageId: null,
      providerStatusRaw: 'dlt_template_required',
      templateId,
      templateVariables: variables,
      renderedPreview,
      errorMessage:
        'India MSG91 route requires an approved DLT Template ID; arbitrary free text cannot bypass DLT.',
      retryCount: 0,
      countryPolicy: normalized.policy,
    };
  }

  const body: Record<string, unknown> = {
    template_id: templateId,
    sender: env.msg91SenderId,
    short_url: '0',
    recipients: [
      {
        mobiles: normalized.digitsOnly,
        ...variables,
      },
    ],
  };
  if (env.msg91DltTeId) {
    body.DLT_TE_ID = env.msg91DltTeId;
  }

  const { result: response, retries } = await withTransientRetry(
    () =>
      axios.post<{ type?: string; message?: string; request_id?: string }>(env.msg91FlowUrl, body, {
        headers: {
          authkey: env.msg91AuthKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        timeout: env.smsRequestTimeoutMs,
      }),
    env.smsMaxRetries
  );

  const data = response.data || {};
  const requestId = data.request_id || data.message || null;
  if (data.type !== 'success' || !requestId) {
    return {
      recipientPhone: normalized.e164,
      countryCode: normalized.countryCode,
      dialingCode: normalized.dialingCode,
      recipientName: null,
      provider: 'msg91_sms',
      status: 'FAILED',
      providerMessageId: null,
      providerStatusRaw: data.type || 'error',
      templateId,
      templateVariables: variables,
      renderedPreview,
      errorMessage: data.message || `MSG91 rejected SMS request (HTTP ${response.status})`,
      retryCount: retries,
      countryPolicy: normalized.policy,
      rawPayload: data as Record<string, unknown>,
    };
  }

  return {
    recipientPhone: normalized.e164,
    countryCode: normalized.countryCode,
    dialingCode: normalized.dialingCode,
    recipientName: null,
    provider: 'msg91_sms',
    status: 'ACCEPTED',
    providerMessageId: requestId,
    providerStatusRaw: 'accepted_by_msg91',
    templateId,
    templateVariables: variables,
    renderedPreview,
    errorMessage: null,
    retryCount: retries,
    countryPolicy: normalized.policy,
    rawPayload: data as Record<string, unknown>,
  };
}

export async function sendGlobalSms(input: {
  recipients: SmsRecipientInput[];
  payload: SmsDispatchPayload;
  testMode: boolean;
}): Promise<SmsRecipientDispatchResult[]> {
  const { templateId, variables, renderedPreview } = buildSmsPayloadPreview(input.payload);
  const results: SmsRecipientDispatchResult[] = [];
  const seen = new Set<string>();

  for (const r of input.recipients) {
    const normalized = normalizeGlobalPhone(r.phone, r.countryCode);
    if (!normalized.valid) {
      results.push({
        recipientPhone: r.phone,
        countryCode: normalized.countryCode,
        dialingCode: normalized.dialingCode,
        recipientName: r.name ?? null,
        provider: input.testMode ? 'sandbox_simulator' : 'twilio_sms',
        status: 'FAILED',
        providerMessageId: null,
        providerStatusRaw: 'invalid_phone_number',
        templateId,
        templateVariables: variables,
        renderedPreview,
        errorMessage: normalized.error || 'Invalid international mobile number.',
        retryCount: 0,
        countryPolicy: normalized.policy,
      });
      continue;
    }

    if (seen.has(normalized.e164)) {
      continue;
    }
    seen.add(normalized.e164);

    if (input.testMode) {
      results.push({
        recipientPhone: normalized.e164,
        countryCode: normalized.countryCode,
        dialingCode: normalized.dialingCode,
        recipientName: r.name ?? null,
        provider: 'sandbox_simulator',
        status: 'SANDBOX_SIMULATED',
        providerMessageId: `sandbox-sms-${uuidv4().slice(0, 8)}`,
        providerStatusRaw: 'sandbox_simulated',
        templateId,
        templateVariables: variables,
        renderedPreview,
        errorMessage: null,
        retryCount: 0,
        countryPolicy: normalized.policy,
      });
      continue;
    }

    const providers = selectProviderOrder(normalized, input.payload);
    if (providers.length === 0) {
      const needsGlobal = normalized.countryCode !== 'IN' || Boolean(input.payload.customMessage);
      results.push({
        recipientPhone: normalized.e164,
        countryCode: normalized.countryCode,
        dialingCode: normalized.dialingCode,
        recipientName: r.name ?? null,
        provider: normalized.countryCode === 'IN' && !needsGlobal ? 'msg91_sms' : 'twilio_sms',
        status: 'NOT_CONFIGURED',
        providerMessageId: null,
        providerStatusRaw: 'credentials_missing',
        templateId,
        templateVariables: variables,
        renderedPreview,
        errorMessage:
          normalized.countryCode === 'IN'
            ? 'No SMS provider configured for India (+91). Configure MSG91 DLT or Twilio credentials.'
            : `No global SMS provider configured for destination ${normalized.countryCode || 'international'}. Configure Twilio or Vonage credentials.`,
        retryCount: 0,
        countryPolicy: normalized.policy,
      });
      continue;
    }

    // Try providers in priority order with safe fallback if primary fails
    let finalResult: SmsRecipientDispatchResult | null = null;
    for (const providerKey of providers) {
      try {
        let attemptResult: SmsRecipientDispatchResult;
        if (providerKey === 'twilio') {
          attemptResult = await sendViaTwilio(normalized, renderedPreview, templateId, variables);
        } else if (providerKey === 'msg91') {
          attemptResult = await sendViaMsg91(
            normalized,
            input.payload,
            templateId,
            variables,
            renderedPreview
          );
        } else {
          attemptResult = await sendViaVonage(normalized, renderedPreview, templateId, variables);
        }

        attemptResult.recipientName = r.name ?? null;
        finalResult = attemptResult;

        if (attemptResult.status !== 'FAILED') {
          break;
        }
        logger.warn('sms.fallback', `Primary SMS provider ${providerKey} failed, checking fallback`, {
          phone: normalized.e164,
          error: attemptResult.errorMessage,
        });
      } catch (err) {
        const retryCount =
          typeof (err as { retryCount?: number }).retryCount === 'number'
            ? (err as { retryCount: number }).retryCount
            : 0;
        const msg = extractAxiosErrorMessage(err, `Provider ${providerKey} request failed`);
        finalResult = {
          recipientPhone: normalized.e164,
          countryCode: normalized.countryCode,
          dialingCode: normalized.dialingCode,
          recipientName: r.name ?? null,
          provider:
            providerKey === 'twilio'
              ? 'twilio_sms'
              : providerKey === 'msg91'
              ? 'msg91_sms'
              : 'vonage_sms',
          status: 'FAILED',
          providerMessageId: null,
          providerStatusRaw: 'request_exception',
          templateId,
          templateVariables: variables,
          renderedPreview,
          errorMessage: msg,
          retryCount,
          countryPolicy: normalized.policy,
        };
      }
    }

    if (finalResult) {
      results.push(finalResult);
    }
  }

  return results;
}

export function mapSmsWebhookStatus(rawStatus: string): MessageLifecycleStatus {
  const normalized = (rawStatus || '').trim().toLowerCase();
  if (normalized === 'delivered' || normalized === '1') return 'DELIVERED';
  if (normalized === 'read') return 'READ';
  if (normalized === 'sent' || normalized === 'sending' || normalized === 'submitted' || normalized === '3') {
    return 'SENT';
  }
  if (normalized === 'queued' || normalized === 'accepted' || normalized === 'pending') {
    return 'QUEUED';
  }
  if (
    normalized === 'failed' ||
    normalized === 'undelivered' ||
    normalized === 'rejected' ||
    normalized === 'expired' ||
    normalized === 'ndnc' ||
    normalized === 'bounced' ||
    normalized === '2' ||
    normalized === '16'
  ) {
    return 'FAILED';
  }
  return 'SENT';
}

export function verifyTwilioSignature(
  fullUrl: string,
  params: Record<string, string>,
  signatureHeader: string | undefined
): boolean {
  if (!env.twilioAuthToken) return false;
  if (!signatureHeader) return false;

  const sortedKeys = Object.keys(params).sort();
  let data = fullUrl;
  for (const key of sortedKeys) {
    data += key + params[key];
  }

  const expected = crypto
    .createHmac('sha1', env.twilioAuthToken)
    .update(Buffer.from(data, 'utf-8'))
    .digest('base64');

  const expectedBuf = Buffer.from(expected, 'utf-8');
  const actualBuf = Buffer.from(signatureHeader.trim(), 'utf-8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export async function fetchSmsProviderStatus(
  provider: string,
  providerMessageId: string,
  recipientPhone: string
): Promise<{
  status: MessageLifecycleStatus | null;
  rawStatus: string | null;
  errorMessage: string | null;
}> {
  if (!providerMessageId) return { status: null, rawStatus: null, errorMessage: null };

  if (provider === 'twilio_sms' && isTwilioConfigured()) {
    try {
      const authHeader = Buffer.from(`${env.twilioAccountSid}:${env.twilioAuthToken}`).toString('base64');
      const res = await axios.get<{ status?: string; error_message?: string }>(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
          env.twilioAccountSid
        )}/Messages/${encodeURIComponent(providerMessageId)}.json`,
        {
          headers: { Authorization: `Basic ${authHeader}` },
          timeout: 8000,
        }
      );
      if (res.data?.status) {
        const mapped = mapSmsWebhookStatus(res.data.status);
        return {
          status: mapped,
          rawStatus: res.data.status,
          errorMessage: res.data.error_message || null,
        };
      }
    } catch (err) {
      logger.warn('sms.twilio', 'Unable to poll Twilio message status', {
        providerMessageId,
        error: extractAxiosErrorMessage(err, 'Poll failed'),
      });
    }
    return { status: null, rawStatus: null, errorMessage: null };
  }

  if (provider === 'msg91_sms' && env.msg91AuthKey && env.msg91StatusUrl) {
    try {
      const response = await axios.get<{
        data?: Array<{ status?: string; mobile?: string; desc?: string; reason?: string }>;
      }>(`${env.msg91StatusUrl}/${encodeURIComponent(providerMessageId)}`, {
        headers: {
          authkey: env.msg91AuthKey,
          Accept: 'application/json',
        },
        timeout: 8000,
      });

      const targetDigits = recipientPhone.replace(/[^\d]/g, '');
      const entries = Array.isArray(response.data?.data) ? response.data.data : [];
      const match =
        entries.find((e) => (e.mobile || '').replace(/[^\d]/g, '').endsWith(targetDigits.slice(-10))) ||
        entries[0];

      if (match?.status) {
        const mapped = mapSmsWebhookStatus(match.status);
        return {
          status: mapped,
          rawStatus: match.status,
          errorMessage: mapped === 'FAILED' ? match.desc || match.reason || 'Delivery failed at carrier' : null,
        };
      }
    } catch (err) {
      logger.warn('sms.msg91', 'Unable to poll MSG91 delivery status', {
        providerMessageId,
        error: extractAxiosErrorMessage(err, 'Status poll failed'),
      });
    }
  }

  return { status: null, rawStatus: null, errorMessage: null };
}

function extractAxiosErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const respData = err.response?.data as { message?: string; error?: string; detail?: string } | undefined;
    return respData?.message || respData?.error || respData?.detail || err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}
