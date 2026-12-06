import { logger } from '../../config/logger';
import { classifyAcousticDistress } from './audioClassifier';
import { CustomHttpAiAdapter } from './customHttpAdapter';
import { GeminiAdapter } from './geminiAdapter';
import { detectEmergencyKeywords } from './keywordDetector';
import { LocalFallbackAdapter } from './localFallbackAdapter';
import { OpenAiAdapter } from './openaiAdapter';
import type {
  AiAnalysisResult,
  AiAnalyzeInput,
  AiProviderAdapter,
  AiProviderHealth,
  AiProviderId,
} from './types';

class AiOrchestrator {
  private adapters: Record<AiProviderId, AiProviderAdapter>;
  private localAdapter: LocalFallbackAdapter;

  constructor() {
    this.localAdapter = new LocalFallbackAdapter();
    this.adapters = {
      local_fallback: this.localAdapter,
      gemini: new GeminiAdapter(),
      openai: new OpenAiAdapter(),
      custom_http: new CustomHttpAiAdapter(),
    };
  }

  getAdapter(id: AiProviderId): AiProviderAdapter {
    return this.adapters[id] || this.localAdapter;
  }

  async getAllHealth(): Promise<AiProviderHealth[]> {
    return Promise.all(Object.values(this.adapters).map((adapter) => adapter.checkHealth()));
  }

  async getProviderHealth(id: AiProviderId): Promise<AiProviderHealth> {
    return this.getAdapter(id).checkHealth();
  }

  async analyze(input: AiAnalyzeInput): Promise<AiAnalysisResult> {
    // Stage 1: Always run local acoustic + bilingual keyword pipeline first (fast, private, offline-safe)
    const keywordResult = detectEmergencyKeywords(input.transcript, input.customKeywords, {
      customKeywordsOnly: input.customKeywordsOnly,
    });
    const audioResult = classifyAcousticDistress(input.acousticFeatures);
    const localBaseline = { keywordResult, audioResult };

    const enforceKeywordOnly = (result: AiAnalysisResult): AiAnalysisResult => {
      if (input.keywordOnlyMode && !result.detectedKeyword) {
        return {
          ...result,
          isEmergency: false,
          confidence: Math.min(result.confidence, 0.35),
          soundCategory: input.transcript.trim() ? 'speech_normal' : result.soundCategory,
        };
      }
      return result;
    };

    const chosen = this.getAdapter(input.preferredProvider);
    if (chosen.id === 'local_fallback') {
      return enforceKeywordOnly(await this.localAdapter.analyze(input, localBaseline));
    }

    if (!chosen.isConfigured()) {
      const fallbackResult = await this.localAdapter.analyze(input, localBaseline);
      return enforceKeywordOnly({
        ...fallbackResult,
        fallbackUsed: true,
        fallbackReason: `Provider "${chosen.id}" is not configured (missing API key/endpoint); safely fell back to local on-device AI.`,
      });
    }

    try {
      const cloudResult = await chosen.analyze(input, localBaseline);
      return enforceKeywordOnly(cloudResult);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unknown provider error';
      logger.warn('ai', `AI provider ${chosen.id} failed; falling back to local engine`, { reason });
      const fallbackResult = await this.localAdapter.analyze(input, localBaseline);
      return enforceKeywordOnly({
        ...fallbackResult,
        fallbackUsed: true,
        fallbackReason: `Cloud provider "${chosen.id}" failed (${reason}); safely fell back to local on-device AI.`,
      });
    }
  }
}

export const aiOrchestrator = new AiOrchestrator();
