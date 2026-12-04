import { ResendEmailAdapter } from './emailAdapter';
import { simulateSandboxDelivery } from './sandboxAdapter';
import { TwilioSmsAdapter } from './twilioSmsAdapter';
import type {
  NotificationAdapter,
  NotificationChannel,
  NotificationContact,
  NotificationDeliveryResult,
  NotificationPayload,
  NotificationProviderHealth,
} from './types';
import { WebhookNotificationAdapter } from './webhookAdapter';
import { WhatsAppCloudAdapter } from './whatsappAdapter';

class NotificationService {
  private adapters: Record<NotificationChannel, NotificationAdapter>;

  constructor() {
    this.adapters = {
      sms: new TwilioSmsAdapter(),
      email: new ResendEmailAdapter(),
      whatsapp: new WhatsAppCloudAdapter(),
      webhook: new WebhookNotificationAdapter(),
    };
  }

  getAllHealth(): NotificationProviderHealth[] {
    return Object.values(this.adapters).map((a) => a.getHealth());
  }

  getChannelHealth(channel: NotificationChannel): NotificationProviderHealth {
    return this.adapters[channel].getHealth();
  }

  async dispatchToContact(
    contact: NotificationContact,
    payload: NotificationPayload
  ): Promise<NotificationDeliveryResult> {
    // Safety guarantee: In Test Mode, never send real external alerts or contact real emergency services
    if (payload.testMode) {
      return simulateSandboxDelivery(contact, payload);
    }

    const adapter = this.adapters[contact.preferredMethod];
    if (!adapter) {
      return {
        contactId: contact.id,
        contactName: contact.name,
        channel: contact.preferredMethod,
        provider: 'unknown',
        status: 'FAILED',
        providerMessageId: null,
        errorMessage: `Unsupported channel: ${contact.preferredMethod}`,
        attemptedAt: new Date().toISOString(),
      };
    }

    return adapter.send(contact, payload);
  }

  async dispatchBatch(
    contacts: NotificationContact[],
    payload: NotificationPayload
  ): Promise<NotificationDeliveryResult[]> {
    return Promise.all(contacts.map((contact) => this.dispatchToContact(contact, payload)));
  }
}

export const notificationService = new NotificationService();
