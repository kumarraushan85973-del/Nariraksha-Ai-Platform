import { Film, Mic, Play, Search } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { formatDurationSeconds } from '../services/evidenceRecorder';
import type { DashboardPayload, EmergencyEvidence } from '../types';

const COLORS = ['#e11d48', '#f59e0b', '#6366f1', '#10b981', '#64748b'];

const EvidenceClipCard: React.FC<{ item: EmergencyEvidence }> = ({ item }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [blobUrl]);

  const loadClip = async () => {
    setLoading(true);
    setError(null);
    try {
      const url = await api.fetchEvidenceBlobUrl(item.id);
      setBlobUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load clip');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          {item.mediaType === 'video_audio' ? (
            <Film className="w-3.5 h-3.5 text-rose-500" />
          ) : (
            <Mic className="w-3.5 h-3.5 text-indigo-500" />
          )}
          {item.mediaType === 'video_audio' ? 'SOS Camera + Audio Clip' : 'SOS Audio Clip'} (
          {formatDurationSeconds(Math.max(1, Math.round(item.durationMs / 1000)))} •{' '}
          {Math.round(item.sizeBytes / 1024)} KB)
        </span>
        {!blobUrl && (
          <button
            type="button"
            disabled={loading}
            onClick={loadClip}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-500 disabled:opacity-50"
          >
            <Play className="w-3 h-3" /> {loading ? 'Loading...' : 'Play Evidence'}
          </button>
        )}
      </div>
      {error && <p className="text-[11px] text-rose-500">{error}</p>}
      {blobUrl &&
        (item.mediaType === 'video_audio' ? (
          <video
            controls
            autoPlay
            playsInline
            preload="metadata"
            src={blobUrl}
            className="w-full max-h-56 rounded-lg bg-black"
          />
        ) : (
          <audio controls autoPlay src={blobUrl} className="w-full" />
        ))}
    </div>
  );
};

export const HistoryAnalyticsPage: React.FC<{
  dashboard: DashboardPayload;
}> = ({ dashboard }) => {
  const { recentAlerts, recentDetections, analytics } = dashboard;
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const categoryChartData = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of recentDetections) {
      counts[d.soundCategory] = (counts[d.soundCategory] || 0) + 1;
    }
    return Object.entries(counts).map(([name, value]) => ({ name, value }));
  }, [recentDetections]);

  const confidenceTimelineData = useMemo(
    () =>
      [...recentDetections]
        .reverse()
        .slice(-12)
        .map((d, i) => ({
          label: `#${i + 1}`,
          confidence: Math.round(d.confidence * 100),
          latency: d.analysisLatencyMs,
        })),
    [recentDetections]
  );

  const filteredAlerts = useMemo(() => {
    return recentAlerts.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          (a.detectedKeyword || '').toLowerCase().includes(q) ||
          a.soundCategory.toLowerCase().includes(q) ||
          a.status.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [recentAlerts, statusFilter, search]);

  const filteredDetections = useMemo(() => {
    return recentDetections.filter((d) => {
      if (categoryFilter !== 'all' && d.soundCategory !== categoryFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          d.transcript.toLowerCase().includes(q) ||
          (d.detectedKeyword || '').toLowerCase().includes(q) ||
          d.reasoning.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [recentDetections, categoryFilter, search]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-extrabold">Alert History & Safety Analytics</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Detection metrics, false-alarm cancellations, latency telemetry, and searchable audit history.
        </p>
      </div>

      {/* KPI Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-xs text-slate-500">Total AI Detections</span>
          <div className="text-2xl font-extrabold mt-1">{analytics.totalDetections}</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-xs text-slate-500">Confirmed Emergencies</span>
          <div className="text-2xl font-extrabold text-rose-500 mt-1">{analytics.confirmedEmergencies}</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-xs text-slate-500">Cancelled False Alarms</span>
          <div className="text-2xl font-extrabold text-emerald-500 mt-1">{analytics.cancelledFalseAlarms}</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <span className="text-xs text-slate-500">Avg Detection Time</span>
          <div className="text-2xl font-extrabold text-indigo-500 mt-1">{analytics.avgDetectionLatencyMs} ms</div>
        </div>
      </div>

      {/* Recharts Visualizations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <h3 className="font-display font-bold text-base mb-4">Detection Confidence Timeline (%)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={confidenceTimelineData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="confidence" fill="#e11d48" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <h3 className="font-display font-bold text-base mb-4">Audio Event Classification Breakdown</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={categoryChartData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  outerRadius={85}
                  label={({ name, value }) => `${name} (${value})`}
                >
                  {categoryChartData.map((_, idx) => (
                    <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search transcripts, keywords, status..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
        >
          <option value="all">All Alert Statuses</option>
          <option value="confirmed_dispatched">Confirmed Dispatched</option>
          <option value="cancelled_false_alarm">Cancelled False Alarm</option>
          <option value="pending_countdown">Pending Countdown</option>
          <option value="dispatch_failed">Dispatch Failed</option>
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
        >
          <option value="all">All Sound Categories</option>
          <option value="scream">Scream</option>
          <option value="shouting">Shouting</option>
          <option value="panic_vocal">Panic Vocal</option>
          <option value="speech_normal">Normal Speech</option>
          <option value="ambient_noise">Ambient Noise</option>
        </select>
      </div>

      {/* Alert Delivery History */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <h3 className="font-display font-bold text-base">Emergency Alert & Delivery Log ({filteredAlerts.length})</h3>
        <div className="space-y-2.5">
          {filteredAlerts.map((a) => (
            <div
              key={a.id}
              className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold">
                  {a.detectedKeyword ? `"${a.detectedKeyword}"` : a.soundCategory} — {Math.round(a.confidence * 100)}%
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
              <div className="text-xs text-slate-500 flex flex-wrap gap-4">
                <span>Triggered: {new Date(a.triggeredAt).toLocaleString()}</span>
                {a.mapsUrl && (
                  <a href={a.mapsUrl} target="_blank" rel="noopener noreferrer" className="text-rose-500 hover:underline">
                    Google Maps Link
                  </a>
                )}
                {a.cancellationReason && <span>Reason: {a.cancellationReason}</span>}
              </div>
              {a.deliveries && a.deliveries.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {a.deliveries.map((d, idx) => (
                    <span
                      key={idx}
                      className="text-[11px] px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                    >
                      {d.contactName} ({d.channel}): <strong>{d.status}</strong>
                    </span>
                  ))}
                </div>
              )}
              {a.evidence && a.evidence.length > 0 && (
                <div className="space-y-2 pt-2">
                  {a.evidence.map((ev) => (
                    <EvidenceClipCard key={ev.id} item={ev} />
                  ))}
                </div>
              )}
              {a.locationTrail && a.locationTrail.length > 0 && (
                <div className="pt-2 space-y-1">
                  <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    Live SOS Location Trail ({a.locationTrail.length} GPS updates)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {a.locationTrail.slice(0, 6).map((pt) => (
                      <a
                        key={pt.id}
                        href={pt.mapsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-mono px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-emerald-500"
                      >
                        {pt.latitude.toFixed(4)}, {pt.longitude.toFixed(4)} (
                        {new Date(pt.recordedAt).toLocaleTimeString()})
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Detection History */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <h3 className="font-display font-bold text-base">Voice Segment Detection Audit ({filteredDetections.length})</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 pr-3">Category</th>
                <th className="py-2 pr-3">Transcript / Keyword</th>
                <th className="py-2 pr-3">Confidence</th>
                <th className="py-2 pr-3">Provider</th>
                <th className="py-2">Reasoning</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredDetections.map((d) => (
                <tr key={d.id}>
                  <td className="py-2.5 pr-3 whitespace-nowrap">{new Date(d.createdAt).toLocaleTimeString()}</td>
                  <td className="py-2.5 pr-3 font-semibold">{d.soundCategory}</td>
                  <td className="py-2.5 pr-3">
                    {d.transcript || '—'}
                    {d.detectedKeyword && <span className="ml-1 text-rose-500 font-semibold">[{d.detectedKeyword}]</span>}
                  </td>
                  <td className="py-2.5 pr-3 font-mono font-bold">{Math.round(d.confidence * 100)}%</td>
                  <td className="py-2.5 pr-3">{d.providerUsed}</td>
                  <td className="py-2.5 text-slate-500">{d.reasoning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
