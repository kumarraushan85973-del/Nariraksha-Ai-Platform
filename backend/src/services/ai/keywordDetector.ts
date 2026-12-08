import type { KeywordMatchResult } from './types';

interface KeywordRule {
  phrase: string;
  weight: number;
  lang: 'en' | 'hi';
  isDevanagari: boolean;
  regex?: RegExp;
}

function compileRule(phrase: string, weight: number, lang: 'en' | 'hi'): KeywordRule {
  const isDevanagari = /[\u0900-\u097F]/.test(phrase);
  if (isDevanagari) {
    return { phrase, weight, lang, isDevanagari: true };
  }
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    phrase,
    weight,
    lang,
    isDevanagari: false,
    regex: new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'i'),
  };
}

const CORE_EMERGENCY_RULES: KeywordRule[] = [
  // English high-priority emergency phrases
  compileRule('save me', 0.92, 'en'),
  compileRule('help me', 0.88, 'en'),
  compileRule('please help', 0.86, 'en'),
  compileRule('emergency', 0.87, 'en'),
  compileRule('call police', 0.94, 'en'),
  compileRule('leave me alone', 0.89, 'en'),
  compileRule('stop following me', 0.93, 'en'),
  compileRule('dont touch me', 0.94, 'en'),
  compileRule("don't touch me", 0.94, 'en'),
  compileRule('help', 0.74, 'en'),
  compileRule('danger', 0.78, 'en'),
  compileRule('sos', 0.85, 'en'),

  // Hindi / Hinglish (Romanized + Devanagari)
  compileRule('bachao', 0.95, 'hi'),
  compileRule('bachao mujhe', 0.97, 'hi'),
  compileRule('madad karo', 0.93, 'hi'),
  compileRule('meri madad karo', 0.95, 'hi'),
  compileRule('madad', 0.82, 'hi'),
  compileRule('chhodo mujhe', 0.94, 'hi'),
  compileRule('police bulao', 0.95, 'hi'),
  compileRule('khatra', 0.82, 'hi'),
  compileRule('बचाओ', 0.96, 'hi'),
  compileRule('मुझे बचाओ', 0.97, 'hi'),
  compileRule('मदद करो', 0.94, 'hi'),
  compileRule('मदद', 0.83, 'hi'),
  compileRule('छोड़ो मुझे', 0.95, 'hi'),
  compileRule('पुलिस बुलाओ', 0.95, 'hi'),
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
    .map((phrase) => compileRule(phrase, 0.9, /[\u0900-\u097F]/.test(phrase) ? 'hi' : 'en'));

  const combinedRules: KeywordRule[] = options?.customKeywordsOnly
    ? customRules
    : [...CORE_EMERGENCY_RULES, ...customRules];

  const matched: KeywordRule[] = [];
  for (const rule of combinedRules) {
    // Match whole phrase boundaries for ASCII; substring for Devanagari
    const found = rule.isDevanagari
      ? normalized.includes(rule.phrase)
      : Boolean(rule.regex?.test(normalized));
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
