import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  MapPin,
  Mic,
  ShieldAlert,
  Square,
  XCircle,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { getBrowserLocation } from '../services/locationService';
import type { EmergencyAlert, TrustedContact } from '../types';

export type SosRecordingState = 'idle' | 'starting' | 'recording' | 'saving' | 'saved' | 'error';

export const EmergencyCountdownModal: React.FC<{
  alert: EmergencyAlert | null;
  recordingState: SosRecordingState;
  recordingMediaType: 'video_audio' | 'audio_only' | null;
  recordingSeconds: number;
  recordingError: string | null;
  recordingStream: MediaStream | null;
  savedEvidencePreviewUrl: string | null;
  onStopAndSaveRecording: () => void;
  liveLocationActive: boolean;
  liveLocationPings: number;
  liveLocationCoords: { latitude: number; longitude: number; accuracy: number | null; mapsUrl: string } | null;
  liveLocationError: string | null;
  onStopLiveLocation: () => void;
  contacts: TrustedContact[];
  selectedContactIds: string[];
  onChangeSelectedContacts: (ids: string[]) => void;
  onResolved: (updated: EmergencyAlert) => void;
  onClose: () => void;
}> = ({
  alert,
  recordingState,
  recordingMediaType,
  recordingSeconds,
  recordingError,
  recordingStream,
  savedEvidencePreviewUrl,
  onStopAndSaveRecording,
  liveLocationActive,
  liveLocationPings,
  liveLocationCoords,
  liveLocationError,
  onStopLiveLocation,
  contacts,
  selectedContactIds,
  onChangeSelectedContacts,
  onResolved,
  onClose,
}) => {
  const [secondsLeft, setSecondsLeft] = useState<number>(10);
  const [busy, setBusy] = useState(false);
  const [resolvedAlert, setResolvedAlert] = useState<EmergencyAlert | null>(null);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!alert) {
      setResolvedAlert(null);
      setError(null);
      return;
    }
    setResolvedAlert(null);
    setError(null);
    setSecondsLeft(alert.countdownSeconds || 10);
  }, [alert?.id]);

  useEffect(() => {
    if (videoRef.current && recordingStream && recordingMediaType === 'video_audio') {
      videoRef.current.srcObject = recordingStream;
    }
  }, [recordingStream, recordingMediaType]);

  useEffect(() => {
    if (!alert || resolvedAlert || busy) return;
    if (secondsLeft <= 0) {
      void handleConfirm();
      return;
    }
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [alert?.id, secondsLeft, resolvedAlert, busy]);

  if (!alert) return null;

  const handleConfirm = async () => {
    if (busy || resolvedAlert) return;
    setBusy(true);
    setError(null);
    try {
      let coords: { latitude: number; longitude: number } | undefined;
      try {
        const gps = await getBrowserLocation(2500);
        coords = { latitude: gps.latitude, longitude: gps.longitude };
        await api.updateLocation({
          latitude: gps.latitude,
          longitude: gps.longitude,
          accuracy: gps.accuracy,
          source: 'browser_gps',
        });
      } catch {
        // Fallback smoothly to latest stored location on backend
      }
      const res = await api.confirmEmergency(
        alert.id,
        coords,
        selectedContactIds.length > 0 ? selectedContactIds : undefined
      );
      setResolvedAlert(res.alert);
      onResolved(res.alert);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to dispatch alert');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (busy || resolvedAlert) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.cancelEmergency(alert.id, 'User cancelled false alarm during safety countdown');
      setResolvedAlert(res.alert);
      onResolved(res.alert);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel alert');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-lg rounded-2xl border border-rose-500/40 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden my-auto">
        <div
          className={`px-6 py-4 flex items-center justify-between ${
            resolvedAlert?.status === 'cancelled_false_alarm'
              ? 'bg-emerald-600 text-white'
              : 'bg-rose-600 text-white'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-6 h-6" />
            <div>
              <h2 className="font-display font-bold text-lg">
                {resolvedAlert
                  ? resolvedAlert.status === 'cancelled_false_alarm'
                    ? 'False Alarm Cancelled'
                    : 'Emergency Alert Processed'
                  : 'Potential Emergency Detected'}
              </h2>
              <p className="text-xs text-white/90">
                {alert.testMode
                  ? 'TEST MODE ACTIVE — No real emergency services or live SMS/calls will be sent'
                  : 'Live Emergency Dispatch Workflow'}
              </p>
            </div>
          </div>
          {!resolvedAlert && (
            <div className="text-2xl font-mono font-extrabold bg-black/25 px-3 py-1 rounded-xl">
              {secondsLeft}s
            </div>
          )}
        </div>

        <div className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/80">
              <span className="text-xs text-slate-500 dark:text-slate-400 block">Detected Trigger</span>
              <span className="font-semibold text-slate-900 dark:text-white">
                {alert.detectedKeyword ? `"${alert.detectedKeyword}"` : alert.soundCategory.replace('_', ' ')}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/80">
              <span className="text-xs text-slate-500 dark:text-slate-400 block">AI Confidence</span>
              <span className="font-semibold text-rose-600 dark:text-rose-400">
                {Math.round(alert.confidence * 100)}% ({alert.soundCategory})
              </span>
            </div>
          </div>

          {/* Automatic Camera + Audio Evidence Recording Panel */}
          {recordingState !== 'idle' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-950 text-white p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 font-semibold">
                  {recordingState === 'recording' ? (
                    <span className="inline-block w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
                  ) : (
                    <Camera className="w-3.5 h-3.5 text-slate-300" />
                  )}
                  <span>
                    {recordingState === 'starting' && 'Activating SOS Camera & Audio Recording...'}
                    {recordingState === 'recording' &&
                      (recordingMediaType === 'video_audio'
                        ? `REC • Camera & Audio Active (${recordingSeconds}s)`
                        : `REC • Audio-Only Active (${recordingSeconds}s)`)}
                    {recordingState === 'saving' && 'Saving SOS evidence recording...'}
                    {recordingState === 'saved' && 'SOS evidence recording saved to alert log'}
                    {recordingState === 'error' && 'Camera/Audio recording unavailable'}
                  </span>
                </div>

                {recordingState === 'recording' && resolvedAlert && (
                  <button
                    type="button"
                    onClick={onStopAndSaveRecording}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold"
                  >
                    <Square className="w-3 h-3 fill-current" /> Stop & Save
                  </button>
                )}
              </div>

              {recordingState === 'recording' && recordingMediaType === 'video_audio' && recordingStream && (
                <video
                  ref={videoRef}
                  muted
                  autoPlay
                  playsInline
                  className="w-full h-36 object-cover rounded-lg bg-black border border-slate-800"
                />
              )}

              {recordingState === 'recording' && recordingMediaType === 'audio_only' && (
                <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-300 flex items-center gap-2">
                  <Mic className="w-4 h-4 text-rose-400 animate-pulse" />
                  Camera unavailable; recording SOS audio stream automatically.
                </div>
              )}

              {recordingState === 'error' && recordingError && (
                <p className="text-xs text-amber-300">{recordingError}</p>
              )}

              {recordingState === 'saved' && savedEvidencePreviewUrl && (
                <div className="pt-1">
                  {recordingMediaType === 'video_audio' ? (
                    <video
                      controls
                      playsInline
                      preload="metadata"
                      src={savedEvidencePreviewUrl}
                      className="w-full h-36 rounded-lg bg-black"
                    />
                  ) : (
                    <audio controls src={savedEvidencePreviewUrl} className="w-full" />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Automatic Live GPS Location Sharing Panel */}
          {(liveLocationActive || liveLocationCoords || liveLocationError) && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
                  <MapPin className="w-4 h-4 text-emerald-500 animate-pulse" />
                  <span>
                    {liveLocationActive
                      ? `Live Location Sharing Active (${liveLocationPings} GPS updates)`
                      : 'Latest SOS Location'}
                  </span>
                </div>
                {liveLocationActive && resolvedAlert && (
                  <button
                    type="button"
                    onClick={onStopLiveLocation}
                    className="px-2 py-0.5 rounded bg-slate-900 dark:bg-slate-700 text-white font-semibold"
                  >
                    Stop GPS
                  </button>
                )}
              </div>
              {liveLocationCoords && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-700 dark:text-slate-200">
                  <span className="font-mono">
                    {liveLocationCoords.latitude.toFixed(5)}, {liveLocationCoords.longitude.toFixed(5)}
                    {liveLocationCoords.accuracy ? ` (±${liveLocationCoords.accuracy}m)` : ''}
                  </span>
                  <a
                    href={liveLocationCoords.mapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-rose-500 font-semibold hover:underline"
                  >
                    Open Live Google Maps
                  </a>
                </div>
              )}
              {liveLocationError && (
                <p className="text-amber-600 dark:text-amber-300">
                  {liveLocationError} (Using latest stored fallback coordinates.)
                </p>
              )}
              {contacts.length > 0 && !resolvedAlert && (
                <div className="pt-1.5 border-t border-emerald-500/20 space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
                    Send Live GPS & Alert to:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {contacts.map((c) => {
                      const active = selectedContactIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            onChangeSelectedContacts(
                              active
                                ? selectedContactIds.filter((id) => id !== c.id)
                                : [...selectedContactIds, c.id]
                            )
                          }
                          className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-500'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          {active ? '✓ ' : ''}
                          {c.name} ({c.preferredMethod.toUpperCase()})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-sm">
              {error}
            </div>
          )}

          {!resolvedAlert ? (
            <>
              <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-rose-600 transition-all duration-1000"
                  style={{
                    width: `${Math.max(0, (secondsLeft / (alert.countdownSeconds || 10)) * 100)}%`,
                  }}
                />
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                If this is a false alarm, click <strong>Cancel False Alarm</strong> (any active recording will be discarded immediately). Otherwise, your GPS link is sent and camera/audio evidence is preserved.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCancel}
                  className="flex-1 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <XCircle className="w-5 h-5" /> I Am Safe — Cancel Alarm
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConfirm}
                  className="py-3 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  Dispatch Now
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {resolvedAlert.status === 'cancelled_false_alarm' ? (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-sm text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  False alarm recorded and cancelled. No alerts were dispatched and recording was discarded.
                </div>
              ) : (
                <div className="space-y-2">
                  {resolvedAlert.mapsUrl && (
                    <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 truncate">
                        <MapPin className="w-4 h-4 text-rose-500 shrink-0" />
                        {resolvedAlert.mapsUrl}
                      </span>
                      <a
                        href={resolvedAlert.mapsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-rose-500 font-semibold shrink-0 hover:underline"
                      >
                        View
                      </a>
                    </div>
                  )}
                  <div className="max-h-40 overflow-y-auto space-y-1.5">
                    {(resolvedAlert.deliveries || []).length === 0 ? (
                      <p className="text-xs text-amber-600 dark:text-amber-300">
                        No trusted contacts configured yet. Add contacts in Trusted Contacts.
                      </p>
                    ) : (
                      resolvedAlert.deliveries?.map((d, idx) => (
                        <div
                          key={idx}
                          className="text-xs p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800/70 space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <div>
                              <span className="font-semibold text-slate-900 dark:text-white">{d.contactName}</span>
                              <span className="text-slate-500 ml-2 uppercase">{d.channel}</span>
                            </div>
                            <span
                              className={`font-semibold px-2 py-0.5 rounded ${
                                d.status === 'DELIVERED'
                                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                                  : d.status === 'SANDBOX_SIMULATED'
                                  ? 'bg-sky-500/20 text-sky-600 dark:text-sky-300'
                                  : d.status === 'NOT_CONFIGURED'
                                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                                  : 'bg-rose-500/20 text-rose-600 dark:text-rose-300'
                              }`}
                            >
                              {d.status === 'SANDBOX_SIMULATED' ? 'SIMULATED (TEST MODE)' : d.status}
                            </span>
                          </div>
                          {d.providerMessageId && (
                            <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-300">
                              Receipt: {d.providerMessageId}
                            </div>
                          )}
                          {d.errorMessage && (
                            <div className="text-[11px] text-rose-500">{d.errorMessage}</div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-semibold text-sm hover:opacity-90"
              >
                {recordingState === 'recording' ? 'Minimize (Keep Recording Active)' : 'Close'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
