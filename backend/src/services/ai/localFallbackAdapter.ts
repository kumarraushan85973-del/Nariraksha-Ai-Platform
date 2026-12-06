import type {
  AiAnalysisResult,
  AiAnalyzeInput,
  AiProviderAdapter,
  AiProviderHealth,
  AudioClassificationResult,
  KeywordMatchResult,
} from './types';

export const SAFETY_DISCLAIMER =
  'AI detection is probabilistic and assists personal safety workflows; it is not a guaranteed emergency diagnosis. Manual SOS remains available at all times.';

export class LocalFallbackAdapter implements AiProviderAdapter {
  public readonly id = 'local_fallback' as const;
  public readonly name = 'Local On-Device AI Engine (DSP + Bilingual Rules)';

  isConfigured(): boolean {
    return true;
  }

  async checkHealth(): Promise<AiProviderHealth> {
    return {
      id: this.id,
      name: this.name,
      configured: true,
      status: 'healthy',
      latencyMs: 2,
      message: 'On-device keyword & acoustic DSP classifier operational (offline-capable).',
      capabilities: {
        textIntent: true,
        speechToText: false,
        audioClassification: true,
        hindiAndEnglish: true,
      },
    };
  }

  async analyze(
    input: AiAnalyzeInput,
    localBaseline: {
      keywordResult: KeywordMatchResult;
      audioResult: AudioClassificationResult;
    }
  ): Promise<AiAnalysisResult> {
    const start = Date.now();
    const { keywordResult, audioResult } = localBaseline;
    const hasSpokenTranscript = input.transcript.trim().length > 0;

    let combinedConfidence = 0;
    let effectiveCategory = audioResult.soundCategory;
    const reasons: string[] = [];

    if (keywordResult.benignSuppressed) {
      combinedConfidence = Math.min(0.25, audioResult.distressScore * 0.4);
      effectiveCategory = 'speech_normal';
      reasons.push(keywordResult.suppressionReason || 'Benign conversation suppressed.');
    } else if (keywordResult.matchedKeyword && audioResult.soundCategory !== 'ambient_noise') {
      // Synergy between emergency keyword + elevated acoustic distress
      const boost = audioResult.distressScore >= 0.45 ? 0.08 : 0;
      combinedConfidence = Math.min(
        0.99,
        Math.max(keywordResult.keywordConfidence, audioResult.distressScore) + boost
      );
      reasons.push(
        `Emergency keyword "${keywordResult.matchedKeyword}" detected (${Math.round(keywordResult.keywordConfidence * 100)}%).`
      );
      reasons.push(audioResult.explanation);
    } else if (keywordResult.matchedKeyword) {
      combinedConfidence = keywordResult.keywordConfidence;
      reasons.push(`Emergency keyword "${keywordResult.matchedKeyword}" detected.`);
    } else if (input.keywordOnlyMode) {
      combinedConfidence = Math.min(0.3, audioResult.distressScore * 0.4);
      effectiveCategory = hasSpokenTranscript ? 'speech_normal' : audioResult.soundCategory;
      reasons.push('Keyword-only mode active: spoken audio did not match any set emergency keyword.');
    } else if (hasSpokenTranscript) {
      // Spoken words that do not match any set keyword must not trigger SOS
      combinedConfidence = Math.min(0.35, audioResult.distressScore * 0.45);
      effectiveCategory = 'speech_normal';
      reasons.push('Spoken words did not match any set emergency keyword; SOS not triggered.');
    } else {
      combinedConfidence = audioResult.distressScore;
      reasons.push(audioResult.explanation);
    }

    const confidence = Number(combinedConfidence.toFixed(3));
    const isEmergency = input.keywordOnlyMode
      ? Boolean(keywordResult.matchedKeyword) && confidence >= input.threshold
      : confidence >= input.threshold;

    return {
      detectedKeyword: keywordResult.matchedKeyword,
      allKeywordMatches: keywordResult.allMatches,
      soundCategory: effectiveCategory,
      confidence,
      threshold: input.threshold,
      isEmergency,
      providerUsed: this.id,
      fallbackUsed: false,
      latencyMs: Math.max(1, Date.now() - start),
      transcriptUsed: input.transcript,
      reasoning: reasons.join(' '),
      disclaimer: SAFETY_DISCLAIMER,
    };
  }
}
