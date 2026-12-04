import { env } from '../../config/env';
import {
  buildEmergencyMessage,
  type NotificationAdapter,
  type NotificationContact,
  type NotificationDeliveryResult,
  type NotificationPayload,
  type NotificationProviderHealth,
} from './types';

export class ResendEmailAdapter implements NotificationAdapter {
  public readonly channel = 'email' as const;
  public readonly providerName = 'resend_email';

  isConfigured(): boolean {
    return Boolean(env.resendApiKey && env.emailFrom);
  }

  getHealth(): NotificationProviderHealth {
    const configured = this.isConfigured();
    return {
      channel: this.channel,
      provider: this.providerName,
      configured,
      status: configured ? 'healthy' : 'not_configured',
      message: configured
        ? `Resend Email API configured (From: ${env.emailFrom}).`
        : 'RESEND_API_KEY is not configured in backend environment.',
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
        errorMessage: 'Resend Email API key is not configured in backend environment.',
        attemptedAt,
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const textBody = buildEmergencyMessage(contact, payload);
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: env.emailFrom,
          to: [contact.email],
          subject: payload.testMode
            ? `[TEST] NariRaksha AI Alert Simulation for ${payload.userName}`
            : `[URGENT] NariRaksha AI Safety Alert for ${payload.userName}`,
          text: textBody,
        }),
        signal: controller.signal,
      });

      const data = (await res.json()) as { id?: string; message?: string };
      if (!res.ok || !data.id) {
        return {
          contactId: contact.id,
          contactName: contact.name,
          channel: this.channel,
          provider: this.providerName,
          status: 'FAILED',
          providerMessageId: null,
          errorMessage: data.message || `Email API returned HTTP ${res.status}`,
          attemptedAt,
        };
      }

      return {
        contactId: contact.id,
        contactName: contact.name,
        channel: this.channel,
        provider: this.providerName,
        status: 'DELIVERED',
        providerMessageId: data.id,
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
        errorMessage: err instanceof Error ? err.message : 'Network error calling Email API',
        attemptedAt,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
