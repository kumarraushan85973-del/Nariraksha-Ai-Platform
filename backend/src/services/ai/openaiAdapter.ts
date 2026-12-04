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

interface OpenAiAnalysisJson {
  isEmergency?: boolean;
  confidence?: number;
  soundCategory?: SoundCategory;
  detectedKeyword?: string | null;
  reasoning?: string;
}

export class OpenAiAdapter implements AiProviderAdapter {
  public readonly id = 'openai' as const;
  public readonly name = 'OpenAI (GPT + Whisper) Adapter';

  isConfigured(): boolean {
    return Boolean(env.openaiApiKey && env.openaiApiKey.trim().length > 10);
  }

  async checkHealth(): Promise<AiProviderHealth> {
    if (!this.isConfigured()) {
      return {
        id: this.id,
        name: this.name,
        configured: false,
        status: 'not_configured',
        message: 'OPENAI_API_KEY is not set in backend environment variables.',
        capabilities: {
          textIntent: true,
          speechToText: true,
          audioClassification: false,
          hindiAndEnglish: true,
        },
      };
    }

    const start = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.aiRequestTimeoutMs);

    try {
      const response = await fetch('https://api.openai.com/v1/models', {
        method: 'GET',
        headers: { Authorization: `Bearer ${env.openaiApiKey}` },
        signal: controller.signal,
      });
      const latencyMs = Date.now() - start;

      if (response.status === 429) {
        return {
          id: this.id,
          name: this.name,
          configured: true,
          status: 'rate_limited',
          latencyMs,
          message: 'OpenAI API rate limit reached (HTTP 429).',
          capabilities: { textIntent: true, speechToText: true, audioClassification: false, hindiAndEnglish: true },
        };
      }

      if (!response.ok) {
        return {
          id: this.id,
          name: this.name,
          configured: true,
          status: 'degraded',
          latencyMs,
          message: `OpenAI API returned HTTP ${response.status}.`,
          capabilities: { textIntent: true, speechToText: true, audioClassification: false, hindiAndEnglish: true },
        };
      }

      return {
        id: this.id,
        name: this.name,
        configured: true,
        status: 'healthy',
        latencyMs,
        message: `Connected to OpenAI (${env.openaiModel} / ${env.openaiWhisperModel}).`,
        capabilities: { textIntent: true, speechToText: true, audioClassification: false, hindiAndEnglish: true },
      };
    } catch (err) {
      return {
        id: this.id,
        name: this.name,
        configured: true,
        status: 'unreachable',
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'Network failure reaching OpenAI API.',
        capabilities: { textIntent: true, speechToText: true, audioClassification: false, hindiAndEnglish: true },
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async transcribeWithWhisper(audioBase64Wav: string, language: 'en' | 'hi' | 'bilingual'): Promise<string> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.aiRequestTimeoutMs);

    try {
      const audioBytes = Buffer.from(audioBase64Wav, 'base64');
      const form = new FormData();
      const blob = new Blob([audioBytes], { type: 'audio/wav' });
      form.append('file', blob, 'segment.wav');
      form.append('model', env.openaiWhisperModel);
      if (language === 'en' || language === 'hi') {
        form.append('language', language);
      }

      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.openaiApiKey}` },
        body: form,
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`OPENAI_WHISPER_HTTP_${res.status}`);
      }
      const data = (await res.json()) as { text?: string };
      return data.text || '';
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
      throw new Error('OPENAI_NOT_CONFIGURED');
    }

    const start = Date.now();
    let transcriptToAnalyze = input.transcript;

    // Privacy safeguard: only upload WAV audio to Whisper if user explicitly enabled consentCloudAudio
    if (input.consentCloudAudio && input.audioBase64Wav && !transcriptToAnalyze.trim()) {
      transcriptToAnalyze = await this.transcribeWithWhisper(input.audioBase64Wav, input.language);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.aiRequestTimeoutMs);

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openaiApiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: env.openaiModel,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You are NariRaksha AI emergency intent evaluator. Respond strictly in JSON with keys: isEmergency (boolean), confidence (0..1), soundCategory ("scream"|"shouting"|"panic_vocal"|"speech_normal"|"ambient_noise"), detectedKeyword (string|null), reasoning (string). Do not flag ordinary conversation.',
            },
            {
              role: 'user',
              content: JSON.stringify({
                transcript: transcriptToAnalyze,
                language: input.language,
                customKeywords: input.customKeywords,
                acousticFeatures: input.acousticFeatures,
                localBaseline: {
                  keyword: localBaseline.keywordResult.matchedKeyword,
                  soundCategory: localBaseline.audioResult.soundCategory,
                  distressScore: localBaseline.audioResult.distressScore,
                },
              }),
            },
          ],
        }),
      });

      if (response.status === 429) {
        throw new Error('OPENAI_RATE_LIMITED');
      }
      if (!response.ok) {
        throw new Error(`OPENAI_HTTP_${response.status}`);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error('OPENAI_EMPTY_RESPONSE');
      }

      const parsed = JSON.parse(content) as OpenAiAnalysisJson;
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
        transcriptUsed: transcriptToAnalyze,
        reasoning: parsed.reasoning || 'Evaluated by OpenAI safety classifier.',
        disclaimer: SAFETY_DISCLAIMER,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
