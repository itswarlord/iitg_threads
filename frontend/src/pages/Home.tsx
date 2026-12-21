import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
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
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const { user, suggestions } = useAuth();
  const {
    feedPosts,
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

  const sinceRef = useRef<string>(new Date().toISOString());

  // For You is gravity-ranked, so the newest post may not be loaded[0].
  const latestCreatedAt = (items: Array<{ createdAt: string }>): string => {
    if (items.length === 0) return new Date().toISOString();
    return items.reduce((latest, item) =>
      Date.parse(item.createdAt) > Date.parse(latest) ? item.createdAt : latest,
    items[0].createdAt);
  };

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const loaded = await loadFeed(tab);
        if (!cancelled) {
          sinceRef.current = latestCreatedAt(loaded);
        }
      } catch (error) {
        if (!cancelled) {
          showToast(error instanceof Error ? error.message : 'Unable to load feed', 'error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, tab, loadFeed, showToast]);

  const pollFetcher = useCallback(async () => {
    return pollNewPostsCount(tab, sinceRef.current);
  }, [pollNewPostsCount, tab]);

  const { pendingCount, clearPending } = usePolling({
    enabled: Boolean(user),
    intervalMs: 25_000,
    fetcher: pollFetcher,
  });

  const handleComposeSubmit = async (content: string): Promise<boolean> => {
    try {
      const { post, aiPending } = await createPost(content);
      if (post.createdAt > sinceRef.current) {
        sinceRef.current = post.createdAt;
      }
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
      const loaded = await loadFeed(tab);
      sinceRef.current = latestCreatedAt(loaded);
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
      onEscapeShortcut={() => setFocusedIndex(null)}
    >
      <div className="sticky top-[57px] z-10 grid grid-cols-2 border-b border-[#EFF3F4] bg-white/90 backdrop-blur-md md:top-0">
        {(['foryou', 'following'] as const).map((key) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setFocusedIndex(null);
                clearPending();
              }}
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

      {user && (
        <PostComposer
          authorName={user.name}
          authorHandle={user.handle}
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

      {feedLoading && feedPosts.length === 0 ? (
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
          title={tab === 'following' ? 'Your Following feed is quiet' : 'No posts yet'}
          description={
            tab === 'following'
              ? 'Follow a few accounts or switch to For You to discover trending discussions.'
              : 'Publish the first post above or ask @grok a question.'
          }
          action={
            tab === 'following' ? (
              <button
                type="button"
                onClick={() => setTab('foryou')}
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
            <PostCard
              key={post.id}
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
