import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import type { AuthenticatedRequest } from '../middleware/auth';
import type {
  MessageLifecycleStatus,
  MessagingChannel,
  MessagingMessageType,
} from '../models/Message';
import {
  activateSosMessaging,
  type DirectRecipientInput,
  getMessageHistory,
  getMessageStatus,
  getMessagingPreview,
  getProviderHealthSummary,
  handleSmsStatusWebhookPayload,
  handleWhatsAppWebhookPayload,
  sendDirectBoth,
  sendDirectSms,
  sendDirectWhatsApp,
} from '../services/messagingService';
import { verifyTwilioSignature } from '../services/smsService';
import { verifyMetaWebhookSignature } from '../services/whatsappService';
import { parseBoundedLimit, timingSafeEqualStrings } from '../utils/security';

const MESSAGE_TYPES = ['SOS', 'EMERGENCY_ALERT', 'LIVE_LOCATION', 'SAFE_CHECKIN', 'CUSTOM'] as const;

const recipientObjectSchema = z.object({
  phone: z.string().trim().min(5).max(28),
  countryCode: z.string().trim().length(2).optional(),
  name: z.string().trim().max(80).nullable().optional(),
  consentConfirmed: z.boolean().optional(),
});

export const directMessagingSchema = z
  .object({
    phone: z.string().trim().min(5).max(28).optional(),
    countryCode: z.string().trim().length(2).optional(),
    phones: z.array(z.string().trim().min(5).max(28)).max(20).optional(),
    recipients: z.array(recipientObjectSchema).max(20).optional(),
    channels: z.array(z.enum(['sms', 'whatsapp'])).min(1).max(2).optional(),
    messageType: z.enum(MESSAGE_TYPES).default('SOS'),
    message: z.string().trim().min(1).max(640).optional(),
    customMessage: z.string().trim().min(1).max(640).optional(),
    templateId: z.string().trim().max(80).optional(),
    templateName: z.string().trim().max(80).optional(),
    parameters: z.record(z.string(), z.string().max(240)).optional(),
    userName: z.string().trim().min(1).max(60).optional(),
    location: z.string().trim().max(240).optional(),
    consentConfirmed: z.boolean().optional(),
    within24hSessionWindow: z.boolean().optional(),
    preferredSmsProvider: z.enum(['auto', 'twilio', 'msg91', 'vonage']).optional(),
    testMode: z.boolean().optional(),
    alertId: z.string().trim().max(80).optional(),
    allowDuplicate: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    const hasRecipients =
      Boolean(data.phone) ||
      Boolean(data.phones && data.phones.length > 0) ||
      Boolean(data.recipients && data.recipients.length > 0);
    if (!hasRecipients) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phone'],
        message: 'Provide at least one recipient using "phone", "phones", or "recipients".',
      });
    }
  });

export const bulkMessagingSchema = z.object({
  recipients: z.array(recipientObjectSchema).min(1).max(25),
  channels: z.array(z.enum(['sms', 'whatsapp'])).min(1).max(2).default(['sms']),
  messageType: z.enum(MESSAGE_TYPES).default('SOS'),
  message: z.string().trim().min(1).max(640).optional(),
  templateId: z.string().trim().max(80).optional(),
  templateName: z.string().trim().max(80).optional(),
  parameters: z.record(z.string(), z.string().max(240)).optional(),
  userName: z.string().trim().min(1).max(60).optional(),
  location: z.string().trim().max(240).optional(),
  consentConfirmed: z.boolean(),
  preferredSmsProvider: z.enum(['auto', 'twilio', 'msg91', 'vonage']).optional(),
  testMode: z.boolean().optional(),
});

export const previewMessagingSchema = z.object({
  messageType: z.enum(MESSAGE_TYPES).default('SOS'),
  userName: z.string().trim().max(60).optional(),
  location: z.string().trim().max(240).optional(),
  message: z.string().trim().max(640).optional(),
  templateName: z.string().trim().max(80).optional(),
  parameters: z.record(z.string(), z.string().max(240)).optional(),
});

export const sosActivateSchema = z.object({
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  locationLabel: z.string().trim().max(180).nullable().optional(),
  contactIds: z.array(z.string().min(1)).max(50).optional(),
  additionalRecipients: z
    .array(
      z.object({
        phone: z.string().trim().min(5).max(28),
        countryCode: z.string().trim().length(2).optional(),
        name: z.string().trim().max(80).nullable().optional(),
        channels: z.array(z.enum(['sms', 'whatsapp'])).min(1).max(2).optional(),
        consentConfirmed: z.boolean(),
      })
    )
    .max(10)
    .optional(),
  messageType: z.enum(MESSAGE_TYPES).default('SOS'),
  testMode: z.boolean().optional(),
  force: z.boolean().optional(),
});

function collectRecipients(body: z.infer<typeof directMessagingSchema>): DirectRecipientInput[] {
  const list: DirectRecipientInput[] = [];
  if (body.phone) {
    list.push({
      phone: body.phone,
      countryCode: body.countryCode,
      consentConfirmed: body.consentConfirmed,
    });
  }
  if (body.phones) {
    for (const p of body.phones) {
      list.push({
        phone: p,
        countryCode: body.countryCode,
        consentConfirmed: body.consentConfirmed,
      });
    }
  }
  if (body.recipients) {
    for (const r of body.recipients) {
      list.push({
        phone: r.phone,
        countryCode: r.countryCode ?? body.countryCode,
        name: r.name ?? null,
        consentConfirmed: r.consentConfirmed ?? body.consentConfirmed,
      });
    }
  }
  return list;
}

function resolveHttpStatusFromResults(messages: Array<{ status: MessageLifecycleStatus }>): number {
  if (messages.length === 0) return 400;
  const anyPositive = messages.some(
    (m) =>
      m.status === 'QUEUED' ||
      m.status === 'ACCEPTED' ||
      m.status === 'SENT' ||
      m.status === 'DELIVERED' ||
      m.status === 'READ' ||
      m.status === 'SANDBOX_SIMULATED'
  );
  return anyPositive ? 200 : 502;
}

export const messagingController = {
  async sendSms(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const body = req.body as z.infer<typeof directMessagingSchema>;
      if (body.consentConfirmed === false) {
        res.status(400).json({
          error: 'Recipient authorization/consent is required before sending emergency SMS.',
          code: 'CONSENT_REQUIRED',
        });
        return;
      }

      const customMsg = body.customMessage || body.message;
      const recipients = collectRecipients(body);
      const idempotencyHeader = req.headers['x-idempotency-key'];
      const result = await sendDirectSms({
        userId: req.user!.userId,
        userName: body.userName || body.parameters?.name || req.user!.name,
        recipients,
        messageType: body.messageType,
        customMessage: customMsg,
        templateId: body.templateId,
        parameters: body.parameters,
        location: body.location || body.parameters?.location,
        consentConfirmed: body.consentConfirmed ?? true,
        preferredSmsProvider: body.preferredSmsProvider,
        testMode: body.testMode,
        alertId: body.alertId,
        idempotencyKey: typeof idempotencyHeader === 'string' ? idempotencyHeader : undefined,
        allowDuplicate: body.allowDuplicate,
      });

      const allClientRejected = result.messages.every(
        (m) =>
          m.providerStatusRaw === 'invalid_phone_number' ||
          m.providerStatusRaw === 'dlt_template_required' ||
          m.providerStatusRaw === 'unsupported_destination'
      );
      const status = allClientRejected ? 400 : resolveHttpStatusFromResults(result.messages);
      res.status(status).json(result);
    } catch (err) {
      next(err);
    }
  },

  async sendWhatsApp(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const body = req.body as z.infer<typeof directMessagingSchema>;
      if (body.consentConfirmed === false) {
        res.status(400).json({
          error: 'Recipient opt-in consent is required for WhatsApp Cloud API messaging.',
          code: 'CONSENT_REQUIRED',
        });
        return;
      }

      const customMsg = body.customMessage || body.message;
      if (customMsg && !body.within24hSessionWindow && !body.templateName) {
        res.status(400).json({
          error:
            'Meta WhatsApp Cloud API requires an approved template outside an active 24h customer-care session window.',
          code: 'WHATSAPP_TEMPLATE_REQUIRED',
        });
        return;
      }

      const recipients = collectRecipients(body);
      const idempotencyHeader = req.headers['x-idempotency-key'];
      const result = await sendDirectWhatsApp({
        userId: req.user!.userId,
        userName: body.userName || body.parameters?.name || req.user!.name,
        recipients,
        messageType: body.messageType,
        customMessage: customMsg,
        templateName: body.templateName,
        parameters: body.parameters,
        location: body.location || body.parameters?.location,
        consentConfirmed: body.consentConfirmed,
        within24hSessionWindow: body.within24hSessionWindow,
        testMode: body.testMode,
        alertId: body.alertId,
        idempotencyKey: typeof idempotencyHeader === 'string' ? idempotencyHeader : undefined,
        allowDuplicate: body.allowDuplicate,
      });

      const allClientBlocked = result.messages.every(
        (m) =>
          m.providerStatusRaw === 'consent_required' ||
          m.providerStatusRaw === 'invalid_phone_number'
      );
      const status = allClientBlocked ? 400 : resolveHttpStatusFromResults(result.messages);
      res.status(status).json(result);
    } catch (err) {
      next(err);
    }
  },

  async sendBoth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const body = req.body as z.infer<typeof directMessagingSchema>;
      if (body.consentConfirmed === false) {
        res.status(400).json({
          error: 'Recipient authorization/consent is required before dispatching alerts.',
          code: 'CONSENT_REQUIRED',
        });
        return;
      }

      const customMsg = body.customMessage || body.message;
      const recipients = collectRecipients(body);
      const idempotencyHeader = req.headers['x-idempotency-key'];
      const result = await sendDirectBoth({
        userId: req.user!.userId,
        userName: body.userName || body.parameters?.name || req.user!.name,
        recipients,
        channels: body.channels,
        messageType: body.messageType,
        customMessage: customMsg,
        templateId: body.templateId,
        templateName: body.templateName,
        parameters: body.parameters,
        location: body.location || body.parameters?.location,
        consentConfirmed: body.consentConfirmed,
        within24hSessionWindow: body.within24hSessionWindow,
        preferredSmsProvider: body.preferredSmsProvider,
        testMode: body.testMode,
        alertId: body.alertId,
        idempotencyKey: typeof idempotencyHeader === 'string' ? idempotencyHeader : undefined,
        allowDuplicate: body.allowDuplicate,
      });

      const allClientBlocked = result.messages.every(
        (m) =>
          m.providerStatusRaw === 'consent_required' ||
          m.providerStatusRaw === 'invalid_phone_number'
      );
      const status = allClientBlocked ? 400 : resolveHttpStatusFromResults(result.messages);
      res.status(status).json(result);
    } catch (err) {
      next(err);
    }
  },

  async sendBulk(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const body = req.body as z.infer<typeof bulkMessagingSchema>;
      if (!body.consentConfirmed) {
        res.status(400).json({
          error:
            'Unauthorized bulk messaging is blocked. Explicit opt-in consentConfirmed=true is required.',
          code: 'BULK_CONSENT_REQUIRED',
        });
        return;
      }

      const result = await sendDirectBoth({
        userId: req.user!.userId,
        userName: body.userName || body.parameters?.name || req.user!.name,
        recipients: body.recipients.map((r) => ({
          phone: r.phone,
          countryCode: r.countryCode,
          name: r.name ?? null,
          consentConfirmed: r.consentConfirmed ?? body.consentConfirmed,
        })),
        channels: body.channels,
        messageType: body.messageType,
        customMessage: body.message,
        templateId: body.templateId,
        templateName: body.templateName,
        parameters: body.parameters,
        location: body.location || body.parameters?.location,
        consentConfirmed: body.consentConfirmed,
        preferredSmsProvider: body.preferredSmsProvider,
        testMode: body.testMode,
      });

      const status = resolveHttpStatusFromResults(result.messages);
      res.status(status).json(result);
    } catch (err) {
      next(err);
    }
  },

  async activateSos(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const body = req.body as z.infer<typeof sosActivateSchema>;

      if (body.additionalRecipients?.some((r) => !r.consentConfirmed)) {
        res.status(400).json({
          error: 'All manually added SOS recipients must have authorization/consent confirmed.',
          code: 'CONSENT_REQUIRED',
        });
        return;
      }

      const result = await activateSosMessaging({
        userId: req.user!.userId,
        userName: req.user!.name,
        latitude: body.latitude,
        longitude: body.longitude,
        locationLabel: body.locationLabel,
        contactIds: body.contactIds,
        additionalRecipients: body.additionalRecipients,
        messageType: body.messageType,
        testMode: body.testMode,
        force: body.force,
      });

      if ('error' in result) {
        const httpStatus = result.error === 'DUPLICATE_SOS_PREVENTED' ? 409 : 400;
        res.status(httpStatus).json({
          error: result.message,
          code: result.error,
          existingAlertId: 'existingAlertId' in result ? result.existingAlertId : undefined,
        });
        return;
      }

      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },

  async getStatus(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const result = await getMessageStatus(req.user!.userId, String(req.params.messageId));
      if (!result) {
        res.status(404).json({ error: 'Message record not found', code: 'MESSAGE_NOT_FOUND' });
        return;
      }
      res.json(result);
    } catch (err) {
      next(err);
    }
  },

  async getHistory(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const channel =
        req.query.channel === 'sms' || req.query.channel === 'whatsapp'
          ? (req.query.channel as MessagingChannel)
          : undefined;
      const status =
        typeof req.query.status === 'string' && req.query.status !== 'all'
          ? (req.query.status as MessageLifecycleStatus)
          : undefined;
      const messageType =
        typeof req.query.messageType === 'string' && req.query.messageType !== 'all'
          ? (req.query.messageType as MessagingMessageType)
          : undefined;
      const countryCode =
        typeof req.query.countryCode === 'string' && req.query.countryCode !== 'all'
          ? req.query.countryCode
          : undefined;
      const alertId = typeof req.query.alertId === 'string' ? req.query.alertId : undefined;
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const limit = req.query.limit ? parseBoundedLimit(req.query.limit, 50, 200) : undefined;

      const history = await getMessageHistory(req.user!.userId, {
        channel,
        status,
        messageType,
        countryCode,
        alertId,
        q,
        limit,
      });
      res.json(history);
    } catch (err) {
      next(err);
    }
  },

  async preview(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const body = req.body as z.infer<typeof previewMessagingSchema>;
      const preview = getMessagingPreview({
        messageType: body.messageType,
        userName: body.userName || body.parameters?.name || req.user!.name,
        location: body.location || body.parameters?.location || 'Current GPS Location',
        customMessage: body.message,
        templateName: body.templateName,
        parameters: body.parameters,
      });
      res.json({ preview, providers: getProviderHealthSummary() });
    } catch (err) {
      next(err);
    }
  },

  async health(_req: AuthenticatedRequest, res: Response) {
    res.json({ providers: getProviderHealthSummary() });
  },

  verifyWhatsAppWebhook(req: Request, res: Response) {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (
      mode === 'subscribe' &&
      env.whatsappWebhookVerifyToken &&
      typeof token === 'string' &&
      timingSafeEqualStrings(token, env.whatsappWebhookVerifyToken) &&
      typeof challenge === 'string'
    ) {
      res.status(200).send(challenge);
      return;
    }

    res.status(403).json({ error: 'Webhook verification failed', code: 'WEBHOOK_VERIFY_FAILED' });
  },

  async receiveWhatsAppWebhook(req: Request, res: Response, next: NextFunction) {
    try {
      const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
      const signature = req.headers['x-hub-signature-256'] as string | undefined;

      if (!verifyMetaWebhookSignature(rawBody, signature)) {
        logger.warn('whatsapp.webhook', 'Rejected Meta webhook with invalid signature');
        res.status(401).json({ error: 'Invalid webhook signature', code: 'INVALID_WEBHOOK_SIGNATURE' });
        return;
      }

      const outcome = await handleWhatsAppWebhookPayload((req.body || {}) as Record<string, unknown>);
      res.status(200).json({ received: true, ...outcome });
    } catch (err) {
      next(err);
    }
  },

  async receiveSmsStatusWebhook(req: Request, res: Response, next: NextFunction) {
    try {
      const twilioSig = req.headers['x-twilio-signature'] as string | undefined;
      if (twilioSig && env.twilioAuthToken) {
        const protoHeader = Array.isArray(req.headers['x-forwarded-proto'])
          ? req.headers['x-forwarded-proto'][0]
          : req.headers['x-forwarded-proto'];
        const proto = (protoHeader || req.protocol).split(',')[0].trim();
        const host = req.get('host');
        const fullUrl =
          env.twilioStatusCallbackUrl ||
          (env.publicBaseUrl ? `${env.publicBaseUrl.replace(/\/$/, '')}${req.originalUrl}` : `${proto}://${host}${req.originalUrl}`);
        const params = Object.fromEntries(
          Object.entries((req.body || {}) as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])
        );
        if (!verifyTwilioSignature(fullUrl, params, twilioSig)) {
          res.status(401).json({ error: 'Invalid Twilio webhook signature', code: 'INVALID_WEBHOOK_SIGNATURE' });
          return;
        }
      } else {
        const expectedSecret = env.smsWebhookSecret || env.msg91WebhookSecret;
        if (expectedSecret) {
          const provided =
            (req.headers['x-sms-webhook-secret'] as string | undefined) ||
            (req.headers['x-msg91-secret'] as string | undefined) ||
            (typeof req.query.secret === 'string' ? req.query.secret : undefined);
          if (!provided || !timingSafeEqualStrings(provided, expectedSecret)) {
            res.status(401).json({ error: 'Invalid SMS webhook secret', code: 'INVALID_WEBHOOK_SECRET' });
            return;
          }
        } else if (env.nodeEnv === 'production') {
          res.status(401).json({
            error: 'SMS webhook authentication must be configured in production',
            code: 'WEBHOOK_AUTH_REQUIRED',
          });
          return;
        }
      }

      const outcome = await handleSmsStatusWebhookPayload((req.body || {}) as Record<string, unknown>);
      res.status(200).json({ received: true, ...outcome });
    } catch (err) {
      next(err);
    }
  },
};
