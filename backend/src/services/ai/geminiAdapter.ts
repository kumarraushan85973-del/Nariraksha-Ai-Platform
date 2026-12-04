import { env } from '../../config/env';
import { SAFETY_DISCLAIMER } from './localFallbackAdapter';
import type {
  AiAnalysisResult,
  AiAnalyzeInput,
  AiProviderAdapter,
  AiProviderHealth,
  AudioClassificationResult,
  KeywordMatchResult,
  SoundCategory,
} from './types';

interface GeminiStructuredOutput {
  isEmergency?: boolean;
  confidence?: number;
  soundCategory?: SoundCategory;
  detectedKeyword?: string | null;
  transcript?: string;
  reasoning?: string;
}

export class GeminiAdapter implements AiProviderAdapter {
  public readonly id = 'gemini' as const;
  public readonly name = 'Google Gemini AI Adapter';

  isConfigured(): boolean {
    return Boolean(env.geminiApiKey && env.geminiApiKey.trim().length > 10);
  }

  async checkHealth(): Promise<AiProviderHealth> {
    if (!this.isConfigured()) {
      return {
        id: this.id,
        name: this.name,
        configured: false,
        status: 'not_configured',
        message: 'GEMINI_API_KEY is not set in backend environment variables.',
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
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel)}?key=${encodeURIComponent(env.geminiApiKey)}`;
      const response = await fetch(url, { method: 'GET', signal: controller.signal });
      const latencyMs = Date.now() - start;

      if (response.status === 429) {
        return {
          id: this.id,
          name: this.name,
          configured: true,
          status: 'rate_limited',
          latencyMs,
          message: 'Gemini API rate limit reached (HTTP 429).',
          capabilities: { textIntent: true, speechToText: true, audioClassification: true, hindiAndEnglish: true },
        };
      }

      if (!response.ok) {
        return {
          id: this.id,
          name: this.name,
          configured: true,
          status: 'degraded',
          latencyMs,
          message: `Gemini API returned HTTP ${response.status}.`,
          capabilities: { textIntent: true, speechToText: true, audioClassification: true, hindiAndEnglish: true },
        };
      }

      return {
        id: this.id,
        name: this.name,
        configured: true,
        status: 'healthy',
        latencyMs,
        message: `Connected to Gemini model ${env.geminiModel}.`,
        capabilities: { textIntent: true, speechToText: true, audioClassification: true, hindiAndEnglish: true },
      };
    } catch (err) {
      return {
        id: this.id,
        name: this.name,
        configured: true,
        status: 'unreachable',
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'Network failure reaching Gemini API.',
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
      throw new Error('GEMINI_NOT_CONFIGURED');
    }

    const start = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.aiRequestTimeoutMs);

    try {
      const parts: Array<Record<string, unknown>> = [
        {
          text: [
            'You are NariRaksha AI safety classifier evaluating potential women safety distress.',
            'Analyze the transcript (English/Hindi/Hinglish) and acoustic telemetry.',
            'Avoid triggering false emergencies on ordinary friendly conversation.',
            'Return strict JSON with keys: isEmergency (boolean), confidence (0..1 number), soundCategory ("scream"|"shouting"|"panic_vocal"|"speech_normal"|"ambient_noise"), detectedKeyword (string or null), transcript (string), reasoning (short string).',
            `Language mode: ${input.language}`,
            `Transcript: "${input.transcript}"`,
            `Custom keywords: ${JSON.stringify(input.customKeywords)}`,
            `Acoustic features: ${JSON.stringify(input.acousticFeatures)}`,
            `Local DSP baseline: ${JSON.stringify({
              keyword: localBaseline.keywordResult.matchedKeyword,
              soundCategory: localBaseline.audioResult.soundCategory,
              distressScore: localBaseline.audioResult.distressScore,
            })}`,
          ].join('\n'),
        },
      ];

      // Privacy safeguard: only attach raw audio if user explicitly consented
      if (input.consentCloudAudio && input.audioBase64Wav) {
        parts.push({
          inlineData: {
            mimeType: 'audio/wav',
            data: input.audioBase64Wav,
          },
        });
      }

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      });

      if (response.status === 429) {
        throw new Error('GEMINI_RATE_LIMITED');
      }
      if (!response.ok) {
        throw new Error(`GEMINI_HTTP_${response.status}`);
      }

      const payload = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };

      const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        throw new Error('GEMINI_EMPTY_RESPONSE');
      }

      const parsed = JSON.parse(rawText) as GeminiStructuredOutput;
      const confidence = Math.max(0, Math.min(1, Number(parsed.confidence ?? localBaseline.audioResult.distressScore)));
      const validCategories: SoundCategory[] = [
        'scream',
        'shouting',
        'panic_vocal',
        'speech_normal',
        'ambient_noise',
      ];
      const soundCategory = validCategories.includes(parsed.soundCategory as SoundCategory)
        ? (parsed.soundCategory as SoundCategory)
        : localBaseline.audioResult.soundCategory;

      return {
        detectedKeyword: parsed.detectedKeyword ?? localBaseline.keywordResult.matchedKeyword,
        allKeywordMatches: localBaseline.keywordResult.allMatches,
        soundCategory,
        confidence: Number(confidence.toFixed(3)),
        threshold: input.threshold,
        isEmergency: confidence >= input.threshold && Boolean(parsed.isEmergency ?? true),
        providerUsed: this.id,
        fallbackUsed: false,
        latencyMs: Date.now() - start,
        transcriptUsed: parsed.transcript || input.transcript,
        reasoning: parsed.reasoning || 'Evaluated by Google Gemini safety classifier.',
        disclaimer: SAFETY_DISCLAIMER,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
