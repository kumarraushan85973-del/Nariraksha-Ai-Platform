import { Film, Mic, Play } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { api } from '../services/api';
import { formatDurationSeconds } from '../services/evidenceRecorder';
import type { EmergencyEvidence } from '../types';

export const EvidenceMediaPreview: React.FC<{
  item: EmergencyEvidence;
  compact?: boolean;
  externalBlobUrl?: string | null;
  onLoadedBlobUrl?: (url: string) => void;
}> = ({ item, compact = false, externalBlobUrl, onLoadedBlobUrl }) => {
  const [internalBlobUrl, setInternalBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeUrl = externalBlobUrl ?? internalBlobUrl;

  useEffect(() => {
    return () => {
      if (internalBlobUrl) {
        URL.revokeObjectURL(internalBlobUrl);
      }
    };
  }, [internalBlobUrl]);

  const loadClip = async () => {
    if (activeUrl) return;
    setLoading(true);
    setError(null);
    try {
      const url = await api.fetchEvidenceBlobUrl(item.id);
      if (onLoadedBlobUrl) {
        onLoadedBlobUrl(url);
      } else {
        setInternalBlobUrl(url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load media clip');
    } finally {
      setLoading(false);
    }
  };

  if (compact) {
    return (
      <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            {item.mediaType === 'video_audio' ? (
              <Film className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" />
            ) : (
              <Mic className="w-3.5 h-3.5 text-indigo-500" aria-hidden="true" />
            )}
            {item.mediaType === 'video_audio' ? 'SOS Camera + Audio Clip' : 'SOS Audio Clip'} (
            {formatDurationSeconds(Math.max(1, Math.round(item.durationMs / 1000)))} •{' '}
            {Math.round(item.sizeBytes / 1024)} KB)
          </span>
          {!activeUrl && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadClip()}
              aria-label={`Play ${item.mediaType === 'video_audio' ? 'video and audio' : 'audio'} evidence clip`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-500 disabled:opacity-50"
            >
              <Play className="w-3 h-3" aria-hidden="true" /> {loading ? 'Loading...' : 'Play Evidence'}
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-[11px] text-rose-500">
            {error}
          </p>
        )}
        {activeUrl &&
          (item.mediaType === 'video_audio' ? (
            <video
              controls
              autoPlay
              playsInline
              preload="metadata"
              src={activeUrl}
              className="w-full max-h-56 rounded-lg bg-black"
            />
          ) : (
            <audio controls autoPlay src={activeUrl} className="w-full" />
          ))}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {error && (
        <div role="alert" className="p-2.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs">
          {error}
        </div>
      )}
      {activeUrl ? (
        item.mediaType === 'video_audio' ? (
          <video
            controls
            autoPlay
            playsInline
            preload="metadata"
            src={activeUrl}
            className="w-full h-52 rounded-xl bg-black border border-slate-800"
          />
        ) : (
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
            <audio controls autoPlay src={activeUrl} className="w-full" />
          </div>
        )
      ) : (
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadClip()}
          aria-label={`Play ${item.mediaType === 'video_audio' ? 'camera and audio' : 'audio'} recording from ${new Date(item.recordedAt).toLocaleString()}`}
          className="w-full h-32 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 hover:border-rose-500/50 flex flex-col items-center justify-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 transition"
        >
          <div className="w-10 h-10 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-md shadow-rose-600/25">
            <Play className="w-4 h-4 ml-0.5" aria-hidden="true" />
          </div>
          {loading ? 'Loading Media Stream...' : 'Click to Play Recording'}
        </button>
      )}
    </div>
  );
};
