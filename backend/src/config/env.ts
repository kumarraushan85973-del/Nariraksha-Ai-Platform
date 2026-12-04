import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendOrigin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',

  jwtSecret: process.env.JWT_SECRET || 'nariraksha-dev-only-secret-change-in-prod-32chars',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '24h',
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
  rateLimitMaxRequests: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 200),

  dbClient: (process.env.DB_CLIENT || 'sqlite').toLowerCase() as 'sqlite' | 'postgres',
  databaseUrl: process.env.DATABASE_URL || '',
  sqlitePath: process.env.SQLITE_PATH || path.resolve(process.cwd(), 'data', 'nariraksha.db'),

  prototypeTestMode: process.env.PROTOTYPE_TEST_MODE !== 'false',
  defaultCountdownSeconds: Number(process.env.DEFAULT_COUNTDOWN_SECONDS || 10),
  defaultConfidenceThreshold: Number(process.env.DEFAULT_CONFIDENCE_THRESHOLD || 0.68),

  activeAiProvider: process.env.ACTIVE_AI_PROVIDER || 'local_fallback',
  aiRequestTimeoutMs: Number(process.env.AI_REQUEST_TIMEOUT_MS || 8000),

  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',

  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  openaiWhisperModel: process.env.OPENAI_WHISPER_MODEL || 'whisper-1',

  customAiEndpoint: process.env.CUSTOM_AI_ENDPOINT || '',
  customAiApiKey: process.env.CUSTOM_AI_API_KEY || '',

  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
  twilioFromNumber: process.env.TWILIO_FROM_NUMBER || '',

  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'alerts@nariraksha.local',

  whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',

  alertWebhookUrl: process.env.ALERT_WEBHOOK_URL || '',
  alertWebhookSecret: process.env.ALERT_WEBHOOK_SECRET || '',
};
