import type {
  AcousticFeatures,
  AdditionalSosRecipient,
  AiProviderId,
  DashboardPayload,
  DetectionEvent,
  EmergencyAlert,
  EmergencyEvidence,
  EmergencyLocationPoint,
  LocationRecord,
  MessageDeliveryEvent,
  MessageLifecycleStatus,
  MessageRecord,
  MessagingChannel,
  MessagingMessageType,
  MessagingSummary,
  NotificationChannel,
  SandboxInboxItem,
  TrustedContact,
  UserInfo,
  UserSettings,
} from '../types';

const API_BASE =
  (import.meta as { env?: { VITE_API_URL?: string } }).env?.VITE_API_URL || '';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let unauthorizedHandler: ((code?: string) => void) | null = null;

export function setUnauthorizedHandler(handler: ((code?: string) => void) | null): void {
  unauthorizedHandler = handler;
}

function getToken(): string | null {
  return localStorage.getItem('nariraksha_token');
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = typeof data.code === 'string' ? data.code : undefined;
    if (
      res.status === 401 &&
      path !== '/api/auth/login' &&
      path !== '/api/auth/register' &&
      unauthorizedHandler
    ) {
      unauthorizedHandler(code);
    }
    throw new ApiError(data.error || `Request failed with HTTP ${res.status}`, res.status, code);
  }
  return data as T;
}

export const api = {
  login: (email: string, password: string) =>
    request<{ token: string; user: UserInfo }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  register: (name: string, email: string, password: string) =>
    request<{ token: string; user: UserInfo }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),

  getHealth: () => request<Record<string, unknown>>('/api/health'),

  getDashboard: () => request<DashboardPayload>('/api/dashboard'),

  getSystemStatus: () => request<Record<string, unknown>>('/api/system/status'),

  getSettings: () => request<{ settings: UserSettings }>('/api/settings'),

  updateSettings: (settings: Partial<UserSettings>) =>
    request<{ settings: UserSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  startVoiceSession: (payload: {
    language: 'en' | 'hi' | 'bilingual';
    aiProvider?: AiProviderId;
    micPermission: 'granted' | 'denied' | 'prompt' | 'simulated' | 'unknown';
  }) =>
    request<{ session: { id: string; status: string; startedAt: string } }>('/api/voice/session/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  stopVoiceSession: (sessionId?: string) =>
    request<{ session: { status: string; stoppedAt: string } }>('/api/voice/session/stop', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    }),

  analyzeVoiceSegment: (payload: {
    sessionId?: string;
    transcript: string;
    language?: 'en' | 'hi' | 'bilingual';
    aiProvider?: AiProviderId;
    autoTriggerAlert?: boolean;
    keywordOnlyMode?: boolean;
    customKeywordsOnly?: boolean;
    acousticFeatures: AcousticFeatures;
    audioBase64Wav?: string;
  }) =>
    request<{ detection: DetectionEvent; emergencyAlert: EmergencyAlert | null }>('/api/voice/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getVoiceHistory: (params?: { category?: string; q?: string }) => {
    const query = new URLSearchParams();
    if (params?.category) query.set('category', params.category);
    if (params?.q) query.set('q', params.q);
    return request<{ events: DetectionEvent[] }>(`/api/voice/history?${query.toString()}`);
  },

  detectEmergency: (payload: {
    triggerType: 'voice_ai' | 'manual_sos' | 'test_simulation';
    detectedKeyword: string | null;
    soundCategory: string;
    confidence: number;
    countdownSeconds?: number;
    testMode?: boolean;
    latitude?: number | null;
    longitude?: number | null;
    liveGpsContactIds?: string[];
  }) =>
    request<{ alert: EmergencyAlert }>('/api/emergency/detect', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  confirmEmergency: (
    alertId: string,
    coords?: { latitude: number; longitude: number },
    liveGpsContactIds?: string[],
    additionalRecipients?: AdditionalSosRecipient[]
  ) =>
    request<{ alert: EmergencyAlert }>('/api/emergency/confirm', {
      method: 'POST',
      body: JSON.stringify({
        alertId,
        ...coords,
        liveGpsContactIds,
        additionalRecipients,
      }),
    }),

  updateEmergencyGpsRecipients: (alertId: string, contactIds: string[]) =>
    request<{ alertId: string; liveGpsContactIds: string[] }>(
      `/api/emergency/${alertId}/gps-recipients`,
      {
        method: 'PUT',
        body: JSON.stringify({ contactIds }),
      }
    ),

  cancelEmergency: (alertId: string, reason?: string) =>
    request<{ alert: EmergencyAlert }>('/api/emergency/cancel', {
      method: 'POST',
      body: JSON.stringify({ alertId, reason }),
    }),

  getEmergencyHistory: (params?: { status?: string; q?: string }) => {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.q) query.set('q', params.q);
    return request<{ alerts: EmergencyAlert[] }>(`/api/emergency/history?${query.toString()}`);
  },

  uploadSosEvidence: (
    alertId: string,
    payload: {
      mediaType: 'video_audio' | 'audio_only';
      mimeType: string;
      dataBase64: string;
      durationMs: number;
    }
  ) =>
    request<{ evidence: EmergencyEvidence }>(`/api/emergency/${alertId}/evidence`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSosLocationTrail: (alertId: string) =>
    request<{ trail: EmergencyLocationPoint[] }>(`/api/emergency/${alertId}/location-trail`),

  pushLiveSosLocation: (
    alertId: string,
    payload: {
      latitude: number;
      longitude: number;
      accuracy?: number | null;
      source?: 'browser_gps' | 'manual_fallback' | 'demo_preset';
    }
  ) =>
    request<{ point: EmergencyLocationPoint }>(`/api/emergency/${alertId}/location`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAllEvidence: (mediaType?: string) => {
    const query = mediaType && mediaType !== 'all' ? `?mediaType=${encodeURIComponent(mediaType)}` : '';
    return request<{ evidence: EmergencyEvidence[]; total: number }>(`/api/emergency/evidence${query}`);
  },

  deleteEvidence: (evidenceId: string) =>
    request<{ deleted: boolean; id: string }>(`/api/emergency/evidence/${evidenceId}`, {
      method: 'DELETE',
    }),

  fetchEvidenceBlobUrl: async (evidenceId: string): Promise<string> => {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/emergency/evidence/${evidenceId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      if (res.status === 401 && unauthorizedHandler) {
        unauthorizedHandler('AUTH_INVALID_TOKEN');
      }
      throw new ApiError(`Unable to load evidence recording (HTTP ${res.status})`, res.status);
    }
    const contentType = res.headers.get('Content-Type') || 'video/webm';
    const buffer = await res.arrayBuffer();
    const blob = new Blob([buffer], { type: contentType });
    return URL.createObjectURL(blob);
  },

  getContacts: () => request<{ contacts: TrustedContact[] }>('/api/contacts'),

  createContact: (contact: Omit<TrustedContact, 'id' | 'createdAt'>) =>
    request<{ contact: TrustedContact }>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify(contact),
    }),

  updateContact: (id: string, updates: Partial<Omit<TrustedContact, 'id' | 'createdAt'>>) =>
    request<{ contact: TrustedContact }>(`/api/contacts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    }),

  deleteContact: (id: string) =>
    request<{ deleted: boolean }>(`/api/contacts/${id}`, { method: 'DELETE' }),

  testContactNotification: (id: string) =>
    request<{ delivery: Record<string, unknown>; testMode: boolean }>(`/api/contacts/${id}/test`, {
      method: 'POST',
    }),

  updateLocation: (payload: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
    addressLabel?: string | null;
    source: 'browser_gps' | 'manual_fallback' | 'demo_preset';
  }) =>
    request<{ location: LocationRecord }>('/api/location/update', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getLatestLocation: () =>
    request<{ available: boolean; location: LocationRecord | null }>('/api/location/latest'),

  shareLiveLocationToContacts: (payload: {
    contactIds: string[];
    latitude?: number;
    longitude?: number;
    accuracy?: number | null;
    source?: 'browser_gps' | 'manual_fallback' | 'demo_preset';
  }) =>
    request<{
      mapsUrl: string;
      latitude: number;
      longitude: number;
      testMode: boolean;
      deliveries: Array<{
        contactId: string;
        contactName: string;
        channel: NotificationChannel;
        provider: string;
        status: string;
        providerMessageId: string | null;
        errorMessage: string | null;
        attemptedAt: string;
      }>;
    }>('/api/location/share-live', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSandboxInbox: () => request<{ items: SandboxInboxItem[] }>('/api/sandbox/inbox'),

  clearSandboxInbox: () =>
    request<{ cleared: boolean }>('/api/sandbox/inbox', { method: 'DELETE' }),

  getIntegrations: () =>
    request<{
      activeAiProvider: AiProviderId;
      testMode: boolean;
      consentCloudAudio: boolean;
      aiProviders: DashboardPayload['integrations']['aiProviders'];
      notificationProviders: DashboardPayload['integrations']['notificationProviders'];
    }>('/api/integrations'),

  testIntegration: (payload: {
    type: 'ai' | 'notification';
    providerId: string;
    contactId?: string;
    sampleTranscript?: string;
  }) => request<Record<string, unknown>>('/api/integrations/test', {
    method: 'POST',
    body: JSON.stringify(payload),
  }),

  // Global Universal Messaging & SOS Activation API
  getMessagingHealth: () =>
    request<{
      providers: {
        sms: { configured: boolean; status: string; provider: string; message: string };
        whatsapp: { configured: boolean; status: string; provider: string; message: string };
      };
    }>('/api/messaging/health'),

  getMessagingPreview: (payload: {
    messageType: MessagingMessageType;
    userName?: string;
    location?: string;
    message?: string;
    templateName?: string;
    parameters?: Record<string, string>;
  }) =>
    request<{
      preview: {
        messageType: MessagingMessageType;
        sms: { templateId: string; variables: Record<string, string>; preview: string };
        whatsapp: { templateName: string; languageCode: string; variables: Record<string, string>; preview: string };
      };
      providers: Record<string, unknown>;
    }>('/api/messaging/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sendSms: (payload: {
    phone?: string;
    countryCode?: string;
    phones?: string[];
    recipients?: Array<{ phone: string; countryCode?: string; name?: string }>;
    messageType: MessagingMessageType;
    message?: string;
    location?: string;
    consentConfirmed?: boolean;
    testMode?: boolean;
  }) =>
    request<{
      batchId: string;
      channel: 'sms';
      testMode: boolean;
      messages: MessageRecord[];
      summary: MessagingSummary;
    }>('/api/messaging/send-sms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sendWhatsApp: (payload: {
    phone?: string;
    countryCode?: string;
    phones?: string[];
    recipients?: Array<{ phone: string; countryCode?: string; name?: string; consentConfirmed?: boolean }>;
    messageType: MessagingMessageType;
    templateName?: string;
    parameters?: Record<string, string>;
    location?: string;
    consentConfirmed: boolean;
    testMode?: boolean;
  }) =>
    request<{
      batchId: string;
      channel: 'whatsapp';
      testMode: boolean;
      messages: MessageRecord[];
      summary: MessagingSummary;
    }>('/api/messaging/send-whatsapp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sendBoth: (payload: {
    phone?: string;
    countryCode?: string;
    phones?: string[];
    recipients?: Array<{ phone: string; countryCode?: string; name?: string; consentConfirmed?: boolean }>;
    channels?: MessagingChannel[];
    messageType: MessagingMessageType;
    message?: string;
    templateName?: string;
    parameters?: Record<string, string>;
    location?: string;
    consentConfirmed: boolean;
    testMode?: boolean;
  }) =>
    request<{
      batchId: string;
      channel: 'sms' | 'whatsapp' | 'both';
      testMode: boolean;
      messages: MessageRecord[];
      summary: MessagingSummary;
    }>('/api/messaging/send-both', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  activateSosMessaging: (payload: {
    latitude?: number | null;
    longitude?: number | null;
    locationLabel?: string | null;
    contactIds?: string[];
    additionalRecipients?: AdditionalSosRecipient[];
    messageType?: MessagingMessageType;
    testMode?: boolean;
    force?: boolean;
  }) =>
    request<{
      alert: EmergencyAlert;
      batchId: string;
      messages: MessageRecord[];
      summary: MessagingSummary;
    }>('/api/sos/activate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getMessageStatus: (messageId: string) =>
    request<{ message: MessageRecord; deliveryEvents: MessageDeliveryEvent[] }>(
      `/api/messaging/status/${encodeURIComponent(messageId)}`
    ),

  getMessageHistory: (params?: {
    channel?: MessagingChannel | 'all';
    status?: MessageLifecycleStatus | 'all';
    messageType?: MessagingMessageType | 'all';
    q?: string;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.channel && params.channel !== 'all') query.set('channel', params.channel);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.messageType && params.messageType !== 'all') query.set('messageType', params.messageType);
    if (params?.q) query.set('q', params.q);
    if (params?.limit) query.set('limit', String(params.limit));
    return request<{
      messages: MessageRecord[];
      total: number;
      summary: MessagingSummary;
    }>(`/api/messaging/history?${query.toString()}`);
  },
};
