import { Check, Cpu, ExternalLink, Inbox, KeyRound, Play, Plus, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import {
  clampSosRecordingDuration,
  formatDurationSeconds,
  MAX_SOS_RECORDING_SECONDS,
  MIN_SOS_RECORDING_SECONDS,
} from '../services/evidenceRecorder';
import type {
  AiProviderHealth,
  AiProviderId,
  NotificationProviderHealth,
  SandboxInboxItem,
  UserSettings,
} from '../types';

export const IntegrationsPage: React.FC<{
  settings: UserSettings;
  aiProviders: AiProviderHealth[];
  notificationProviders: NotificationProviderHealth[];
  onRefresh: () => Promise<void>;
}> = ({ settings, aiProviders, notificationProviders, onRefresh }) => {
  const [threshold, setThreshold] = useState(settings.confidenceThreshold);
  const [countdown, setCountdown] = useState(settings.countdownSeconds);
  const [activeProvider, setActiveProvider] = useState<AiProviderId>(settings.activeAiProvider);
  const [language, setLanguage] = useState<'en' | 'hi' | 'bilingual'>(settings.preferredLanguage);
  const [consentCloudAudio, setConsentCloudAudio] = useState(settings.consentCloudAudio);
  const [autoRecordSosEvidence, setAutoRecordSosEvidence] = useState(
    settings.autoRecordSosEvidence ?? true
  );
  const [autoShareLiveLocation, setAutoShareLiveLocation] = useState(
    settings.autoShareLiveLocation ?? true
  );
  const [sosRecordingDurationSeconds, setSosRecordingDurationSeconds] = useState(
    clampSosRecordingDuration(settings.sosRecordingDurationSeconds)
  );
  const [testMode, setTestMode] = useState(settings.testMode);
  const [customKeywords, setCustomKeywords] = useState<string[]>(settings.customKeywords);
  const [newKeyword, setNewKeyword] = useState('');
  const [saving, setSaving] = useState(false);
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [sandboxItems, setSandboxItems] = useState<SandboxInboxItem[]>([]);
  const [loadingInbox, setLoadingInbox] = useState(false);

  const loadSandboxInbox = async () => {
    setLoadingInbox(true);
    try {
      const res = await api.getSandboxInbox();
      setSandboxItems(res.items);
    } catch {
      // ignore fetch notice
    } finally {
      setLoadingInbox(false);
    }
  };

  useEffect(() => {
    void loadSandboxInbox();
  }, []);

  useEffect(() => {
    setThreshold(settings.confidenceThreshold);
    setCountdown(settings.countdownSeconds);
    setActiveProvider(settings.activeAiProvider);
    setLanguage(settings.preferredLanguage);
    setConsentCloudAudio(settings.consentCloudAudio);
    setAutoRecordSosEvidence(settings.autoRecordSosEvidence ?? true);
    setAutoShareLiveLocation(settings.autoShareLiveLocation ?? true);
    setSosRecordingDurationSeconds(
      clampSosRecordingDuration(settings.sosRecordingDurationSeconds)
    );
    setTestMode(settings.testMode);
    setCustomKeywords(settings.customKeywords);
  }, [settings]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMsg(null);
    try {
      await api.updateSettings({
        confidenceThreshold: threshold,
        countdownSeconds: countdown,
        activeAiProvider: activeProvider,
        preferredLanguage: language,
        consentCloudAudio,
        autoRecordSosEvidence,
        autoShareLiveLocation,
        sosRecordingDurationSeconds,
        testMode,
        customKeywords,
      });
      setSaveMsg('Safety & AI settings saved.');
      await onRefresh();
    } catch (err) {
      setSaveMsg(err instanceof Error ? err.message : 'Failed to update settings');
    } finally {
      setSaving(false);
    }
  };

  const runAdapterTest = async (type: 'ai' | 'notification', providerId: string) => {
    setTestOutput(`Testing ${type} adapter "${providerId}"...`);
    try {
      const res = await api.testIntegration({ type, providerId });
      setTestOutput(JSON.stringify(res, null, 2));
    } catch (err) {
      setTestOutput(`Test notice: ${err instanceof Error ? err.message : 'Test failed'}`);
    }
  };

  const addKeyword = () => {
    const trimmed = newKeyword.trim();
    if (!trimmed || customKeywords.includes(trimmed)) return;
    setCustomKeywords([...customKeywords, trimmed]);
    setNewKeyword('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-extrabold">AI Providers, Notification Adapters & Safety Config</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            API keys are stored exclusively in backend environment variables and never exposed to the browser.
          </p>
        </div>
        <a
          href="/api/docs"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          Swagger / OpenAPI Docs <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>

      {/* Settings Form */}
      <form
        onSubmit={saveSettings}
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5"
      >
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="font-display font-bold text-base flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-rose-500" /> Detection & Privacy Settings
          </h3>
          {saveMsg && <span className="text-xs font-semibold text-emerald-500">{saveMsg}</span>}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="cfg-ai-provider" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Active AI Provider</label>
            <select
              id="cfg-ai-provider"
              value={activeProvider}
              onChange={(e) => setActiveProvider(e.target.value as AiProviderId)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
            >
              <option value="local_fallback">Local On-Device AI (Offline)</option>
              <option value="gemini">Google Gemini Adapter</option>
              <option value="openai">OpenAI (GPT + Whisper)</option>
              <option value="custom_http">Custom External AI Endpoint</option>
            </select>
          </div>

          <div>
            <label htmlFor="cfg-language" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Speech Recognition Language</label>
            <select
              id="cfg-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'en' | 'hi' | 'bilingual')}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
            >
              <option value="bilingual">Bilingual (English + Hindi)</option>
              <option value="en">English (en-IN)</option>
              <option value="hi">Hindi (hi-IN)</option>
            </select>
          </div>

          <div>
            <label htmlFor="cfg-threshold" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
              Confidence Threshold ({Math.round(threshold * 100)}%)
            </label>
            <input
              id="cfg-threshold"
              type="range"
              min="0.40"
              max="0.95"
              step="0.02"
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="w-full accent-rose-600 mt-2"
            />
          </div>

          <div>
            <label htmlFor="cfg-countdown" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
              Cancellation Countdown ({countdown}s)
            </label>
            <input
              id="cfg-countdown"
              type="range"
              min="5"
              max="30"
              step="1"
              value={countdown}
              onChange={(e) => setCountdown(Number(e.target.value))}
              className="w-full accent-rose-600 mt-2"
            />
          </div>
        </div>

        <div className="max-w-md">
          <label htmlFor="cfg-recording-duration" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
            SOS Video / Audio Recording Duration ({formatDurationSeconds(sosRecordingDurationSeconds)} • {sosRecordingDurationSeconds}s)
          </label>
          <input
            id="cfg-recording-duration"
            type="range"
            min={MIN_SOS_RECORDING_SECONDS}
            max={MAX_SOS_RECORDING_SECONDS}
            step={30}
            value={sosRecordingDurationSeconds}
            onChange={(e) => setSosRecordingDurationSeconds(Number(e.target.value))}
            className="w-full accent-rose-600 mt-1"
          />
          <div className="flex justify-between text-[10px] text-slate-500 mt-0.5">
            <span>30s</span>
            <span>3:00 (Default)</span>
            <span>10:00 (Max)</span>
          </div>
        </div>

        {/* Custom Keywords */}
        <div className="space-y-2">
          <label htmlFor="cfg-new-keyword" className="block text-xs text-slate-600 dark:text-slate-400">Configurable Emergency Keywords (English / Hindi / Hinglish)</label>
          <div className="flex flex-wrap gap-2">
            {['help', 'save me', 'bachao', 'madad karo', 'emergency'].map((core) => (
              <span
                key={core}
                className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300"
              >
                {core} (built-in)
              </span>
            ))}
            {customKeywords.map((kw) => (
              <span
                key={kw}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-300 text-xs font-semibold"
              >
                {kw}
                <button
                  type="button"
                  aria-label={`Remove keyword ${kw}`}
                  onClick={() => setCustomKeywords(customKeywords.filter((k) => k !== kw))}
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
          <div className="flex gap-2 max-w-md pt-1">
            <input
              id="cfg-new-keyword"
              type="text"
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              placeholder="Add custom phrase..."
              className="flex-1 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <button
              type="button"
              onClick={addKeyword}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
        </div>

        {/* Privacy & Test Mode Checkboxes */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={autoRecordSosEvidence}
              onChange={(e) => setAutoRecordSosEvidence(e.target.checked)}
              className="mt-0.5 rounded text-rose-600"
            />
            <div>
              <span className="font-bold block">Auto-Record Camera & Audio on Active SOS</span>
              <span className="text-slate-500">
                Automatically records camera + audio evidence when an SOS triggers; discards automatically if cancelled as false alarm.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={autoShareLiveLocation}
              onChange={(e) => setAutoShareLiveLocation(e.target.checked)}
              className="mt-0.5 rounded text-rose-600"
            />
            <div>
              <span className="font-bold block">Auto-Share Live GPS While Active SOS</span>
              <span className="text-slate-500">
                Streams continuous live GPS coordinates during active SOS; stops automatically if cancelled as false alarm.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={testMode}
              onChange={(e) => setTestMode(e.target.checked)}
              className="mt-0.5 rounded text-rose-600"
            />
            <div>
              <span className="font-bold block">Prototype Dry-Run Mode (Uncheck for Actual Sandbox / Live Adapters)</span>
              <span className="text-slate-500">
                When unchecked, alerts execute real HTTP requests through your configured Twilio, WhatsApp, Resend Email, and Webhook sandbox adapters.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={consentCloudAudio}
              onChange={(e) => setConsentCloudAudio(e.target.checked)}
              className="mt-0.5 rounded text-rose-600"
            />
            <div>
              <span className="font-bold block">Allow Cloud AI Audio Segments (Explicit Consent)</span>
              <span className="text-slate-500">
                Off by default. Only acoustic summary telemetry & text transcripts are sent unless you opt in here.
              </span>
            </div>
          </label>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm flex items-center gap-2"
        >
          <Check className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Configuration'}
        </button>
      </form>

      {/* AI & Notification Adapters */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <h3 className="font-display font-bold text-base flex items-center gap-2">
            <Cpu className="w-4 h-4 text-indigo-500" /> AI Provider Adapters
          </h3>
          {aiProviders.map((p) => (
            <div
              key={p.id}
              className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm">{p.name}</span>
                <div className="flex items-center gap-2">
                  <StatusBadge
                    tone={p.status === 'healthy' ? 'green' : p.status === 'not_configured' ? 'slate' : 'amber'}
                    label={p.status === 'not_configured' ? 'Not Configured' : p.status}
                  />
                  <button
                    type="button"
                    onClick={() => runAdapterTest('ai', p.id)}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Play className="w-3 h-3" /> Test
                  </button>
                </div>
              </div>
              <p className="text-xs text-slate-500">{p.message}</p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <h3 className="font-display font-bold text-base flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-rose-500" /> Notification Gateway Adapters
          </h3>
          {notificationProviders.map((n) => (
            <div
              key={n.channel}
              className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm uppercase">
                  {n.channel} • {n.provider}
                </span>
                <div className="flex items-center gap-2">
                  <StatusBadge
                    tone={n.configured ? 'green' : 'amber'}
                    label={n.configured ? 'Configured' : 'Not Configured'}
                  />
                  <button
                    type="button"
                    onClick={() => runAdapterTest('notification', n.channel)}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Play className="w-3 h-3" /> Test
                  </button>
                </div>
              </div>
              <p className="text-xs text-slate-500">{n.message}</p>
            </div>
          ))}
        </div>
      </div>

      {testOutput && (
        <div className="rounded-2xl bg-slate-950 text-emerald-300 border border-slate-800 p-4 font-mono text-xs overflow-x-auto whitespace-pre-wrap">
          {testOutput}
        </div>
      )}

      {/* Built-In Sandbox Webhook Receiver Inbox */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-bold text-base flex items-center gap-2">
              <Inbox className="w-4 h-4 text-emerald-500" /> Actual Sandbox Webhook Receiver Inbox
            </h3>
            <p className="text-xs text-slate-500">
              Point <code className="font-mono">ALERT_WEBHOOK_URL=http://localhost:5000/api/sandbox/webhook</code> in <code className="font-mono">backend/.env</code> (or use your external webhook.site URL) to inspect delivered HTTP payloads.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loadingInbox}
              onClick={() => void loadSandboxInbox()}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
            <button
              type="button"
              onClick={async () => {
                await api.clearSandboxInbox();
                setSandboxItems([]);
              }}
              className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-500 text-xs font-semibold flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          </div>
        </div>

        {sandboxItems.length === 0 ? (
          <p className="text-xs text-slate-500">
            No payloads received on the local <code className="font-mono">/api/sandbox/webhook</code> receiver yet.
          </p>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {sandboxItems.map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">
                    {item.contactName} • {item.channel.toUpperCase()}
                  </span>
                  <span className="text-slate-500">{new Date(item.receivedAt).toLocaleString()}</span>
                </div>
                <p className="text-slate-700 dark:text-slate-200">{item.message}</p>
                {item.mapsUrl && (
                  <a href={item.mapsUrl} target="_blank" rel="noopener noreferrer" className="text-rose-500 hover:underline font-semibold">
                    Open Maps Link
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
