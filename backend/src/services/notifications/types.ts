export type NotificationChannel = 'sms' | 'email' | 'whatsapp' | 'webhook';

export type DeliveryStatus =
  | 'QUEUED'
  | 'ACCEPTED'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'SANDBOX_SIMULATED'
  | 'NOT_CONFIGURED'
  | 'FAILED';

export interface NotificationContact {
  id: string;
  name: string;
  phone: string;
  email: string;
  preferredMethod: NotificationChannel;
  isTestContact: boolean;
}

export interface NotificationPayload {
  alertId: string;
  userName: string;
  detectedKeyword: string | null;
  soundCategory: string;
  confidence: number;
  latitude: number | null;
  longitude: number | null;
  mapsUrl: string | null;
  triggeredAt: string;
  testMode: boolean;
  isTestNotification?: boolean;
}

export interface NotificationDeliveryResult {
  contactId: string | null;
  contactName: string;
  channel: NotificationChannel;
  provider: string;
  status: DeliveryStatus;
  providerMessageId: string | null;
  errorMessage: string | null;
  attemptedAt: string;
}

export interface NotificationProviderHealth {
  channel: NotificationChannel;
  provider: string;
  configured: boolean;
  status: 'healthy' | 'not_configured';
  message: string;
}

export interface NotificationAdapter {
  readonly channel: NotificationChannel;
  readonly providerName: string;
  isConfigured(): boolean;
  getHealth(): NotificationProviderHealth;
  send(contact: NotificationContact, payload: NotificationPayload): Promise<NotificationDeliveryResult>;
}

export function buildEmergencyMessage(contact: NotificationContact, payload: NotificationPayload): string {
  const prefix = payload.testMode || payload.isTestNotification ? '[TEST MODE - NariRaksha AI]' : '[EMERGENCY ALERT - NariRaksha AI]';
  const triggerInfo = payload.detectedKeyword
    ? `Keyword "${payload.detectedKeyword}" (${payload.soundCategory})`
    : `Distress sound "${payload.soundCategory}"`;
  const locationText = payload.mapsUrl ? `Location: ${payload.mapsUrl}` : 'Location: Unavailable';
  return `${prefix} ${payload.userName} may need help. Trigger: ${triggerInfo} (${Math.round(payload.confidence * 100)}% confidence). ${locationText} | Contact: ${contact.name}`;
}
