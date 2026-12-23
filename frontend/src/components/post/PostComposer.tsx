import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import {
  CHANNEL_META,
  POST_CHANNELS,
  type PostChannel,
  type PostDTO,
  type TrendDTO,
  type UserSummaryDTO,
} from '@shared';
import { useOptionalFeed } from '../../context/FeedContext';
import { formatRelativeTime } from '../../utils/format';
import { AvatarBadge } from '../common/AvatarBadge';

const MAX_CHARS = 280;
const AI_PRIORITY = ['grok', 'groq', 'gemini', 'openrouter'];

const DEFAULT_AI_CANDIDATES: UserSummaryDTO[] = [
  { id: 'ai-grok', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
  { id: 'ai-groq', handle: 'groq', name: 'Groq', isAI: true, aiTag: 'groq' },
  { id: 'ai-gemini', handle: 'gemini', name: 'Gemini', isAI: true, aiTag: 'gemini' },
  { id: 'ai-openrouter', handle: 'openrouter', name: 'OpenRouter', isAI: true, aiTag: 'openrouter' },
];

interface PostComposerProps {
  placeholder?: string;
  submitLabel?: string;
  replyToPostId?: string;
  quotedPost?: PostDTO | null;
  initialValue?: string;
  initialChannel?: PostChannel;
  showChannelPicker?: boolean;
  onSubmit: (content: string, channel?: PostChannel) => Promise<boolean | void> | boolean | void;
  mentionCandidates?: UserSummaryDTO[];
  trendCandidates?: TrendDTO[];
  authorName?: string;
  authorHandle?: string;
  autoFocus?: boolean;
  compact?: boolean;
  externalInsert?: { token: string; seq: number } | null;
}

interface TriggerMatch {
  mode: '@' | '#';
  query: string;
  start: number;
  end: number;
}

function findActiveTrigger(value: string, caret: number): TriggerMatch | null {
  const before = value.slice(0, caret);
  const match = before.match(/(?:^|\s)([@#])([a-zA-Z0-9_]*)$/);
  if (!match) return null;
  const symbol = match[1] as '@' | '#';
  const query = match[2];
  const start = caret - query.length - 1;
  return { mode: symbol, query: query.toLowerCase(), start, end: caret };
}

export function PostComposer({
  placeholder,
  submitLabel = 'Post',
  replyToPostId,
  quotedPost,
  initialValue = '',
  initialChannel,
  showChannelPicker,
  onSubmit,
  mentionCandidates = [],
  trendCandidates = [],
  authorName = 'Guest',
  authorHandle = 'guest',
  autoFocus = false,
  compact = false,
  externalInsert = null,
}: PostComposerProps) {
  const [content, setContent] = useState(initialValue);
  const [selectedChannel, setSelectedChannel] = useState<PostChannel>(initialChannel ?? 'general');
  const [caret, setCaret] = useState(initialValue.length);
  const [submitting, setSubmitting] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const contentRef = useRef(content);
  contentRef.current = content;
  const feed = useOptionalFeed();
  const postsById = feed?.postsById;

  useEffect(() => {
    if (initialChannel && !contentRef.current.trim()) {
      setSelectedChannel(initialChannel);
    }
  }, [initialChannel]);

  useEffect(() => {
    if (!externalInsert) return;
    const prev = contentRef.current;
    const tag = externalInsert.token;
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`, 'i');
    if (!regex.test(prev)) {
      const prefix = prev.length > 0 && !/\s$/.test(prev) ? ' ' : '';
      const next = `${prev}${prefix}${tag} `;
      contentRef.current = next;
      setContent(next);
      setCaret(next.length);
    }
    textareaRef.current?.focus();
  }, [externalInsert]);

  const trimmedLength = content.trim().length;
  const charCount = content.length;
  const remaining = MAX_CHARS - charCount;
  const isOverLimit = charCount > MAX_CHARS;
  const canSubmit = trimmedLength > 0 && !isOverLimit && !submitting;

  const trigger = useMemo(() => {
    const found = findActiveTrigger(content, caret);
    if (!found || dismissedAt === found.start) return null;
    return found;
  }, [content, caret, dismissedAt]);

  const suggestions = useMemo(() => {
    if (!trigger) return [];
    if (trigger.mode === '@') {
      const mergedMap = new Map<string, UserSummaryDTO>();
      for (const candidate of DEFAULT_AI_CANDIDATES) {
        mergedMap.set(candidate.handle.toLowerCase(), candidate);
      }
      if (postsById) {
        const viewerHandle = authorHandle.toLowerCase();
        for (const post of Object.values(postsById)) {
          for (const author of [post.author, post.repostOf?.author]) {
            if (!author) continue;
            const key = author.handle.toLowerCase();
            if (key === viewerHandle || mergedMap.has(key)) continue;
            mergedMap.set(key, author);
          }
        }
      }
      for (const candidate of mentionCandidates) {
        mergedMap.set(candidate.handle.toLowerCase(), candidate);
      }
      const sorted = Array.from(mergedMap.values()).sort((a, b) => {
        const aRank = AI_PRIORITY.indexOf(a.handle.toLowerCase());
        const bRank = AI_PRIORITY.indexOf(b.handle.toLowerCase());
        if (aRank !== -1 && bRank !== -1) return aRank - bRank;
        if (aRank !== -1) return -1;
        if (bRank !== -1) return 1;
        return a.handle.localeCompare(b.handle);
      });
      return sorted
        .filter(
          (user) =>
            !trigger.query ||
            user.handle.toLowerCase().includes(trigger.query) ||
            user.name.toLowerCase().includes(trigger.query),
        )
        .slice(0, 6)
        .map((user) => ({
          id: user.id,
          insertText: `@${user.handle}`,
          primary: user.name,
          secondary: `@${user.handle}`,
          isAI: user.isAI,
          handle: user.handle,
        }));
    }

    return trendCandidates
      .filter((trend) => !trigger.query || trend.tag.toLowerCase().includes(trigger.query))
      .slice(0, 6)
      .map((trend) => ({
        id: trend.tag,
        insertText: `#${trend.tag}`,
        primary: `#${trend.tag}`,
        secondary: `${trend.count} posts`,
        isAI: false,
        handle: trend.tag,
      }));
  }, [trigger, mentionCandidates, trendCandidates, postsById, authorHandle]);

  const applySuggestion = (insertText: string) => {
    if (!trigger) return;
    const next = `${content.slice(0, trigger.start)}${insertText} ${content.slice(trigger.end)}`;
    const nextCaret = trigger.start + insertText.length + 1;
    setContent(next);
    setCaret(nextCaret);
    setActiveIndex(0);
    setDismissedAt(null);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleInsertGrokChip = () => {
    if (/(?:^|\s)@grok(?:\s|$)/i.test(content)) {
      textareaRef.current?.focus();
      return;
    }
    const prefix = content.length > 0 && !/\s$/.test(content) ? ' ' : '';
    const next = `${content}${prefix}@grok `;
    setContent(next);
    setCaret(next.length);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(next.length, next.length);
      }
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length > 0 && trigger) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = suggestions[activeIndex] ?? suggestions[0];
        if (chosen) applySuggestion(chosen.insertText);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedAt(trigger.start);
        return;
      }
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSubmit) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const result = await onSubmit(content.trim(), selectedChannel);
      if (result !== false) {
        setContent('');
        setCaret(0);
        setActiveIndex(0);
        setSelectedChannel(initialChannel ?? 'general');
      }
    } catch {
      // Preserve draft when submission fails; caller handles error toast
    } finally {
      setSubmitting(false);
    }
  };

  // Circular SVG ring math
  const radius = 10;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.min(1, charCount / MAX_CHARS);
  const strokeDashoffset = circumference * (1 - progress);
  const ringColor = isOverLimit ? '#F4212E' : charCount >= 260 ? '#F59E0B' : '#1D9BF0';

  const channelPickerVisible = showChannelPicker ?? (!replyToPostId && !quotedPost);
  const effectivePlaceholder = placeholder ?? CHANNEL_META[selectedChannel].placeholder;

  return (
    <div
      data-reply-to={replyToPostId ?? undefined}
      className={`flex gap-3 border-b border-[#EFF3F4] bg-white px-4 ${compact ? 'py-2.5' : 'py-3'}`}
    >
      <AvatarBadge name={authorName} handle={authorHandle} size="md" />

      <div className="relative min-w-0 flex-1">
        {channelPickerVisible && (
          <div
            role="radiogroup"
            aria-label="Post channel"
            className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {POST_CHANNELS.map((channel) => {
              const active = selectedChannel === channel;
              return (
                <button
                  key={channel}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setSelectedChannel(channel)}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D9BF0]/50 ${
                    active
                      ? 'bg-[#0F1419] text-white'
                      : 'bg-[#EFF3F4] text-[#536471] hover:bg-[#E1E8ED]'
                  }`}
                >
                  {CHANNEL_META[channel].label}
                </button>
              );
            })}
          </div>
        )}

        <textarea
          ref={textareaRef}
          value={content}
          autoFocus={autoFocus}
          rows={compact ? 2 : 3}
          placeholder={effectivePlaceholder}
          aria-label={effectivePlaceholder}
          onChange={(e) => {
            setContent(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setActiveIndex(0);
            setDismissedAt(null);
          }}
          onSelect={(e) => {
            setCaret(e.currentTarget.selectionStart ?? content.length);
          }}
          onKeyDown={handleKeyDown}
          className="w-full resize-none border-0 bg-transparent text-[17px] leading-relaxed text-[#0F1419] placeholder-[#536471] focus:outline-none"
        />

        {suggestions.length > 0 && trigger && (
          <div
            role="listbox"
            className="absolute left-0 z-30 mt-1 w-72 overflow-hidden rounded-2xl border border-[#EFF3F4] bg-white shadow-xl"
          >
            {suggestions.map((item, index) => {
              const selected = index === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySuggestion(item.insertText);
                  }}
                  className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors ${
                    selected ? 'bg-[#EFF3F4]' : 'hover:bg-[#F7F9F9]'
                  }`}
                >
                  {trigger.mode === '@' ? (
                    <>
                      <AvatarBadge
                        name={item.primary}
                        handle={item.handle}
                        isAI={item.isAI}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[14px] font-bold text-[#0F1419]">
                            {item.primary}
                          </span>
                          {item.isAI && (
                            <span className="rounded-full bg-[#1D9BF0]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#1D9BF0]">
                              AI
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[13px] text-[#536471]">{item.secondary}</div>
                      </div>
                    </>
                  ) : (
                    <div>
                      <div className="text-[14px] font-bold text-[#0F1419]">{item.primary}</div>
                      <div className="text-[12px] text-[#536471]">{item.secondary}</div>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {quotedPost && (
          <div className="mb-3 rounded-2xl border border-[#EFF3F4] bg-[#F7F9F9]/70 p-3">
            <div className="flex items-center gap-1.5 text-[13px]">
              <AvatarBadge
                name={quotedPost.author?.name ?? 'User'}
                handle={quotedPost.author?.handle ?? 'user'}
                isAI={quotedPost.author?.isAI}
                size="xs"
              />
              <span className="font-bold text-[#0F1419]">{quotedPost.author?.name ?? 'User'}</span>
              <span className="text-[#536471]">@{quotedPost.author?.handle ?? 'user'}</span>
              <span className="text-[#536471]">·</span>
              <span className="text-[#536471]">{formatRelativeTime(quotedPost.createdAt)}</span>
            </div>
            <p className="mt-1 line-clamp-3 text-[14px] text-[#0F1419]">{quotedPost.content}</p>
          </div>
        )}

        <div className="mt-2 flex items-center justify-between border-t border-[#EFF3F4] pt-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleInsertGrokChip}
              className="inline-flex items-center gap-1 rounded-full border border-[#EFF3F4] bg-[#F7F9F9] px-2.5 py-1 text-[12px] font-semibold text-[#1D9BF0] transition-colors hover:bg-[#1D9BF0]/10"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Ask @grok</span>
            </button>
          </div>

          <div className="flex items-center gap-3">
            {charCount > 0 && (
              <div className="flex items-center gap-1.5">
                <svg className="h-6 w-6 -rotate-90" viewBox="0 0 24 24" aria-hidden="true">
                  <circle
                    cx="12"
                    cy="12"
                    r={radius}
                    fill="none"
                    stroke="#EFF3F4"
                    strokeWidth="2.5"
                  />
                  <circle
                    cx="12"
                    cy="12"
                    r={radius}
                    fill="none"
                    stroke={ringColor}
                    strokeWidth="2.5"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeDashoffset}
                    strokeLinecap="round"
                  />
                </svg>
                {charCount >= 260 && (
                  <span
                    className={`text-[12px] font-semibold ${
                      isOverLimit ? 'text-[#F4212E]' : 'text-[#536471]'
                    }`}
                  >
                    {remaining}
                  </span>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleSubmit()}
              className="rounded-full bg-[#1D9BF0] px-4 py-1.5 text-[15px] font-bold text-white transition-colors hover:bg-[#1A8CD8] disabled:opacity-50"
            >
              {submitting ? 'Posting…' : submitLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
