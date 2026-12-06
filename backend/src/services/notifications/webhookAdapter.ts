import { env } from '../../config/env';
import { isValidHttpUrl } from '../../utils/security';
import {
  buildEmergencyMessage,
  type NotificationAdapter,
  type NotificationContact,
  type NotificationDeliveryResult,
  type NotificationPayload,
  type NotificationProviderHealth,
} from './types';

export class WebhookNotificationAdapter implements NotificationAdapter {
  public readonly channel = 'webhook' as const;
  public readonly providerName = 'alert_webhook';

  isConfigured(): boolean {
    return isValidHttpUrl(env.alertWebhookUrl);
  }

  getHealth(): NotificationProviderHealth {
    const configured = this.isConfigured();
    return {
      channel: this.channel,
      provider: this.providerName,
      configured,
      status: configured ? 'healthy' : 'not_configured',
      message: configured
        ? 'Generic Alert Webhook configured.'
        : 'ALERT_WEBHOOK_URL is not configured in backend environment.',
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
        errorMessage: 'ALERT_WEBHOOK_URL is not configured.',
        attemptedAt,
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (env.alertWebhookSecret) {
        headers['X-NariRaksha-Secret'] = env.alertWebhookSecret;
      }

      const res = await fetch(env.alertWebhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          event: 'nariraksha.emergency.alert',
          contact: { id: contact.id, name: contact.name, relationship: contact.preferredMethod },
          alert: payload,
          message: buildEmergencyMessage(contact, payload),
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        return {
          contactId: contact.id,
          contactName: contact.name,
          channel: this.channel,
          provider: this.providerName,
          status: 'FAILED',
          providerMessageId: null,
          errorMessage: `Webhook returned HTTP ${res.status}`,
          attemptedAt,
        };
      }

      return {
        contactId: contact.id,
        contactName: contact.name,
        channel: this.channel,
        provider: this.providerName,
        status: 'DELIVERED',
        providerMessageId: `wh-${payload.alertId.slice(0, 8)}`,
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
        errorMessage: err instanceof Error ? err.message : 'Network error calling Webhook',
        attemptedAt,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
