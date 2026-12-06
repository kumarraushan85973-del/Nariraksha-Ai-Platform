export type SoundCategory =
  | 'scream'
  | 'shouting'
  | 'panic_vocal'
  | 'speech_normal'
  | 'ambient_noise';

export type AiProviderId = 'local_fallback' | 'gemini' | 'openai' | 'custom_http';

export interface AcousticFeatures {
  rmsEnergy: number;          // 0..1 normalized RMS loudness
  peakAmplitude: number;      // 0..1 peak sample magnitude
  zeroCrossingRate: number;   // 0..1 fraction of sign changes
  spectralCentroidHz: number; // Hz center of mass of spectrum
  highFreqRatio: number;      // 0..1 energy in 1000-4000 Hz band
  crestFactor: number;        // peak / rms ratio
  onsetSpikeScore: number;    // 0..1 sudden onset rise relative to baseline
  durationMs: number;
}

export interface KeywordMatchResult {
  matchedKeyword: string | null;
  allMatches: string[];
  languageHint: 'en' | 'hi' | 'mixed' | 'unknown';
  keywordConfidence: number;
  benignSuppressed: boolean;
  suppressionReason?: string;
}

export interface AudioClassificationResult {
  soundCategory: SoundCategory;
  distressScore: number; // 0..1
  classProbabilities: Record<SoundCategory, number>;
  explanation: string;
}

export interface AiAnalyzeInput {
  transcript: string;
  language: 'en' | 'hi' | 'bilingual';
  acousticFeatures: AcousticFeatures;
  customKeywords: string[];
  threshold: number;
  preferredProvider: AiProviderId;
  consentCloudAudio: boolean;
  audioBase64Wav?: string;
  keywordOnlyMode?: boolean;
  customKeywordsOnly?: boolean;
}

export interface AiAnalysisResult {
  detectedKeyword: string | null;
  allKeywordMatches: string[];
  soundCategory: SoundCategory;
  confidence: number;
  threshold: number;
  isEmergency: boolean;
  providerUsed: AiProviderId;
  fallbackUsed: boolean;
  fallbackReason?: string;
  latencyMs: number;
  transcriptUsed: string;
  reasoning: string;
  disclaimer: string;
}

export interface AiProviderHealth {
  id: AiProviderId;
  name: string;
  configured: boolean;
  status: 'healthy' | 'not_configured' | 'degraded' | 'rate_limited' | 'unreachable';
  latencyMs?: number;
  message: string;
  capabilities: {
    textIntent: boolean;
    speechToText: boolean;
    audioClassification: boolean;
    hindiAndEnglish: boolean;
  };
}

export interface AiProviderAdapter {
  readonly id: AiProviderId;
  readonly name: string;
  isConfigured(): boolean;
  checkHealth(): Promise<AiProviderHealth>;
  analyze(
    input: AiAnalyzeInput,
    localBaseline: {
      keywordResult: KeywordMatchResult;
      audioResult: AudioClassificationResult;
    }
  ): Promise<AiAnalysisResult>;
}

const VALID_SOUND_CATEGORIES: SoundCategory[] = [
  'scream',
  'shouting',
  'panic_vocal',
  'speech_normal',
  'ambient_noise',
];

export function normalizeCloudAiResult(params: {
  providerUsed: AiProviderId;
  input: AiAnalyzeInput;
  localBaseline: {
    keywordResult: KeywordMatchResult;
    audioResult: AudioClassificationResult;
  };
  parsed: {
    isEmergency?: boolean;
    confidence?: number;
    soundCategory?: SoundCategory;
    detectedKeyword?: string | null;
    transcript?: string;
    reasoning?: string;
  };
  defaultReasoning: string;
  disclaimer: string;
  latencyMs: number;
}): AiAnalysisResult {
  const rawConfidence = Number(
    params.parsed.confidence ?? params.localBaseline.audioResult.distressScore
  );
  const clamped = Number.isFinite(rawConfidence)
    ? Math.max(0, Math.min(1, rawConfidence))
    : params.localBaseline.audioResult.distressScore;

  const soundCategory = VALID_SOUND_CATEGORIES.includes(
    params.parsed.soundCategory as SoundCategory
  )
    ? (params.parsed.soundCategory as SoundCategory)
    : params.localBaseline.audioResult.soundCategory;

  return {
    detectedKeyword:
      params.parsed.detectedKeyword ?? params.localBaseline.keywordResult.matchedKeyword,
    allKeywordMatches: params.localBaseline.keywordResult.allMatches,
    soundCategory,
    confidence: Number(clamped.toFixed(3)),
    threshold: params.input.threshold,
    isEmergency: clamped >= params.input.threshold && Boolean(params.parsed.isEmergency ?? true),
    providerUsed: params.providerUsed,
    fallbackUsed: false,
    latencyMs: params.latencyMs,
    transcriptUsed: params.parsed.transcript || params.input.transcript,
    reasoning: params.parsed.reasoning || params.defaultReasoning,
    disclaimer: params.disclaimer,
  };
}
