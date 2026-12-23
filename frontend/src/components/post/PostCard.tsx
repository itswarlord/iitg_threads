import { useEffect, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  BadgeCheck,
  BarChart2,
  Bookmark,
  Heart,
  MessageCircle,
  Quote,
  Repeat2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  CHANNEL_META,
  type ContextScanRole,
  type PostChannel,
  type PostDTO,
} from '@shared';
import { AvatarBadge } from '../common/AvatarBadge';
import { ConfirmModal } from '../common/ConfirmModal';
import { RichText } from '../common/RichText';
import { formatCount, formatRelativeTime, formatUserFlair } from '../../utils/format';
import { FailedReplyCard } from './FailedReplyCard';
import { GrokXRayPill } from './GrokXRayPill';

export const MRI_ROLE_META: Record<
  ContextScanRole,
  { label: string; borderClass: string; pillClass: string }
> = {
  root: {
    label: 'Pinned Root',
    borderClass: 'border-l-4 border-l-[#1D9BF0]',
    pillClass: 'bg-[#1D9BF0]/10 text-[#1D9BF0]',
  },
  quote: {
    label: 'Quote',
    borderClass: 'border-l-4 border-l-[#1D9BF0]',
    pillClass: 'bg-[#1D9BF0]/10 text-[#1D9BF0]',
  },
  checkpoint: {
    label: 'Checkpoint',
    borderClass: 'border-l-4 border-l-[#D97706]',
    pillClass: 'bg-[#D97706]/15 text-[#D97706]',
  },
  tier1: {
    label: 'Tier 1 Live',
    borderClass: 'border-l-4 border-l-[#00BA7C]',
    pillClass: 'bg-[#00BA7C]/15 text-[#00BA7C]',
  },
  sibling: {
    label: 'Sibling Peek',
    borderClass: 'border-l-4 border-dashed border-l-[#536471]',
    pillClass: 'bg-[#EFF3F4] text-[#536471]',
  },
  trigger: {
    label: 'Trigger',
    borderClass: 'border-l-4 border-l-[#0F1419]',
    pillClass: 'bg-[#0F1419] text-white',
  },
  dropped: {
    label: 'Outside Budget',
    borderClass: 'opacity-55',
    pillClass: 'bg-[#EFF3F4] text-[#536471]',
  },
};

interface PostCardProps {
  post: PostDTO;
  focused?: boolean;
  showThreadLine?: boolean;
  replyingToHandle?: string;
  mriRole?: ContextScanRole;
  onInspectContext?: () => void;
  onLike?: (postId: string) => void;
  onRepost?: (postId: string) => void;
  onQuote?: (post: PostDTO) => void;
  onBookmark?: (postId: string) => void;
  onDelete?: (postId: string) => void;
  onRetryAI?: (postId: string) => Promise<void> | void;
  onNavigate?: (postId: string) => void;
  onHashtagClick?: (tag: string) => void;
  onMentionClick?: (handle: string) => void;
  onChannelClick?: (channel: PostChannel) => void;
}

export function PostCard({
  post,
  focused = false,
  showThreadLine = false,
  replyingToHandle,
  mriRole,
  onInspectContext,
  onLike,
  onRepost,
  onQuote,
  onBookmark,
  onDelete,
  onRetryAI,
  onNavigate,
  onHashtagClick,
  onMentionClick,
  onChannelClick,
}: PostCardProps) {
  const [repostMenuOpen, setRepostMenuOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const repostMenuRef = useRef<HTMLDivElement>(null);
  const inRouter = useInRouterContext();

  useEffect(() => {
    if (!repostMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (repostMenuRef.current && !repostMenuRef.current.contains(event.target as Node)) {
        setRepostMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [repostMenuOpen]);

  if (post.aiStatus === 'failed') {
    return <FailedReplyCard post={post} onRetry={onRetryAI} />;
  }

  if (post.deleted) {
    return (
      <div
        className={`flex gap-3 px-4 py-3 text-[14px] text-[#536471] ${
          showThreadLine ? '' : 'border-b border-[#EFF3F4]'
        }`}
      >
        <div className="flex flex-col items-center">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EFF3F4] text-[#536471]">
            —
          </div>
          {showThreadLine && <div className="mt-1 w-0.5 grow bg-[#CFD9DE]" />}
        </div>
        <div className="flex items-center py-2 italic">This post was deleted</div>
      </div>
    );
  }

  const author = post.author ?? {
    id: 'unknown',
    handle: 'unknown',
    name: 'Unknown',
    isAI: false,
  };
  const flairText = author.isAI ? '' : formatUserFlair(author.flair, 'compact');
  const showChannelChip = Boolean(post.channel && post.channel !== 'general');
  const channelChipClass =
    'shrink-0 rounded-full bg-[#EFF3F4] px-2 py-0.5 text-[11px] font-semibold text-[#536471] transition-colors hover:bg-[#E1E8ED] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D9BF0]/50';

  const handleCardClick = () => {
    onNavigate?.(post.id);
  };

  const mriMeta = mriRole ? MRI_ROLE_META[mriRole] : null;

  return (
    <>
      <article
        onClick={handleCardClick}
        className={`flex gap-3 px-4 py-3 transition-colors ${
          showThreadLine ? '' : 'border-b border-[#EFF3F4]'
        } ${onNavigate ? 'cursor-pointer hover:bg-[#F7F9F9]/80' : ''} ${
          focused ? 'bg-[#F7F9F9] ring-2 ring-inset ring-[#1D9BF0]/45' : ''
        } ${mriMeta ? mriMeta.borderClass : ''}`}
      >
        <div className="flex flex-col items-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMentionClick?.(author.handle);
            }}
            className="rounded-full focus:outline-none"
          >
            <AvatarBadge name={author.name} handle={author.handle} isAI={author.isAI} size="md" />
          </button>
          {showThreadLine && <div className="mt-1.5 w-0.5 grow bg-[#CFD9DE]" />}
        </div>

        <div className="min-w-0 flex-1">
          {(post.feedReason || mriMeta) && (
            <div className="mb-1 flex flex-wrap items-center gap-2 text-[12px] text-[#536471]">
              {post.feedReason && (
                <span className="inline-flex items-center gap-1 font-medium text-[#536471]">
                  <Sparkles className="h-3 w-3 shrink-0 text-[#1D9BF0]" />
                  <span>{post.feedReason}</span>
                </span>
              )}
              {mriMeta && (
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${mriMeta.pillClass}`}
                >
                  {mriMeta.label}
                </span>
              )}
            </div>
          )}
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[15px] leading-tight">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onMentionClick?.(author.handle);
                }}
                className="truncate font-bold text-[#0F1419] hover:underline"
              >
                {author.name}
              </button>
              {author.verified && (
                <BadgeCheck
                  className="h-4 w-4 shrink-0 text-[#1D9BF0]"
                  aria-label="Verified campus account"
                />
              )}
              {author.isAI && (
                <span className="shrink-0 rounded-full bg-[#1D9BF0]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#1D9BF0]">
                  AI
                </span>
              )}
              <span className="truncate text-[#536471]">@{author.handle}</span>
              {flairText && (
                <>
                  <span className="text-[#536471]">·</span>
                  <span className="truncate text-[12px] text-[#536471]">{flairText}</span>
                </>
              )}
              <span className="text-[#536471]">·</span>
              <span className="shrink-0 text-[#536471]">{formatRelativeTime(post.createdAt)}</span>
              {showChannelChip &&
                (onChannelClick ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChannelClick(post.channel);
                    }}
                    className={channelChipClass}
                  >
                    {CHANNEL_META[post.channel].label}
                  </button>
                ) : inRouter ? (
                  <Link
                    to={`/explore?channel=${encodeURIComponent(post.channel)}`}
                    onClick={(e) => e.stopPropagation()}
                    className={channelChipClass}
                  >
                    {CHANNEL_META[post.channel].label}
                  </Link>
                ) : (
                  <span className="shrink-0 rounded-full bg-[#EFF3F4] px-2 py-0.5 text-[11px] font-semibold text-[#536471]">
                    {CHANNEL_META[post.channel].label}
                  </span>
                ))}
            </div>

            {onDelete && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmDeleteOpen(true);
                }}
                aria-label="Delete post"
                className="shrink-0 rounded-full p-1.5 text-[#536471] transition-colors hover:bg-[#F4212E]/10 hover:text-[#F4212E]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>

          {replyingToHandle && (
            <div className="mt-0.5 text-[13px] text-[#536471]">
              Replying to{' '}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onMentionClick?.(replyingToHandle);
                }}
                className="text-[#1D9BF0] hover:underline"
              >
                @{replyingToHandle}
              </button>
            </div>
          )}

          <div className="mt-1 text-[15px]">
            <RichText
              content={post.content}
              onHashtagClick={onHashtagClick}
              onMentionClick={onMentionClick}
            />
          </div>

          {post.aiMeta && (
            <GrokXRayPill meta={post.aiMeta} onInspectContext={onInspectContext} />
          )}

          {post.repostOf && (
            <div
              onClick={(e) => {
                e.stopPropagation();
                if (!post.repostOf?.deleted && post.repostOf) {
                  onNavigate?.(post.repostOf.id);
                }
              }}
              className={`mt-2.5 rounded-2xl border border-[#EFF3F4] p-3 ${
                post.repostOf.deleted
                  ? 'bg-[#F7F9F9] text-[14px] italic text-[#536471]'
                  : 'bg-white transition-colors hover:bg-[#F7F9F9]'
              }`}
            >
              {post.repostOf.deleted ? (
                <span>This post was deleted</span>
              ) : (
                <>
                  <div className="flex items-center gap-1.5 text-[14px]">
                    <AvatarBadge
                      name={post.repostOf.author?.name ?? 'User'}
                      handle={post.repostOf.author?.handle ?? 'user'}
                      isAI={post.repostOf.author?.isAI}
                      size="xs"
                    />
                    <span className="truncate font-bold text-[#0F1419]">
                      {post.repostOf.author?.name ?? 'User'}
                    </span>
                    {post.repostOf.author?.verified && (
                      <BadgeCheck
                        className="h-3.5 w-3.5 shrink-0 text-[#1D9BF0]"
                        aria-label="Verified campus account"
                      />
                    )}
                    <span className="truncate text-[#536471]">
                      @{post.repostOf.author?.handle ?? 'user'}
                    </span>
                    <span className="text-[#536471]">·</span>
                    <span className="shrink-0 text-[#536471]">
                      {formatRelativeTime(post.repostOf.createdAt)}
                    </span>
                  </div>
                  <div className="mt-1 text-[14px]">
                    <RichText
                      content={post.repostOf.content}
                      onHashtagClick={onHashtagClick}
                      onMentionClick={onMentionClick}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          <div className="mt-2.5 flex max-w-[440px] items-center justify-between text-[13px] text-[#536471]">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNavigate?.(post.id);
              }}
              aria-label={`Reply (${post.repliesCount})`}
              className="group inline-flex items-center gap-1.5 rounded-full py-1 pr-2 transition-colors hover:text-[#1D9BF0]"
            >
              <span className="rounded-full p-1.5 group-hover:bg-[#1D9BF0]/10">
                <MessageCircle className="h-[18px] w-[18px]" />
              </span>
              <span>{formatCount(post.repliesCount)}</span>
            </button>

            <div className="relative" ref={repostMenuRef}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onQuote) {
                    setRepostMenuOpen((prev) => !prev);
                  } else {
                    onRepost?.(post.id);
                  }
                }}
                aria-label={`Repost (${post.repostsCount})`}
                aria-expanded={repostMenuOpen}
                className={`group inline-flex items-center gap-1.5 rounded-full py-1 pr-2 transition-colors ${
                  post.repostedByMe ? 'text-[#00BA7C]' : 'hover:text-[#00BA7C]'
                }`}
              >
                <span className="rounded-full p-1.5 group-hover:bg-[#00BA7C]/10">
                  <Repeat2 className="h-[18px] w-[18px]" />
                </span>
                <span>{formatCount(post.repostsCount)}</span>
              </button>

              {repostMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute left-0 top-full z-20 mt-1 w-36 overflow-hidden rounded-xl border border-[#EFF3F4] bg-white py-1 shadow-lg"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setRepostMenuOpen(false);
                      onRepost?.(post.id);
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[14px] font-bold text-[#0F1419] hover:bg-[#F7F9F9]"
                  >
                    <Repeat2 className="h-4 w-4" />
                    {post.repostedByMe ? 'Undo repost' : 'Repost'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRepostMenuOpen(false);
                      onQuote?.(post);
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[14px] font-bold text-[#0F1419] hover:bg-[#F7F9F9]"
                  >
                    <Quote className="h-4 w-4" />
                    Quote
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onLike?.(post.id);
              }}
              aria-label={`Like (${post.likesCount})`}
              className={`group inline-flex items-center gap-1.5 rounded-full py-1 pr-2 transition-colors ${
                post.likedByMe ? 'text-[#F91880]' : 'hover:text-[#F91880]'
              }`}
            >
              <span className="rounded-full p-1.5 group-hover:bg-[#F91880]/10">
                <Heart
                  className={`h-[18px] w-[18px] ${post.likedByMe ? 'fill-[#F91880]' : ''}`}
                />
              </span>
              <span>{formatCount(post.likesCount)}</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onBookmark?.(post.id);
              }}
              aria-label={`Bookmark (${post.bookmarksCount})`}
              className={`group inline-flex items-center gap-1 rounded-full p-1.5 transition-colors ${
                post.bookmarkedByMe
                  ? 'text-[#1D9BF0]'
                  : 'hover:bg-[#1D9BF0]/10 hover:text-[#1D9BF0]'
              }`}
            >
              <Bookmark
                className={`h-[18px] w-[18px] ${post.bookmarkedByMe ? 'fill-[#1D9BF0]' : ''}`}
              />
            </button>

            <div
              aria-label={`${formatCount(post.views) || 0} ${post.views === 1 ? 'view' : 'views'}`}
              className="inline-flex items-center gap-1 py-1 pr-1 text-[#536471]"
            >
              <BarChart2 className="h-4 w-4" aria-hidden="true" />
              <span>{formatCount(post.views)}</span>
            </div>
          </div>
        </div>
      </article>

      <ConfirmModal
        open={confirmDeleteOpen}
        title="Delete post?"
        description="This can’t be undone and it will be removed from your profile and feeds."
        confirmLabel="Delete"
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          onDelete?.(post.id);
        }}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </>
  );
}
