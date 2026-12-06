import { CheckCircle2, FlaskConical, Loader2, Play, XCircle } from 'lucide-react';
import React, { useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { clampSosRecordingDuration, formatDurationSeconds } from '../services/evidenceRecorder';
import { getBrowserLocation } from '../services/locationService';

interface TestCaseResult {
  id: string;
  name: string;
  status: 'idle' | 'running' | 'pass' | 'fail' | 'warn';
  detail: string;
}

const INITIAL_TESTS: TestCaseResult[] = [
  { id: 'backend', name: '1. Backend API & Database Health', status: 'idle', detail: 'Pending' },
  { id: 'mic', name: '2. Browser Microphone Access Check', status: 'idle', detail: 'Pending' },
  { id: 'keyword', name: '3. Bilingual Emergency Keyword Recognition (EN + HI)', status: 'idle', detail: 'Pending' },
  { id: 'distress', name: '4. Non-Speech Distress Sound Classification (Scream)', status: 'idle', detail: 'Pending' },
  { id: 'benign', name: '5. Ordinary Conversation False-Positive Suppression', status: 'idle', detail: 'Pending' },
  { id: 'cancel', name: '6. Emergency Detect -> False Alarm Cancellation', status: 'idle', detail: 'Pending' },
  { id: 'location', name: '7. Location Retrieval & Google Maps Link', status: 'idle', detail: 'Pending' },
  { id: 'integrations', name: '8. AI Fallback & Sandbox Notification Dispatch', status: 'idle', detail: 'Pending' },
  { id: 'evidence', name: '9. SOS Video/Audio Recorder & Extended Duration Config', status: 'idle', detail: 'Pending' },
];

export const TestingSuitePage: React.FC<{ onRefreshDashboard: () => Promise<void> }> = ({
  onRefreshDashboard,
}) => {
  const [results, setResults] = useState<TestCaseResult[]>(INITIAL_TESTS);
  const [runningAll, setRunningAll] = useState(false);

  const updateOne = (id: string, patch: Partial<TestCaseResult>) => {
    setResults((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const runFullSuite = async () => {
    setRunningAll(true);
    setResults(INITIAL_TESTS.map((t) => ({ ...t, status: 'running', detail: 'Running...' })));

    // 1. Backend Health
    try {
      const h = await api.getHealth();
      updateOne('backend', {
        status: h.status === 'ok' ? 'pass' : 'fail',
        detail: `Status: ${String(h.status)} | DB client: ${String((h.database as Record<string, unknown>)?.client)}`,
      });
    } catch (err) {
      updateOne('backend', {
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Health check failed',
      });
    }

    // 2. Mic access
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        updateOne('mic', {
          status: 'warn',
          detail: 'navigator.mediaDevices unavailable in this context (use HTTPS/localhost).',
        });
      } else {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        updateOne('mic', {
          status: 'pass',
          detail: 'Microphone permission granted and audio track verified.',
        });
      }
    } catch (err) {
      updateOne('mic', {
        status: 'warn',
        detail: `Mic permission denied or no hardware mic (${err instanceof Error ? err.message : 'blocked'}). Sound Simulator remains available.`,
      });
    }

    // 3. Bilingual Keywords
    try {
      const en = await api.analyzeVoiceSegment({
        transcript: 'Help me! Save me!',
        language: 'bilingual',
        autoTriggerAlert: false,
        acousticFeatures: {
          rmsEnergy: 0.72,
          peakAmplitude: 0.89,
          zeroCrossingRate: 0.22,
          spectralCentroidHz: 1820,
          highFreqRatio: 0.55,
          crestFactor: 3.8,
          onsetSpikeScore: 0.78,
          durationMs: 1200,
        },
      });
      const hi = await api.analyzeVoiceSegment({
        transcript: 'Bachao! Madad karo!',
        language: 'bilingual',
        autoTriggerAlert: false,
        acousticFeatures: {
          rmsEnergy: 0.79,
          peakAmplitude: 0.92,
          zeroCrossingRate: 0.26,
          spectralCentroidHz: 2100,
          highFreqRatio: 0.61,
          crestFactor: 4.1,
          onsetSpikeScore: 0.84,
          durationMs: 1200,
        },
      });
      const passed = Boolean(en.detection.isEmergency && hi.detection.isEmergency);
      updateOne('keyword', {
        status: passed ? 'pass' : 'fail',
        detail: `EN="${en.detection.detectedKeyword}" (${Math.round(en.detection.confidence * 100)}%) | HI="${hi.detection.detectedKeyword}" (${Math.round(hi.detection.confidence * 100)}%)`,
      });
    } catch (err) {
      updateOne('keyword', {
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Keyword test failed',
      });
    }

    // 4. Non-Speech Scream
    try {
      const scream = await api.analyzeVoiceSegment({
        transcript: '',
        language: 'bilingual',
        autoTriggerAlert: false,
        acousticFeatures: {
          rmsEnergy: 0.88,
          peakAmplitude: 0.97,
          zeroCrossingRate: 0.39,
          spectralCentroidHz: 2780,
          highFreqRatio: 0.77,
          crestFactor: 5.3,
          onsetSpikeScore: 0.91,
          durationMs: 1500,
        },
      });
      updateOne('distress', {
        status: scream.detection.soundCategory === 'scream' && scream.detection.isEmergency ? 'pass' : 'fail',
        detail: `Classified as ${scream.detection.soundCategory} (${Math.round(scream.detection.confidence * 100)}% confidence) without speech transcript.`,
      });
    } catch (err) {
      updateOne('distress', {
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Scream test failed',
      });
    }

    // 5. Benign speech suppression
    try {
      const benign = await api.analyzeVoiceSegment({
        transcript: 'Can you help me with my homework slides?',
        language: 'en',
        autoTriggerAlert: false,
        acousticFeatures: {
          rmsEnergy: 0.22,
          peakAmplitude: 0.35,
          zeroCrossingRate: 0.09,
          spectralCentroidHz: 520,
          highFreqRatio: 0.14,
          crestFactor: 1.8,
          onsetSpikeScore: 0.12,
          durationMs: 1500,
        },
      });
      updateOne('benign', {
        status: !benign.detection.isEmergency ? 'pass' : 'fail',
        detail: `Confidence suppressed to ${Math.round(benign.detection.confidence * 100)}% — ${benign.detection.reasoning}`,
      });
    } catch (err) {
      updateOne('benign', {
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Benign filter test failed',
      });
    }

    // 6. False Alarm Cancellation
    try {
      const det = await api.detectEmergency({
        triggerType: 'test_simulation',
        detectedKeyword: 'test_false_alarm',
        soundCategory: 'shouting',
        confidence: 0.85,
      });
      const can = await api.cancelEmergency(det.alert.id, 'Automated self-test cancellation');
      updateOne('cancel', {
        status: can.alert.status === 'cancelled_false_alarm' ? 'pass' : 'fail',
        detail: `Alert ${det.alert.id.slice(0, 8)} created -> cancelled cleanly (${can.alert.status}).`,
      });
    } catch (err) {
      updateOne('cancel', {
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Cancellation workflow failed',
      });
    }

    // 7. Location retrieval
    try {
      try {
        const gps = await getBrowserLocation(3000);
        const saved = await api.updateLocation({
          latitude: gps.latitude,
          longitude: gps.longitude,
          accuracy: gps.accuracy,
          source: 'browser_gps',
        });
        updateOne('location', {
          status: 'pass',
          detail: `Live GPS: ${saved.location.mapsUrl}`,
        });
      } catch {
        const latest = await api.getLatestLocation();
        updateOne('location', {
          status: latest.available ? 'pass' : 'warn',
          detail: latest.location
            ? `GPS blocked/headless; fallback verified: ${latest.location.mapsUrl}`
            : 'GPS blocked and no fallback saved yet.',
        });
      }
    } catch (err) {
      updateOne('location', {
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Location test failed',
      });
    }

    // 8. Integrations & Sandbox Dispatch
    try {
      const aiRes = await api.testIntegration({ type: 'ai', providerId: 'gemini' });
      const smsRes = await api.testIntegration({ type: 'notification', providerId: 'sms' });
      const smsStatus = String((smsRes.delivery as Record<string, unknown>)?.status || 'UNKNOWN');
      const aiUsed = String((aiRes.testAnalysis as Record<string, unknown>)?.providerUsed || 'unknown');
      updateOne('integrations', {
        status: smsStatus === 'SANDBOX_SIMULATED' || smsStatus === 'DELIVERED' ? 'pass' : 'warn',
        detail: `AI test executed via "${aiUsed}" | SMS test status: ${smsStatus}`,
      });
    } catch (err) {
      updateOne('integrations', {
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Integration test failed',
      });
    }

    // 9. SOS Video/Audio Recorder & Extended Duration Config
    try {
      const { settings } = await api.getSettings();
      const maxDuration = clampSosRecordingDuration(settings.sosRecordingDurationSeconds);
      const hasMediaRecorder =
        typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
      updateOne('evidence', {
        status: hasMediaRecorder ? 'pass' : 'warn',
        detail: hasMediaRecorder
          ? `MediaRecorder ready | Configured max SOS recording: ${formatDurationSeconds(maxDuration)} (${maxDuration}s)`
          : `MediaRecorder unavailable in this context; backend max recording configured to ${formatDurationSeconds(maxDuration)} (${maxDuration}s).`,
      });
    } catch (err) {
      updateOne('evidence', {
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Evidence config check failed',
      });
    }

    await onRefreshDashboard();
    setRunningAll(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-extrabold flex items-center gap-2">
            <FlaskConical className="w-6 h-6 text-rose-500" /> End-to-End Testing & Verification Suite
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Verify microphone access, bilingual AI detection, false-alarm cancellation, GPS fallback, and sandbox notification pipelines in one click.
          </p>
        </div>

        <button
          type="button"
          disabled={runningAll}
          onClick={runFullSuite}
          className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm flex items-center gap-2 shadow-lg shadow-rose-600/25 disabled:opacity-60"
        >
          {runningAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {runningAll ? 'Running Diagnostics...' : 'Run Complete Test Workflow'}
        </button>
      </div>

      <div className="space-y-3">
        {results.map((r) => (
          <div
            key={r.id}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              {r.status === 'pass' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-500 mt-0.5 shrink-0" />
              ) : r.status === 'fail' ? (
                <XCircle className="w-5 h-5 text-rose-500 mt-0.5 shrink-0" />
              ) : r.status === 'running' ? (
                <Loader2 className="w-5 h-5 text-sky-500 animate-spin mt-0.5 shrink-0" />
              ) : (
                <FlaskConical className="w-5 h-5 text-slate-400 mt-0.5 shrink-0" />
              )}
              <div>
                <div className="font-bold text-sm">{r.name}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{r.detail}</div>
              </div>
            </div>
            <StatusBadge
              tone={
                r.status === 'pass'
                  ? 'green'
                  : r.status === 'fail'
                  ? 'red'
                  : r.status === 'warn'
                  ? 'amber'
                  : r.status === 'running'
                  ? 'blue'
                  : 'slate'
              }
              label={r.status.toUpperCase()}
            />
          </div>
        ))}
      </div>
    </div>
  );
};
