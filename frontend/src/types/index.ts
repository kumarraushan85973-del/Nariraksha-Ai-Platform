export type SoundCategory =
  | 'scream'
  | 'shouting'
  | 'panic_vocal'
  | 'speech_normal'
  | 'ambient_noise';

export type AiProviderId = 'local_fallback' | 'gemini' | 'openai' | 'custom_http';

export type NotificationChannel = 'sms' | 'email' | 'whatsapp' | 'webhook';

export interface UserInfo {
  id: string;
  name: string;
  email: string;
  isDemo: boolean;
}

export interface UserSettings {
  userId: string;
  customKeywords: string[];
  confidenceThreshold: number;
  countdownSeconds: number;
  activeAiProvider: AiProviderId;
  consentCloudAudio: boolean;
  autoRecordSosEvidence: boolean;
  autoShareLiveLocation: boolean;
  sosRecordingDurationSeconds?: number;
  testMode: boolean;
  preferredLanguage: 'en' | 'hi' | 'bilingual';
}

export interface AcousticFeatures {
  rmsEnergy: number;
  peakAmplitude: number;
  zeroCrossingRate: number;
  spectralCentroidHz: number;
  highFreqRatio: number;
  crestFactor: number;
  onsetSpikeScore: number;
  durationMs: number;
}

export interface TrustedContact {
  id: string;
  name: string;
  phone: string;
  email: string;
  relationship: string;
  preferredMethod: NotificationChannel;
  isTestContact: boolean;
  shareLiveGps: boolean;
  createdAt?: string;
}

export interface LocationRecord {
  id: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  addressLabel: string | null;
  mapsUrl: string;
  source: 'browser_gps' | 'manual_fallback' | 'demo_preset';
  recordedAt: string;
}

export interface AlertDelivery {
  id?: string;
  contactName: string;
  channel: NotificationChannel;
  provider: string;
  status:
    | 'QUEUED'
    | 'ACCEPTED'
    | 'SENT'
    | 'DELIVERED'
    | 'READ'
    | 'SANDBOX_SIMULATED'
    | 'NOT_CONFIGURED'
    | 'FAILED';
  providerMessageId: string | null;
  errorMessage: string | null;
  attemptedAt: string;
}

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

export interface MessageStatusHistoryEntry {
  status: MessageLifecycleStatus;
  rawStatus?: string | null;
  source: string;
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
  statusHistory: MessageStatusHistoryEntry[];
  createdAt: string;
  updatedAt: string;
  deliveredAt: string | null;
}

export interface MessageDeliveryEvent {
  id: string;
  messageId: string;
  provider: string;
  providerMessageId: string | null;
  status: MessageLifecycleStatus;
  rawStatus: string | null;
  source: string;
  note: string | null;
  recordedAt: string;
}

export interface MessagingSummary {
  total: number;
  acceptedOrSent: number;
  deliveredConfirmed: number;
  sandboxSimulated: number;
  notConfigured: number;
  failed: number;
}

export interface AdditionalSosRecipient {
  phone: string;
  countryCode?: string;
  name?: string | null;
  channels?: Array<'sms' | 'whatsapp'>;
  consentConfirmed: boolean;
}

export interface EmergencyEvidence {
  id: string;
  alertId: string;
  mediaType: 'video_audio' | 'audio_only';
  mimeType: string;
  sizeBytes: number;
  durationMs: number;
  recordedAt: string;
  triggerType?: string | null;
  detectedKeyword?: string | null;
  soundCategory?: string | null;
  alertStatus?: string | null;
  mapsUrl?: string | null;
}

export interface EmergencyLocationPoint {
  id: string;
  alertId: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  mapsUrl: string;
  source: string;
  recordedAt: string;
}

export interface EmergencyAlert {
  id: string;
  triggerType: 'voice_ai' | 'manual_sos' | 'test_simulation';
  detectedKeyword: string | null;
  soundCategory: string;
  confidence: number;
  status:
    | 'pending_countdown'
    | 'confirmed_dispatched'
    | 'cancelled_false_alarm'
    | 'dispatch_partial_failure'
    | 'dispatch_failed';
  countdownSeconds: number;
  testMode: boolean;
  latitude: number | null;
  longitude: number | null;
  mapsUrl: string | null;
  cancellationReason?: string | null;
  triggeredAt: string;
  resolvedAt?: string | null;
  deliveries?: AlertDelivery[];
  evidence?: EmergencyEvidence[];
  locationTrail?: EmergencyLocationPoint[];
  liveGpsContactIds?: string[];
}

export interface SandboxInboxItem {
  id: string;
  alertId: string | null;
  contactId: string | null;
  contactName: string;
  channel: string;
  recipientTarget: string;
  message: string;
  mapsUrl: string | null;
  secretVerified: boolean;
  receivedAt: string;
}

export interface DetectionEvent {
  id: string;
  transcript: string;
  detectedKeyword: string | null;
  soundCategory: SoundCategory;
  confidence: number;
  threshold: number;
  isEmergencyTriggered: boolean;
  isEmergency?: boolean;
  providerUsed: AiProviderId;
  fallbackUsed?: boolean;
  fallbackReason?: string;
  analysisLatencyMs: number;
  latencyMs?: number;
  reasoning: string;
  disclaimer?: string;
  createdAt: string;
}

export interface AiProviderHealth {
  id: AiProviderId;
  name: string;
  configured: boolean;
  status: 'healthy' | 'not_configured' | 'degraded' | 'rate_limited' | 'unreachable';
  latencyMs?: number;
  message: string;
  capabilities: {
    textIntent: boolean;
    speechToText: boolean;
    audioClassification: boolean;
    hindiAndEnglish: boolean;
  };
}

export interface NotificationProviderHealth {
  channel: NotificationChannel;
  provider: string;
  configured: boolean;
  status: 'healthy' | 'not_configured';
  message: string;
}

export interface DashboardPayload {
  user: UserInfo;
  settings: UserSettings;
  systemStatus: {
    backendOnline: boolean;
    databaseClient: 'sqlite' | 'postgres';
    prototypeTestMode: boolean;
    voiceMonitoringActive: boolean;
    activeSession: {
      id: string;
      status: string;
      language: string;
      aiProvider: string;
      micPermission: string;
      startedAt: string;
    } | null;
    activeAiProvider: AiProviderId;
  };
  latestLocation: LocationRecord | null;
  trustedContacts: TrustedContact[];
  recentAlerts: EmergencyAlert[];
  recentEvidence: EmergencyEvidence[];
  recentDetections: DetectionEvent[];
  analytics: {
    totalDetections: number;
    confirmedEmergencies: number;
    cancelledFalseAlarms: number;
    avgDetectionLatencyMs: number;
  };
  integrations: {
    aiProviders: AiProviderHealth[];
    notificationProviders: NotificationProviderHealth[];
  };
}
