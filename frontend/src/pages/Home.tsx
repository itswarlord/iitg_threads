import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { CHANNEL_META, POST_CHANNELS, type PostChannel } from '@shared';
import { EmptyState } from '../components/common/EmptyState';
import { useToast } from '../components/common/Toast';
import { AppShell } from '../components/layout/AppShell';
import { PostCard } from '../components/post/PostCard';
import { PostComposer } from '../components/post/PostComposer';
import { QuoteModal } from '../components/post/QuoteModal';
import { useAuth } from '../context/AuthContext';
import { useFeed } from '../context/FeedContext';
import { usePolling } from '../hooks/usePolling';
import { usePostActions } from '../hooks/usePostActions';

export default function Home() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'foryou' | 'following'>('foryou');
  const [channel, setChannel] = useState<PostChannel | 'all'>('all');
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const postRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const { user, suggestions } = useAuth();
  const {
    feedPosts,
    feedTab,
    feedChannel,
    feedNextCursor,
    feedLoading,
    feedLoadingMore,
    loadFeed,
    loadMoreFeed,
    pollNewPostsCount,
    createPost,
    trends,
  } = useFeed();
  const { showToast } = useToast();
  const actions = usePostActions();

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        await loadFeed(tab, channel);
      } catch (error) {
        if (!cancelled) {
          showToast(error instanceof Error ? error.message : 'Unable to load feed', 'error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, tab, channel, loadFeed, showToast]);

  const focusedPostId = focusedIndex !== null ? feedPosts[focusedIndex]?.id : undefined;

  useEffect(() => {
    if (!focusedPostId) return;
    postRefs.current.get(focusedPostId)?.scrollIntoView?.({ block: 'nearest' });
  }, [focusedPostId]);

  const pollFetcher = useCallback(async () => {
    return pollNewPostsCount(tab, undefined, channel);
  }, [pollNewPostsCount, tab, channel]);

  const { pendingCount, clearPending } = usePolling({
    enabled: Boolean(user),
    intervalMs: 25_000,
    fetcher: pollFetcher,
  });

  const switchTab = (key: 'foryou' | 'following') => {
    setTab(key);
    setFocusedIndex(null);
    clearPending();
  };

  const switchChannel = (nextChannel: PostChannel | 'all') => {
    setChannel(nextChannel);
    setFocusedIndex(null);
    clearPending();
  };

  const handleComposeSubmit = async (
    content: string,
    postChannel?: PostChannel,
  ): Promise<boolean> => {
    try {
      const { post, aiPending } = await createPost(content, undefined, postChannel ?? 'general');
      if (aiPending.length > 0) {
        showToast('Post sent — streaming AI reply…', 'info');
        navigate(`/post/${post.id}`, { state: { aiPending } });
      } else {
        showToast('Your post was sent', 'success');
      }
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to send post', 'error');
      return false;
    }
  };

  const handleShowNewPosts = async () => {
    clearPending();
    try {
      await loadFeed(tab, channel);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to refresh feed', 'error');
    }
  };

  return (
    <AppShell
      title="Home"
      onNextShortcut={() => {
        if (feedPosts.length === 0) return;
        setFocusedIndex((prev) => (prev === null ? 0 : Math.min(feedPosts.length - 1, prev + 1)));
      }}
      onPrevShortcut={() => {
        if (feedPosts.length === 0) return;
        setFocusedIndex((prev) => (prev === null ? 0 : Math.max(0, prev - 1)));
      }}
      onLikeShortcut={() => {
        if (focusedIndex === null) return;
        const target = feedPosts[focusedIndex];
        if (target) actions.handleLike(target.id);
      }}
      onEnterShortcut={() => {
        if (focusedPostId) navigate(`/post/${focusedPostId}`);
      }}
      onEscapeShortcut={() => setFocusedIndex(null)}
    >
      <div className="sticky top-[57px] z-10 grid grid-cols-2 border-b border-[#EFF3F4] bg-white/90 backdrop-blur-md md:top-0">
        {(['foryou', 'following'] as const).map((key) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => switchTab(key)}
              className="relative flex h-[53px] items-center justify-center text-[15px] transition-colors hover:bg-[#EFF3F4]/70"
            >
              <span className={active ? 'font-bold text-[#0F1419]' : 'font-medium text-[#536471]'}>
                {key === 'foryou' ? 'For You' : 'Following'}
              </span>
              {active && (
                <span className="absolute bottom-0 h-1 w-14 rounded-full bg-[#1D9BF0]" />
              )}
            </button>
          );
        })}
      </div>

      <div
        role="group"
        aria-label="Filter feed by channel"
        className="flex items-center gap-1 overflow-x-auto border-b border-[#EFF3F4] bg-white px-4 py-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {(['all', ...POST_CHANNELS] as const).map((item) => {
          const active = channel === item;
          const label = item === 'all' ? 'All' : CHANNEL_META[item].label;
          return (
            <button
              key={item}
              type="button"
              aria-pressed={active}
              onClick={() => switchChannel(item)}
              className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                active
                  ? 'bg-[#0F1419] text-white'
                  : 'bg-[#EFF3F4] text-[#536471] hover:bg-[#E1E8ED]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {user && (
        <PostComposer
          authorName={user.name}
          authorHandle={user.handle}
          initialChannel={channel === 'all' ? 'general' : channel}
          mentionCandidates={suggestions}
          trendCandidates={trends}
          onSubmit={handleComposeSubmit}
        />
      )}

      {pendingCount > 0 && (
        <button
          type="button"
          onClick={() => void handleShowNewPosts()}
          className="w-full border-b border-[#EFF3F4] py-3 text-center text-[14px] font-medium text-[#1D9BF0] transition-colors hover:bg-[#F7F9F9]"
        >
          Show {pendingCount} new {pendingCount === 1 ? 'post' : 'posts'}
        </button>
      )}

      {feedTab !== tab || feedChannel !== channel || (feedLoading && feedPosts.length === 0) ? (
        <div className="divide-y divide-[#EFF3F4]">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="flex gap-3 px-4 py-4">
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-[#EFF3F4]" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-40 animate-pulse rounded bg-[#EFF3F4]" />
                <div className="h-4 w-full animate-pulse rounded bg-[#EFF3F4]" />
                <div className="h-4 w-2/3 animate-pulse rounded bg-[#EFF3F4]" />
              </div>
            </div>
          ))}
        </div>
      ) : feedPosts.length === 0 ? (
        <EmptyState
          icon={<Sparkles className="h-6 w-6 text-[#1D9BF0]" />}
          title={
            tab === 'following'
              ? 'Your Following feed is quiet'
              : channel !== 'all'
                ? `No posts in ${CHANNEL_META[channel].label} yet`
                : 'No posts yet'
          }
          description={
            tab === 'following'
              ? 'Follow a few accounts or switch to For You to discover trending discussions.'
              : 'Publish the first post above or ask @grok a question.'
          }
          action={
            tab === 'following' ? (
              <button
                type="button"
                onClick={() => switchTab('foryou')}
                className="rounded-full bg-[#1D9BF0] px-5 py-2 text-[14px] font-bold text-white hover:bg-[#1A8CD8]"
              >
                Browse For You
              </button>
            ) : undefined
          }
        />
      ) : (
        <div>
          {feedPosts.map((post, index) => (
            <div
              key={post.id}
              ref={(el) => {
                if (el) postRefs.current.set(post.id, el);
                else postRefs.current.delete(post.id);
              }}
            >
              <PostCard
                post={post}
                focused={focusedIndex === index}
                onLike={actions.handleLike}
                onRepost={actions.handleRepost}
                onQuote={actions.handleQuote}
                onBookmark={actions.handleBookmark}
                onDelete={actions.canDelete(post) ? actions.handleDelete : undefined}
                onNavigate={actions.handleNavigatePost}
                onHashtagClick={actions.handleHashtagClick}
                onMentionClick={actions.handleMentionClick}
              />
            </div>
          ))}

          {feedNextCursor && (
            <div className="border-b border-[#EFF3F4] p-4 text-center">
              <button
                type="button"
                disabled={feedLoadingMore}
                onClick={() =>
                  void loadMoreFeed().catch((err) => {
                    showToast(
                      err instanceof Error ? err.message : 'Unable to load more posts',
                      'error',
                    );
                  })
                }
                className="rounded-full border border-[#CFD9DE] bg-white px-5 py-2 text-[14px] font-bold text-[#1D9BF0] transition-colors hover:bg-[#EFF3F4] disabled:opacity-50"
              >
                {feedLoadingMore ? 'Loading…' : 'Show more posts'}
              </button>
            </div>
          )}
        </div>
      )}

      <QuoteModal post={actions.quotingPost} onClose={() => actions.setQuotingPost(null)} />
    </AppShell>
  );
}
