import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Film,
  MapPin,
  MessageSquare,
  Mic,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import React from 'react';
import { StatusBadge } from '../components/StatusBadge';
import type { NavTab } from '../components/Layout';
import { formatDurationSeconds } from '../services/evidenceRecorder';
import type { DashboardPayload } from '../types';

export const DashboardPage: React.FC<{
  dashboard: DashboardPayload;
  micActive: boolean;
  micPermission: string;
  onNavigate: (tab: NavTab) => void;
  onEmergencyTest: () => void;
  onStartVoice: () => void;
  onStopVoice: () => void;
}> = ({
  dashboard,
  micActive,
  micPermission,
  onNavigate,
  onEmergencyTest,
  onStartVoice,
  onStopVoice,
}) => {
  const { systemStatus, latestLocation, trustedContacts, recentAlerts, recentDetections, analytics, integrations } =
    dashboard;

  const activeAi = integrations.aiProviders.find((p) => p.id === systemStatus.activeAiProvider);

  return (
    <div className="space-y-6">
      {/* Top Hero Banner */}
      <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-rose-950 text-white p-6 border border-slate-800 shadow-xl flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-400/30 text-rose-200 text-xs font-semibold">
              NariRaksha AI Safety Platform
            </span>
            <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-xs font-semibold">
              DB: {systemStatus.databaseClient.toUpperCase()}
            </span>
            {systemStatus.prototypeTestMode && (
              <span className="px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-400/30 text-amber-200 text-xs font-semibold">
                Safe Prototype Test Mode
              </span>
            )}
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-extrabold">
            Real-Time Voice Distress & Emergency Orchestration
          </h2>
          <p className="text-sm text-slate-300 max-w-2xl">
            Privacy-first on-device audio analysis with bilingual English & Hindi keyword detection, pluggable AI adapters, browser GPS tracking, and a 10-second false-alarm cancellation workflow.
          </p>
        </div>

        <div className="flex flex-wrap gap-3 shrink-0">
          <button
            type="button"
            onClick={micActive ? onStopVoice : onStartVoice}
            className={`px-4 py-3 rounded-xl font-semibold text-sm flex items-center gap-2 transition ${
              micActive
                ? 'bg-white text-slate-900 hover:bg-slate-200'
                : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            <Mic className="w-4 h-4" />
            {micActive ? 'Stop Voice Monitoring' : 'Start Voice Monitoring'}
          </button>

          <button
            type="button"
            onClick={onEmergencyTest}
            className="px-4 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm flex items-center gap-2 shadow-lg shadow-rose-600/30"
          >
            <ShieldAlert className="w-4 h-4" /> Emergency Test Button
          </button>

          <button
            type="button"
            onClick={() => onNavigate('messaging')}
            className="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-semibold text-sm flex items-center gap-2"
          >
            <MessageSquare className="w-4 h-4" /> Direct SMS / WhatsApp
          </button>
        </div>
      </div>

      {/* Key Status Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">System & Mic</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-lg font-bold">
            {systemStatus.backendOnline ? 'System Operational' : 'Degraded'}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            <StatusBadge
              tone={micActive ? 'red' : 'slate'}
              label={micActive ? 'Listening Active' : 'Voice Standby'}
              pulse={micActive}
            />
            <StatusBadge
              tone={micPermission === 'granted' ? 'green' : 'amber'}
              label={`Mic: ${micPermission}`}
            />
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">AI Detection Engine</span>
            <Cpu className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-lg font-bold truncate">{activeAi?.name || systemStatus.activeAiProvider}</div>
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-1">
            <span>Status: {activeAi?.status.replace('_', ' ') || 'ready'}</span>
            <span>Avg: {analytics.avgDetectionLatencyMs} ms</span>
          </div>
        </div>

        <div
          onClick={() => onNavigate('location')}
          className="cursor-pointer rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-2 hover:border-rose-500/40 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Current Location</span>
            <MapPin className="w-4 h-4 text-rose-500" />
          </div>
          {latestLocation ? (
            <>
              <div className="text-sm font-bold truncate">
                {latestLocation.addressLabel || `${latestLocation.latitude.toFixed(4)}, ${latestLocation.longitude.toFixed(4)}`}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Source: {latestLocation.source.replace('_', ' ')} • Click to manage
              </div>
            </>
          ) : (
            <div className="text-sm font-semibold text-amber-500">Location not captured — Click to enable</div>
          )}
        </div>

        <div
          onClick={() => onNavigate('contacts')}
          className="cursor-pointer rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-2 hover:border-rose-500/40 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Trusted Contacts</span>
            <Users className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl font-extrabold">{trustedContacts.length}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {trustedContacts.filter((c) => c.isTestContact).length} explicitly marked for test alerts
          </div>
        </div>
      </div>

      {/* Main Grid: Recent Alerts + Detection History + API Connection Status */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Emergency Alerts */}
        <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-base">Recent Emergency Alerts</h3>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
            >
              View Full History
            </button>
          </div>

          {recentAlerts.length === 0 ? (
            <p className="text-sm text-slate-500">No emergency alerts recorded yet.</p>
          ) : (
            <div className="space-y-2.5">
              {recentAlerts.slice(0, 5).map((a) => (
                <div
                  key={a.id}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">
                        {a.detectedKeyword ? `Keyword: "${a.detectedKeyword}"` : a.soundCategory}
                      </span>
                      <span className="text-xs text-slate-500">
                        ({Math.round(a.confidence * 100)}% confidence)
                      </span>
                      {a.testMode && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-300 font-semibold">
                          TEST MODE
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {new Date(a.triggeredAt).toLocaleString()} • Trigger: {a.triggerType.replace('_', ' ')}
                      {a.deliveries && a.deliveries.length > 0 && (
                        <span>
                          {' '}• Notifications: {a.deliveries.length} (
                          {a.deliveries.map((d) => `${d.channel.toUpperCase()}:${d.status}`).slice(0, 3).join(', ')})
                        </span>
                      )}
                    </div>
                  </div>
                  <StatusBadge
                    tone={
                      a.status === 'confirmed_dispatched'
                        ? 'red'
                        : a.status === 'cancelled_false_alarm'
                        ? 'green'
                        : 'amber'
                    }
                    label={a.status.replace(/_/g, ' ')}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* API Connection Status */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-base">API Connection Status</h3>
            <button
              type="button"
              onClick={() => onNavigate('integrations')}
              className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
            >
              Configure
            </button>
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">AI Providers</p>
            {integrations.aiProviders.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60"
              >
                <span className="font-medium truncate pr-2">{p.name}</span>
                <StatusBadge
                  tone={p.status === 'healthy' ? 'green' : p.status === 'not_configured' ? 'slate' : 'amber'}
                  label={p.status === 'not_configured' ? 'Not Configured' : p.status}
                />
              </div>
            ))}
          </div>

          <div className="space-y-2 pt-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Notification Gateways</p>
            {integrations.notificationProviders.map((n) => (
              <div
                key={n.channel}
                className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60"
              >
                <span className="font-medium uppercase">{n.channel} ({n.provider})</span>
                <StatusBadge
                  tone={n.configured ? 'green' : 'amber'}
                  label={n.configured ? 'Configured' : 'Sandbox / Not Configured'}
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Detection History & Trusted Contacts Quick Table */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-base">Recent AI Detection Segments</h3>
            <button
              type="button"
              onClick={() => onNavigate('monitor')}
              className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
            >
              Open Live Monitor
            </button>
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {recentDetections.slice(0, 6).map((d) => (
              <div
                key={d.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs flex items-start justify-between gap-3"
              >
                <div className="space-y-0.5">
                  <div className="font-semibold flex items-center gap-1.5">
                    {d.isEmergencyTriggered ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    )}
                    <span>{d.soundCategory}</span>
                    {d.detectedKeyword && <span className="text-rose-500">• "{d.detectedKeyword}"</span>}
                  </div>
                  {d.transcript && <p className="text-slate-600 dark:text-slate-300">"{d.transcript}"</p>}
                  <p className="text-slate-500">{d.reasoning}</p>
                </div>
                <span className="font-mono font-bold shrink-0">{Math.round(d.confidence * 100)}%</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-base">Trusted Emergency Network</h3>
            <button
              type="button"
              onClick={() => onNavigate('contacts')}
              className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
            >
              Manage Contacts
            </button>
          </div>
          <div className="space-y-2">
            {trustedContacts.map((c) => (
              <div
                key={c.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 flex items-center justify-between text-xs"
              >
                <div>
                  <div className="font-semibold text-sm">{c.name}</div>
                  <div className="text-slate-500">
                    {c.relationship} • {c.phone} • {c.email}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <StatusBadge tone="blue" label={c.preferredMethod.toUpperCase()} />
                  {c.isTestContact && <StatusBadge tone="amber" label="Test" />}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recorded Video & Audio Evidence Summary Section */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display font-bold text-base flex items-center gap-2">
            <Film className="w-4 h-4 text-rose-500" /> Recorded Video & Audio Evidence ({(dashboard.recentEvidence || []).length})
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('evidence')}
            className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
          >
            Open Evidence Vault
          </button>
        </div>

        {(dashboard.recentEvidence || []).length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No SOS camera or audio recordings captured yet. Trigger an SOS alert to automatically record and inspect evidence here.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(dashboard.recentEvidence || []).slice(0, 3).map((ev) => (
              <div
                key={ev.id}
                onClick={() => onNavigate('evidence')}
                className="cursor-pointer p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 hover:border-rose-500/40 transition text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">
                    {ev.mediaType === 'video_audio' ? 'Video + Audio' : 'Audio Only'}
                  </span>
                  <StatusBadge
                    tone={ev.mediaType === 'video_audio' ? 'red' : 'blue'}
                    label={formatDurationSeconds(Math.max(1, Math.round(ev.durationMs / 1000)))}
                  />
                </div>
                <div className="text-slate-500">
                  Trigger: {ev.detectedKeyword || ev.soundCategory || ev.triggerType || 'SOS'} •{' '}
                  {Math.max(1, Math.round(ev.sizeBytes / 1024))} KB
                </div>
                <div className="text-[11px] text-slate-400">
                  {new Date(ev.recordedAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
