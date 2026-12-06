export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'NariRaksha AI — Emergency Safety & Voice Detection API',
    version: '1.0.0',
    description:
      'REST API & Real-time Safety Orchestration for NariRaksha AI. Includes JWT authentication, pluggable AI voice/acoustic distress analysis, emergency countdown & false-alarm cancellation, GPS location tracking, trusted contacts management, and sandboxed notification adapters.',
  },
  servers: [
    { url: 'http://localhost:5000', description: 'Local Development Server' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/api/health': {
      get: {
        summary: 'System & provider health check',
        security: [],
        responses: { '200': { description: 'Backend, DB, AI, and notification health status' } },
      },
    },
    '/api/auth/register': {
      post: {
        summary: 'Register a new user account',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'email', 'password'],
                properties: {
                  name: { type: 'string' },
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string', minLength: 8 },
                },
              },
            },
          },
        },
        responses: { '201': { description: 'Account created with JWT token' } },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Authenticate and receive JWT token',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { '200': { description: 'Authenticated user and JWT token' } },
      },
    },
    '/api/dashboard': {
      get: {
        summary: 'Aggregate dashboard payload (status, contacts, alerts, detections, analytics)',
        responses: { '200': { description: 'Complete dashboard snapshot' } },
      },
    },
    '/api/system/status': {
      get: {
        summary: 'System operational status and active provider configuration',
        responses: { '200': { description: 'System status object' } },
      },
    },
    '/api/settings': {
      get: { summary: 'Get user detection & safety settings', responses: { '200': { description: 'User settings' } } },
      put: { summary: 'Update thresholds, custom keywords, AI provider, consent, and test mode', responses: { '200': { description: 'Updated settings' } } },
    },
    '/api/voice/session/start': {
      post: { summary: 'Start a voice monitoring session', responses: { '201': { description: 'Voice session started' } } },
    },
    '/api/voice/session/stop': {
      post: { summary: 'Stop active voice monitoring session', responses: { '200': { description: 'Voice session stopped' } } },
    },
    '/api/voice/analyze': {
      post: {
        summary: 'Analyze short audio segment acoustic features + transcript via active AI adapter',
        responses: { '200': { description: 'AI detection score, sound category, and optional emergency trigger' } },
      },
    },
    '/api/voice/history': {
      get: { summary: 'Fetch searchable/filterable voice detection history', responses: { '200': { description: 'Detection events list' } } },
    },
    '/api/emergency/detect': {
      post: { summary: 'Trigger an emergency alert and start cancellation countdown', responses: { '201': { description: 'Pending countdown alert created' } } },
    },
    '/api/emergency/confirm': {
      post: { summary: 'Confirm alert after countdown and dispatch notifications via configured adapters', responses: { '200': { description: 'Alert confirmed with delivery receipts' } } },
    },
    '/api/emergency/cancel': {
      post: { summary: 'Cancel an active countdown as a false alarm', responses: { '200': { description: 'Alert cancelled' } } },
    },
    '/api/emergency/history': {
      get: { summary: 'List emergency alert history, delivery records, and recorded evidence', responses: { '200': { description: 'Alerts list' } } },
    },
    '/api/emergency/{alertId}/evidence': {
      post: { summary: 'Upload camera & audio evidence recording linked to an active SOS alert', responses: { '201': { description: 'Evidence saved' } } },
    },
    '/api/emergency/{alertId}/location': {
      post: { summary: 'Stream a live GPS coordinate update for an active SOS alert', responses: { '201': { description: 'Live location ping recorded' } } },
    },
    '/api/emergency/{alertId}/location-trail': {
      get: { summary: 'Fetch the live GPS trail recorded during an SOS alert', responses: { '200': { description: 'Location trail list' } } },
    },
    '/api/emergency/evidence': {
      get: { summary: 'List all recorded SOS video and audio evidence for the authenticated user', responses: { '200': { description: 'Evidence recordings list' } } },
    },
    '/api/emergency/evidence/{evidenceId}': {
      get: { summary: 'Stream or download recorded SOS camera/audio evidence (owner authenticated)', responses: { '200': { description: 'Media stream' } } },
      delete: { summary: 'Delete a recorded SOS camera/audio evidence clip', responses: { '200': { description: 'Deleted confirmation' } } },
    },
    '/api/contacts': {
      get: { summary: 'List trusted contacts', responses: { '200': { description: 'Trusted contacts array' } } },
      post: { summary: 'Create a trusted contact', responses: { '201': { description: 'Created contact' } } },
    },
    '/api/contacts/{id}': {
      put: { summary: 'Update a trusted contact', responses: { '200': { description: 'Updated contact' } } },
      delete: { summary: 'Delete a trusted contact', responses: { '200': { description: 'Deleted confirmation' } } },
    },
    '/api/contacts/{id}/test': {
      post: { summary: 'Send a test notification to an explicitly marked test contact', responses: { '200': { description: 'Delivery receipt' } } },
    },
    '/api/location/update': {
      post: { summary: 'Record browser GPS or manual fallback location', responses: { '201': { description: 'Location saved with Google Maps link' } } },
    },
    '/api/location/latest': {
      get: { summary: 'Retrieve latest recorded location', responses: { '200': { description: 'Latest location object' } } },
    },
    '/api/location/share-live': {
      post: { summary: 'Send live GPS coordinates immediately to selected trusted contacts', responses: { '200': { description: 'Per-recipient delivery receipts' } } },
    },
    '/api/emergency/{alertId}/gps-recipients': {
      put: { summary: 'Update which trusted contacts receive live GPS during an active SOS alert', responses: { '200': { description: 'Updated recipient IDs' } } },
    },
    '/api/sandbox/webhook': {
      post: { summary: 'Built-in HTTP Sandbox Webhook Receiver', security: [], responses: { '201': { description: 'Webhook payload accepted and recorded' } } },
    },
    '/api/sandbox/inbox': {
      get: { summary: 'List received payloads in the Sandbox Webhook Receiver inbox', responses: { '200': { description: 'Received sandbox items' } } },
      delete: { summary: 'Clear the Sandbox Webhook Receiver inbox', responses: { '200': { description: 'Cleared' } } },
    },
    '/api/integrations': {
      get: { summary: 'Get configured AI and notification integration statuses', responses: { '200': { description: 'Integrations status' } } },
    },
    '/api/integrations/test': {
      post: { summary: 'Test an AI or notification adapter connectivity safely', responses: { '200': { description: 'Adapter test result' } } },
    },
    '/api/messaging/send-sms': {
      post: { summary: 'Send direct SMS to one or multiple international numbers via Twilio, MSG91 DLT, or Vonage', responses: { '200': { description: 'Submission receipts (QUEUED/ACCEPTED/SANDBOX_SIMULATED)' } } },
    },
    '/api/messaging/send-whatsapp': {
      post: { summary: 'Send template-compliant WhatsApp message via Meta Cloud API to dynamically entered number(s)', responses: { '200': { description: 'Submission receipts with Meta wamid' } } },
    },
    '/api/messaging/send-both': {
      post: { summary: 'Send SMS and WhatsApp independently and simultaneously to dynamic recipients', responses: { '200': { description: 'Combined channel dispatch results' } } },
    },
    '/api/messaging/send-bulk': {
      post: { summary: 'Authorized multi-recipient batch dispatch requiring explicit opt-in consent', responses: { '200': { description: 'Batch dispatch summary and message IDs' } } },
    },
    '/api/messaging/status/{messageId}': {
      get: { summary: 'Check current delivery lifecycle status and event timeline for a message', responses: { '200': { description: 'Message status record and delivery events' } } },
    },
    '/api/messaging/history': {
      get: { summary: 'Fetch user messaging history with channel, status, country, and search filters', responses: { '200': { description: 'Messaging history list' } } },
    },
    '/api/sos/activate': {
      post: { summary: 'Activate emergency SOS: dispatches SMS and WhatsApp independently to contacts + optional manual recipients using latest GPS', responses: { '201': { description: 'SOS alert and per-recipient delivery receipts' } } },
    },
    '/api/webhooks/sms-status': {
      post: { summary: 'Receive Twilio / MSG91 / Vonage SMS delivery status callbacks', security: [], responses: { '200': { description: 'Delivery status updated' } } },
    },
    '/api/webhooks/whatsapp': {
      get: { summary: 'Meta WhatsApp Cloud API webhook verification challenge', security: [], responses: { '200': { description: 'Echoed hub.challenge' } } },
      post: { summary: 'Receive Meta WhatsApp Cloud API delivery/read/failed webhooks (HMAC-SHA256 verified)', security: [], responses: { '200': { description: 'Webhook processed' } } },
    },
  },
};
