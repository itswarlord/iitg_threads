import { useState, type RefObject } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { BadgeCheck, Search } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useFeed } from '../../context/FeedContext';
import { formatUserFlair } from '../../utils/format';
import { AvatarBadge } from '../common/AvatarBadge';
import { FollowButton } from '../common/FollowButton';
import { useToast } from '../common/Toast';

interface RightSidebarProps {
  searchInputRef?: RefObject<HTMLInputElement | null>;
}

export function RightSidebar({ searchInputRef }: RightSidebarProps) {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const isExplore = pathname === '/explore';
  const { suggestions, toggleFollow } = useAuth();
  const { news, trends } = useFeed();
  const { showToast } = useToast();

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    navigate(`/explore?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <aside className="hidden lg:block lg:w-[290px] xl:w-[350px] shrink-0 pl-6 pr-2 py-2 sticky top-0 h-screen overflow-y-auto">
      {!isExplore && (
        <div className="sticky top-0 z-10 bg-white pb-3 pt-1">
          <form onSubmit={handleSearchSubmit} className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#536471]" />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              aria-label="Search posts and users"
              className="w-full rounded-full border border-transparent bg-[#EFF3F4] py-2.5 pl-11 pr-4 text-[15px] text-[#0F1419] placeholder-[#536471] transition-colors focus:border-[#1D9BF0] focus:bg-white focus:outline-none"
            />
          </form>
        </div>
      )}

      <div className="flex flex-col gap-4 pb-8">
        {!isExplore && (
          <>
            {news.length > 0 && (
              <section className="overflow-hidden rounded-2xl border border-[#EFF3F4] bg-[#F7F9F9]">
                <h2 className="px-4 pb-2 pt-3 text-[19px] font-extrabold text-[#0F1419]">
                  Campus Notices
                </h2>
                <div>
                  {news.slice(0, 3).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(`/post/${item.postId}`)}
                      className="block w-full px-4 py-2.5 text-left transition-colors hover:bg-[#EFF3F4]"
                    >
                      <div className="text-[12px] text-[#536471]">
                        {item.category} · @{item.authorHandle}
                      </div>
                      <div className="mt-0.5 text-[14px] font-bold leading-snug text-[#0F1419]">
                        {item.title}
                      </div>
                      <div className="mt-1 text-[12px] text-[#536471]">
                        {item.engagementCount} engagements
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {trends.length > 0 && (
              <section className="overflow-hidden rounded-2xl border border-[#EFF3F4] bg-[#F7F9F9]">
                <h2 className="px-4 pb-2 pt-3 text-[19px] font-extrabold text-[#0F1419]">
                  Campus Trending
                </h2>
                <div>
                  {trends.slice(0, 5).map((trend) => (
                    <button
                      key={trend.tag}
                      type="button"
                      onClick={() => navigate(`/explore?q=${encodeURIComponent(`#${trend.tag}`)}`)}
                      className="block w-full px-4 py-2.5 text-left transition-colors hover:bg-[#EFF3F4]"
                    >
                      <div className="text-[12px] text-[#536471]">{trend.category}</div>
                      <div className="text-[15px] font-bold text-[#0F1419]">#{trend.tag}</div>
                      <div className="text-[12px] text-[#536471]">{trend.count} posts</div>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/explore')}
                  className="w-full px-4 py-3 text-left text-[14px] font-medium text-[#1D9BF0] transition-colors hover:bg-[#EFF3F4]"
                >
                  Show more
                </button>
              </section>
            )}
          </>
        )}

        {suggestions.length > 0 && (
          <section className="overflow-hidden rounded-2xl border border-[#EFF3F4] bg-[#F7F9F9]">
            <h2 className="px-4 pb-2 pt-3 text-[19px] font-extrabold text-[#0F1419]">
              Who to follow
            </h2>
            <div>
              {suggestions.slice(0, 3).map((candidate) => {
                const flairText = candidate.isAI ? '' : formatUserFlair(candidate.flair, 'compact');
                return (
                <div
                  key={candidate.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#EFF3F4]"
                >
                  <Link
                    to={`/profile/${candidate.handle}`}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <AvatarBadge
                      name={candidate.name}
                      handle={candidate.handle}
                      isAI={candidate.isAI}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-[14px] font-bold text-[#0F1419]">
                          {candidate.name}
                        </span>
                        {candidate.verified && (
                          <BadgeCheck
                            className="h-4 w-4 shrink-0 text-[#1D9BF0]"
                            aria-label="Verified campus account"
                          />
                        )}
                      </div>
                      <div className="truncate text-[13px] text-[#536471]">
                        @{candidate.handle}
                        {flairText ? ` · ${flairText}` : ''}
                      </div>
                    </div>
                  </Link>
                  <FollowButton
                    following={Boolean(candidate.isFollowing)}
                    onToggle={async () => {
                      try {
                        await toggleFollow(candidate.id, Boolean(candidate.isFollowing));
                      } catch (error) {
                        showToast(
                          error instanceof Error ? error.message : 'Unable to update follow status',
                          'error',
                        );
                      }
                    }}
                  />
                </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
}
