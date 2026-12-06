import { env } from '../../config/env';
import { isValidHttpUrl } from '../../utils/security';
import { SAFETY_DISCLAIMER } from './localFallbackAdapter';
import {
  type AiAnalysisResult,
  type AiAnalyzeInput,
  type AiProviderAdapter,
  type AiProviderHealth,
  type AudioClassificationResult,
  type KeywordMatchResult,
  normalizeCloudAiResult,
  type SoundCategory,
} from './types';

export class CustomHttpAiAdapter implements AiProviderAdapter {
  public readonly id = 'custom_http' as const;
  public readonly name = 'Custom External AI / Audio Classifier Endpoint';

  isConfigured(): boolean {
    return isValidHttpUrl(env.customAiEndpoint);
  }

  async checkHealth(): Promise<AiProviderHealth> {
    if (!this.isConfigured()) {
      return {
        id: this.id,
        name: this.name,
        configured: false,
        status: 'not_configured',
        message: 'CUSTOM_AI_ENDPOINT is not configured in backend environment variables.',
        capabilities: {
          textIntent: true,
          speechToText: true,
          audioClassification: true,
          hindiAndEnglish: true,
        },
      };
    }

    const start = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.aiRequestTimeoutMs);

    try {
      const healthUrl = env.customAiEndpoint.replace(/\/$/, '') + '/health';
      const headers: Record<string, string> = {};
      if (env.customAiApiKey) {
        headers.Authorization = `Bearer ${env.customAiApiKey}`;
      }
      const res = await fetch(healthUrl, { method: 'GET', headers, signal: controller.signal });
      const latencyMs = Date.now() - start;

      return {
        id: this.id,
        name: this.name,
        configured: true,
        status: res.ok ? 'healthy' : 'degraded',
        latencyMs,
        message: res.ok
          ? 'Custom AI service responded healthy.'
          : `Custom AI endpoint returned HTTP ${res.status}.`,
        capabilities: { textIntent: true, speechToText: true, audioClassification: true, hindiAndEnglish: true },
      };
    } catch (err) {
      return {
        id: this.id,
        name: this.name,
        configured: true,
        status: 'unreachable',
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'Unable to reach custom AI endpoint.',
        capabilities: { textIntent: true, speechToText: true, audioClassification: true, hindiAndEnglish: true },
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async analyze(
    input: AiAnalyzeInput,
    localBaseline: {
      keywordResult: KeywordMatchResult;
      audioResult: AudioClassificationResult;
    }
  ): Promise<AiAnalysisResult> {
    if (!this.isConfigured()) {
      throw new Error('CUSTOM_AI_NOT_CONFIGURED');
    }

    const start = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.aiRequestTimeoutMs);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (env.customAiApiKey) {
        headers.Authorization = `Bearer ${env.customAiApiKey}`;
      }

      const bodyPayload: Record<string, unknown> = {
        transcript: input.transcript,
        language: input.language,
        acousticFeatures: input.acousticFeatures,
        customKeywords: input.customKeywords,
      };
      if (input.consentCloudAudio && input.audioBase64Wav) {
        bodyPayload.audioBase64Wav = input.audioBase64Wav;
      }

      const res = await fetch(env.customAiEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });

      if (res.status === 429) {
        throw new Error('CUSTOM_AI_RATE_LIMITED');
      }
      if (!res.ok) {
        throw new Error(`CUSTOM_AI_HTTP_${res.status}`);
      }

      const data = (await res.json()) as {
        confidence?: number;
        soundCategory?: SoundCategory;
        detectedKeyword?: string | null;
        isEmergency?: boolean;
        reasoning?: string;
        transcript?: string;
      };

      return normalizeCloudAiResult({
        providerUsed: this.id,
        input,
        localBaseline,
        parsed: data,
        defaultReasoning: 'Evaluated by custom external AI endpoint.',
        disclaimer: SAFETY_DISCLAIMER,
        latencyMs: Date.now() - start,
      });
    } finally {
      clearTimeout(timeout);
    }
  }
}
