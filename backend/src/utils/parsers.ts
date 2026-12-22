import type { AITag } from '@shared';
import { env } from '../config/env';

const AI_TAG_SET = new Set<AITag>(['grok', 'gemini', 'groq', 'openrouter']);
const FENCED_CODE_BLOCK_RE = /```[\s\S]*?```/g;
const HASHTAG_RE = /(?<![a-zA-Z0-9_])#([a-zA-Z0-9_]+)/g;
const HEX_COLOR_RE = /^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const MENTION_RE = /(?<![a-zA-Z0-9_])@([a-zA-Z0-9_]+)/g;

export interface ParsedPostText {
  hashtags: string[];
  mentions: string[];
  aiTags: AITag[];
}

export function parsePostText(content: string): ParsedPostText {
  const stripped = content.replace(FENCED_CODE_BLOCK_RE, ' ');

  const hashtags: string[] = [];
  const seenHashtags = new Set<string>();
  for (const match of stripped.matchAll(HASHTAG_RE)) {
    const tag = match[1].toLowerCase();
    if (HEX_COLOR_RE.test(tag)) continue;
    if (!seenHashtags.has(tag)) {
      seenHashtags.add(tag);
      hashtags.push(tag);
    }
  }

  const mentions: string[] = [];
  const seenMentions = new Set<string>();
  const aiTags: AITag[] = [];
  const seenAITags = new Set<AITag>();

  for (const match of stripped.matchAll(MENTION_RE)) {
    const handle = match[1].toLowerCase();
    if (!seenMentions.has(handle)) {
      seenMentions.add(handle);
      mentions.push(handle);
    }
    if (AI_TAG_SET.has(handle as AITag)) {
      const aiTag = handle as AITag;
      if (!seenAITags.has(aiTag) && aiTags.length < env.AI_MAX_TAGS_PER_POST) {
        seenAITags.add(aiTag);
        aiTags.push(aiTag);
      }
    }
  }

  return { hashtags, mentions, aiTags };
}
