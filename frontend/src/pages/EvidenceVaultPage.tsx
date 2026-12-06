import { Download, ExternalLink, Film, Mic, Play, Search, Trash2, Video } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { formatDurationSeconds } from '../services/evidenceRecorder';
import type { EmergencyEvidence } from '../types';

const VaultMediaCard: React.FC<{
  item: EmergencyEvidence;
  onDeleted: () => Promise<void>;
}> = ({ item, onDeleted }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [blobUrl]);

  const ensureLoaded = async (): Promise<string | null> => {
    if (blobUrl) return blobUrl;
    setLoading(true);
    setError(null);
    try {
      const url = await api.fetchEvidenceBlobUrl(item.id);
      setBlobUrl(url);
      return url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load media clip');
      return null;
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = async () => {
    const url = await ensureLoaded();
    if (!url) return;
    const ext = item.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const a = document.createElement('a');
    a.href = url;
    a.download = `nariraksha-sos-${item.id.slice(0, 8)}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    try {
      await api.deleteEvidence(item.id);
      await onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete recording');
      setDeleting(false);
    }
  };

  return (
    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {item.mediaType === 'video_audio' ? (
              <div className="w-9 h-9 rounded-xl bg-rose-500/15 text-rose-500 flex items-center justify-center">
                <Film className="w-4 h-4" />
              </div>
            ) : (
              <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center">
                <Mic className="w-4 h-4" />
              </div>
            )}
            <div>
              <div className="font-bold text-sm">
                {item.mediaType === 'video_audio' ? 'Camera + Audio Recording' : 'Audio-Only Recording'}
              </div>
              <div className="text-[11px] text-slate-500">
                {new Date(item.recordedAt).toLocaleString()}
              </div>
            </div>
          </div>

          <StatusBadge
            tone={item.mediaType === 'video_audio' ? 'red' : 'blue'}
            label={item.mediaType === 'video_audio' ? 'Video + Audio' : 'Audio'}
          />
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60">
            <span className="text-slate-500 block text-[10px]">Duration</span>
            <span className="font-semibold">
              {formatDurationSeconds(Math.max(1, Math.round(item.durationMs / 1000)))}
            </span>
          </div>
          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60">
            <span className="text-slate-500 block text-[10px]">Size</span>
            <span className="font-semibold">{Math.max(1, Math.round(item.sizeBytes / 1024))} KB</span>
          </div>
          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60">
            <span className="text-slate-500 block text-[10px]">Trigger</span>
            <span className="font-semibold truncate block">
              {item.detectedKeyword || item.soundCategory || item.triggerType || 'SOS'}
            </span>
          </div>
        </div>

        {error && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 text-rose-500 text-xs">{error}</div>
        )}

        {blobUrl ? (
          item.mediaType === 'video_audio' ? (
            <video
              controls
              autoPlay
              playsInline
              preload="metadata"
              src={blobUrl}
              className="w-full h-52 rounded-xl bg-black border border-slate-800"
            />
          ) : (
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <audio controls autoPlay src={blobUrl} className="w-full" />
            </div>
          )
        ) : (
          <button
            type="button"
            disabled={loading}
            onClick={() => void ensureLoaded()}
            className="w-full h-32 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 hover:border-rose-500/50 flex flex-col items-center justify-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 transition"
          >
            <div className="w-10 h-10 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-md shadow-rose-600/25">
              <Play className="w-4 h-4 ml-0.5" />
            </div>
            {loading ? 'Loading Media Stream...' : 'Click to Play Recording'}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
        <div className="flex items-center gap-2">
          {item.mapsUrl && (
            <a
              href={item.mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-rose-500 font-semibold hover:underline"
            >
              Location <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownload()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
          >
            <Download className="w-3.5 h-3.5" /> Download
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void handleDelete()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 font-semibold disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete
          </button>
        </div>
      </div>
    </div>
  );
};

export const EvidenceVaultPage: React.FC<{
  evidence: EmergencyEvidence[];
  onRefresh: () => Promise<void>;
}> = ({ evidence, onRefresh }) => {
  const [filterType, setFilterType] = useState<'all' | 'video_audio' | 'audio_only'>('all');
  const [search, setSearch] = useState('');

  const videoCount = useMemo(
    () => evidence.filter((e) => e.mediaType === 'video_audio').length,
    [evidence]
  );
  const audioCount = useMemo(
    () => evidence.filter((e) => e.mediaType === 'audio_only').length,
    [evidence]
  );

  const filtered = useMemo(() => {
    return evidence.filter((item) => {
      if (filterType !== 'all' && item.mediaType !== filterType) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          (item.detectedKeyword || '').toLowerCase().includes(q) ||
          (item.soundCategory || '').toLowerCase().includes(q) ||
          (item.triggerType || '').toLowerCase().includes(q) ||
          item.mediaType.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [evidence, filterType, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-extrabold flex items-center gap-2">
            <Video className="w-6 h-6 text-rose-500" /> Recorded Video & Audio Evidence
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            All camera + audio clips automatically captured during active SOS alerts. Only accessible to your authenticated account.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge tone="red" label={`${videoCount} Video+Audio`} />
          <StatusBadge tone="blue" label={`${audioCount} Audio-Only`} />
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
          {[
            { id: 'all', label: `All (${evidence.length})` },
            { id: 'video_audio', label: `Video + Audio (${videoCount})` },
            { id: 'audio_only', label: `Audio Only (${audioCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterType(tab.id as 'all' | 'video_audio' | 'audio_only')}
              className={`px-3 py-1.5 rounded-lg transition ${
                filterType === tab.id
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by keyword, trigger, or category..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center space-y-2">
          <Film className="w-10 h-10 text-slate-400 mx-auto" />
          <h3 className="font-display font-bold text-base">No Recorded SOS Media Yet</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Trigger an SOS alert (via Manual SOS, Emergency Test Button, or Voice AI) and allow the countdown to confirm—camera & audio recordings are automatically captured and stored here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filtered.map((item) => (
            <VaultMediaCard key={item.id} item={item} onDeleted={onRefresh} />
          ))}
        </div>
      )}
    </div>
  );
};
