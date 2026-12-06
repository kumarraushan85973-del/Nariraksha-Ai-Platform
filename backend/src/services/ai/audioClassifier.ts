import type { AcousticFeatures, AudioClassificationResult, SoundCategory } from './types';

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function clamp(v: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Local acoustic distress classifier combining DSP features:
 * - RMS loudness & peak amplitude
 * - Spectral centroid (screams shift energy > 1400 Hz)
 * - High-frequency energy ratio (1000-4000 Hz)
 * - Zero-crossing rate (noisy/strident vocalization)
 * - Crest factor & onset spike score (sudden panic bursts)
 */
export function classifyAcousticDistress(features: AcousticFeatures): AudioClassificationResult {
  const rms = clamp(features.rmsEnergy);
  const peak = clamp(features.peakAmplitude);
  const zcr = clamp(features.zeroCrossingRate);
  const centroidNorm = clamp((features.spectralCentroidHz - 300) / 3200);
  const highFreq = clamp(features.highFreqRatio);
  const onset = clamp(features.onsetSpikeScore);
  const crestNorm = clamp((features.crestFactor - 1.2) / 6);

  // If virtually silent / ambient background noise
  if (rms < 0.08 && peak < 0.15) {
    return {
      soundCategory: 'ambient_noise',
      distressScore: Number((rms * 0.6).toFixed(3)),
      classProbabilities: {
        scream: 0.02,
        shouting: 0.03,
        panic_vocal: 0.03,
        speech_normal: 0.12,
        ambient_noise: 0.8,
      },
      explanation: 'Low acoustic energy consistent with ambient background noise.',
    };
  }

  // Raw logit scores for each acoustic event class
  const screamLogit =
    -2.7 +
    3.1 * rms +
    2.4 * centroidNorm +
    1.8 * highFreq +
    1.2 * zcr +
    0.8 * onset;

  const shoutingLogit =
    -2.1 +
    2.8 * rms +
    1.1 * centroidNorm +
    1.0 * highFreq +
    1.1 * onset +
    0.5 * crestNorm;

  const panicLogit =
    -2.2 +
    2.0 * rms +
    1.6 * onset +
    1.5 * crestNorm +
    1.2 * zcr +
    0.9 * highFreq;

  const normalSpeechLogit =
    0.8 +
    1.2 * clamp(1 - Math.abs(rms - 0.28) * 3) +
    1.1 * clamp(1 - centroidNorm) -
    1.8 * onset -
    1.5 * highFreq;

  const ambientLogit = -1.5 + 3.0 * clamp(1 - rms * 4);

  const rawScores: Record<SoundCategory, number> = {
    scream: sigmoid(screamLogit),
    shouting: sigmoid(shoutingLogit),
    panic_vocal: sigmoid(panicLogit),
    speech_normal: sigmoid(normalSpeechLogit),
    ambient_noise: sigmoid(ambientLogit),
  };

  const sum = Object.values(rawScores).reduce((acc, v) => acc + v, 0) || 1;
  const probs: Record<SoundCategory, number> = {
    scream: Number((rawScores.scream / sum).toFixed(3)),
    shouting: Number((rawScores.shouting / sum).toFixed(3)),
    panic_vocal: Number((rawScores.panic_vocal / sum).toFixed(3)),
    speech_normal: Number((rawScores.speech_normal / sum).toFixed(3)),
    ambient_noise: Number((rawScores.ambient_noise / sum).toFixed(3)),
  };

  // Pick top category, preferring distress class only if raw signal exceeds baseline
  const entries = Object.entries(rawScores) as Array<[SoundCategory, number]>;
  entries.sort((a, b) => b[1] - a[1]);
  const topCategory = entries[0][0];

  const isExtremeScream =
    topCategory === 'scream' &&
    rms >= 0.8 &&
    peak >= 0.9 &&
    features.spectralCentroidHz >= 2200 &&
    highFreq >= 0.65 &&
    onset >= 0.78;

  let distressScore = clamp(
    Math.max(rawScores.scream, rawScores.shouting * 0.92, rawScores.panic_vocal * 0.9) *
      (rms >= 0.35 ? 1 : 0.72)
  );

  // Prevent normal speech or moderate mic loudness from crossing emergency threshold without a keyword
  if (!isExtremeScream) {
    distressScore = Math.min(distressScore, 0.56);
  }

  let explanation = 'Normal conversational speech spectral profile.';
  if (topCategory === 'scream') {
    explanation = `High-energy, high-frequency vocalization detected (RMS ${rms.toFixed(2)}, centroid ${Math.round(features.spectralCentroidHz)} Hz).`;
  } else if (topCategory === 'shouting') {
    explanation = `Elevated vocal amplitude with sharp onset consistent with shouting (RMS ${rms.toFixed(2)}).`;
  } else if (topCategory === 'panic_vocal') {
    explanation = `Irregular amplitude spikes and rapid vocal modulation suggesting distress (onset ${onset.toFixed(2)}).`;
  } else if (topCategory === 'ambient_noise') {
    explanation = 'Low-intensity background sound.';
  }

  return {
    soundCategory: topCategory,
    distressScore: Number(distressScore.toFixed(3)),
    classProbabilities: probs,
    explanation,
  };
}
