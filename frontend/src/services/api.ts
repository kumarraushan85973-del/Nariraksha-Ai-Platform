import type {
  AcousticFeatures,
  AiProviderId,
  DashboardPayload,
  DetectionEvent,
  EmergencyAlert,
  LocationRecord,
  NotificationChannel,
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
  }) =>
    request<{ alert: EmergencyAlert }>('/api/emergency/detect', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  confirmEmergency: (alertId: string, coords?: { latitude: number; longitude: number }) =>
    request<{ alert: EmergencyAlert }>('/api/emergency/confirm', {
      method: 'POST',
      body: JSON.stringify({ alertId, ...coords }),
    }),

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
