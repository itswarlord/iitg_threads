import type { Request } from 'express';

const CONTEXT_XML_TAG_RE =
  /<\s*(\/?\s*(?:recent_branch|thread_summary|root_post|quoted_post|sibling_replies|user_context)\b[^>]*)>/gi;

export function escapeRegex(q: string): string {
  return q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function escapeContextDelimiters(text: string): string {
  return text.replace(CONTEXT_XML_TAG_RE, (_match, inner: string) => `&lt;${inner}&gt;`);
}

export function safeUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || '';
  const cleaned = raw.trim().replace(/^::ffff:/i, '');
  return cleaned || 'unknown';
}
