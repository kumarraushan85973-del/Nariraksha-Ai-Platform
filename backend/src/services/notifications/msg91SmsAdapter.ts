import {
  getGlobalSmsHealth,
  isMsg91Configured,
  isTwilioConfigured,
  isVonageConfigured,
  sendGlobalSms,
} from '../smsService';
import type {
  NotificationAdapter,
  NotificationContact,
  NotificationDeliveryResult,
  NotificationPayload,
  NotificationProviderHealth,
} from './types';

export class Msg91SmsAdapter implements NotificationAdapter {
  public readonly channel = 'sms' as const;
  public readonly providerName = 'global_sms';

  isConfigured(): boolean {
    return isTwilioConfigured() || isMsg91Configured('SOS') || isVonageConfigured();
  }

  getHealth(): NotificationProviderHealth {
    return getGlobalSmsHealth();
  }

  async send(contact: NotificationContact, payload: NotificationPayload): Promise<NotificationDeliveryResult> {
    const attemptedAt = new Date().toISOString();
    const locationText =
      payload.mapsUrl ||
      (payload.latitude !== null && payload.longitude !== null
        ? `https://www.google.com/maps?q=${payload.latitude},${payload.longitude}`
        : 'Location unavailable');

    const [result] = await sendGlobalSms({
      recipients: [{ phone: contact.phone, name: contact.name }],
      payload: {
        messageType: payload.isTestNotification ? 'SAFE_CHECKIN' : 'SOS',
        userName: payload.userName,
        location: locationText,
        timestamp: payload.triggeredAt,
      },
      testMode: payload.testMode,
    });

    if (!result) {
      return {
        contactId: contact.id,
        contactName: contact.name,
        channel: this.channel,
        provider: this.providerName,
        status: 'FAILED',
        providerMessageId: null,
        errorMessage: 'No dispatch result returned from Global SMS service.',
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
