import { Activity, AlertTriangle, Mic, MicOff, Play, Plus, Send, Sparkles, Volume2, X } from 'lucide-react';
import React, { useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { playSyntheticTestTone, SAMPLE_SCENARIOS } from '../services/audioEngine';
import type { AcousticFeatures, DetectionEvent, EmergencyAlert, UserSettings } from '../types';

const CORE_BUILTIN_KEYWORDS = ['help', 'save me', 'bachao', 'madad karo', 'emergency', 'call police'];

export const VoiceMonitorPage: React.FC<{
  micActive: boolean;
  micPermission: string;
  audioLevel: number;
  waveform: number[];
  liveTranscript: string;
  aiProcessing: boolean;
  speechStatus: string;
  latestFeatures: AcousticFeatures | null;
  liveEvents: DetectionEvent[];
  settings: UserSettings;
  keywordOnlyMode: boolean;
  onChangeKeywordOnlyMode: (val: boolean) => void;
  customKeywordsOnly: boolean;
  onChangeCustomKeywordsOnly: (val: boolean) => void;
  onRefreshSettings: () => Promise<void>;
  onStartMonitoring: () => void;
  onStopMonitoring: () => void;
  onDetectionResult: (detection: DetectionEvent, alert: EmergencyAlert | null) => void;
}> = ({
  micActive,
  micPermission,
  audioLevel,
  waveform,
  liveTranscript,
  aiProcessing,
  speechStatus,
  latestFeatures,
  liveEvents,
  settings,
  keywordOnlyMode,
  onChangeKeywordOnlyMode,
  customKeywordsOnly,
  onChangeCustomKeywordsOnly,
  onRefreshSettings,
  onStartMonitoring,
  onStopMonitoring,
  onDetectionResult,
}) => {
  const [customPhrase, setCustomPhrase] = useState('Bachao! Help me!');
  const [newKeyword, setNewKeyword] = useState('');
  const [savingKeyword, setSavingKeyword] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const handleAddKeyword = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newKeyword.trim();
    if (!trimmed || settings.customKeywords.includes(trimmed)) return;
    setSavingKeyword(true);
    setSimError(null);
    try {
      await api.updateSettings({
        customKeywords: [...settings.customKeywords, trimmed],
      });
      setNewKeyword('');
      await onRefreshSettings();
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Unable to save keyword');
    } finally {
      setSavingKeyword(false);
    }
  };

  const handleRemoveKeyword = async (kw: string) => {
    setSavingKeyword(true);
    setSimError(null);
    try {
      await api.updateSettings({
        customKeywords: settings.customKeywords.filter((k) => k !== kw),
      });
      await onRefreshSettings();
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Unable to remove keyword');
    } finally {
      setSavingKeyword(false);
    }
  };

  const runScenario = async (key: keyof typeof SAMPLE_SCENARIOS) => {
    setSimulating(true);
    setSimError(null);
    const scenario = SAMPLE_SCENARIOS[key];
    playSyntheticTestTone(scenario.tonePreset);

    try {
      const res = await api.analyzeVoiceSegment({
        transcript: scenario.transcript,
        language: settings.preferredLanguage,
        aiProvider: settings.activeAiProvider,
        autoTriggerAlert: true,
        acousticFeatures: scenario.features,
      });
      onDetectionResult(res.detection, res.emergencyAlert);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Simulation failed');
    } finally {
      setSimulating(false);
    }
  };

  const runManualPhrase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPhrase.trim()) return;
    setSimulating(true);
    setSimError(null);
    try {
      const res = await api.analyzeVoiceSegment({
        transcript: customPhrase.trim(),
        language: settings.preferredLanguage,
        aiProvider: settings.activeAiProvider,
        autoTriggerAlert: true,
        keywordOnlyMode: true,
        customKeywordsOnly,
        acousticFeatures: {
          rmsEnergy: 0.45,
          peakAmplitude: 0.65,
          zeroCrossingRate: 0.16,
          spectralCentroidHz: 950,
          highFreqRatio: 0.32,
          crestFactor: 2.5,
          onsetSpikeScore: 0.35,
          durationMs: 1400,
        },
      });
      onDetectionResult(res.detection, res.emergencyAlert);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setSimulating(false);
    }
  };

  const latestEvent = liveEvents[0] || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-extrabold">Real-Time Voice & Distress Monitoring</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            On-device Web Audio DSP + bilingual English/Hindi recognition. Raw audio is never uploaded to cloud APIs unless explicitly consented.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {micActive ? (
            <button
              type="button"
              onClick={onStopMonitoring}
              className="px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold text-sm flex items-center gap-2 shadow-lg"
            >
              <MicOff className="w-4 h-4" /> Stop Monitoring Immediately
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartMonitoring}
              className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-sm flex items-center gap-2 shadow-lg shadow-rose-600/25"
            >
              <Mic className="w-4 h-4" /> Grant Mic & Start Monitoring
            </button>
          )}
        </div>
      </div>

      {/* Live Telemetry Grid */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
          <span className="text-xs text-slate-500 font-semibold">Microphone Status</span>
          <div>
            <StatusBadge
              tone={micPermission === 'granted' ? 'green' : micPermission === 'denied' ? 'red' : 'amber'}
              label={`Permission: ${micPermission}`}
            />
          </div>
          <p className="text-[11px] text-slate-500 pt-1">{speechStatus}</p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
          <span className="text-xs text-slate-500 font-semibold">Listening & AI Status</span>
          <div className="flex items-center gap-2">
            <StatusBadge
              tone={micActive ? 'red' : 'slate'}
              label={micActive ? 'Active' : 'Standby'}
              pulse={micActive}
            />
            {aiProcessing && <StatusBadge tone="blue" label="Analyzing..." pulse />}
          </div>
          <p className="text-[11px] text-slate-500 pt-1">Provider: {settings.activeAiProvider}</p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
          <span className="text-xs text-slate-500 font-semibold">Detected Sound Category</span>
          <div className="text-lg font-extrabold capitalize">
            {latestEvent ? latestEvent.soundCategory.replace('_', ' ') : 'Awaiting audio'}
          </div>
          <p className="text-[11px] text-slate-500">
            Keyword: {latestEvent?.detectedKeyword ? `"${latestEvent.detectedKeyword}"` : 'None'}
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
          <span className="text-xs text-slate-500 font-semibold">Distress Confidence</span>
          <div
            className={`text-2xl font-extrabold ${
              (latestEvent?.confidence || 0) >= settings.confidenceThreshold
                ? 'text-rose-500'
                : 'text-emerald-500'
            }`}
          >
            {latestEvent ? `${Math.round(latestEvent.confidence * 100)}%` : '0%'}
          </div>
          <p className="text-[11px] text-slate-500">
            Trigger threshold: {Math.round(settings.confidenceThreshold * 100)}%
          </p>
        </div>
      </div>

      {/* Live Waveform & Audio Input Level */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-2xl bg-slate-950 text-white border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-rose-400" />
              <span className="font-semibold text-sm">Real-Time Acoustic Input & Waveform</span>
            </div>
            <span className="text-xs font-mono text-slate-400">Input Level: {audioLevel}%</span>
          </div>

          <div className="h-28 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-center gap-1 px-4 overflow-hidden">
            {(waveform.length > 0 ? waveform : Array(36).fill(0.05)).map((val, idx) => {
              const heightPct = Math.max(8, Math.min(100, Math.round(Math.abs(val) * 180)));
              return (
                <div
                  key={idx}
                  className={`flex-1 rounded-full transition-all duration-75 ${
                    audioLevel > 65 ? 'bg-rose-500' : audioLevel > 30 ? 'bg-amber-400' : 'bg-emerald-400'
                  }`}
                  style={{ height: `${micActive ? heightPct : 8}%` }}
                />
              );
            })}
          </div>

          <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-100 ${
                audioLevel > 65 ? 'bg-rose-500' : audioLevel > 30 ? 'bg-amber-400' : 'bg-emerald-500'
              }`}
              style={{ width: `${micActive ? audioLevel : 0}%` }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block">RMS Energy</span>
              <span className="font-mono font-bold">{latestFeatures?.rmsEnergy ?? 0}</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block">Spectral Centroid</span>
              <span className="font-mono font-bold">{latestFeatures?.spectralCentroidHz ?? 0} Hz</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block">Zero-Crossing Rate</span>
              <span className="font-mono font-bold">{latestFeatures?.zeroCrossingRate ?? 0}</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-slate-400 block">Onset Spike</span>
              <span className="font-mono font-bold">{latestFeatures?.onsetSpikeScore ?? 0}</span>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
            <span className="text-[11px] text-slate-400 uppercase tracking-wider block mb-1">
              Live Recognized Speech (English / Hindi)
            </span>
            <p className="text-sm font-medium text-slate-100 min-h-[1.5rem]">
              {liveTranscript || (micActive ? 'Listening for speech...' : 'Start monitoring or run a safe simulation below.')}
            </p>
          </div>

          {/* Keyword-Only Detection Controls & Active Set Keywords */}
          <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">
                Set Emergency Keyword Rules
              </span>
              <div className="flex flex-wrap gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keywordOnlyMode}
                    onChange={(e) => onChangeKeywordOnlyMode(e.target.checked)}
                    className="rounded accent-rose-600"
                  />
                  Trigger SOS only on set keywords
                </label>
                <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customKeywordsOnly}
                    onChange={(e) => onChangeCustomKeywordsOnly(e.target.checked)}
                    className="rounded accent-rose-600"
                  />
                  My custom keywords only
                </label>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {!customKeywordsOnly &&
                CORE_BUILTIN_KEYWORDS.map((kw) => (
                  <span
                    key={kw}
                    className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[11px] text-slate-300"
                  >
                    {kw} (built-in)
                  </span>
                ))}
              {settings.customKeywords.map((kw) => (
                <span
                  key={kw}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-200 text-[11px] font-semibold"
                >
                  {kw}
                  <button
                    type="button"
                    disabled={savingKeyword}
                    onClick={() => void handleRemoveKeyword(kw)}
                    aria-label={`Remove keyword ${kw}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>

            <form onSubmit={handleAddKeyword} className="flex gap-2">
              <input
                type="text"
                aria-label="New emergency keyword phrase"
                value={newKeyword}
                onChange={(e) => setNewKeyword(e.target.value)}
                placeholder="Add set keyword (e.g. 'help me now')..."
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                disabled={savingKeyword || !newKeyword.trim()}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" /> Add Keyword
              </button>
            </form>
          </div>
        </div>

        {/* Safe Sample Audio / Simulation Panel */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-rose-500" />
            <h3 className="font-display font-bold text-base">Presentation Sound Simulator</h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Demonstrate AI keyword detection, scream classification, and benign conversation filtering safely without shouting.
          </p>

          {simError && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-500 text-xs">{simError}</div>
          )}

          <div className="space-y-2">
            {(Object.keys(SAMPLE_SCENARIOS) as Array<keyof typeof SAMPLE_SCENARIOS>).map((key) => (
              <button
                key={key}
                type="button"
                disabled={simulating}
                onClick={() => runScenario(key)}
                className="w-full text-left px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-rose-500/50 hover:bg-rose-500/5 text-xs font-medium flex items-center justify-between gap-2 disabled:opacity-50"
              >
                <span>{SAMPLE_SCENARIOS[key].label}</span>
                <Play className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              </button>
            ))}
          </div>

          <form onSubmit={runManualPhrase} className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <label htmlFor="voice-custom-phrase" className="block text-xs font-semibold text-slate-600 dark:text-slate-400">Test Custom Phrase (EN / HI)</label>
            <div className="flex gap-2">
              <input
                id="voice-custom-phrase"
                type="text"
                value={customPhrase}
                onChange={(e) => setCustomPhrase(e.target.value)}
                placeholder="Type e.g. 'Madad karo'..."
                className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
              />
              <button
                type="submit"
                disabled={simulating}
                className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 flex items-center gap-1"
              >
                <Send className="w-3.5 h-3.5" /> Test
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Live Detection Stream */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-rose-500" />
            <h3 className="font-display font-bold text-base">Live AI Segment Events</h3>
          </div>
          <span className="text-xs text-slate-500">Disclaimer: Probabilistic assistance only, not a medical/legal guarantee.</span>
        </div>

        <div className="space-y-2 max-h-72 overflow-y-auto">
          {liveEvents.length === 0 ? (
            <p className="text-sm text-slate-500">No voice segments analyzed in this session yet.</p>
          ) : (
            liveEvents.map((ev) => (
              <div
                key={ev.id}
                className={`p-3.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3 ${
                  ev.isEmergencyTriggered || ev.isEmergency
                    ? 'bg-rose-500/10 border-rose-500/30'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    {(ev.isEmergencyTriggered || ev.isEmergency) && (
                      <AlertTriangle className="w-4 h-4 text-rose-500" />
                    )}
                    <span className="font-bold uppercase">{ev.soundCategory.replace(/_/g, ' ')}</span>
                    {ev.detectedKeyword && (
                      <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-600 dark:text-rose-300 font-semibold">
                        Keyword: {ev.detectedKeyword}
                      </span>
                    )}
                    <span className="text-slate-500">via {ev.providerUsed}</span>
                  </div>
                  {ev.transcript && <p className="text-slate-700 dark:text-slate-200">Transcript: "{ev.transcript}"</p>}
                  <p className="text-slate-500">{ev.reasoning}</p>
                </div>
                <div className="text-right">
                  <div className="text-base font-extrabold font-mono">{Math.round(ev.confidence * 100)}%</div>
                  <div className="text-[11px] text-slate-500">{new Date(ev.createdAt).toLocaleTimeString()}</div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
