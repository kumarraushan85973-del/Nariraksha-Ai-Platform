# NariRaksha AI — Intelligent Women Safety & Emergency Response Software

**NariRaksha AI** is a standalone, full-stack, privacy-first safety platform that combines on-device acoustic distress classification, bilingual (English & Hindi) emergency keyword recognition, pluggable AI provider adapters, real-time Socket.IO monitoring, browser GPS location tracking, and a 10-second false-alarm cancellation workflow.

> **Important Safety Notice:** AI predictions are probabilistic and assist personal safety workflows; they are never a guaranteed emergency diagnosis. In Prototype Test Mode (`PROTOTYPE_TEST_MODE=true`), real emergency services and paid external SMS/call gateways are never contacted.

---

## Core Features

1. **Main Safety Dashboard**: Dark & Light responsive UI displaying system status, voice monitoring & mic permission state, AI detection engine status, current location, trusted contacts, recent alerts, API adapter health, and an Emergency Test Button.
2. **Real-Time Voice & Distress Detection**:
   - **On-device Web Audio DSP**: Extracts RMS energy, peak amplitude, zero-crossing rate, spectral centroid, 1–4 kHz high-frequency ratio, crest factor, and onset spikes across short segments.
   - **Bilingual Keyword Detection (English + Hindi/Hinglish)**: Detects `"help"`, `"save me"`, `"bachao"`, `"madad karo"`, `"बचाओ"`, `"मदद करो"`, `"emergency"`, plus user-configurable custom phrases—with ordinary-conversation suppression to prevent false alarms.
   - **Distress Sound Classification**: Classifies `scream`, `shouting`, `panic_vocal`, `speech_normal`, and `ambient_noise` independently of speech recognition.
3. **Pluggable AI & Notification Adapters**:
   - **AI Adapters**: `LocalFallbackAdapter` (offline-ready), `GeminiAdapter` (Google Gemini), `OpenAiAdapter` (GPT + Whisper), and `CustomHttpAiAdapter`.
   - **Notification Adapters**: `TwilioSmsAdapter`, `ResendEmailAdapter`, `WhatsAppCloudAdapter`, `WebhookNotificationAdapter`, and `SandboxSimulator`. Never claims `DELIVERED` unless a live provider confirms delivery.
4. **Emergency Workflow & Countdown**:
   - Records detection event -> starts configurable 10-second cancellation countdown -> allows instant false-alarm cancellation -> captures latest GPS coordinates + Google Maps link -> dispatches via active adapters -> records delivery receipts.
5. **Interactive Testing & Swagger/OpenAPI Docs**:
   - Built-in 8-step **Testing & Diagnostics** tab plus Presentation Sound Simulator.
   - Interactive OpenAPI 3.0 documentation at `/api/docs`.

---

## Project Structure

```text
nariraksha-ai-platform/
├── .env.example
├── package.json
├── docs/
│   ├── ARCHITECTURE.md
│   └── DEPLOYMENT.md
├── backend/
│   ├── migrations/
│   │   ├── postgres/001_init.sql
│   │   └── sqlite/001_init.sql
│   └── src/
│       ├── config/          # Env & structured logger
│       ├── db/              # PostgreSQL & SQLite adapters, migrations, demo seed
│       ├── middleware/      # JWT auth, Zod validation, rate limiting, error handler
│       ├── routes/          # REST API endpoints
│       ├── services/
│       │   ├── ai/          # Keyword detector, acoustic classifier & provider adapters
│       │   ├── notifications/ # SMS, Email, WhatsApp, Webhook & Sandbox adapters
│       │   ├── emergencyService.ts
│       │   ├── socketService.ts
│       │   └── openapi.ts
│       └── __tests__/       # Automated API & AI pipeline integration tests
└── frontend/
    └── src/
        ├── components/      # Layout, AuthScreen, EmergencyCountdownModal, LocationMap
        ├── context/         # AuthContext, ThemeContext
        ├── pages/           # Dashboard, VoiceMonitor, Contacts, Location, Analytics, Integrations, TestingSuite
        └── services/        # REST client, Socket.IO client, Web Audio DSP engine, Geolocation
```

---

## Quick Start (Local Installation)

### 1. Prerequisites
- **Node.js 22+** (tested on Node v26.13.1) and **npm 10+**
- Optional: PostgreSQL 15+ (if omitted, NariRaksha AI runs in zero-config **SQLite** mode automatically via Node's native `node:sqlite`)

### 2. Install Dependencies
```bash
cd nariraksha-ai-platform
npm run install:all
```

### 3. Configure Environment Variables
```bash
cp .env.example backend/.env
```
Review `backend/.env`. By default:
- `DB_CLIENT=sqlite` (zero-config local DB in `backend/data/nariraksha.db`)
- `PROTOTYPE_TEST_MODE=true` (safe sandbox mode)
- `ACTIVE_AI_PROVIDER=local_fallback` (no cloud key required)

### 4. Start Backend & Frontend
Open two terminals (or run via root scripts):

**Terminal 1 — Backend (http://localhost:5000):**
```bash
npm --prefix backend run dev
```

**Terminal 2 — Frontend (http://localhost:5173):**
```bash
npm --prefix frontend run dev
```

Open `http://localhost:5173` in Chrome/Edge.

### 5. Presentation Demo Mode
Click **"Launch Presentation Demo Mode"** on the login screen (or sign in with `demo@nariraksha.ai` / `DemoSafe@2026`). This loads pre-seeded test contacts, sample detection analytics, and a fallback Delhi demo location.

---

## Testing Instructions

### Automated Backend Integration Tests
Runs 10 end-to-end tests covering auth, voice keyword detection (EN + HI), scream acoustic classification, benign speech suppression, false-alarm cancellation, sandbox dispatch, location links, contacts test-guardrails, and AI fallback:
```bash
npm --prefix backend test
```

### Production Build Check
```bash
npm --prefix backend run build
npm --prefix frontend run build
```

### Interactive UI Diagnostics
1. Open the **Testing & Diagnostics** tab in the web app and click **Run Complete Test Workflow**.
2. Open **Real-Time Voice AI** to test live microphone capture or the **Presentation Sound Simulator**.
3. Open `http://localhost:5000/api/docs` for Swagger/OpenAPI interactive testing.
