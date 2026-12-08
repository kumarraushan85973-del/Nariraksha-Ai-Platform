import type { AcousticFeatures } from '../types';

export interface LiveAudioFrame {
  level: number; // 0..100
  waveform: number[]; // normalized -1..1
  features: AcousticFeatures;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function isSpeechRecognitionSupported(): boolean {
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export interface SpeechRecognizerController {
  start: () => void;
  stop: () => void;
  ensureRunning: () => void;
}

export function createSpeechRecognizer(
  language: 'en' | 'hi' | 'bilingual',
  onTranscript: (text: string, isFinal: boolean) => void,
  onStatus: (msg: string) => void
): SpeechRecognizerController | null {
  const w = window as unknown as Record<string, new () => SpeechRecognitionInstance>;
  const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!SpeechRec) return null;

  let active = false;
  let running = false;
  let restartTimer: number | null = null;
  let permissionDenied = false;
  let lastErrorDelayMs = 250;
  let currentLang = language === 'hi' ? 'hi-IN' : 'en-IN';
  const rec = new SpeechRec();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = currentLang;

  const scheduleRestart = (delayMs: number) => {
    if (!active || permissionDenied) return;
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
    }
    restartTimer = window.setTimeout(() => {
      restartTimer = null;
      if (!active || permissionDenied || running) return;
      if (language === 'bilingual') {
        currentLang = currentLang === 'en-IN' ? 'hi-IN' : 'en-IN';
        rec.lang = currentLang;
      }
      try {
        rec.start();
        running = true;
      } catch {
        // Already started or transitional state
      }
    }, delayMs);
  };

  rec.onresult = (event) => {
    lastErrorDelayMs = 250;
    let combined = '';
    let isFinal = false;
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      combined += res[0].transcript + ' ';
      if (res.isFinal) isFinal = true;
    }
    if (combined.trim()) {
      onTranscript(combined.trim(), isFinal);
    }
  };

  rec.onerror = (ev) => {
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
      permissionDenied = true;
      active = false;
      running = false;
      onStatus(`Speech recognition blocked (${ev.error}); acoustic distress monitoring active.`);
      return;
    }
    if (ev.error === 'audio-capture' || ev.error === 'network') {
      lastErrorDelayMs = 1000;
      onStatus(`Speech recognition reconnecting (${ev.error})...`);
      return;
    }
    if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
      onStatus(`Speech recognition notice: ${ev.error}`);
    }
  };

  rec.onend = () => {
    running = false;
    if (!active || permissionDenied) return;
    const delay = lastErrorDelayMs;
    lastErrorDelayMs = 250;
    scheduleRestart(delay);
  };

  return {
    start: () => {
      active = true;
      permissionDenied = false;
      lastErrorDelayMs = 250;
      if (running) return;
      try {
        rec.start();
        running = true;
        onStatus(`Speech recognition active (${currentLang})`);
      } catch {
        onStatus(`Speech recognition listening (${currentLang})`);
      }
    },
    ensureRunning: () => {
      if (!active || permissionDenied || running) return;
      scheduleRestart(150);
    },
    stop: () => {
      active = false;
      running = false;
      if (restartTimer !== null) {
        window.clearTimeout(restartTimer);
        restartTimer = null;
      }
      try {
        rec.stop();
      } catch {
        // Ignore stop errors
      }
    },
  };
}

/**
 * Computes real DSP acoustic features from Web Audio AnalyserNode time & frequency buffers.
 */
export function extractAcousticFeatures(
  timeDomain: Float32Array,
  freqData: Uint8Array,
  sampleRate: number,
  rollingBaselineRms: number,
  durationMs = 1500
): AcousticFeatures {
  let sumSq = 0;
  let peak = 0;
  let zeroCrossings = 0;

  for (let i = 0; i < timeDomain.length; i++) {
    const s = timeDomain[i];
    sumSq += s * s;
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
    if (i > 0 && ((timeDomain[i - 1] >= 0 && s < 0) || (timeDomain[i - 1] < 0 && s >= 0))) {
      zeroCrossings++;
    }
  }

  const rms = Math.sqrt(sumSq / (timeDomain.length || 1));
  const zcr = zeroCrossings / Math.max(1, timeDomain.length - 1);
  const crestFactor = rms > 0.001 ? peak / rms : 1;

  // Spectral centroid & 1000-4000 Hz energy ratio from FFT magnitudes
  const nyquist = sampleRate / 2;
  const binHz = nyquist / Math.max(1, freqData.length);
  let weightedSum = 0;
  let totalMag = 0;
  let highBandMag = 0;

  for (let i = 0; i < freqData.length; i++) {
    const mag = freqData[i];
    const hz = i * binHz;
    weightedSum += hz * mag;
    totalMag += mag;
    if (hz >= 1000 && hz <= 4000) {
      highBandMag += mag;
    }
  }

  const spectralCentroidHz = totalMag > 0 ? weightedSum / totalMag : 0;
  const highFreqRatio = totalMag > 0 ? highBandMag / totalMag : 0;
  const onsetSpikeScore = Math.max(
    0,
    Math.min(1, (rms - rollingBaselineRms * 1.15) * 3.5)
  );

  // Normalize RMS into practical mic speech/scream 0..1 scale (speech ~0.06-0.18, shout/scream ~0.25-0.75)
  const scaledRms = Math.min(1, rms * 2.2);

  return {
    rmsEnergy: Number(scaledRms.toFixed(3)),
    peakAmplitude: Number(Math.min(1, peak).toFixed(3)),
    zeroCrossingRate: Number(Math.min(1, zcr).toFixed(3)),
    spectralCentroidHz: Math.round(spectralCentroidHz),
    highFreqRatio: Number(highFreqRatio.toFixed(3)),
    crestFactor: Number(Math.min(25, crestFactor).toFixed(2)),
    onsetSpikeScore: Number(onsetSpikeScore.toFixed(3)),
    durationMs,
  };
}

/**
 * Generates synthetic distress/normal acoustic presets & audible Web Audio test tones
 * so presenters can demonstrate scream/panic/keyword detection cleanly on stage.
 */
export function playSyntheticTestTone(preset: 'scream' | 'shouting' | 'normal'): void {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  const ctx = new AudioCtx();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);

  const now = ctx.currentTime;
  if (preset === 'scream') {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1650, now);
    osc.frequency.linearRampToValueAtTime(2450, now + 0.35);
    osc.frequency.linearRampToValueAtTime(1950, now + 0.7);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
    osc.start(now);
    osc.stop(now + 0.75);
  } else if (preset === 'shouting') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.linearRampToValueAtTime(880, now + 0.45);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc.start(now);
    osc.stop(now + 0.5);
  } else {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, now);
    gain.gain.setValueAtTime(0.04, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  const cleanupTimer = window.setTimeout(() => {
    if (ctx.state !== 'closed') {
      ctx.close().catch(() => {});
    }
  }, 1100);

  osc.onended = () => {
    window.clearTimeout(cleanupTimer);
    if (ctx.state !== 'closed') {
      ctx.close().catch(() => {});
    }
  };
}

export const SAMPLE_SCENARIOS: Record<
  'english_help' | 'hindi_bachao' | 'scream_acoustic' | 'panic_vocal' | 'normal_conversation',
  {
    label: string;
    transcript: string;
    features: AcousticFeatures;
    tonePreset: 'scream' | 'shouting' | 'normal';
  }
> = {
  english_help: {
    label: 'English Emergency ("Help me! Save me!")',
    transcript: 'Help me! Please save me!',
    features: {
      rmsEnergy: 0.74,
      peakAmplitude: 0.9,
      zeroCrossingRate: 0.22,
      spectralCentroidHz: 1850,
      highFreqRatio: 0.56,
      crestFactor: 3.9,
      onsetSpikeScore: 0.81,
      durationMs: 1500,
    },
    tonePreset: 'shouting',
  },
  hindi_bachao: {
    label: 'Hindi Emergency ("Bachao! Madad karo!")',
    transcript: 'Bachao! Madad karo!',
    features: {
      rmsEnergy: 0.81,
      peakAmplitude: 0.94,
      zeroCrossingRate: 0.27,
      spectralCentroidHz: 2150,
      highFreqRatio: 0.64,
      crestFactor: 4.3,
      onsetSpikeScore: 0.86,
      durationMs: 1500,
    },
    tonePreset: 'shouting',
  },
  scream_acoustic: {
    label: 'Non-Speech Scream (Acoustic Classifier Only)',
    transcript: '',
    features: {
      rmsEnergy: 0.89,
      peakAmplitude: 0.98,
      zeroCrossingRate: 0.41,
      spectralCentroidHz: 2780,
      highFreqRatio: 0.78,
      crestFactor: 5.4,
      onsetSpikeScore: 0.93,
      durationMs: 1500,
    },
    tonePreset: 'scream',
  },
  panic_vocal: {
    label: 'Panic Vocalization (Sudden Onset Spikes)',
    transcript: 'Leave me alone',
    features: {
      rmsEnergy: 0.69,
      peakAmplitude: 0.91,
      zeroCrossingRate: 0.31,
      spectralCentroidHz: 1920,
      highFreqRatio: 0.58,
      crestFactor: 4.9,
      onsetSpikeScore: 0.88,
      durationMs: 1500,
    },
    tonePreset: 'scream',
  },
  normal_conversation: {
    label: 'Ordinary Conversation ("Can you help me with slides?")',
    transcript: 'Can you help me with my presentation slides?',
    features: {
      rmsEnergy: 0.22,
      peakAmplitude: 0.34,
      zeroCrossingRate: 0.09,
      spectralCentroidHz: 530,
      highFreqRatio: 0.14,
      crestFactor: 1.8,
      onsetSpikeScore: 0.12,
      durationMs: 1500,
    },
    tonePreset: 'normal',
  },
};
