# NariRaksha AI — Global Universal Messaging API & Render Deployment Guide

## 1. Architecture Overview

NariRaksha AI integrates a **Global Universal Direct Messaging API** directly into the existing Node.js + Express + React platform without duplicating authentication, databases, emergency contacts, or SOS workflows:

- **International Phone Validation (`backend/src/utils/phoneUtils.ts`)**: Powered by `libphonenumber-js`, normalizing E.164 numbers across countries (`+91`, `+1`, `+44`, `+971`, `+61`, `+65`, etc.) and enforcing country-specific sender ID and DLT policies.
- **Global SMS Service (`backend/src/services/smsService.ts`)**:
  - **India (`+91`)**: Prioritizes **MSG91 Flow v5** with DLT-approved Sender ID & Template IDs (never allows arbitrary free-text to bypass DLT on MSG91), with optional fallback to Twilio/Vonage.
  - **Global Destinations (`+1`, `+44`, `+971`, `+61`, etc.)**: Routes via **Twilio Global SMS** (with country-compliant `From` / Messaging Service / Alphanumeric Sender ID logic—never sending alphanumeric `From` to US/CA) and optional **Vonage** fallback.
  - **Reliability**: Timeout protection (`SMS_REQUEST_TIMEOUT_MS`), exponential-backoff retries (`SMS_MAX_RETRIES`) on transient 429/5xx/network errors, and honest lifecycle status (`QUEUED` / `ACCEPTED` / `SENT` until webhooks confirm `DELIVERED` / `FAILED`).
- **Meta WhatsApp Cloud API (`backend/src/services/whatsappService.ts`)**:
  - Uses official Meta Graph API `/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages` with approved templates, dynamic recipient numbers, dynamic parameters, recipient opt-in consent checks, and HMAC-SHA256 `X-Hub-Signature-256` webhook verification.
- **Universal Messaging Orchestrator (`backend/src/services/messagingService.ts`)**:
  - Runs SMS and WhatsApp independently (`Promise.allSettled`) so a failure in one provider never blocks the other.
  - Deduplicates rapid duplicate bursts and protects against accidental double-tap SOS activations.
  - Persists every message in `messages` and every status transition in `message_delivery_events` (`backend/src/models/Message.ts`), and pushes live Socket.IO updates (`messaging:batch_created`, `messaging:status_updated`).

---

## 2. API Endpoints Reference

All `/api/messaging/*` and `/api/sos/*` endpoints require `Authorization: Bearer <JWT>`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/messaging/send-sms` | Send SMS to one or multiple dynamic international numbers |
| `POST` | `/api/messaging/send-whatsapp` | Send Meta WhatsApp Cloud template message to consented recipient(s) |
| `POST` | `/api/messaging/send-both` | Send SMS and WhatsApp independently & simultaneously |
| `POST` | `/api/messaging/send-bulk` | Authorized multi-recipient batch dispatch (requires `consentConfirmed: true`, max 25) |
| `POST` | `/api/sos/activate` | Trigger emergency SOS: fetches latest GPS, notifies registered contacts + optional manual recipients |
| `GET` | `/api/messaging/status/:messageId` | Fetch message lifecycle status & delivery timeline (polls provider if pending) |
| `GET` | `/api/messaging/history` | List user's messaging history (`channel`, `status`, `messageType`, `countryCode`, `q`) |
| `POST` | `/api/messaging/preview` | Render SMS & WhatsApp template previews without sending |
| `POST` | `/api/webhooks/sms-status` | Receive Twilio / MSG91 / Vonage SMS delivery callbacks |
| `GET` | `/api/webhooks/whatsapp` | Meta WhatsApp webhook verification (`hub.mode`, `hub.verify_token`, `hub.challenge`) |
| `POST` | `/api/webhooks/whatsapp` | Meta WhatsApp delivery/read/failed status webhook (`X-Hub-Signature-256` verified) |

### Example Requests

**SMS Request:**
```json
{
  "phone": "+919876543210",
  "message": "Emergency! Please help immediately."
}
```

**WhatsApp Request:**
```json
{
  "phone": "+919876543210",
  "templateName": "nariraksha_sos",
  "parameters": {
    "name": "Test User",
    "location": "https://www.google.com/maps?q=28.6315,77.2167"
  },
  "consentConfirmed": true
}
```

**Send Both Request:**
```json
{
  "phone": "+447911123456",
  "channels": ["sms", "whatsapp"],
  "messageType": "SOS",
  "consentConfirmed": true
}
```

**SOS Activate Request:**
```json
{
  "latitude": 28.6315,
  "longitude": 77.2167,
  "locationLabel": "Connaught Place, New Delhi",
  "additionalRecipients": [
    {
      "phone": "+14155552671",
      "name": "Sister (US)",
      "channels": ["sms", "whatsapp"],
      "consentConfirmed": true
    }
  ]
}
```

---

## 3. Provider Setup Guides

### A. Global SMS — Twilio Setup
1. Create a Twilio account and obtain `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`.
2. Buy/verify a `TWILIO_FROM_NUMBER` (e.g., E.164 US/UK/global number) or configure a `TWILIO_MESSAGING_SERVICE_SID`.
3. For US/Canada destinations, register your 10DLC Brand & Campaign or verify a Toll-Free number (alphanumeric sender IDs are automatically blocked for US/CA by NariRaksha AI).
4. Set `TWILIO_STATUS_CALLBACK_URL=https://<your-render-domain>/api/webhooks/sms-status` (or set `PUBLIC_BASE_URL`).

### B. India DLT SMS — MSG91 Setup
1. Register your entity, 6-character `MSG91_SENDER_ID`, and emergency SMS templates on your telecom DLT portal (Jio/Airtel/Vodafone/BSNL).
2. Map the approved templates in MSG91 Flow and copy the `MSG91_TEMPLATE_ID` (and optional per-type `MSG91_SOS_TEMPLATE_ID`, etc.) and `MSG91_AUTH_KEY`.
3. Configure your MSG91 delivery report webhook to `POST https://<your-render-domain>/api/webhooks/sms-status?secret=<MSG91_WEBHOOK_SECRET>`.

### C. Meta WhatsApp Business Cloud API Setup
1. In Meta for Developers, create a Business App and add the **WhatsApp** product.
2. Copy your permanent System User `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, and `WHATSAPP_APP_SECRET` (from App Settings -> Basic).
3. Create and approve a Utility/Emergency template (e.g. `nariraksha_sos_alert`, language `en`) with 3 body variables: `{{1}}` (user name), `{{2}}` (alert type), `{{3}}` (location URL).
4. Configure **Webhooks -> WhatsApp Business Account**:
   - Callback URL: `https://<your-render-domain>/api/webhooks/whatsapp`
   - Verify Token: match `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
   - Subscribe to field: `messages`

---

## 4. GitHub & Render Deployment Steps

1. **Verify `.gitignore`**: Ensure `.env` and `backend/.env` are never committed to GitHub.
2. **Push to GitHub**:
   ```bash
   git add .
   git commit -m "Add Global Universal Direct Messaging API and Render deployment config"
   git push origin main
   ```
3. **Deploy via Render Blueprint (`render.yaml`)**:
   - In Render Dashboard, click **New + -> Blueprint** and connect your GitHub repository.
   - Render provisions the `nariraksha-ai-platform` Web Service and `nariraksha-db` PostgreSQL database automatically.
   - Fill in the `sync: false` environment variables (`FRONTEND_ORIGIN`, `PUBLIC_BASE_URL`, `TWILIO_*`, `MSG91_*`, `WHATSAPP_*`) in Render's Environment tab.
   - Set `PROTOTYPE_TEST_MODE=false` when ready to dispatch live messages.
4. **Verify Health**:
   - Open `https://<your-render-domain>/api/health` to confirm PostgreSQL connectivity and provider readiness.

---

## 5. Testing Instructions

1. **Automated Backend Tests** (uses in-memory SQLite + mocked provider HTTP calls):
   ```bash
   npm test
   ```
2. **TypeScript & Frontend Production Build**:
   ```bash
   npm run build
   ```
3. **Manual Sandbox Testing**:
   - Keep `PROTOTYPE_TEST_MODE=true` (or User Settings -> Prototype Dry-Run Mode checked).
   - Sign in as demo user (`demo@nariraksha.ai` / `DemoSafe@2026`), open **Direct Messaging**, enter any international number (`+91...`, `+1...`, `+44...`), and verify `SANDBOX_SIMULATED` receipts without external charges.
4. **Webhook Signature Verification Test (Local/Staging)**:
   - Call `GET /api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=<token>&hub.challenge=12345` -> returns `12345`.
   - Call `POST /api/webhooks/whatsapp` with valid `X-Hub-Signature-256` -> updates matching message status to `DELIVERED` or `FAILED` in real time.
