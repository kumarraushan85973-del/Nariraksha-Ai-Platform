import { env } from '../../config/env';
import {
  buildEmergencyMessage,
  type NotificationAdapter,
  type NotificationContact,
  type NotificationDeliveryResult,
  type NotificationPayload,
  type NotificationProviderHealth,
} from './types';

export class TwilioSmsAdapter implements NotificationAdapter {
  public readonly channel = 'sms' as const;
  public readonly providerName = 'twilio_sms';

  isConfigured(): boolean {
    return Boolean(env.twilioAccountSid && env.twilioAuthToken && env.twilioFromNumber);
  }

  getHealth(): NotificationProviderHealth {
    const configured = this.isConfigured();
    return {
      channel: this.channel,
      provider: this.providerName,
      configured,
      status: configured ? 'healthy' : 'not_configured',
      message: configured
        ? `Twilio SMS configured (From: ${env.twilioFromNumber}).`
        : 'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, or TWILIO_FROM_NUMBER not configured.',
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
        errorMessage: 'Twilio SMS credentials are not configured in backend environment.',
        attemptedAt,
      };
    }

    const body = new URLSearchParams({
      To: contact.phone.replace(/[\s()-]/g, ''),
      From: env.twilioFromNumber.replace(/[\s()-]/g, ''),
      Body: buildEmergencyMessage(contact, payload),
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const authHeader = Buffer.from(`${env.twilioAccountSid}:${env.twilioAuthToken}`).toString('base64');
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.twilioAccountSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: body.toString(),
          signal: controller.signal,
        }
      );

      const data = (await res.json()) as { sid?: string; message?: string };
      if (!res.ok || !data.sid) {
        return {
          contactId: contact.id,
          contactName: contact.name,
          channel: this.channel,
          provider: this.providerName,
          status: 'FAILED',
          providerMessageId: null,
          errorMessage: data.message || `Twilio returned HTTP ${res.status}`,
          attemptedAt,
        };
      }

      return {
        contactId: contact.id,
        contactName: contact.name,
        channel: this.channel,
        provider: this.providerName,
        status: 'DELIVERED',
        providerMessageId: data.sid,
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
        errorMessage: err instanceof Error ? err.message : 'Network error calling Twilio SMS API',
        attemptedAt,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
