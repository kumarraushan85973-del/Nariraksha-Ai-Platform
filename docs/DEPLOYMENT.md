# NariRaksha AI — Deployment Guide

## 1. Environment Preparation
1. Set `NODE_ENV=production`.
2. Generate a strong random `JWT_SECRET` (at least 32 characters).
3. Configure `FRONTEND_ORIGIN` to match your HTTPS frontend domain (required for browser `getUserMedia` and `navigator.geolocation` in production).
4. Provision PostgreSQL and set:
   ```env
   DB_CLIENT=postgres
   DATABASE_URL=postgresql://user:password@db-host:5432/nariraksha
   ```
5. Run database migrations:
   ```bash
   npm --prefix backend run migrate
   ```

## 2. Enabling Live Cloud Providers (Optional)
- **Google Gemini**: Set `GEMINI_API_KEY` and `ACTIVE_AI_PROVIDER=gemini`.
- **OpenAI**: Set `OPENAI_API_KEY` and `ACTIVE_AI_PROVIDER=openai`.
- **Twilio SMS**: Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`.
- **Resend Email**: Set `RESEND_API_KEY`, `EMAIL_FROM`.
- **WhatsApp Business Cloud API**: Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`.
- Set `PROTOTYPE_TEST_MODE=false` only after verifying test contacts and provider credentials.

## 3. Build & Start Production Services
```bash
npm run install:all
npm run build
npm --prefix backend start
```
Serve `frontend/dist` behind Nginx, Caddy, Vercel, or Netlify, proxying `/api` and `/socket.io` (with WebSocket upgrade headers) to the Node.js backend on port `5000`.
