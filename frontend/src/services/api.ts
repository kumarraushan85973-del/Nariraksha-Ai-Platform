import type {
  AcousticFeatures,
  AiProviderId,
  DashboardPayload,
  DetectionEvent,
  EmergencyAlert,
  EmergencyEvidence,
  EmergencyLocationPoint,
  LocationRecord,
  NotificationChannel,
  SandboxInboxItem,
  TrustedContact,
  UserInfo,
  UserSettings,
} from '../types';

const API_BASE = import.meta.env.VITE_API_URL || '';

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
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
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
    liveGpsContactIds?: string[]
  ) =>
    request<{ alert: EmergencyAlert }>('/api/emergency/confirm', {
      method: 'POST',
      body: JSON.stringify({ alertId, ...coords, liveGpsContactIds }),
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
      throw new Error(`Unable to load evidence recording (HTTP ${res.status})`);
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
};
