import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Hash, Newspaper, Search } from 'lucide-react';
import type { PostDTO, UserDTO } from '@shared';
import { apiRequest } from '../api/client';
import { AvatarBadge } from '../components/common/AvatarBadge';
import { EmptyState } from '../components/common/EmptyState';
import { FollowButton } from '../components/common/FollowButton';
import { useToast } from '../components/common/Toast';
import { AppShell } from '../components/layout/AppShell';
import { PostCard } from '../components/post/PostCard';
import { QuoteModal } from '../components/post/QuoteModal';
import { useAuth } from '../context/AuthContext';
import { useFeed } from '../context/FeedContext';
import { useDebounce } from '../hooks/useDebounce';
import { usePostActions } from '../hooks/usePostActions';

export default function Explore() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('q') ?? '';
  const [queryInput, setQueryInput] = useState(initialQuery);
  const [filterType, setFilterType] = useState<'all' | 'users' | 'posts'>('all');
  const debouncedQuery = useDebounce(queryInput, 150);

  const navigate = useNavigate();
  const { user, toggleFollow } = useAuth();
  const { postsById, ingestPosts, trends, news } = useFeed();
  const { showToast } = useToast();
  const actions = usePostActions();

  const [matchedUsers, setMatchedUsers] = useState<UserDTO[]>([]);
  const [matchedPostIds, setMatchedPostIds] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const paramQ = searchParams.get('q') ?? '';
    setQueryInput(paramQ);
  }, [searchParams]);

  const trimmedInput = queryInput.trim();
  const paramQ = (searchParams.get('q') ?? '').trim();
  const activeQuery = !trimmedInput
    ? ''
    : (trimmedInput === paramQ ? paramQ : debouncedQuery).trim();
  const isDebouncing = Boolean(trimmedInput) && trimmedInput !== activeQuery;

  const resetResults = () => {
    setMatchedUsers([]);
    setMatchedPostIds([]);
  };

  useEffect(() => {
    if (!activeQuery) {
      setMatchedUsers([]);
      setMatchedPostIds([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setMatchedUsers([]);
    setMatchedPostIds([]);
    setSearching(true);
    (async () => {
      try {
        const res = await apiRequest<{ users: UserDTO[]; posts: PostDTO[] }>(
          `/api/search?q=${encodeURIComponent(activeQuery)}&type=${filterType}`,
        );
        if (cancelled) return;
        ingestPosts(res.posts);
        setMatchedUsers(res.users);
        setMatchedPostIds(res.posts.map((p) => p.id));
      } catch (error) {
        if (!cancelled) {
          showToast(error instanceof Error ? error.message : 'Search failed', 'error');
        }
      } finally {
        if (!cancelled) {
          setSearching(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeQuery, filterType, user?.id, ingestPosts, showToast]);

  const matchedPosts = matchedPostIds
    .map((id) => postsById[id])
    .filter((post): post is PostDTO => Boolean(post && !post.deleted && post.aiStatus !== 'failed'));

  const applyQuery = (next: string) => {
    if (next.trim() !== trimmedInput) {
      resetResults();
    }
    setQueryInput(next);
    if (next.trim()) {
      setSearchParams({ q: next.trim() }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const handleFollowCandidate = async (candidate: UserDTO) => {
    const prevUsers = matchedUsers;
    const wasFollowing = Boolean(candidate.isFollowing);
    const nextFollowing = !wasFollowing;
    const delta = nextFollowing ? 1 : -1;

    setMatchedUsers((prev) =>
      prev.map((item) =>
        item.id === candidate.id
          ? {
              ...item,
              isFollowing: nextFollowing,
              followersCount: Math.max(0, item.followersCount + delta),
            }
          : item,
      ),
    );

    try {
      const res = await toggleFollow(candidate.id, wasFollowing);
      setMatchedUsers((prev) =>
        prev.map((item) =>
          item.id === candidate.id
            ? { ...item, isFollowing: res.following, followersCount: res.followersCount }
            : item,
        ),
      );
    } catch (error) {
      setMatchedUsers(prevUsers);
      showToast(
        error instanceof Error ? error.message : 'Unable to update follow status',
        'error',
      );
    }
  };

  return (
    <AppShell title="Explore">
      <div className="sticky top-[57px] z-10 border-b border-[#EFF3F4] bg-white/90 px-4 pt-3 backdrop-blur-md md:top-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            applyQuery(queryInput);
          }}
          className="relative"
        >
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#536471]" />
          <input
            type="search"
            value={queryInput}
            onChange={(e) => {
              const val = e.target.value;
              if (val.trim() !== trimmedInput) {
                resetResults();
              }
              setQueryInput(val);
              if (!val.trim()) setSearchParams({}, { replace: true });
            }}
            placeholder="Search posts, #hashtags, or @users"
            aria-label="Search posts, hashtags, or users"
            className="w-full rounded-full border border-transparent bg-[#EFF3F4] py-2.5 pl-11 pr-4 text-[15px] text-[#0F1419] placeholder-[#536471] focus:border-[#1D9BF0] focus:bg-white focus:outline-none"
          />
        </form>

        <div className="mt-2 grid grid-cols-3">
          {(['all', 'users', 'posts'] as const).map((key) => {
            const active = filterType === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilterType(key)}
                className="relative flex h-11 items-center justify-center text-[14px] capitalize transition-colors hover:bg-[#EFF3F4]/70"
              >
                <span className={active ? 'font-bold text-[#0F1419]' : 'font-medium text-[#536471]'}>
                  {key}
                </span>
                {active && <span className="absolute bottom-0 h-1 w-12 rounded-full bg-[#1D9BF0]" />}
              </button>
            );
          })}
        </div>
      </div>

      {!activeQuery ? (
        <div>
          <section className="border-b border-[#EFF3F4]">
            <div className="flex items-center gap-2 px-4 pb-2 pt-4">
              <Newspaper className="h-5 w-5 text-[#1D9BF0]" />
              <h2 className="text-[19px] font-extrabold text-[#0F1419]">Today’s News</h2>
            </div>
            <div className="divide-y divide-[#EFF3F4]">
              {news.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(`/post/${item.postId}`)}
                  className="block w-full px-4 py-3 text-left transition-colors hover:bg-[#F7F9F9]"
                >
                  <div className="text-[12px] text-[#536471]">
                    {item.category} · @{item.authorHandle}
                  </div>
                  <div className="mt-0.5 text-[15px] font-bold text-[#0F1419]">{item.title}</div>
                  <div className="mt-1 text-[12px] text-[#536471]">
                    {item.engagementCount} engagements
                  </div>
                </button>
              ))}
            </div>
          </section>

          <section>
            <div className="flex items-center gap-2 px-4 pb-2 pt-4">
              <Hash className="h-5 w-5 text-[#1D9BF0]" />
              <h2 className="text-[19px] font-extrabold text-[#0F1419]">Trending Hashtags</h2>
            </div>
            <div className="divide-y divide-[#EFF3F4]">
              {trends.map((trend, idx) => (
                <button
                  key={trend.tag}
                  type="button"
                  onClick={() => applyQuery(`#${trend.tag}`)}
                  className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-[#F7F9F9]"
                >
                  <div>
                    <div className="text-[12px] text-[#536471]">
                      {idx + 1} · {trend.category}
                    </div>
                    <div className="text-[15px] font-bold text-[#0F1419]">#{trend.tag}</div>
                  </div>
                  <span className="text-[13px] text-[#536471]">{trend.count} posts</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      ) : (searching || isDebouncing) && matchedUsers.length === 0 && matchedPosts.length === 0 ? (
        <div className="p-6 text-center text-[14px] text-[#536471]">Searching…</div>
      ) : matchedUsers.length === 0 && matchedPosts.length === 0 ? (
        <EmptyState
          title={`No results for "${activeQuery}"`}
          description="Try searching for a different keyword, @handle, or #hashtag."
          action={
            <button
              type="button"
              onClick={() => applyQuery('')}
              className="rounded-full border border-[#CFD9DE] px-4 py-2 text-[14px] font-bold text-[#0F1419] hover:bg-[#EFF3F4]"
            >
              Clear search
            </button>
          }
        />
      ) : (
        <div>
          {matchedUsers.length > 0 && (
            <section className="border-b border-[#EFF3F4]">
              <h3 className="px-4 pb-1 pt-3 text-[14px] font-bold text-[#536471]">People</h3>
              {matchedUsers.map((candidate) => (
                <div
                  key={candidate.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#F7F9F9]"
                >
                  <Link
                    to={`/profile/${candidate.handle}`}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <AvatarBadge
                      name={candidate.name}
                      handle={candidate.handle}
                      isAI={candidate.isAI}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[15px] font-bold text-[#0F1419]">
                          {candidate.name}
                        </span>
                        {candidate.isAI && (
                          <span className="rounded-full bg-[#1D9BF0]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#1D9BF0]">
                            AI
                          </span>
                        )}
                      </div>
                      <div className="text-[13px] text-[#536471]">@{candidate.handle}</div>
                      {candidate.bio && (
                        <p className="mt-0.5 line-clamp-1 text-[13px] text-[#0F1419]">
                          {candidate.bio}
                        </p>
                      )}
                    </div>
                  </Link>

                  {user?.id !== candidate.id && (
                    <FollowButton
                      following={Boolean(candidate.isFollowing)}
                      onToggle={() => handleFollowCandidate(candidate)}
                    />
                  )}
                </div>
              ))}
            </section>
          )}

          {matchedPosts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              onLike={actions.handleLike}
              onRepost={actions.handleRepost}
              onQuote={actions.handleQuote}
              onBookmark={actions.handleBookmark}
              onDelete={actions.canDelete(post) ? actions.handleDelete : undefined}
              onNavigate={actions.handleNavigatePost}
              onHashtagClick={(tag) => applyQuery(`#${tag}`)}
              onMentionClick={actions.handleMentionClick}
            />
          ))}
        </div>
      )}

      <QuoteModal post={actions.quotingPost} onClose={() => actions.setQuotingPost(null)} />
    </AppShell>
  );
}
