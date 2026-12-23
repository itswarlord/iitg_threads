import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  Heart,
  MessageCircle,
  Quote,
  Repeat2,
  ScanEye,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AITag,
  PendingAIReplyDTO,
  PostDTO,
  ProviderId,
  ThreadContextScanDTO,
} from '@shared';
import { apiRequest } from '../api/client';
import { AvatarBadge } from '../components/common/AvatarBadge';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { EmptyState } from '../components/common/EmptyState';
import { RichText } from '../components/common/RichText';
import { useToast } from '../components/common/Toast';
import { AppShell } from '../components/layout/AppShell';
import { GrokXRayPill } from '../components/post/GrokXRayPill';
import { MRI_ROLE_META, PostCard } from '../components/post/PostCard';
import { PostComposer } from '../components/post/PostComposer';
import { QuoteModal } from '../components/post/QuoteModal';
import { StreamingReplyCard } from '../components/post/StreamingReplyCard';
import { ThreadMRIBar } from '../components/post/ThreadMRIBar';
import { useAuth } from '../context/AuthContext';
import { useFeed } from '../context/FeedContext';
import { usePostActions } from '../hooks/usePostActions';
import { useSSE } from '../hooks/useSSE';
import { formatCount, formatFullTimestamp, formatRelativeTime } from '../utils/format';

const QUICK_AI_TAGS: AITag[] = ['grok', 'gemini', 'groq', 'openrouter'];

export default function PostDetail() {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, suggestions } = useAuth();
  const { postsById, ingestPosts, replyToPost, trends } = useFeed();
  const { showToast } = useToast();
  const actions = usePostActions();

  const [externalInsert, setExternalInsert] = useState<{ token: string; seq: number } | null>(null);
  const [confirmDeleteFocal, setConfirmDeleteFocal] = useState(false);
  const [repostMenuOpen, setRepostMenuOpen] = useState(false);

  const [focalId, setFocalId] = useState<string | null>(null);
  const [ancestorIds, setAncestorIds] = useState<string[]>([]);
  const [replyIds, setReplyIds] = useState<string[]>([]);
  const [nestedReplyIdsByParent, setNestedReplyIdsByParent] = useState<Record<string, string[]>>({});
  const [pendingReplies, setPendingReplies] = useState<PendingAIReplyDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [mriOpen, setMriOpen] = useState(false);
  const [mriLoading, setMriLoading] = useState(false);
  const [mriScan, setMriScan] = useState<ThreadContextScanDTO | null>(null);
  const [mriProvider, setMriProvider] = useState<ProviderId>('groq');
  const consumedLocationKeyRef = useRef<string | null>(null);
  const repostMenuRef = useRef<HTMLDivElement>(null);
  const replySectionRef = useRef<HTMLElement>(null);
  const postsByIdRef = useRef(postsById);
  postsByIdRef.current = postsById;

  useEffect(() => {
    if (!repostMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (repostMenuRef.current && !repostMenuRef.current.contains(event.target as Node)) {
        setRepostMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setRepostMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [repostMenuOpen]);

  const addPendingReplies = useCallback((items: PendingAIReplyDTO[]) => {
    if (items.length === 0) return;
    setPendingReplies((prev) => {
      const seen = new Set(prev.map((item) => item.pendingId));
      const added = items.filter((item) => !seen.has(item.pendingId));
      return added.length > 0 ? [...prev, ...added] : prev;
    });
  }, []);

  const removePendingReply = useCallback((pendingId: string) => {
    setPendingReplies((prev) => prev.filter((item) => item.pendingId !== pendingId));
  }, []);

  useEffect(() => {
    if (consumedLocationKeyRef.current === location.key) return;
    consumedLocationKeyRef.current = location.key;

    const state = location.state as { aiPending?: PendingAIReplyDTO[] } | null;
    const incoming = Array.isArray(state?.aiPending)
      ? state.aiPending.filter((item) => item && item.pendingId && item.targetPostId === id)
      : [];

    setPendingReplies((prev) => {
      const kept = prev.filter((item) => item.targetPostId === id);
      if (incoming.length === 0) return kept.length === prev.length ? prev : kept;
      const seen = new Set(kept.map((item) => item.pendingId));
      return [...kept, ...incoming.filter((item) => !seen.has(item.pendingId))];
    });

    if (state && 'aiPending' in state) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [id, location.key, location.pathname, location.state, navigate]);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      setFocalId(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setFocalId(null);
    setAncestorIds([]);
    setReplyIds([]);
    setNestedReplyIdsByParent({});
    setMriOpen(false);
    setMriScan(null);
    setMriLoading(false);

    (async () => {
      try {
        const res = await apiRequest<{
          post: PostDTO;
          ancestors: PostDTO[];
          replies: PostDTO[];
        }>(`/api/posts/${encodeURIComponent(id)}`);
        if (cancelled) return;
        ingestPosts([res.post, ...res.ancestors, ...res.replies]);
        setFocalId(res.post.id);
        setAncestorIds(res.ancestors.map((a) => a.id));
        setReplyIds((prev) => {
          const fetched = res.replies.map((r) => r.id);
          const seen = new Set(fetched);
          return [...fetched, ...prev.filter((rid) => !seen.has(rid))];
        });
      } catch {
        if (!cancelled) {
          setFocalId(null);
          setAncestorIds([]);
          setReplyIds([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [id, user?.id, ingestPosts]);

  const { streamsById } = useSSE(pendingReplies, {
    onDone: (pending, donePost) => {
      const prevExisting = postsByIdRef.current[donePost.id];
      const focalPost = focalId ? postsByIdRef.current[focalId] : null;
      const shouldIncrementFocal =
        donePost.parentPostId === id &&
        Boolean(focalPost) &&
        (!prevExisting || prevExisting.aiStatus === 'failed');

      if (shouldIncrementFocal && focalPost) {
        const nextFocal = { ...focalPost, repliesCount: focalPost.repliesCount + 1 };
        postsByIdRef.current = {
          ...postsByIdRef.current,
          [donePost.id]: donePost,
          [nextFocal.id]: nextFocal,
        };
        ingestPosts([donePost, nextFocal]);
      } else {
        postsByIdRef.current = {
          ...postsByIdRef.current,
          [donePost.id]: donePost,
        };
        ingestPosts([donePost]);
      }

      if (donePost.parentPostId === id || !donePost.parentPostId) {
        setReplyIds((prev) => (prev.includes(donePost.id) ? prev : [...prev, donePost.id]));
      } else {
        const parentId = donePost.parentPostId;
        setNestedReplyIdsByParent((prev) => {
          const existing = prev[parentId] ?? [];
          if (existing.includes(donePost.id)) return prev;
          return { ...prev, [parentId]: [...existing, donePost.id] };
        });
      }
      removePendingReply(pending.pendingId);
    },
    onError: (pending, errData) => {
      const failedPost = errData.failedPost;
      const isTriggerAuthor =
        Boolean(user) &&
        (!failedPost?.aiFailure?.triggerAuthorId ||
          failedPost.aiFailure.triggerAuthorId === user?.id);

      if (failedPost && isTriggerAuthor) {
        ingestPosts([failedPost]);
        if (failedPost.parentPostId === id || !failedPost.parentPostId) {
          setReplyIds((prev) => (prev.includes(failedPost.id) ? prev : [...prev, failedPost.id]));
        } else {
          const parentId = failedPost.parentPostId;
          setNestedReplyIdsByParent((prev) => {
            const existing = prev[parentId] ?? [];
            if (existing.includes(failedPost.id)) return prev;
            return { ...prev, [parentId]: [...existing, failedPost.id] };
          });
        }
      } else {
        showToast(errData.message || 'AI generation failed', 'error');
      }
      removePendingReply(pending.pendingId);
    },
  });

  const post = focalId ? postsById[focalId] ?? null : null;
  const ancestors = ancestorIds
    .map((aid) => postsById[aid])
    .filter((item): item is PostDTO => Boolean(item));
  const replies = replyIds
    .map((rid) => postsById[rid])
    .filter((item): item is PostDTO => Boolean(item));
  const parentPost = ancestors.length > 0 ? ancestors[ancestors.length - 1] : null;
  const activeProviderScan =
    mriOpen && mriScan
      ? mriScan.providers[mriProvider] ?? mriScan.providers[mriScan.defaultProvider] ?? null
      : null;
  const focalMriRole = post && activeProviderScan ? activeProviderScan.roles[post.id] : undefined;
  const focalMriMeta = focalMriRole ? MRI_ROLE_META[focalMriRole] : null;
  const canInspectThread = Boolean(post && (replies.length >= 1 || post.repliesCount >= 1));

  const handleToggleContextMRI = async (targetId?: string) => {
    const resolvedTarget = targetId ?? id;
    if (!resolvedTarget) return;
    if (mriOpen && (!targetId || mriScan?.targetPostId === resolvedTarget)) {
      setMriOpen(false);
      return;
    }
    if (mriScan && mriScan.targetPostId === resolvedTarget) {
      setMriOpen(true);
      return;
    }
    setMriLoading(true);
    try {
      const scan = await apiRequest<ThreadContextScanDTO>(
        `/api/posts/${encodeURIComponent(resolvedTarget)}/context-scan`,
      );
      setMriScan(scan);
      setMriProvider(scan.defaultProvider);
      setMriOpen(true);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to load context scan', 'error');
    } finally {
      setMriLoading(false);
    }
  };

  const triggerTagShortcut = (tag: AITag) => {
    setExternalInsert((prev) => ({ token: `@${tag}`, seq: (prev?.seq ?? 0) + 1 }));
  };

  const handleFocusReply = () => {
    if (!user) {
      showToast('Please sign in first', 'error');
      return;
    }
    const section = replySectionRef.current;
    if (!section) return;
    section.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    section.querySelector('textarea')?.focus();
  };

  const handleReplySubmit = async (content: string): Promise<boolean> => {
    if (!post) return false;
    try {
      const { post: reply, aiPending } = await replyToPost(post.id, content);
      setReplyIds((prev) => (prev.includes(reply.id) ? prev : [...prev, reply.id]));
      if (aiPending.length > 0) {
        addPendingReplies(aiPending);
      }
      showToast('Reply posted', 'success');
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to post reply', 'error');
      return false;
    }
  };

  const handleRetryAI = async (failedPostId: string) => {
    const pending = await actions.handleRetryAI(failedPostId);
    if (pending) {
      addPendingReplies([pending]);
    }
  };

  const renderReplyItem = (reply: PostDTO, parentHandle?: string, isNested = false) => {
    const activeRetry = pendingReplies.find((item) => item.retryOfPostId === reply.id);
    if (activeRetry) {
      const stream = streamsById[activeRetry.pendingId];
      return (
        <div key={activeRetry.pendingId} className={isNested ? 'border-l-2 border-[#EFF3F4] pl-4' : ''}>
          <StreamingReplyCard
            triggerTag={activeRetry.triggerTag}
            content={stream?.content ?? ''}
            meta={stream?.meta}
          />
        </div>
      );
    }

    if (
      reply.aiStatus === 'failed' &&
      (!user || (reply.aiFailure?.triggerAuthorId && reply.aiFailure.triggerAuthorId !== user.id))
    ) {
      return null;
    }

    return (
      <div key={reply.id} className={isNested ? 'border-l-2 border-[#EFF3F4] pl-4' : ''}>
        <PostCard
          post={reply}
          replyingToHandle={parentHandle}
          mriRole={activeProviderScan?.roles[reply.id]}
          onInspectContext={() => void handleToggleContextMRI(reply.id)}
          onLike={actions.handleLike}
          onRepost={actions.handleRepost}
          onQuote={actions.handleQuote}
          onBookmark={actions.handleBookmark}
          onDelete={actions.canDelete(reply) ? actions.handleDelete : undefined}
          onRetryAI={
            reply.aiStatus === 'failed' &&
            user &&
            (!reply.aiFailure?.triggerAuthorId || reply.aiFailure.triggerAuthorId === user.id)
              ? handleRetryAI
              : undefined
          }
          onNavigate={actions.handleNavigatePost}
          onHashtagClick={actions.handleHashtagClick}
          onMentionClick={actions.handleMentionClick}
        />
      </div>
    );
  };

  return (
    <AppShell title="Post">
      <div className="sticky top-[57px] z-10 flex items-center justify-between gap-3 border-b border-[#EFF3F4] bg-white/90 px-4 py-3 backdrop-blur-md md:top-0">
        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Back"
            className="rounded-full p-2 text-[#0F1419] transition-colors hover:bg-[#EFF3F4]"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h2 className="text-[20px] font-extrabold text-[#0F1419]">Post</h2>
        </div>

        {canInspectThread && (
          <button
            type="button"
            disabled={mriLoading}
            aria-pressed={mriOpen}
            onClick={() => void handleToggleContextMRI()}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
              mriOpen
                ? 'border-[#1D9BF0] bg-[#1D9BF0]/10 text-[#1D9BF0]'
                : 'border-[#EFF3F4] bg-[#F7F9F9] text-[#536471] hover:bg-[#EFF3F4] hover:text-[#0F1419]'
            } disabled:opacity-50`}
          >
            <ScanEye className="h-3.5 w-3.5" />
            {mriLoading ? 'Scanning…' : 'Inspect Context'}
          </button>
        )}
      </div>

      {mriOpen && mriScan && (
        <ThreadMRIBar
          scan={mriScan}
          selectedProvider={mriProvider}
          onSelectProvider={setMriProvider}
          onClose={() => setMriOpen(false)}
        />
      )}

      {loading && !post ? (
        <div className="space-y-3 p-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 animate-pulse rounded-full bg-[#EFF3F4]" />
            <div className="h-4 w-36 animate-pulse rounded bg-[#EFF3F4]" />
          </div>
          <div className="h-5 w-full animate-pulse rounded bg-[#EFF3F4]" />
          <div className="h-5 w-3/4 animate-pulse rounded bg-[#EFF3F4]" />
        </div>
      ) : !post ? (
        <EmptyState
          title="Post not found"
          description="This post may have been deleted or the link is incorrect."
          action={
            <button
              type="button"
              onClick={() => navigate('/home')}
              className="rounded-full bg-[#1D9BF0] px-5 py-2 text-[14px] font-bold text-white hover:bg-[#1A8CD8]"
            >
              Back to Home
            </button>
          }
        />
      ) : (
        <>
          {ancestors.map((ancestor, idx) => (
            <PostCard
              key={ancestor.id}
              post={ancestor}
              showThreadLine
              mriRole={activeProviderScan?.roles[ancestor.id]}
              onInspectContext={() => void handleToggleContextMRI(ancestor.id)}
              replyingToHandle={
                idx > 0 && !ancestors[idx - 1].deleted
                  ? ancestors[idx - 1].author?.handle
                  : undefined
              }
              onLike={actions.handleLike}
              onRepost={actions.handleRepost}
              onQuote={actions.handleQuote}
              onBookmark={actions.handleBookmark}
              onDelete={actions.canDelete(ancestor) ? actions.handleDelete : undefined}
              onNavigate={actions.handleNavigatePost}
              onHashtagClick={actions.handleHashtagClick}
              onMentionClick={actions.handleMentionClick}
            />
          ))}

          {post.deleted ? (
            <div className="border-b border-[#EFF3F4] px-4 py-4 text-[15px] italic text-[#536471]">
              This post was deleted
            </div>
          ) : (
            <article
              className={`border-b border-[#EFF3F4] px-4 py-3 ${
                focalMriMeta ? focalMriMeta.borderClass : ''
              }`}
            >
              {focalMriMeta && (
                <div className="mb-2">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${focalMriMeta.pillClass}`}
                  >
                    {focalMriMeta.label}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => post.author && actions.handleMentionClick(post.author.handle)}
                  >
                    <AvatarBadge
                      name={post.author?.name ?? 'Unknown'}
                      handle={post.author?.handle ?? 'unknown'}
                      isAI={post.author?.isAI}
                      size="md"
                    />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => post.author && actions.handleMentionClick(post.author.handle)}
                        className="truncate text-[15px] font-bold text-[#0F1419] hover:underline"
                      >
                        {post.author?.name ?? 'Unknown'}
                      </button>
                      {post.author?.isAI && (
                        <span className="rounded-full bg-[#1D9BF0]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#1D9BF0]">
                          AI
                        </span>
                      )}
                    </div>
                    <div className="text-[14px] text-[#536471]">@{post.author?.handle ?? 'unknown'}</div>
                  </div>
                </div>

                {actions.canDelete(post) && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteFocal(true)}
                    aria-label="Delete post"
                    className="rounded-full p-2 text-[#536471] transition-colors hover:bg-[#F4212E]/10 hover:text-[#F4212E]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              {parentPost && !parentPost.deleted && parentPost.author && (
                <div className="mt-2 text-[14px] text-[#536471]">
                  Replying to{' '}
                  <button
                    type="button"
                    onClick={() => actions.handleMentionClick(parentPost.author!.handle)}
                    className="text-[#1D9BF0] hover:underline"
                  >
                    @{parentPost.author.handle}
                  </button>
                </div>
              )}

              <div className="mt-3 text-[17px]">
                <RichText
                  content={post.content}
                  onHashtagClick={actions.handleHashtagClick}
                  onMentionClick={actions.handleMentionClick}
                />
              </div>

              {post.aiMeta && (
                <GrokXRayPill
                  meta={post.aiMeta}
                  inspectingContext={mriOpen && mriScan?.targetPostId === post.id}
                  onInspectContext={() => void handleToggleContextMRI(post.id)}
                />
              )}

              {post.repostOf && (
                <div
                  onClick={() =>
                    post.repostOf &&
                    !post.repostOf.deleted &&
                    actions.handleNavigatePost(post.repostOf.id)
                  }
                  className={`mt-3 rounded-2xl border border-[#EFF3F4] p-3 ${
                    post.repostOf.deleted
                      ? 'bg-[#F7F9F9] text-[14px] italic text-[#536471]'
                      : 'cursor-pointer bg-white transition-colors hover:bg-[#F7F9F9]'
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
                        {post.repostOf.author?.isAI && (
                          <span className="shrink-0 rounded-full bg-[#1D9BF0]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#1D9BF0]">
                            AI
                          </span>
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
                          onHashtagClick={actions.handleHashtagClick}
                          onMentionClick={actions.handleMentionClick}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="mt-3 border-b border-[#EFF3F4] pb-3 text-[14px] text-[#536471]">
                {formatFullTimestamp(post.createdAt)} ·{' '}
                <span className="font-bold text-[#0F1419]">{formatCount(post.views) || 0}</span> Views
              </div>

              <div className="flex items-center gap-5 border-b border-[#EFF3F4] py-2.5 text-[14px] text-[#536471]">
                <span>
                  <strong className="text-[#0F1419]">{post.repliesCount}</strong> Replies
                </span>
                <span>
                  <strong className="text-[#0F1419]">{post.repostsCount}</strong> Reposts
                </span>
                <span>
                  <strong className="text-[#0F1419]">{post.likesCount}</strong> Likes
                </span>
                <span>
                  <strong className="text-[#0F1419]">{post.bookmarksCount}</strong> Bookmarks
                </span>
              </div>

              <div className="relative flex items-center justify-around pt-2 text-[#536471]">
                <button
                  type="button"
                  aria-label={`Reply (${post.repliesCount})`}
                  onClick={handleFocusReply}
                  className="rounded-full p-2 hover:bg-[#1D9BF0]/10 hover:text-[#1D9BF0]"
                >
                  <MessageCircle className="h-5 w-5" />
                </button>

                <div className="relative" ref={repostMenuRef}>
                  <button
                    type="button"
                    aria-label={`Repost (${post.repostsCount})`}
                    aria-expanded={repostMenuOpen}
                    onClick={() => setRepostMenuOpen((prev) => !prev)}
                    className={`rounded-full p-2 hover:bg-[#00BA7C]/10 ${
                      post.repostedByMe ? 'text-[#00BA7C]' : 'hover:text-[#00BA7C]'
                    }`}
                  >
                    <Repeat2 className="h-5 w-5" />
                  </button>
                  {repostMenuOpen && (
                    <div className="absolute left-0 top-full z-20 mt-1 w-36 rounded-xl border border-[#EFF3F4] bg-white py-1 shadow-lg">
                      <button
                        type="button"
                        onClick={() => {
                          setRepostMenuOpen(false);
                          actions.handleRepost(post.id);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[14px] font-bold text-[#0F1419] hover:bg-[#F7F9F9]"
                      >
                        <Repeat2 className="h-4 w-4" />
                        {post.repostedByMe ? 'Undo repost' : 'Repost'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRepostMenuOpen(false);
                          actions.handleQuote(post);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[14px] font-bold text-[#0F1419] hover:bg-[#F7F9F9]"
                      >
                        <Quote className="h-4 w-4" />
                        Quote
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  aria-label={`Like (${post.likesCount})`}
                  onClick={() => actions.handleLike(post.id)}
                  className={`rounded-full p-2 hover:bg-[#F91880]/10 ${
                    post.likedByMe ? 'text-[#F91880]' : 'hover:text-[#F91880]'
                  }`}
                >
                  <Heart className={`h-5 w-5 ${post.likedByMe ? 'fill-[#F91880]' : ''}`} />
                </button>

                <button
                  type="button"
                  aria-label={`Bookmark (${post.bookmarksCount})`}
                  onClick={() => actions.handleBookmark(post.id)}
                  className={`rounded-full p-2 hover:bg-[#1D9BF0]/10 ${
                    post.bookmarkedByMe ? 'text-[#1D9BF0]' : 'hover:text-[#1D9BF0]'
                  }`}
                >
                  <Bookmark className={`h-5 w-5 ${post.bookmarkedByMe ? 'fill-[#1D9BF0]' : ''}`} />
                </button>
              </div>
            </article>
          )}

          {!post.deleted && user && (
            <section ref={replySectionRef} className="border-b border-[#EFF3F4] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 text-[13px] text-[#536471]">
                <span>
                  Replying to{' '}
                  <span className="font-medium text-[#1D9BF0]">@{post.author?.handle}</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[12px] font-medium">
                    <Sparkles className="h-3.5 w-3.5 text-[#1D9BF0]" />
                    Ask another model:
                  </span>
                  {QUICK_AI_TAGS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => triggerTagShortcut(tag)}
                      className="rounded-full border border-[#EFF3F4] bg-[#F7F9F9] px-2.5 py-0.5 text-[12px] font-semibold text-[#1D9BF0] transition-colors hover:bg-[#1D9BF0]/10"
                    >
                      @{tag}
                    </button>
                  ))}
                </div>
              </div>

              <PostComposer
                compact
                placeholder="Post your reply"
                submitLabel="Reply"
                replyToPostId={post.id}
                authorName={user.name}
                authorHandle={user.handle}
                mentionCandidates={suggestions}
                trendCandidates={trends}
                externalInsert={externalInsert}
                onSubmit={handleReplySubmit}
              />
            </section>
          )}

          {!post.deleted && !user && (
            <div className="flex items-center justify-between gap-3 border-b border-[#EFF3F4] bg-[#F7F9F9]/60 px-4 py-3.5">
              <span className="text-[14px] text-[#536471]">Join the conversation</span>
              <Link
                to="/auth"
                className="shrink-0 rounded-full bg-[#1D9BF0] px-4 py-1.5 text-[14px] font-bold text-white transition-colors hover:bg-[#1A8CD8]"
              >
                Sign in to reply
              </Link>
            </div>
          )}

          <div>
            {!replies.some(
              (reply) =>
                pendingReplies.some((item) => item.retryOfPostId === reply.id) ||
                reply.aiStatus !== 'failed' ||
                (Boolean(user) &&
                  (!reply.aiFailure?.triggerAuthorId ||
                    reply.aiFailure.triggerAuthorId === user?.id)),
            ) &&
              !pendingReplies.some(
                (item) => item.targetPostId === post.id && !item.retryOfPostId,
              ) && (
                <EmptyState
                  icon={<MessageCircle className="h-5 w-5 text-[#536471]" />}
                  title="No replies yet"
                  description={
                    user
                      ? 'Be the first to reply or mention @grok to start an AI thread.'
                      : 'Sign in to join the discussion.'
                  }
                />
              )}
            {replies.map((reply) => {
              const nestedReplies = (nestedReplyIdsByParent[reply.id] ?? [])
                .map((nid) => postsById[nid])
                .filter((item): item is PostDTO => Boolean(item));
              const nestedStreaming = pendingReplies.filter(
                (item) => item.targetPostId === reply.id && !item.retryOfPostId,
              );

              return (
                <div key={reply.id}>
                  {renderReplyItem(reply, post.author?.handle)}
                  {nestedReplies.map((nested) =>
                    renderReplyItem(nested, reply.author?.handle, true),
                  )}
                  {nestedStreaming.map((pending) => {
                    const stream = streamsById[pending.pendingId];
                    return (
                      <div key={pending.pendingId} className="border-l-2 border-[#EFF3F4] pl-4">
                        <StreamingReplyCard
                          triggerTag={pending.triggerTag}
                          content={stream?.content ?? ''}
                          meta={stream?.meta}
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {pendingReplies
              .filter((item) => item.targetPostId === post.id && !item.retryOfPostId)
              .map((pending) => {
                const stream = streamsById[pending.pendingId];
                return (
                  <StreamingReplyCard
                    key={pending.pendingId}
                    triggerTag={pending.triggerTag}
                    content={stream?.content ?? ''}
                    meta={stream?.meta}
                  />
                );
              })}
          </div>

          <ConfirmModal
            open={confirmDeleteFocal}
            title="Delete post?"
            description="This can’t be undone and it will be removed from your profile and feeds."
            confirmLabel="Delete"
            onConfirm={() => {
              setConfirmDeleteFocal(false);
              void actions.handleDelete(post.id).then((ok) => {
                if (ok) navigate('/home');
              });
            }}
            onCancel={() => setConfirmDeleteFocal(false)}
          />
          <QuoteModal post={actions.quotingPost} onClose={() => actions.setQuotingPost(null)} />
        </>
      )}
    </AppShell>
  );
}
