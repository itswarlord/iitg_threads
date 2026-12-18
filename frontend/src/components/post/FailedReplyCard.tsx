import { useState } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';
import type { PostDTO } from '@shared';
import { AvatarBadge } from '../common/AvatarBadge';
import { formatRelativeTime } from '../../utils/format';

interface FailedReplyCardProps {
  post: PostDTO;
  onRetry?: (postId: string) => Promise<void> | void;
}

export function FailedReplyCard({ post, onRetry }: FailedReplyCardProps) {
  const [retrying, setRetrying] = useState(false);
  const failure = post.aiFailure;
  const tag = failure?.triggerTag ?? post.author?.aiTag ?? 'grok';
  const authorName = post.author?.name ?? tag.toUpperCase();

  const handleRetry = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!onRetry || retrying) return;
    setRetrying(true);
    try {
      await onRetry(post.id);
    } finally {
      setRetrying(false);
    }
  };

  return (
    <article className="flex gap-3 border-b border-[#EFF3F4] bg-[#FFF5F5]/70 px-4 py-3">
      <AvatarBadge name={authorName} handle={tag} isAI size="md" />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[15px]">
          <span className="font-bold text-[#0F1419]">{authorName}</span>
          <span className="text-[#536471]">@{tag}</span>
          <span className="text-[#536471]">·</span>
          <span className="text-[#536471]">{formatRelativeTime(post.createdAt)}</span>
          <span className="ml-auto rounded-full bg-[#F4212E]/10 px-2 py-0.5 text-[11px] font-semibold text-[#F4212E]">
            Only visible to you
          </span>
        </div>

        <div className="mt-2 rounded-xl border border-[#F4212E]/25 bg-white p-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F4212E]" />
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-medium text-[#0F1419]">
                {failure?.errorMessage ?? 'AI generation failed.'}
              </p>
              {failure?.attemptedProviders && failure.attemptedProviders.length > 0 && (
                <p className="mt-1 text-[12px] text-[#536471]">
                  Attempted: {failure.attemptedProviders.join(' → ')}
                </p>
              )}
            </div>
          </div>

          {failure?.retryable !== false && onRetry && (
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                onClick={handleRetry}
                disabled={retrying}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0F1419] px-3.5 py-1.5 text-[13px] font-bold text-white transition-colors hover:bg-[#272C30] disabled:opacity-50"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                {retrying ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
