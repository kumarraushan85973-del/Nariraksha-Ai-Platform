import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const DEFAULT_DEV_JWT_SECRET = 'nariraksha-dev-only-secret-change-in-prod-32chars';

function parseCorsOrigins(raw: string | undefined): string[] {
  const value = (raw || 'http://localhost:5173').trim();
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function isPostgresUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  return trimmed.startsWith('postgres://') || trimmed.startsWith('postgresql://');
}

export function redactDatabaseUrl(rawUrl: string | undefined | null): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) {
      parsed.password = '***';
    }
    if (parsed.username) {
      parsed.username = '***';
    }
    return parsed.toString();
  } catch {
    return '[redacted-database-url]';
  }
}

function resolveDbClient(): 'sqlite' | 'postgres' {
  const explicit = process.env.DB_CLIENT?.trim().toLowerCase();
  if (explicit === 'postgres' || explicit === 'postgresql') return 'postgres';
  if (explicit === 'sqlite') return 'sqlite';
  if (isPostgresUrl(process.env.DATABASE_URL)) return 'postgres';
  return 'sqlite';
}

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendOrigin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',
  corsOrigins: parseCorsOrigins(process.env.FRONTEND_ORIGIN),
  serveFrontend: process.env.SERVE_FRONTEND === 'true',
  publicBaseUrl: process.env.PUBLIC_BASE_URL || '',

  jwtSecret: process.env.JWT_SECRET || DEFAULT_DEV_JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '24h',
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
  rateLimitMaxRequests: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 200),

  dbClient: resolveDbClient(),
  databaseUrl: process.env.DATABASE_URL || '',
  databaseSsl: (process.env.DATABASE_SSL || 'auto').toLowerCase() as 'auto' | 'true' | 'false',
  databaseSslRejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
  sqlitePath: process.env.SQLITE_PATH || path.resolve(process.cwd(), 'data', 'nariraksha.db'),

  prototypeTestMode: process.env.PROTOTYPE_TEST_MODE !== 'false',
  defaultCountdownSeconds: Number(process.env.DEFAULT_COUNTDOWN_SECONDS || 10),
  defaultConfidenceThreshold: Number(process.env.DEFAULT_CONFIDENCE_THRESHOLD || 0.68),
  defaultSosRecordingSeconds: Number(process.env.DEFAULT_SOS_RECORDING_SECONDS || 180),

  activeAiProvider: process.env.ACTIVE_AI_PROVIDER || 'local_fallback',
  aiRequestTimeoutMs: Number(process.env.AI_REQUEST_TIMEOUT_MS || 8000),

  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',

  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  openaiWhisperModel: process.env.OPENAI_WHISPER_MODEL || 'whisper-1',

  customAiEndpoint: process.env.CUSTOM_AI_ENDPOINT || '',
  customAiApiKey: process.env.CUSTOM_AI_API_KEY || '',

  // Global SMS Routing & Reliability
  smsPrimaryProvider: (process.env.SMS_PRIMARY_PROVIDER || 'auto').toLowerCase(),
  smsRequestTimeoutMs: Number(process.env.SMS_REQUEST_TIMEOUT_MS || 10000),
  smsMaxRetries: Number(process.env.SMS_MAX_RETRIES || 2),
  smsWebhookSecret: process.env.SMS_WEBHOOK_SECRET || '',

  // Twilio Global SMS API
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
  twilioFromNumber: process.env.TWILIO_FROM_NUMBER || '',
  twilioMessagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID || '',
  twilioAlphaSenderId: process.env.TWILIO_ALPHA_SENDER_ID || '',
  twilioStatusCallbackUrl: process.env.TWILIO_STATUS_CALLBACK_URL || '',

  // Vonage Global SMS API (Optional Global Fallback)
  vonageApiKey: process.env.VONAGE_API_KEY || '',
  vonageApiSecret: process.env.VONAGE_API_SECRET || '',
  vonageFromNumber: process.env.VONAGE_FROM_NUMBER || 'NariRaksha',

  // MSG91 DLT-Compliant Indian SMS API
  msg91AuthKey: process.env.MSG91_AUTH_KEY || '',
  msg91SenderId: process.env.MSG91_SENDER_ID || '',
  msg91TemplateId: process.env.MSG91_TEMPLATE_ID || '',
  msg91SosTemplateId: process.env.MSG91_SOS_TEMPLATE_ID || '',
  msg91AlertTemplateId: process.env.MSG91_ALERT_TEMPLATE_ID || '',
  msg91LocationTemplateId: process.env.MSG91_LOCATION_TEMPLATE_ID || '',
  msg91CheckinTemplateId: process.env.MSG91_CHECKIN_TEMPLATE_ID || '',
  msg91DltTeId: process.env.MSG91_DLT_TE_ID || '',
  msg91FlowUrl: process.env.MSG91_FLOW_URL || 'https://control.msg91.com/api/v5/flow',
  msg91StatusUrl: process.env.MSG91_STATUS_URL || 'https://control.msg91.com/api/v5/report/logs/p',
  msg91WebhookSecret: process.env.MSG91_WEBHOOK_SECRET || '',

  // Resend Email API
  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'alerts@nariraksha.local',

  // Meta WhatsApp Business Cloud API
  whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  whatsappBusinessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '',
  whatsappAppSecret: process.env.WHATSAPP_APP_SECRET || '',
  whatsappWebhookVerifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '',
  whatsappApiVersion: process.env.WHATSAPP_API_VERSION || 'v21.0',
  whatsappTemplateName: process.env.WHATSAPP_TEMPLATE_NAME || 'nariraksha_sos_alert',
  whatsappSosTemplateName: process.env.WHATSAPP_SOS_TEMPLATE_NAME || '',
  whatsappAlertTemplateName: process.env.WHATSAPP_ALERT_TEMPLATE_NAME || '',
  whatsappLocationTemplateName: process.env.WHATSAPP_LOCATION_TEMPLATE_NAME || '',
  whatsappCheckinTemplateName: process.env.WHATSAPP_CHECKIN_TEMPLATE_NAME || '',
  whatsappTemplateLang: process.env.WHATSAPP_TEMPLATE_LANG || 'en',

  // Generic Webhook Alert Adapter
  alertWebhookUrl: process.env.ALERT_WEBHOOK_URL || '',
  alertWebhookSecret: process.env.ALERT_WEBHOOK_SECRET || '',
};

/**
 * Validates security-critical environment configuration before serving live traffic.
 */
export function validateSecurityConfig(): { warnings: string[] } {
  const warnings: string[] = [];
  const secret = env.jwtSecret || '';

  if (secret === DEFAULT_DEV_JWT_SECRET || secret.length < 32) {
    const msg =
      'JWT_SECRET is missing, shorter than 32 characters, or still using the development default.';
    if (env.nodeEnv === 'production') {
      throw new Error(`SECURITY_CONFIG_ERROR: ${msg}`);
    }
    warnings.push(msg);
  }

  if (env.dbClient === 'postgres' && !isPostgresUrl(env.databaseUrl)) {
    throw new Error(
      'DATABASE_CONFIG_ERROR: DB_CLIENT=postgres requires a valid postgres:// or postgresql:// DATABASE_URL.'
    );
  }

  if (env.nodeEnv === 'production' && env.dbClient === 'sqlite') {
    warnings.push(
      'Running SQLite in NODE_ENV=production. Configure DATABASE_URL for persistent external PostgreSQL storage.'
    );
  }

  return { warnings };
}
