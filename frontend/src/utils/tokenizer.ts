export interface TextToken {
  type: 'text' | 'mention' | 'hashtag' | 'link' | 'code';
  value: string;
  href?: string;
  isBlock?: boolean;
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const CODE_SPLIT_REGEX = /(```[\s\S]*?```|`[^`\n]+`)/g;
const INLINE_ENTITY_REGEX = /(https?:\/\/[^\s<>"']+|@[a-zA-Z0-9_]{1,20}|#[a-zA-Z0-9_]{1,50})/g;

function trimTrailingUrlPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (/[.,!?;:]/.test(last)) {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes > opens) {
        trailing = last + trailing;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return { url, trailing };
}

function tokenizePlainSegment(segment: string): TextToken[] {
  const tokens: TextToken[] = [];
  let lastIndex = 0;

  for (const match of segment.matchAll(INLINE_ENTITY_REGEX)) {
    const index = match.index ?? 0;
    const raw = match[0];

    // Prevent mid-word matches like email@example.com or foo#bar
    if ((raw.startsWith('@') || raw.startsWith('#')) && index > 0) {
      const prevChar = segment[index - 1];
      if (/[a-zA-Z0-9_]/.test(prevChar)) {
        continue;
      }
    }

    if (index > lastIndex) {
      tokens.push({ type: 'text', value: segment.slice(lastIndex, index) });
    }

    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const { url, trailing } = trimTrailingUrlPunctuation(raw);
      if (isSafeHttpUrl(url)) {
        tokens.push({ type: 'link', value: url, href: url });
      } else {
        tokens.push({ type: 'text', value: url });
      }
      if (trailing) {
        tokens.push({ type: 'text', value: trailing });
      }
    } else if (raw.startsWith('@')) {
      tokens.push({ type: 'mention', value: raw });
    } else if (raw.startsWith('#')) {
      tokens.push({ type: 'hashtag', value: raw });
    }

    lastIndex = index + raw.length;
  }

  if (lastIndex < segment.length) {
    tokens.push({ type: 'text', value: segment.slice(lastIndex) });
  }

  return tokens;
}

export function tokenizeText(content: string): TextToken[] {
  if (!content) return [];
  const tokens: TextToken[] = [];
  const parts = content.split(CODE_SPLIT_REGEX);

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('```') && part.endsWith('```') && part.length >= 6) {
      const inner = part
        .slice(3, -3)
        .replace(/^[a-zA-Z0-9_+#.-]*[ \t]*\r?\n/, '')
        .replace(/\r?\n$/, '');
      tokens.push({ type: 'code', value: inner, isBlock: true });
    } else if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      tokens.push({ type: 'code', value: part.slice(1, -1), isBlock: false });
    } else {
      tokens.push(...tokenizePlainSegment(part));
    }
  }

  return tokens;
}
