import { CHANNEL_META, type PostChannel, type UserFlairDTO } from '@shared';

export function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));

  if (diffSec < 60) return `${diffSec || 1}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;

  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function formatFullTimestamp(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  const day = date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return `${time} · ${day}`;
}

export function formatCount(count: number): string {
  if (count <= 0) return '';
  if (count < 1000) return String(count);
  if (count < 1_000_000) {
    const k = count / 1000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}K`;
  }
  const m = count / 1_000_000;
  return `${m.toFixed(1).replace(/\.0$/, '')}M`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const HUMAN_AVATAR_PALETTE = [
  { bg: '#E8F5FD', text: '#1D9BF0' },
  { bg: '#EAFBF3', text: '#008A5C' },
  { bg: '#FFF0F6', text: '#D9146B' },
  { bg: '#F3F0FF', text: '#6D28D9' },
  { bg: '#FFF7E6', text: '#B45309' },
  { bg: '#EEF2FF', text: '#3730A3' },
  { bg: '#ECFEFF', text: '#0E7490' },
  { bg: '#F1F5F9', text: '#0F1419' },
];

const AI_AVATAR_STYLES: Record<string, { bg: string; text: string }> = {
  grok: { bg: '#0F1419', text: '#FFFFFF' },
  gemini: { bg: '#E8F0FE', text: '#1A73E8' },
  groq: { bg: '#FFF1EB', text: '#D9480F' },
  openrouter: { bg: '#F3E8FF', text: '#7E22CE' },
};

export function getAvatarColors(
  handle: string,
  isAI?: boolean,
): { bg: string; text: string } {
  const normalized = handle.toLowerCase();
  if (isAI && AI_AVATAR_STYLES[normalized]) {
    return AI_AVATAR_STYLES[normalized];
  }
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return HUMAN_AVATAR_PALETTE[hash % HUMAN_AVATAR_PALETTE.length];
}

export function formatUserFlair(
  flair?: UserFlairDTO,
  mode: 'compact' | 'full' = 'compact',
): string {
  if (!flair) return '';
  const branch = flair.branch?.trim();
  const hostel = flair.hostel?.trim();
  const yearLabel = flair.yearLabel?.trim();

  if (mode === 'full') {
    return [branch, hostel, yearLabel].filter(Boolean).join(' · ');
  }

  const parts = [branch, hostel].filter(Boolean);
  if (parts.length < 2 && yearLabel) {
    parts.push(yearLabel);
  }
  return parts.join(' · ');
}

const AI_CATEGORY_DISPLAY: Record<string, string> = {
  quick_qa: 'Quick Q&A',
  coding: 'Coding',
  reasoning: 'Reasoning',
  creative: 'Creative',
  general: 'General',
};

const CHECKPOINT_MODE_DISPLAY: Record<string, string> = {
  none: 'None',
  llm: 'LLM',
  heuristic: 'Heuristic',
};

export function formatAICategoryLabel(category: string): string {
  return AI_CATEGORY_DISPLAY[category.toLowerCase()] ?? category;
}

export function formatCheckpointModeLabel(mode: string): string {
  return CHECKPOINT_MODE_DISPLAY[mode.toLowerCase()] ?? mode;
}

export function formatChannelLabel(key: string): string {
  const clean = key.trim().toLowerCase();
  const meta = CHANNEL_META[clean as PostChannel];
  if (meta) return meta.label;
  return clean ? clean[0].toUpperCase() + clean.slice(1).replace(/_/g, ' ') : key;
}

export function formatHashtagLabel(tag: string): string {
  const clean = tag.trim().replace(/^#/, '');
  return clean ? `#${clean}` : tag;
}
