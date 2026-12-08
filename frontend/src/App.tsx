import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import {
  EmergencyCountdownModal,
  type SosRecordingState,
} from './components/EmergencyCountdownModal';
import { Layout, type NavTab } from './components/Layout';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { DashboardPage } from './pages/DashboardPage';
import { ApiError, api } from './services/api';

const ContactsPage = lazy(() =>
  import('./pages/ContactsPage').then((m) => ({ default: m.ContactsPage }))
);
const DirectMessagingPage = lazy(() =>
  import('./pages/DirectMessagingPage').then((m) => ({ default: m.DirectMessagingPage }))
);
const EvidenceVaultPage = lazy(() =>
  import('./pages/EvidenceVaultPage').then((m) => ({ default: m.EvidenceVaultPage }))
);
const HistoryAnalyticsPage = lazy(() =>
  import('./pages/HistoryAnalyticsPage').then((m) => ({ default: m.HistoryAnalyticsPage }))
);
const IntegrationsPage = lazy(() =>
  import('./pages/IntegrationsPage').then((m) => ({ default: m.IntegrationsPage }))
);
const LocationPage = lazy(() =>
  import('./pages/LocationPage').then((m) => ({ default: m.LocationPage }))
);
const TestingSuitePage = lazy(() =>
  import('./pages/TestingSuitePage').then((m) => ({ default: m.TestingSuitePage }))
);
const VoiceMonitorPage = lazy(() =>
  import('./pages/VoiceMonitorPage').then((m) => ({ default: m.VoiceMonitorPage }))
);

const TabFallback: React.FC = () => (
  <div
    role="status"
    aria-live="polite"
    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-600 dark:text-slate-300"
  >
    Loading safety module...
  </div>
);
import {
  createSpeechRecognizer,
  extractAcousticFeatures,
  isSpeechRecognitionSupported,
  type SpeechRecognizerController,
} from './services/audioEngine';
import {
  clampSosRecordingDuration,
  type EvidenceSession,
  MAX_SOS_RECORDING_SECONDS,
  startSosEvidenceCapture,
} from './services/evidenceRecorder';
import { startLiveLocationWatch } from './services/locationService';
import { getSocket } from './services/socket';
import type {
  AcousticFeatures,
  DashboardPayload,
  DetectionEvent,
  EmergencyAlert,
  EmergencyLocationPoint,
  LocationRecord,
} from './types';

const NariRakshaWorkspace: React.FC = () => {
  const { user, token, logout } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [socketConnected, setSocketConnected] = useState(false);

  // Voice & Audio Engine State
  const [micActive, setMicActive] = useState(false);
  const [micPermission, setMicPermission] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('unknown');
  const [audioLevel, setAudioLevel] = useState(0);
  const [waveform, setWaveform] = useState<number[]>(Array(36).fill(0.05));
  const [liveTranscript, setLiveTranscript] = useState('');
  const [speechStatus, setSpeechStatus] = useState(
    isSpeechRecognitionSupported() ? 'Web Speech API ready' : 'Web Speech API unavailable (acoustic + manual mode ready)'
  );
  const [aiProcessing, setAiProcessing] = useState(false);
  const [latestFeatures, setLatestFeatures] = useState<AcousticFeatures | null>(null);
  const [liveEvents, setLiveEvents] = useState<DetectionEvent[]>([]);
  const [keywordOnlyMode, setKeywordOnlyMode] = useState(true);
  const [customKeywordsOnly, setCustomKeywordsOnly] = useState(false);
  const keywordOnlyModeRef = useRef(keywordOnlyMode);
  keywordOnlyModeRef.current = keywordOnlyMode;
  const customKeywordsOnlyRef = useRef(customKeywordsOnly);
  customKeywordsOnlyRef.current = customKeywordsOnly;
  const [activeAlert, setActiveAlert] = useState<EmergencyAlert | null>(null);
  const activeAlertRef = useRef<EmergencyAlert | null>(null);
  activeAlertRef.current = activeAlert;

  // Automatic SOS Camera & Audio Recording State
  const [sosRecordingState, setSosRecordingState] = useState<SosRecordingState>('idle');
  const [sosMediaType, setSosMediaType] = useState<'video_audio' | 'audio_only' | null>(null);
  const [sosRecordingSeconds, setSosRecordingSeconds] = useState(0);
  const [sosRecordingMaxSeconds, setSosRecordingMaxSeconds] = useState(() =>
    clampSosRecordingDuration(undefined)
  );
  const [sosRecordingError, setSosRecordingError] = useState<string | null>(null);
  const [sosRecordingStream, setSosRecordingStream] = useState<MediaStream | null>(null);
  const [savedEvidencePreviewUrl, setSavedEvidencePreviewUrl] = useState<string | null>(null);
  const evidenceSessionRef = useRef<EvidenceSession | null>(null);
  const recordingAlertIdRef = useRef<string | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingMaxSecondsRef = useRef<number>(sosRecordingMaxSeconds);
  recordingMaxSecondsRef.current = sosRecordingMaxSeconds;
  const savedEvidenceUrlRef = useRef<string | null>(null);
  savedEvidenceUrlRef.current = savedEvidencePreviewUrl;

  // Automatic SOS Live Location Sharing State
  const [liveLocationActive, setLiveLocationActive] = useState(false);
  const [liveLocationTrail, setLiveLocationTrail] = useState<EmergencyLocationPoint[]>([]);
  const [liveLocationCoords, setLiveLocationCoords] = useState<{
    latitude: number;
    longitude: number;
    accuracy: number | null;
    mapsUrl: string;
  } | null>(null);
  const [liveLocationError, setLiveLocationError] = useState<string | null>(null);
  const [selectedGpsContactIds, setSelectedGpsContactIds] = useState<string[]>([]);
  const stopLocationWatchRef = useRef<(() => void) | null>(null);
  const liveLocationAlertIdRef = useRef<string | null>(null);

  // Refs for Web Audio pipeline
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const segmentIntervalRef = useRef<number | null>(null);
  const speechCtrlRef = useRef<SpeechRecognizerController | null>(null);
  const sessionIdRef = useRef<string | undefined>(undefined);
  const finalTranscriptRef = useRef<string>('');
  const interimTranscriptRef = useRef<string>('');
  const rollingRmsRef = useRef<number>(0.05);
  const voiceStartingRef = useRef<boolean>(false);
  const analyzingSegmentRef = useRef<boolean>(false);
  const windowPeakRmsRef = useRef<number>(0);
  const windowPeakTimeRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const windowPeakFreqRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const settingsRef = useRef(dashboard?.settings);
  settingsRef.current = dashboard?.settings;
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const triggeringManualRef = useRef<boolean>(false);
  const lastUiFrameUpdateRef = useRef<number>(0);

  const refreshDashboard = useCallback(async () => {
    if (!token) return;
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    const req = (async () => {
      try {
        const data = await api.getDashboard();
        setDashboard(data);
        setLiveEvents(data.recentDetections);
        setLoadError(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load dashboard';
        setLoadError(msg);
        if (msg.toLowerCase().includes('token') || msg.toLowerCase().includes('authentication')) {
          logout();
        }
      } finally {
        refreshInFlightRef.current = null;
      }
    })();

    refreshInFlightRef.current = req;
    return req;
  }, [token, logout]);

  useEffect(() => {
    void refreshDashboard();
  }, [refreshDashboard]);

  // Network online/offline handling
  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Socket.IO live sync
  useEffect(() => {
    if (!token) return;
    const socket = getSocket();
    if (!socket) return;

    const handleConnect = () => setSocketConnected(true);
    const handleDisconnect = () => setSocketConnected(false);
    const handleDetection = (ev: DetectionEvent) => {
      setLiveEvents((prev) => [ev, ...prev.filter((item) => item.id !== ev.id)].slice(0, 30));
    };
    const handleEmergency = (alert: EmergencyAlert) => {
      if (!activeAlertRef.current || activeAlertRef.current.status === 'cancelled_false_alarm') {
        activeAlertRef.current = alert;
        setActiveAlert(alert);
      }
      void refreshDashboard();
    };
    const handleLocation = (loc: LocationRecord) => {
      setDashboard((prev) => (prev ? { ...prev, latestLocation: loc } : prev));
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('voice:detection', handleDetection);
    socket.on('emergency:detected', handleEmergency);
    socket.on('emergency:confirmed', () => void refreshDashboard());
    socket.on('emergency:cancelled', () => void refreshDashboard());
    socket.on('emergency:evidence', () => void refreshDashboard());
    socket.on('messaging:batch_created', () => void refreshDashboard());
    socket.on('messaging:status_updated', () => void refreshDashboard());
    socket.on('emergency:location_trail', (pt: EmergencyLocationPoint) => {
      setLiveLocationTrail((prev) => [pt, ...prev.filter((item) => item.id !== pt.id)].slice(0, 50));
    });
    socket.on('location:updated', handleLocation);

    setSocketConnected(socket.connected);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('voice:detection', handleDetection);
      socket.off('emergency:detected', handleEmergency);
      socket.off('emergency:confirmed');
      socket.off('emergency:cancelled');
      socket.off('emergency:evidence');
      socket.off('messaging:batch_created');
      socket.off('messaging:status_updated');
      socket.off('emergency:location_trail');
      socket.off('location:updated', handleLocation);
    };
  }, [token, refreshDashboard]);

  const stopVoiceMonitoring = useCallback(async (skipRefresh = false) => {
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (segmentIntervalRef.current !== null) {
      window.clearInterval(segmentIntervalRef.current);
      segmentIntervalRef.current = null;
    }
    speechCtrlRef.current?.stop();
    speechCtrlRef.current = null;

    streamRef.current?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    streamRef.current = null;
    if (audioCtxRef.current) {
      await audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }

    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    windowPeakRmsRef.current = 0;
    windowPeakTimeRef.current = null;
    windowPeakFreqRef.current = null;
    analyzingSegmentRef.current = false;

    setMicActive(false);
    setAudioLevel(0);
    setWaveform(Array(36).fill(0.05));
    setLiveTranscript('');
    setSpeechStatus(
      isSpeechRecognitionSupported()
        ? 'Web Speech API ready (Standby)'
        : 'Web Speech API unavailable (acoustic + manual mode ready)'
    );

    const activeSessionId = sessionIdRef.current;
    sessionIdRef.current = undefined;
    if (!activeSessionId) return;

    try {
      await api.stopVoiceSession(activeSessionId);
      if (!skipRefresh) {
        await refreshDashboard();
      }
    } catch {
      // Ignore cleanup API errors
    }
  }, [refreshDashboard]);

  const revokeSavedPreviewUrl = useCallback(() => {
    if (savedEvidenceUrlRef.current) {
      URL.revokeObjectURL(savedEvidenceUrlRef.current);
      savedEvidenceUrlRef.current = null;
    }
    setSavedEvidencePreviewUrl(null);
  }, []);

  const discardSosRecording = useCallback(() => {
    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    evidenceSessionRef.current?.discard();
    evidenceSessionRef.current = null;
    recordingAlertIdRef.current = null;
    setSosRecordingStream(null);
    setSosRecordingSeconds(0);
    setSosRecordingState('idle');
    setSosMediaType(null);
    setSosRecordingError(null);
    revokeSavedPreviewUrl();
  }, [revokeSavedPreviewUrl]);

  const stopAndSaveSosRecording = useCallback(async () => {
    const session = evidenceSessionRef.current;
    const alertId = recordingAlertIdRef.current;
    if (!session || !alertId) return;

    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }

    setSosRecordingState('saving');
    try {
      const media = await session.stopAndExtract();
      evidenceSessionRef.current = null;
      setSosRecordingStream(null);

      if (!media) {
        setSosRecordingState('idle');
        return;
      }

      await api.uploadSosEvidence(alertId, {
        mediaType: media.mediaType,
        mimeType: media.mimeType,
        dataBase64: media.dataBase64,
        durationMs: media.durationMs,
      });

      revokeSavedPreviewUrl();
      setSavedEvidencePreviewUrl(media.previewUrl);
      setSosRecordingState('saved');
      await refreshDashboard();
    } catch (err) {
      setSosRecordingState('error');
      setSosRecordingError(err instanceof Error ? err.message : 'Failed to save SOS recording');
    }
  }, [refreshDashboard, revokeSavedPreviewUrl]);

  const extendSosRecording = useCallback((extraSeconds = 60) => {
    setSosRecordingMaxSeconds((prev) => {
      const next = Math.min(MAX_SOS_RECORDING_SECONDS, prev + extraSeconds);
      recordingMaxSecondsRef.current = next;
      return next;
    });
  }, []);

  const startAutoSosRecording = useCallback(
    async (alert: EmergencyAlert) => {
      if (!dashboard?.settings.autoRecordSosEvidence) return;
      if (evidenceSessionRef.current || recordingAlertIdRef.current === alert.id) return;

      const configuredMax = clampSosRecordingDuration(
        dashboard?.settings.sosRecordingDurationSeconds
      );
      recordingMaxSecondsRef.current = configuredMax;
      setSosRecordingMaxSeconds(configuredMax);

      recordingAlertIdRef.current = alert.id;
      revokeSavedPreviewUrl();
      setSosRecordingError(null);
      setSosRecordingSeconds(0);
      setSosRecordingState('starting');

      try {
        const session = await startSosEvidenceCapture(streamRef.current);
        if (recordingAlertIdRef.current !== alert.id) {
          session.discard();
          return;
        }
        evidenceSessionRef.current = session;
        setSosMediaType(session.mediaType);
        setSosRecordingStream(session.stream);
        setSosRecordingState('recording');

        recordingTimerRef.current = window.setInterval(() => {
          setSosRecordingSeconds((sec) => {
            const next = sec + 1;
            if (next >= recordingMaxSecondsRef.current) {
              void stopAndSaveSosRecording();
            }
            return next;
          });
        }, 1000);
      } catch (err) {
        setSosRecordingState('error');
        setSosRecordingError(
          err instanceof Error
            ? err.message
            : 'Camera/microphone access denied or unavailable for SOS recording.'
        );
      }
    },
    [
      dashboard?.settings.autoRecordSosEvidence,
      dashboard?.settings.sosRecordingDurationSeconds,
      revokeSavedPreviewUrl,
      stopAndSaveSosRecording,
    ]
  );

  const stopLiveLocationShare = useCallback(() => {
    stopLocationWatchRef.current?.();
    stopLocationWatchRef.current = null;
    liveLocationAlertIdRef.current = null;
    setLiveLocationActive(false);
  }, []);

  const startAutoLiveLocation = useCallback(
    (alert: EmergencyAlert) => {
      if (dashboard?.settings.autoShareLiveLocation === false) return;
      if (liveLocationAlertIdRef.current === alert.id && stopLocationWatchRef.current) return;

      stopLocationWatchRef.current?.();
      liveLocationAlertIdRef.current = alert.id;
      setLiveLocationError(null);
      setLiveLocationTrail([]);
      setLiveLocationActive(true);

      if (alert.latitude !== null && alert.longitude !== null) {
        setLiveLocationCoords({
          latitude: alert.latitude,
          longitude: alert.longitude,
          accuracy: null,
          mapsUrl: alert.mapsUrl || `https://www.google.com/maps?q=${alert.latitude},${alert.longitude}`,
        });
      }

      stopLocationWatchRef.current = startLiveLocationWatch(
        async (geo) => {
          if (liveLocationAlertIdRef.current !== alert.id) return;
          const mapsUrl = `https://www.google.com/maps?q=${geo.latitude},${geo.longitude}`;
          setLiveLocationCoords({
            latitude: geo.latitude,
            longitude: geo.longitude,
            accuracy: geo.accuracy,
            mapsUrl,
          });
          setLiveLocationError(null);

          try {
            const res = await api.pushLiveSosLocation(alert.id, {
              latitude: geo.latitude,
              longitude: geo.longitude,
              accuracy: geo.accuracy,
              source: 'browser_gps',
            });
            setLiveLocationTrail((prev) =>
              [res.point, ...prev.filter((item) => item.id !== res.point.id)].slice(0, 50)
            );
          } catch {
            // Keep watchPosition alive across brief network glitches
          }
        },
        (err) => {
          setLiveLocationError(err.message);
        },
        5000
      );
    },
    [dashboard?.settings.autoShareLiveLocation]
  );

  // Automatically start camera & audio recording and live GPS sharing when an SOS alert becomes active
  useEffect(() => {
    if (activeAlert && activeAlert.status === 'pending_countdown') {
      const defaults =
        activeAlert.liveGpsContactIds && activeAlert.liveGpsContactIds.length > 0
          ? activeAlert.liveGpsContactIds
          : (dashboard?.trustedContacts || [])
              .filter((c) => c.shareLiveGps)
              .map((c) => c.id);
      setSelectedGpsContactIds(
        defaults.length > 0 ? defaults : (dashboard?.trustedContacts || []).map((c) => c.id)
      );
      void startAutoSosRecording(activeAlert);
      startAutoLiveLocation(activeAlert);
    }
  }, [activeAlert, dashboard?.trustedContacts, startAutoSosRecording, startAutoLiveLocation]);

  const stopVoiceRef = useRef(stopVoiceMonitoring);
  stopVoiceRef.current = stopVoiceMonitoring;
  const discardSosRef = useRef(discardSosRecording);
  discardSosRef.current = discardSosRecording;
  const stopLiveLocationRef = useRef(stopLiveLocationShare);
  stopLiveLocationRef.current = stopLiveLocationShare;

  useEffect(() => {
    if (!token) {
      void stopVoiceRef.current(true);
      discardSosRef.current();
      stopLiveLocationRef.current();
      activeAlertRef.current = null;
      setActiveAlert(null);
      setDashboard(null);
      setLiveEvents([]);
      setLiveLocationTrail([]);
      setLiveLocationCoords(null);
      setLoadError(null);
    }
  }, [token]);

  useEffect(() => {
    return () => {
      void stopVoiceRef.current(true);
      discardSosRef.current();
      stopLiveLocationRef.current();
    };
  }, []);

  const startVoiceMonitoring = async () => {
    if (!dashboard || voiceStartingRef.current || micActive) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setSpeechStatus('Browser microphone API unavailable. Use Presentation Sound Simulator.');
      setActiveTab('monitor');
      return;
    }

    voiceStartingRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      setMicPermission('granted');
      streamRef.current = stream;

      stream.getAudioTracks().forEach((track) => {
        track.onended = () => {
          setSpeechStatus('Microphone disconnected; voice monitoring stopped.');
          void stopVoiceRef.current();
        };
      });

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      audioCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const sessionRes = await api.startVoiceSession({
        language: dashboard.settings.preferredLanguage,
        aiProvider: dashboard.settings.activeAiProvider,
        micPermission: 'granted',
      });
      sessionIdRef.current = sessionRes.session.id;

      finalTranscriptRef.current = '';
      interimTranscriptRef.current = '';

      // Start Web Speech Recognition (EN/HI) if supported
      const speechCtrl = createSpeechRecognizer(
        dashboard.settings.preferredLanguage,
        (text, isFinal) => {
          setLiveTranscript(text);
          if (isFinal) {
            finalTranscriptRef.current = `${finalTranscriptRef.current} ${text}`.trim();
            interimTranscriptRef.current = '';
          } else {
            interimTranscriptRef.current = text;
          }
        },
        (msg) => setSpeechStatus(msg)
      );
      speechCtrlRef.current = speechCtrl;
      speechCtrl?.start();

      const timeDomain = new Float32Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      windowPeakTimeRef.current = new Float32Array(analyser.fftSize);
      windowPeakFreqRef.current = new Uint8Array(analyser.frequencyBinCount);
      windowPeakRmsRef.current = 0;

      const renderFrame = () => {
        analyser.getFloatTimeDomainData(timeDomain);
        let sum = 0;
        const bars: number[] = [];
        const step = Math.floor(timeDomain.length / 36);
        for (let i = 0; i < 36; i++) {
          const sample = timeDomain[i * step] || 0;
          bars.push(sample);
        }
        for (let i = 0; i < timeDomain.length; i++) {
          sum += timeDomain[i] * timeDomain[i];
        }
        const rms = Math.sqrt(sum / timeDomain.length);
        // Track the loudest frame inside the 2.2s window so transient screams/shouts are never missed
        if (rms > windowPeakRmsRef.current && windowPeakTimeRef.current && windowPeakFreqRef.current) {
          windowPeakRmsRef.current = rms;
          windowPeakTimeRef.current.set(timeDomain);
          analyser.getByteFrequencyData(windowPeakFreqRef.current);
        }
        const nowTs = performance.now();
        if (nowTs - lastUiFrameUpdateRef.current >= 66) {
          lastUiFrameUpdateRef.current = nowTs;
          setAudioLevel(Math.min(100, Math.round(rms * 260)));
          setWaveform(bars);
        }
        animFrameRef.current = requestAnimationFrame(renderFrame);
      };
      renderFrame();

      // Analyze short 2.2-second segments locally and send acoustic summary + transcript to backend
      segmentIntervalRef.current = window.setInterval(async () => {
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        speechCtrlRef.current?.ensureRunning();

        if (analyzingSegmentRef.current) return;

        let sampleTime: Float32Array<ArrayBuffer> = timeDomain;
        let sampleFreq: Uint8Array<ArrayBuffer> = freqData;
        if (
          windowPeakRmsRef.current > 0 &&
          windowPeakTimeRef.current &&
          windowPeakFreqRef.current
        ) {
          sampleTime = windowPeakTimeRef.current;
          sampleFreq = windowPeakFreqRef.current;
        } else {
          analyser.getFloatTimeDomainData(timeDomain);
          analyser.getByteFrequencyData(freqData);
        }

        const features = extractAcousticFeatures(
          sampleTime,
          sampleFreq,
          ctx.sampleRate,
          rollingRmsRef.current,
          2200
        );
        windowPeakRmsRef.current = 0;

        // Keep baseline rolling RMS calibrated to quieter ambient level
        rollingRmsRef.current =
          rollingRmsRef.current * 0.8 + Math.min(features.rmsEnergy, 0.25) * 0.2;
        setLatestFeatures(features);

        const spoken = [finalTranscriptRef.current, interimTranscriptRef.current]
          .filter(Boolean)
          .join(' ')
          .trim();
        finalTranscriptRef.current = '';
        interimTranscriptRef.current = '';

        // In Keyword-Only mode, never send empty mic/ambient frames to trigger SOS
        if (keywordOnlyModeRef.current && !spoken) return;
        // Skip sending quiet ambient frames unless speech was captured
        if (!spoken && features.rmsEnergy < 0.12) return;

        const canTriggerAlert =
          !activeAlertRef.current || activeAlertRef.current.status === 'cancelled_false_alarm';

        const latestSettings = settingsRef.current;
        analyzingSegmentRef.current = true;
        setAiProcessing(true);
        try {
          const res = await api.analyzeVoiceSegment({
            sessionId: sessionIdRef.current,
            transcript: spoken,
            language: latestSettings?.preferredLanguage || 'bilingual',
            aiProvider: latestSettings?.activeAiProvider || 'local_fallback',
            autoTriggerAlert: canTriggerAlert,
            keywordOnlyMode: keywordOnlyModeRef.current,
            customKeywordsOnly: customKeywordsOnlyRef.current,
            acousticFeatures: features,
          });
          setLiveEvents((prev) => [res.detection, ...prev].slice(0, 30));
          if (res.emergencyAlert && canTriggerAlert) {
            activeAlertRef.current = res.emergencyAlert;
            setActiveAlert(res.emergencyAlert);
          }
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            void stopVoiceRef.current(true);
          }
          // Resilient against temporary network interruptions
        } finally {
          analyzingSegmentRef.current = false;
          setAiProcessing(false);
        }
      }, 2200);

      setMicActive(true);
    } catch {
      await stopVoiceRef.current(true);
      setMicPermission('denied');
      setSpeechStatus('Microphone permission denied. Use Sound Simulator or grant permission in browser.');
      setActiveTab('monitor');
    } finally {
      voiceStartingRef.current = false;
    }
  };

  const triggerManualEmergency = async (triggerType: 'manual_sos' | 'test_simulation') => {
    if (triggeringManualRef.current) return;
    triggeringManualRef.current = true;
    try {
      const res = await api.detectEmergency({
        triggerType,
        detectedKeyword: triggerType === 'manual_sos' ? 'manual_sos' : 'emergency_test',
        soundCategory: triggerType === 'manual_sos' ? 'manual_sos' : 'test_simulation',
        confidence: 1.0,
      });
      setActiveAlert(res.alert);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to trigger emergency workflow');
    } finally {
      triggeringManualRef.current = false;
    }
  };

  const handleAlertResolved = useCallback(
    (updated: EmergencyAlert) => {
      setActiveAlert((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
      if (activeAlertRef.current && activeAlertRef.current.id === updated.id) {
        activeAlertRef.current = { ...activeAlertRef.current, ...updated };
      }

      if (updated.status === 'cancelled_false_alarm') {
        discardSosRecording();
        stopLiveLocationShare();
        finalTranscriptRef.current = '';
        interimTranscriptRef.current = '';
        if (audioCtxRef.current?.state === 'suspended') {
          void audioCtxRef.current.resume().catch(() => {});
        }
        speechCtrlRef.current?.ensureRunning();
      }
      void refreshDashboard();
    },
    [discardSosRecording, stopLiveLocationShare, refreshDashboard]
  );

  const handleCloseCountdownModal = useCallback(() => {
    if (sosRecordingState !== 'recording') {
      setSosRecordingState('idle');
      revokeSavedPreviewUrl();
    }
    activeAlertRef.current = null;
    setActiveAlert(null);
    speechCtrlRef.current?.ensureRunning();
  }, [sosRecordingState, revokeSavedPreviewUrl]);

  if (!user || !token) {
    return <AuthScreen />;
  }

  if (!dashboard) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6">
        <p className="text-sm text-slate-300">
          {loadError ? `Error loading NariRaksha AI: ${loadError}` : 'Loading NariRaksha AI Safety Command Center...'}
        </p>
        {loadError && (
          <button
            type="button"
            onClick={() => void refreshDashboard()}
            className="mt-3 px-4 py-2 rounded-xl bg-rose-600 text-xs font-semibold"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <Layout
      activeTab={activeTab}
      onTabChange={setActiveTab}
      micActive={micActive}
      onStopMonitoring={() => void stopVoiceMonitoring()}
      sosRecordingActive={sosRecordingState === 'recording'}
      sosRecordingSeconds={sosRecordingSeconds}
      sosRecordingMaxSeconds={sosRecordingMaxSeconds}
      onStopSosRecording={() => void stopAndSaveSosRecording()}
      liveLocationActive={liveLocationActive}
      liveLocationPings={liveLocationTrail.length}
      liveLocationMapsUrl={liveLocationCoords?.mapsUrl ?? null}
      onStopLiveLocation={stopLiveLocationShare}
      onManualSos={() => void triggerManualEmergency('manual_sos')}
      testMode={dashboard.settings.testMode}
      online={online}
      socketConnected={socketConnected}
    >
      {activeTab === 'dashboard' && (
        <DashboardPage
          dashboard={dashboard}
          micActive={micActive}
          micPermission={micPermission}
          onNavigate={setActiveTab}
          onEmergencyTest={() => void triggerManualEmergency('test_simulation')}
          onStartVoice={() => {
            setActiveTab('monitor');
            void startVoiceMonitoring();
          }}
          onStopVoice={() => void stopVoiceMonitoring()}
        />
      )}

      <Suspense fallback={<TabFallback />}>
        {activeTab === 'messaging' && (
          <DirectMessagingPage
            dashboard={dashboard}
            onRefreshDashboard={refreshDashboard}
          />
        )}

        {activeTab === 'monitor' && (
          <VoiceMonitorPage
            micActive={micActive}
            micPermission={micPermission}
            audioLevel={audioLevel}
            waveform={waveform}
            liveTranscript={liveTranscript}
            aiProcessing={aiProcessing}
            speechStatus={speechStatus}
            latestFeatures={latestFeatures}
            liveEvents={liveEvents}
            settings={dashboard.settings}
            keywordOnlyMode={keywordOnlyMode}
            onChangeKeywordOnlyMode={setKeywordOnlyMode}
            customKeywordsOnly={customKeywordsOnly}
            onChangeCustomKeywordsOnly={setCustomKeywordsOnly}
            onRefreshSettings={refreshDashboard}
            onStartMonitoring={() => void startVoiceMonitoring()}
            onStopMonitoring={() => void stopVoiceMonitoring()}
            onDetectionResult={(detection, alert) => {
              setLiveEvents((prev) => [detection, ...prev].slice(0, 30));
              if (alert) setActiveAlert(alert);
              void refreshDashboard();
            }}
          />
        )}

        {activeTab === 'evidence' && (
          <EvidenceVaultPage
            evidence={dashboard.recentEvidence || []}
            onRefresh={refreshDashboard}
          />
        )}

        {activeTab === 'contacts' && (
          <ContactsPage contacts={dashboard.trustedContacts} onRefresh={refreshDashboard} />
        )}

        {activeTab === 'location' && (
          <LocationPage
            location={dashboard.latestLocation}
            contacts={dashboard.trustedContacts}
            online={online}
            liveLocationActive={liveLocationActive}
            liveLocationTrail={
              liveLocationTrail.length > 0
                ? liveLocationTrail
                : dashboard.recentAlerts[0]?.locationTrail || []
            }
            onStopLiveLocation={stopLiveLocationShare}
            onLocationUpdated={(loc) => {
              setDashboard((prev) => (prev ? { ...prev, latestLocation: loc } : prev));
            }}
          />
        )}

        {activeTab === 'analytics' && <HistoryAnalyticsPage dashboard={dashboard} />}

        {activeTab === 'integrations' && (
          <IntegrationsPage
            settings={dashboard.settings}
            aiProviders={dashboard.integrations.aiProviders}
            notificationProviders={dashboard.integrations.notificationProviders}
            onRefresh={refreshDashboard}
          />
        )}

        {activeTab === 'testing' && <TestingSuitePage onRefreshDashboard={refreshDashboard} />}
      </Suspense>

      <EmergencyCountdownModal
        alert={activeAlert}
        recordingState={sosRecordingState}
        recordingMediaType={sosMediaType}
        recordingSeconds={sosRecordingSeconds}
        maxRecordingSeconds={sosRecordingMaxSeconds}
        recordingError={sosRecordingError}
        recordingStream={sosRecordingStream}
        savedEvidencePreviewUrl={savedEvidencePreviewUrl}
        onStopAndSaveRecording={() => void stopAndSaveSosRecording()}
        onExtendRecording={() => extendSosRecording(60)}
        liveLocationActive={liveLocationActive}
        liveLocationPings={liveLocationTrail.length}
        liveLocationCoords={liveLocationCoords}
        liveLocationError={liveLocationError}
        onStopLiveLocation={stopLiveLocationShare}
        contacts={dashboard.trustedContacts}
        selectedContactIds={selectedGpsContactIds}
        onChangeSelectedContacts={(ids) => {
          setSelectedGpsContactIds(ids);
          if (activeAlert) {
            void api.updateEmergencyGpsRecipients(activeAlert.id, ids).catch(() => {});
          }
        }}
        onResolved={handleAlertResolved}
        onClose={handleCloseCountdownModal}
      />
    </Layout>
  );
};

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <NariRakshaWorkspace />
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
