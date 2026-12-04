import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../config/logger';
import {
  buildEmergencyMessage,
  type NotificationContact,
  type NotificationDeliveryResult,
  type NotificationPayload,
} from './types';

export function simulateSandboxDelivery(
  contact: NotificationContact,
  payload: NotificationPayload
): NotificationDeliveryResult {
  const simulatedId = `sandbox-${contact.preferredMethod}-${uuidv4().slice(0, 8)}`;
  const preview = buildEmergencyMessage(contact, payload);
  logger.info('notification.sandbox', `Simulated ${contact.preferredMethod} alert to test/sandbox mode`, {
    alertId: payload.alertId,
    contactName: contact.name,
    simulatedId,
    preview,
  });

  return {
    contactId: contact.id,
    contactName: contact.name,
    channel: contact.preferredMethod,
    provider: 'sandbox_simulator',
    status: 'SANDBOX_SIMULATED',
    providerMessageId: simulatedId,
    errorMessage: null,
    attemptedAt: new Date().toISOString(),
  };
}
