import { useCallback, useRef, useState } from 'react';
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
  const [tab, setTab] = useState<'foryou' | 'following'>('foryou');
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const { user, users } = useAuth();
  const { getFeedPosts, createPost, trends } = useFeed();
  const { showToast } = useToast();
  const actions = usePostActions();

  const feedPosts = getFeedPosts(tab);
  const seenCountRef = useRef(feedPosts.length);

  const pollFetcher = useCallback(async () => {
    const latestCount = getFeedPosts(tab).length;
    return Math.max(0, latestCount - seenCountRef.current);
  }, [getFeedPosts, tab]);

  const { pendingCount, clearPending } = usePolling({
    enabled: Boolean(user),
    intervalMs: 25_000,
    fetcher: pollFetcher,
  });

  const handleComposeSubmit = async (content: string) => {
    try {
      await createPost(content);
      seenCountRef.current += 1;
      showToast('Your post was sent', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to send post', 'error');
    }
  };

  const handleShowNewPosts = () => {
    seenCountRef.current = feedPosts.length;
    clearPending();
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
      <div className="sticky top-0 z-10 grid grid-cols-2 border-b border-[#EFF3F4] bg-white/90 backdrop-blur-md">
        {(['foryou', 'following'] as const).map((key) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setFocusedIndex(null);
                seenCountRef.current = getFeedPosts(key).length;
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
          mentionCandidates={users}
          trendCandidates={trends}
          onSubmit={handleComposeSubmit}
        />
      )}

      {pendingCount > 0 && (
        <button
          type="button"
          onClick={handleShowNewPosts}
          className="w-full border-b border-[#EFF3F4] py-3 text-center text-[14px] font-medium text-[#1D9BF0] transition-colors hover:bg-[#F7F9F9]"
        >
          Show {pendingCount} new {pendingCount === 1 ? 'post' : 'posts'}
        </button>
      )}

      {feedPosts.length === 0 ? (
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
        </div>
      )}

      <QuoteModal post={actions.quotingPost} onClose={() => actions.setQuotingPost(null)} />
    </AppShell>
  );
}
