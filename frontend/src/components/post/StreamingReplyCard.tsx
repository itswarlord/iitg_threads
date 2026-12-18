import type { AITag, CheckpointMode, ProviderId, RouteCategory } from '@shared';
import { AvatarBadge } from '../common/AvatarBadge';

export interface StreamingMetaPreview {
  provider: ProviderId;
  model: string;
  category: RouteCategory;
  routingReason: string;
  stickinessApplied: boolean;
  cacheHit: boolean;
  fallbackUsed: boolean;
  contextTurns: number;
  siblingCount: number;
  checkpointMode: CheckpointMode;
}

interface StreamingReplyCardProps {
  triggerTag: AITag;
  content: string;
  meta?: StreamingMetaPreview | null;
  showThreadLine?: boolean;
}

const AI_NAMES: Record<AITag, string> = {
  grok: 'Grok',
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
};

export function StreamingReplyCard({
  triggerTag,
  content,
  meta,
  showThreadLine = false,
}: StreamingReplyCardProps) {
  const displayName = AI_NAMES[triggerTag] ?? triggerTag;

  return (
    <article
      className="flex gap-3 border-b border-[#EFF3F4] bg-[#F7F9F9]/70 px-4 py-3"
      aria-live="polite"
    >
      <div className="flex flex-col items-center">
        <AvatarBadge name={displayName} handle={triggerTag} isAI size="md" />
        {showThreadLine && <div className="mt-1 w-0.5 grow bg-[#CFD9DE]" />}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[15px]">
          <span className="font-bold text-[#0F1419]">{displayName}</span>
          <span className="rounded-full bg-[#1D9BF0]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#1D9BF0]">
            AI
          </span>
          <span className="text-[#536471]">@{triggerTag}</span>
          <span className="text-[#536471]">·</span>
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#1D9BF0]">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#1D9BF0]" />
            Streaming
          </span>
        </div>

        {meta && (
          <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-full border border-[#EFF3F4] bg-white px-2.5 py-0.5 text-[12px] text-[#536471]">
            <span className="font-semibold text-[#0F1419]">
              {meta.provider}/{meta.model}
            </span>
            <span>·</span>
            <span>{meta.category}</span>
            {meta.cacheHit && <span className="text-[#008A5C]">· cached</span>}
            {meta.fallbackUsed && <span className="text-[#B45309]">· fallback</span>}
          </div>
        )}

        <div className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-[1.4] text-[#0F1419]">
          {content ? (
            <>
              {content}
              <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-[#1D9BF0] align-text-bottom" />
            </>
          ) : (
            <span className="text-[#536471]">Thinking across thread context…</span>
          )}
        </div>
      </div>
    </article>
  );
}
