import crypto from 'node:crypto';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env';
import { logger } from '../config/logger';
import type { MessageLifecycleStatus, MessagingMessageType } from '../models/Message';
import { withTransientRetry } from '../utils/httpRetry';
import { normalizeGlobalPhone } from '../utils/phoneUtils';

export interface WhatsAppRecipientInput {
  phone: string;
  countryCode?: string;
  name?: string | null;
  consentConfirmed?: boolean;
}

export interface WhatsAppTemplateParams {
  messageType: MessagingMessageType;
  userName: string;
  location: string;
  templateName?: string;
  parameters?: Record<string, string>;
  customMessage?: string;
  within24hSessionWindow?: boolean;
  timestamp?: string;
}

export interface WhatsAppRecipientDispatchResult {
  recipientPhone: string;
  countryCode: string | null;
  dialingCode: string | null;
  recipientName: string | null;
  provider: 'whatsapp_cloud_api' | 'sandbox_simulator';
  status: MessageLifecycleStatus;
  providerMessageId: string | null;
  providerStatusRaw: string | null;
  templateId: string;
  templateVariables: Record<string, string>;
  renderedPreview: string;
  errorMessage: string | null;
  retryCount: number;
  rawPayload?: Record<string, unknown>;
}

const ALERT_LABELS: Record<MessagingMessageType, string> = {
  SOS: 'SOS Emergency',
  EMERGENCY_ALERT: 'Emergency Alert',
  LIVE_LOCATION: 'Live Safety Location',
  SAFE_CHECKIN: 'Safe Check-In',
  CUSTOM: 'Emergency Notification',
};

export function resolveWhatsAppTemplateName(
  messageType: MessagingMessageType,
  explicitTemplateName?: string
): string {
  if (explicitTemplateName && explicitTemplateName.trim()) {
    return explicitTemplateName.trim();
  }
  switch (messageType) {
    case 'SOS':
      return env.whatsappSosTemplateName || env.whatsappTemplateName;
    case 'EMERGENCY_ALERT':
      return env.whatsappAlertTemplateName || env.whatsappTemplateName;
    case 'LIVE_LOCATION':
      return env.whatsappLocationTemplateName || env.whatsappTemplateName;
    case 'SAFE_CHECKIN':
      return env.whatsappCheckinTemplateName || env.whatsappTemplateName;
    default:
      return env.whatsappTemplateName;
  }
}

export function buildWhatsAppTemplatePayload(params: WhatsAppTemplateParams): {
  templateName: string;
  languageCode: string;
  variables: Record<string, string>;
  bodyParameters: Array<{ type: 'text'; text: string }>;
  renderedPreview: string;
  isSessionText: boolean;
} {
  const safeUser = (params.parameters?.name || params.userName || 'NariRaksha User').trim().slice(0, 60);
  const safeLocation = (params.parameters?.location || params.location || 'Location unavailable')
    .trim()
    .slice(0, 200);
  const safeTime = (
    params.timestamp ||
    new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: true })
  )
    .trim()
    .slice(0, 50);
  const alertLabel = ALERT_LABELS[params.messageType] || 'Emergency Alert';
  const templateName = resolveWhatsAppTemplateName(params.messageType, params.templateName);

  const isSessionText = Boolean(params.within24hSessionWindow && params.customMessage?.trim());

  const customParamEntries = params.parameters
    ? Object.entries(params.parameters).map(([k, v]) => [k, String(v).trim().slice(0, 200)])
    : [];

  const variables: Record<string, string> =
    customParamEntries.length > 0
      ? Object.fromEntries(customParamEntries)
      : {
          name: safeUser,
          alertType: alertLabel,
          location: safeLocation,
          timestamp: safeTime,
        };

  const bodyParameters: Array<{ type: 'text'; text: string }> =
    customParamEntries.length > 0
      ? customParamEntries.map(([, val]) => ({ type: 'text', text: val || '-' }))
      : [
          { type: 'text', text: safeUser },
          { type: 'text', text: alertLabel },
          { type: 'text', text: safeLocation },
        ];

  const renderedPreview = isSessionText
    ? params.customMessage!.trim().slice(0, 1024)
    : `[WhatsApp Template: ${templateName}] NariRaksha AI ${alertLabel} for ${safeUser}. Location: ${safeLocation}. Time: ${safeTime}.`;

  return {
    templateName: isSessionText ? 'SESSION_TEXT_24H' : templateName,
    languageCode: env.whatsappTemplateLang || 'en',
    variables,
    bodyParameters,
    renderedPreview,
    isSessionText,
  };
}

export function isWhatsAppConfigured(): boolean {
  return Boolean(
    env.whatsappAccessToken &&
      env.whatsappPhoneNumberId &&
      env.whatsappTemplateName
  );
}

export function getWhatsAppHealth() {
  const configured = isWhatsAppConfigured();
  return {
    channel: 'whatsapp' as const,
    provider: 'whatsapp_cloud_api',
    configured,
    status: configured ? ('healthy' as const) : ('not_configured' as const),
    message: configured
      ? `Meta WhatsApp Cloud API configured (Phone ID: ${env.whatsappPhoneNumberId}${
          env.whatsappBusinessAccountId ? `, WABA: ${env.whatsappBusinessAccountId}` : ''
        }).`
      : 'WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID not configured.',
  };
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer | string | undefined,
  signatureHeader: string | undefined
): boolean {
  const secret = env.whatsappAppSecret;
  if (!secret) {
    return env.nodeEnv !== 'production';
  }
  if (!rawBody || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  const receivedHex = signatureHeader.slice('sha256='.length).trim();

  if (!/^[0-9a-f]{64}$/i.test(receivedHex) || expectedHex.length !== receivedHex.length) {
    return false;
  }

  return crypto.timingSafeEqual(
    Buffer.from(expectedHex, 'hex'),
    Buffer.from(receivedHex, 'hex')
  );
}

export function mapMetaWebhookStatus(metaStatus: string): MessageLifecycleStatus {
  const s = (metaStatus || '').trim().toLowerCase();
  if (s === 'delivered') return 'DELIVERED';
  if (s === 'read') return 'READ';
  if (s === 'sent') return 'SENT';
  if (s === 'accepted' || s === 'queued') return 'ACCEPTED';
  if (s === 'failed' || s === 'deleted') return 'FAILED';
  return 'SENT';
}

export async function sendTemplateViaWhatsAppCloud(input: {
  recipients: WhatsAppRecipientInput[];
  template: WhatsAppTemplateParams;
  testMode: boolean;
  defaultConsentConfirmed?: boolean;
}): Promise<WhatsAppRecipientDispatchResult[]> {
  const tpl = buildWhatsAppTemplatePayload(input.template);
  const results: WhatsAppRecipientDispatchResult[] = [];
  const seen = new Set<string>();

  for (const r of input.recipients) {
    const normalized = normalizeGlobalPhone(r.phone, r.countryCode);
    if (!normalized.valid) {
      results.push({
        recipientPhone: r.phone,
        countryCode: normalized.countryCode,
        dialingCode: normalized.dialingCode,
        recipientName: r.name ?? null,
        provider: input.testMode ? 'sandbox_simulator' : 'whatsapp_cloud_api',
        status: 'FAILED',
        providerMessageId: null,
        providerStatusRaw: 'invalid_phone_number',
        templateId: tpl.templateName,
        templateVariables: tpl.variables,
        renderedPreview: tpl.renderedPreview,
        errorMessage: normalized.error || 'Invalid international phone number.',
        retryCount: 0,
      });
      continue;
    }

    if (seen.has(normalized.e164)) {
      continue;
    }
    seen.add(normalized.e164);

    const hasConsent = r.consentConfirmed ?? input.defaultConsentConfirmed ?? false;
    if (!hasConsent) {
      results.push({
        recipientPhone: normalized.e164,
        countryCode: normalized.countryCode,
        dialingCode: normalized.dialingCode,
        recipientName: r.name ?? null,
        provider: input.testMode ? 'sandbox_simulator' : 'whatsapp_cloud_api',
        status: 'FAILED',
        providerMessageId: null,
        providerStatusRaw: 'consent_required',
        templateId: tpl.templateName,
        templateVariables: tpl.variables,
        renderedPreview: tpl.renderedPreview,
        errorMessage: 'Recipient opt-in consent is required under Meta WhatsApp Business Policy.',
        retryCount: 0,
      });
      continue;
    }

    if (input.testMode) {
      results.push({
        recipientPhone: normalized.e164,
        countryCode: normalized.countryCode,
        dialingCode: normalized.dialingCode,
        recipientName: r.name ?? null,
        provider: 'sandbox_simulator',
        status: 'SANDBOX_SIMULATED',
        providerMessageId: `sandbox-wamid-${uuidv4().slice(0, 8)}`,
        providerStatusRaw: 'sandbox_simulated',
        templateId: tpl.templateName,
        templateVariables: tpl.variables,
        renderedPreview: tpl.renderedPreview,
        errorMessage: null,
        retryCount: 0,
      });
      continue;
    }

    if (!isWhatsAppConfigured()) {
      results.push({
        recipientPhone: normalized.e164,
        countryCode: normalized.countryCode,
        dialingCode: normalized.dialingCode,
        recipientName: r.name ?? null,
        provider: 'whatsapp_cloud_api',
        status: 'NOT_CONFIGURED',
        providerMessageId: null,
        providerStatusRaw: 'credentials_missing',
        templateId: tpl.templateName,
        templateVariables: tpl.variables,
        renderedPreview: tpl.renderedPreview,
        errorMessage: 'Meta WhatsApp Cloud API credentials are not configured.',
        retryCount: 0,
      });
      continue;
    }

    try {
      const url = `https://graph.facebook.com/${encodeURIComponent(
        env.whatsappApiVersion
      )}/${encodeURIComponent(env.whatsappPhoneNumberId)}/messages`;

      const requestPayload = tpl.isSessionText
        ? {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: normalized.digitsOnly,
            type: 'text',
            text: { preview_url: true, body: tpl.renderedPreview },
          }
        : {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: normalized.digitsOnly,
            type: 'template',
            template: {
              name: tpl.templateName,
              language: { code: tpl.languageCode },
              components: [
                {
                  type: 'body',
                  parameters: tpl.bodyParameters,
                },
              ],
            },
          };

      const { result: response, retries } = await withTransientRetry(
        () =>
          axios.post<{
            messages?: Array<{ id?: string; message_status?: string }>;
            error?: { message?: string; code?: number };
          }>(url, requestPayload, {
            headers: {
              Authorization: `Bearer ${env.whatsappAccessToken}`,
              'Content-Type': 'application/json',
            },
            timeout: env.smsRequestTimeoutMs,
          }),
        env.smsMaxRetries
      );

      const msg = response.data?.messages?.[0];
      if (!msg?.id) {
        results.push({
          recipientPhone: normalized.e164,
          countryCode: normalized.countryCode,
          dialingCode: normalized.dialingCode,
          recipientName: r.name ?? null,
          provider: 'whatsapp_cloud_api',
          status: 'FAILED',
          providerMessageId: null,
          providerStatusRaw: 'missing_wamid',
          templateId: tpl.templateName,
          templateVariables: tpl.variables,
          renderedPreview: tpl.renderedPreview,
          errorMessage:
            response.data?.error?.message || `WhatsApp Cloud API returned HTTP ${response.status}`,
          retryCount: retries,
          rawPayload: (response.data || {}) as Record<string, unknown>,
        });
        continue;
      }

      const rawStatus = msg.message_status || 'accepted';
      results.push({
        recipientPhone: normalized.e164,
        countryCode: normalized.countryCode,
        dialingCode: normalized.dialingCode,
        recipientName: r.name ?? null,
        provider: 'whatsapp_cloud_api',
        status: mapMetaWebhookStatus(rawStatus),
        providerMessageId: msg.id,
        providerStatusRaw: rawStatus,
        templateId: tpl.templateName,
        templateVariables: tpl.variables,
        renderedPreview: tpl.renderedPreview,
        errorMessage: null,
        retryCount: retries,
        rawPayload: (response.data || {}) as Record<string, unknown>,
      });
    } catch (err) {
      const retryCount =
        typeof (err as { retryCount?: number }).retryCount === 'number'
          ? (err as { retryCount: number }).retryCount
          : 0;
      const errMsg = extractMetaErrorMessage(err);
      logger.error('whatsapp.meta', 'Meta WhatsApp Cloud API send failed', {
        recipient: normalized.e164,
        error: errMsg,
      });
      results.push({
        recipientPhone: normalized.e164,
        countryCode: normalized.countryCode,
        dialingCode: normalized.dialingCode,
        recipientName: r.name ?? null,
        provider: 'whatsapp_cloud_api',
        status: 'FAILED',
        providerMessageId: null,
        providerStatusRaw: 'request_exception',
        templateId: tpl.templateName,
        templateVariables: tpl.variables,
        renderedPreview: tpl.renderedPreview,
        errorMessage: errMsg,
        retryCount,
      });
    }
  }

  return results;
}

function extractMetaErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as
      | { error?: { message?: string; error_data?: { details?: string } } }
      | undefined;
    return (
      data?.error?.error_data?.details ||
      data?.error?.message ||
      err.message ||
      'Network error calling Meta WhatsApp Cloud API'
    );
  }
  return err instanceof Error ? err.message : 'Network error calling Meta WhatsApp Cloud API';
}
