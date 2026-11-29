/**
 * Validates external URLs for safe rendering in <a href>.
 * Rejects placeholders ("Not available", "Not specified"), relative paths, and non-HTTP(S) schemes.
 */
export function safeHttpUrl(
  raw?: string | null,
  options?: { allowBareDomain?: boolean }
): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (
    lower === 'not available' ||
    lower === 'not specified' ||
    lower === 'n/a' ||
    lower === 'none' ||
    lower === 'null' ||
    lower === 'undefined' ||
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    return null;
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (options?.allowBareDomain && /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return null;
    }
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function safeImageUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;

  if (
    trimmed.startsWith('/api/discovery/place-photo?') ||
    ((trimmed.startsWith('/src/assets/') || trimmed.startsWith('/assets/')) &&
      !trimmed.includes('..') &&
      !trimmed.startsWith('//'))
  ) {
    return trimmed;
  }

  return safeHttpUrl(trimmed);
}

export function escapeHtml(raw?: string | null): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeDocId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}
