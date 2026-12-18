import { Bookmark } from 'lucide-react';
import { EmptyState } from '../components/common/EmptyState';
import { AppShell } from '../components/layout/AppShell';
import { PostCard } from '../components/post/PostCard';
import { QuoteModal } from '../components/post/QuoteModal';
import { useAuth } from '../context/AuthContext';
import { useFeed } from '../context/FeedContext';
import { usePostActions } from '../hooks/usePostActions';

export default function Bookmarks() {
  const { user } = useAuth();
  const { getBookmarks } = useFeed();
  const actions = usePostActions();
  const bookmarks = getBookmarks();

  return (
    <AppShell title="Bookmarks">
      <div className="sticky top-0 z-10 border-b border-[#EFF3F4] bg-white/90 px-4 py-3 backdrop-blur-md">
        <h2 className="text-[20px] font-extrabold text-[#0F1419]">Bookmarks</h2>
        <p className="text-[13px] text-[#536471]">
          {user ? `@${user.handle} · ` : ''}
          {bookmarks.length} saved {bookmarks.length === 1 ? 'post' : 'posts'}
        </p>
      </div>

      {bookmarks.length === 0 ? (
        <EmptyState
          icon={<Bookmark className="h-6 w-6 text-[#1D9BF0]" />}
          title="Save posts for later"
          description="Bookmark threads and @grok answers to quickly revisit them here."
        />
      ) : (
        <div>
          {bookmarks.map((post) => (
            <PostCard
              key={post.id}
              post={post}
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
