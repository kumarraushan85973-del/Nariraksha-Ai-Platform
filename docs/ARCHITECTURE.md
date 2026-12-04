# NariRaksha AI — System Architecture

## 1. High-Level Flow

1. **Browser Audio & Speech Pipeline (`frontend/src/services/audioEngine.ts`)**:
   - Requests explicit `navigator.mediaDevices.getUserMedia({ audio: true })` permission.
   - Processes audio locally via `AudioContext` + `AnalyserNode` to extract acoustic DSP telemetry (`rmsEnergy`, `peakAmplitude`, `zeroCrossingRate`, `spectralCentroidHz`, `highFreqRatio`, `crestFactor`, `onsetSpikeScore`).
   - Optionally runs `SpeechRecognition` (`en-IN` / `hi-IN`) for bilingual speech transcripts.
   - Raw audio is **not** uploaded to cloud services unless `consentCloudAudio` is explicitly enabled by the user.

2. **Pluggable AI Orchestrator (`backend/src/services/ai/aiOrchestrator.ts`)**:
   - Always computes a fast, offline local baseline using `detectEmergencyKeywords()` and `classifyAcousticDistress()`.
   - Routes to the user's configured adapter (`local_fallback`, `gemini`, `openai`, `custom_http`).
   - Handles missing credentials (`not_configured`), HTTP `429` rate limits, timeouts (`AbortController`), and network errors by falling back cleanly to `LocalFallbackAdapter` and reporting `fallbackUsed: true`.

3. **Emergency Countdown & Notification Orchestration (`backend/src/services/emergencyService.ts`)**:
   - Creates a `pending_countdown` alert and emits `emergency:detected` over Socket.IO.
   - Frontend opens a configurable countdown modal (default `10s`) allowing instant **Cancel False Alarm** (`POST /api/emergency/cancel`).
   - On confirmation (`POST /api/emergency/confirm`), fetches latest GPS coordinates, builds a Google Maps link, and dispatches through `notificationService`.
   - In `testMode`, routes exclusively through `sandboxAdapter` (`SANDBOX_SIMULATED`). Live providers (`Twilio`, `Resend`, `WhatsApp Cloud`, `Webhook`) record `DELIVERED` only when the remote API confirms receipt with a message ID.

4. **Database Dual-Adapter (`backend/src/db/`)**:
   - Identical relational schema in `migrations/postgres/001_init.sql` and `migrations/sqlite/001_init.sql`.
   - Configured via `DB_CLIENT=postgres` + `DATABASE_URL` or `DB_CLIENT=sqlite` + `SQLITE_PATH`.
