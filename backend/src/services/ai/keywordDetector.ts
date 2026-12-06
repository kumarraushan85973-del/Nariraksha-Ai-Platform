import type { KeywordMatchResult } from './types';

interface KeywordRule {
  phrase: string;
  weight: number;
  lang: 'en' | 'hi';
}

const CORE_EMERGENCY_RULES: KeywordRule[] = [
  // English high-priority emergency phrases
  { phrase: 'save me', weight: 0.92, lang: 'en' },
  { phrase: 'help me', weight: 0.88, lang: 'en' },
  { phrase: 'please help', weight: 0.86, lang: 'en' },
  { phrase: 'emergency', weight: 0.87, lang: 'en' },
  { phrase: 'call police', weight: 0.94, lang: 'en' },
  { phrase: 'leave me alone', weight: 0.89, lang: 'en' },
  { phrase: 'stop following me', weight: 0.93, lang: 'en' },
  { phrase: 'dont touch me', weight: 0.94, lang: 'en' },
  { phrase: "don't touch me", weight: 0.94, lang: 'en' },
  { phrase: 'help', weight: 0.74, lang: 'en' },
  { phrase: 'danger', weight: 0.78, lang: 'en' },
  { phrase: 'sos', weight: 0.85, lang: 'en' },

  // Hindi / Hinglish (Romanized + Devanagari)
  { phrase: 'bachao', weight: 0.95, lang: 'hi' },
  { phrase: 'bachao mujhe', weight: 0.97, lang: 'hi' },
  { phrase: 'madad karo', weight: 0.93, lang: 'hi' },
  { phrase: 'meri madad karo', weight: 0.95, lang: 'hi' },
  { phrase: 'madad', weight: 0.82, lang: 'hi' },
  { phrase: 'chhodo mujhe', weight: 0.94, lang: 'hi' },
  { phrase: 'police bulao', weight: 0.95, lang: 'hi' },
  { phrase: 'khatra', weight: 0.82, lang: 'hi' },
  { phrase: 'बचाओ', weight: 0.96, lang: 'hi' },
  { phrase: 'मुझे बचाओ', weight: 0.97, lang: 'hi' },
  { phrase: 'मदद करो', weight: 0.94, lang: 'hi' },
  { phrase: 'मदद', weight: 0.83, lang: 'hi' },
  { phrase: 'छोड़ो मुझे', weight: 0.95, lang: 'hi' },
  { phrase: 'पुलिस बुलाओ', weight: 0.95, lang: 'hi' },
];

// Ordinary conversational patterns where words like "help" or "emergency" are benign
const BENIGN_CONTEXT_PATTERNS: RegExp[] = [
  /\bcan you help me with\b/i,
  /\bhelp me (find|check|write|read|solve|understand|learn|cook|open|install|configure)\b/i,
  /\bhelp (desk|page|menu|center|button|section|document|file)\b/i,
  /\b(homework|assignment|tutorial|recipe|slides|presentation|code)\b/i,
  /\bemergency (exit|number|drill|light|contact list|settings|tab)\b/i,
  /\bno emergency\b/i,
  /\bnot an emergency\b/i,
  /\bjust kidding\b/i,
  /\bmovie\b.*\b(help|emergency|scream)\b/i,
  /\bमदद चाहिए (पढ़ाई|होमवर्क|प्रोजेक्ट)\b/i,
];

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectEmergencyKeywords(
  transcript: string,
  customKeywords: string[] = [],
  options?: { customKeywordsOnly?: boolean }
): KeywordMatchResult {
  const normalized = normalizeText(transcript);
  if (!normalized) {
    return {
      matchedKeyword: null,
      allMatches: [],
      languageHint: 'unknown',
      keywordConfidence: 0,
      benignSuppressed: false,
    };
  }

  const customRules: KeywordRule[] = customKeywords
    .map((k) => normalizeText(k))
    .filter((k) => k.length >= 2)
    .map((phrase) => ({
      phrase,
      weight: 0.9,
      lang: (/[\u0900-\u097F]/.test(phrase) ? 'hi' : 'en') as 'en' | 'hi',
    }));

  const combinedRules: KeywordRule[] = options?.customKeywordsOnly
    ? customRules
    : [...CORE_EMERGENCY_RULES, ...customRules];

  const matched: KeywordRule[] = [];
  for (const rule of combinedRules) {
    // Match whole phrase boundaries for ASCII; substring for Devanagari
    const isDevanagari = /[\u0900-\u097F]/.test(rule.phrase);
    let found = false;
    if (isDevanagari) {
      found = normalized.includes(rule.phrase);
    } else {
      const escaped = rule.phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'i');
      found = regex.test(normalized);
    }
    if (found) {
      matched.push(rule);
    }
  }

  if (matched.length === 0) {
    return {
      matchedKeyword: null,
      allMatches: [],
      languageHint: /[\u0900-\u097F]/.test(normalized) ? 'hi' : 'en',
      keywordConfidence: 0,
      benignSuppressed: false,
    };
  }

  // Sort highest weight first, deduplicate phrase strings
  matched.sort((a, b) => b.weight - a.weight);
  const uniquePhrases = Array.from(new Set(matched.map((m) => m.phrase)));
  const topMatch = matched[0];

  // Check benign conversational context unless an extreme distress phrase like "bachao" or "save me" was yelled repeatedly
  const benignPattern = BENIGN_CONTEXT_PATTERNS.find((rx) => rx.test(transcript));
  const hasHighRiskHindiOrUrgency =
    uniquePhrases.some((p) => ['bachao', 'bachao mujhe', 'बचाओ', 'call police', 'dont touch me', "don't touch me"].includes(p)) ||
    (transcript.match(/!/g)?.length ?? 0) >= 2;

  let confidence = topMatch.weight;
  if (uniquePhrases.length > 1) {
    confidence = Math.min(0.98, confidence + 0.04 * (uniquePhrases.length - 1));
  }

  let benignSuppressed = false;
  let suppressionReason: string | undefined;

  if (benignPattern && !hasHighRiskHindiOrUrgency) {
    confidence = Math.min(confidence * 0.28, 0.25);
    benignSuppressed = true;
    suppressionReason = 'Ordinary conversational phrasing detected; suppressed potential false alarm.';
  }

  const langs = new Set(matched.map((m) => m.lang));
  const languageHint = langs.size > 1 ? 'mixed' : topMatch.lang;

  return {
    matchedKeyword: benignSuppressed ? null : topMatch.phrase,
    allMatches: uniquePhrases,
    languageHint,
    keywordConfidence: Number(confidence.toFixed(3)),
    benignSuppressed,
    suppressionReason,
  };
}
