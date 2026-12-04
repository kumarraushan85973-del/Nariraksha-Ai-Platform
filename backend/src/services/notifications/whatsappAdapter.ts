import { env } from '../../config/env';
import {
  buildEmergencyMessage,
  type NotificationAdapter,
  type NotificationContact,
  type NotificationDeliveryResult,
  type NotificationPayload,
  type NotificationProviderHealth,
} from './types';

export class WhatsAppCloudAdapter implements NotificationAdapter {
  public readonly channel = 'whatsapp' as const;
  public readonly providerName = 'whatsapp_cloud_api';

  isConfigured(): boolean {
    return Boolean(env.whatsappAccessToken && env.whatsappPhoneNumberId);
  }

  getHealth(): NotificationProviderHealth {
    const configured = this.isConfigured();
    return {
      channel: this.channel,
      provider: this.providerName,
      configured,
      status: configured ? 'healthy' : 'not_configured',
      message: configured
        ? `WhatsApp Business Cloud API configured (Phone ID: ${env.whatsappPhoneNumberId}).`
        : 'WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID not configured.',
    };
  }

  async send(contact: NotificationContact, payload: NotificationPayload): Promise<NotificationDeliveryResult> {
    const attemptedAt = new Date().toISOString();
    if (!this.isConfigured()) {
      return {
        contactId: contact.id,
        contactName: contact.name,
        channel: this.channel,
        provider: this.providerName,
        status: 'NOT_CONFIGURED',
        providerMessageId: null,
        errorMessage: 'WhatsApp Business Cloud API credentials are not configured.',
        attemptedAt,
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const normalizedTo = contact.phone.replace(/[^\d]/g, '');
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(env.whatsappPhoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.whatsappAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: normalizedTo,
            type: 'text',
            text: { body: buildEmergencyMessage(contact, payload) },
          }),
          signal: controller.signal,
        }
      );

      const data = (await res.json()) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };
      const messageId = data.messages?.[0]?.id;
      if (!res.ok || !messageId) {
        return {
          contactId: contact.id,
          contactName: contact.name,
          channel: this.channel,
          provider: this.providerName,
          status: 'FAILED',
          providerMessageId: null,
          errorMessage: data.error?.message || `WhatsApp API returned HTTP ${res.status}`,
          attemptedAt,
        };
      }

      return {
        contactId: contact.id,
        contactName: contact.name,
        channel: this.channel,
        provider: this.providerName,
        status: 'DELIVERED',
        providerMessageId: messageId,
        errorMessage: null,
        attemptedAt,
      };
    } catch (err) {
      return {
        contactId: contact.id,
        contactName: contact.name,
        channel: this.channel,
        provider: this.providerName,
        status: 'FAILED',
        providerMessageId: null,
        errorMessage: err instanceof Error ? err.message : 'Network error calling WhatsApp Cloud API',
        attemptedAt,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
