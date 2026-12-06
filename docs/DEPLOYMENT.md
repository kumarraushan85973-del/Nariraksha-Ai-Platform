# NariRaksha AI — Deployment, Database Migration & Backup Guide

## 1. Environment Preparation (Render Free + External PostgreSQL)
Render Free web services use an **ephemeral container filesystem**, and Render Free PostgreSQL instances expire after 30 days. For persistent production storage without data loss:

1. Provision an external managed PostgreSQL database (recommended: **Neon** Serverless Postgres or **Supabase** Postgres):
   - **Neon Free Tier Limitations:** 0.5 GB storage per project, 100 compute-hours/month, auto-suspends after 5 minutes of inactivity (brief cold-start wakeup), and point-in-time restore history is limited to a short window (6–24 hours on Free). Schedule periodic `pg_dump` exports for long-term backups.
   - **Supabase Free Tier Limitations:** 500 MB database storage, pauses after 7 days of inactivity, and **no automated daily backups** on the Free plan. Schedule periodic `pg_dump` exports.
2. In Render Dashboard -> **Environment**:
   - `NODE_ENV=production`
   - `SERVE_FRONTEND=true`
   - `DB_CLIENT=postgres`
   - `DATABASE_URL=postgresql://<user>:<password>@<host>/<db>?sslmode=require`
   - `DATABASE_SSL=auto`
   - `JWT_SECRET=<random-32+-char-secret>`
   - `FRONTEND_ORIGIN=https://<your-app>.onrender.com`
   - `PUBLIC_BASE_URL=https://<your-app>.onrender.com`
   - `PROTOTYPE_TEST_MODE=false` (set `true` only for dry-run sandbox testing)

## 2. Backup & SQLite-to-PostgreSQL Migration
Never reset or delete an existing SQLite database before backing up and verifying row counts.

1. **Create & verify a read-only SQLite backup + JSON export:**
   ```bash
   npm --prefix backend run db:backup
   ```
   Outputs a verified `VACUUM INTO` snapshot (`nariraksha-backup.db`), JSON export (`nariraksha-export.json`), and SHA-256 `manifest.json` under `backend/backups/`.

2. **Migrate SQLite data safely into PostgreSQL:**
   ```bash
   DATABASE_URL="postgresql://..." npm --prefix backend run db:migrate-to-postgres
   ```
   This script automatically creates and verifies a backup first, runs `backend/migrations/postgres/001..006`, inserts rows in strict parent-before-child order inside a single transaction (`ON CONFLICT DO NOTHING`), and verifies post-migration row counts.

3. **Run schema migrations standalone (PostgreSQL or SQLite):**
   ```bash
   npm --prefix backend run migrate
   ```

## 3. Enabling Live Notification & AI Providers (Optional)
- **Resend Email**: Set `RESEND_API_KEY`, `EMAIL_FROM`.
- **Google Gemini / OpenAI**: Set `GEMINI_API_KEY` or `OPENAI_API_KEY` and `ACTIVE_AI_PROVIDER`.
- **Twilio / MSG91 SMS**: Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` or `MSG91_*`.
- **WhatsApp Business Cloud API**: Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`.

## 4. Build & Start Production Services
```bash
npm run install:all
npm run build
npm --prefix backend start
```
`npm --prefix backend start` executes pending migrations atomically, ensures the baseline demo seed exists without overwriting existing records, and serves the API + built React frontend (`frontend/dist`) when `SERVE_FRONTEND=true`.
