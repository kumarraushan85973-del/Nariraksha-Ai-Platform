import crypto from 'node:crypto';
import path from 'node:path';

const ALLOWED_MEDIA_BASE_TYPES = new Set([
  'video/webm',
  'video/mp4',
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
]);

/**
 * Compares two strings in constant time using SHA-256 digests so lengths are never leaked.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Validates that a configured endpoint or webhook URL uses HTTP or HTTPS.
 */
export function isValidHttpUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validates uploaded SOS evidence MIME types against an explicit audio/video allowlist.
 * Blocks active web content types (e.g. text/html, image/svg+xml) that could cause XSS.
 */
export function isAllowedMediaMimeType(mimeType: string): boolean {
  if (!mimeType || typeof mimeType !== 'string') return false;
  const parts = mimeType.split(';').map((p) => p.trim().toLowerCase());
  const baseType = parts[0];
  if (!ALLOWED_MEDIA_BASE_TYPES.has(baseType)) {
    return false;
  }

  for (let i = 1; i < parts.length; i++) {
    if (!parts[i]) continue;
    if (!/^codecs=[a-z0-9.,_-]+$/i.test(parts[i])) {
      return false;
    }
  }
  return true;
}

/**
 * Strips optional data URI prefix safely (handling commas inside MIME parameters) and validates base64.
 */
export function decodeBase64Media(dataBase64: string, maxBytes: number): Buffer {
  const trimmed = (dataBase64 || '').trim();
  const marker = ';base64,';
  const markerIdx = trimmed.indexOf(marker);
  const rawBase64 =
    markerIdx !== -1
      ? trimmed.slice(markerIdx + marker.length)
      : trimmed.includes(',')
      ? trimmed.split(',').pop() || ''
      : trimmed;

  const compact = rawBase64.replace(/\s+/g, '');
  if (!compact || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    throw new Error('INVALID_BASE64_MEDIA');
  }

  const buffer = Buffer.from(compact, 'base64');
  if (buffer.length === 0) {
    throw new Error('EMPTY_MEDIA_BUFFER');
  }
  if (buffer.length > maxBytes) {
    throw new Error('MEDIA_TOO_LARGE');
  }
  return buffer;
}

/**
 * Resolves a storage path inside EVIDENCE_ROOT and prevents path traversal.
 */
export function resolveSafeStoragePath(rootDir: string, userId: string, fileName: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const safeUserSegment = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeFileSegment = path.basename(fileName);
  if (!safeUserSegment || !safeFileSegment) {
    throw new Error('INVALID_STORAGE_PATH');
  }

  const candidate = path.resolve(resolvedRoot, safeUserSegment, safeFileSegment);
  const rel = path.relative(resolvedRoot, candidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('PATH_TRAVERSAL_BLOCKED');
  }
  return candidate;
}

/**
 * Verifies an existing file path remains strictly contained within rootDir.
 */
export function isPathInsideRoot(rootDir: string, targetPath: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Safely parses a positive integer query limit within [1, max].
 */
export function parseBoundedLimit(raw: unknown, fallback = 50, max = 100): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.min(max, Math.floor(parsed));
}

/**
 * Normalizes SQLite string timestamps and PostgreSQL Date objects into ISO-8601 strings.
 */
export function toIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value ?? '');
}
