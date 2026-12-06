import {
  getWhatsAppHealth,
  isWhatsAppConfigured,
  sendTemplateViaWhatsAppCloud,
} from '../whatsappService';
import type {
  NotificationAdapter,
  NotificationContact,
  NotificationDeliveryResult,
  NotificationPayload,
  NotificationProviderHealth,
} from './types';

export class WhatsAppCloudAdapter implements NotificationAdapter {
  public readonly channel = 'whatsapp' as const;
  public readonly providerName = 'whatsapp_cloud_api';

  isConfigured(): boolean {
    return isWhatsAppConfigured();
  }

  getHealth(): NotificationProviderHealth {
    return getWhatsAppHealth();
  }

  async send(contact: NotificationContact, payload: NotificationPayload): Promise<NotificationDeliveryResult> {
    const attemptedAt = new Date().toISOString();
    const locationText =
      payload.mapsUrl ||
      (payload.latitude !== null && payload.longitude !== null
        ? `https://www.google.com/maps?q=${payload.latitude},${payload.longitude}`
        : 'Location unavailable');

    const [result] = await sendTemplateViaWhatsAppCloud({
      recipients: [
        {
          phone: contact.phone,
          name: contact.name,
          consentConfirmed: true,
        },
      ],
      template: {
        messageType: payload.isTestNotification ? 'SAFE_CHECKIN' : 'SOS',
        userName: payload.userName,
        location: locationText,
        timestamp: payload.triggeredAt,
      },
      testMode: payload.testMode,
      defaultConsentConfirmed: true,
    });

    if (!result) {
      return {
        contactId: contact.id,
        contactName: contact.name,
        channel: this.channel,
        provider: this.providerName,
        status: 'FAILED',
        providerMessageId: null,
        errorMessage: 'No dispatch result returned from WhatsApp Cloud service.',
        attemptedAt,
      };
    }

    return {
      contactId: contact.id,
      contactName: contact.name,
      channel: this.channel,
      provider: result.provider,
      status: result.status,
      providerMessageId: result.providerMessageId,
      errorMessage: result.errorMessage,
      attemptedAt,
    };
  }
}
