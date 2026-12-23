import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, Calendar, Sparkles, X } from 'lucide-react';
import {
  STUDENT_BRANCHES,
  STUDENT_HOSTELS,
  STUDENT_YEARS,
  updateProfileSchema,
  type PostDTO,
  type UserDTO,
} from '@shared';
import { apiRequest } from '../api/client';
import { AvatarBadge } from '../components/common/AvatarBadge';
import { EmptyState } from '../components/common/EmptyState';
import { FollowButton } from '../components/common/FollowButton';
import { useToast } from '../components/common/Toast';
import { AppShell } from '../components/layout/AppShell';
import { PostCard } from '../components/post/PostCard';
import { QuoteModal } from '../components/post/QuoteModal';
import { AlgorithmMRITab } from '../components/profile/AlgorithmMRITab';
import { useAuth } from '../context/AuthContext';
import { useFeed } from '../context/FeedContext';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';
import { usePostActions } from '../hooks/usePostActions';

export default function Profile() {
  const { handle = '' } = useParams();
  const navigate = useNavigate();
  const { user, toggleFollow, updateProfile } = useAuth();
  const { postsById, ingestPosts } = useFeed();
  const { showToast } = useToast();
  const actions = usePostActions();

  const [tab, setTab] = useState<'posts' | 'replies' | 'likes' | 'algorithm'>('posts');
  const [profileUser, setProfileUser] = useState<UserDTO | null>(null);
  const [postIds, setPostIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const userPickedTabRef = useRef(false);
  const loadedHandleRef = useRef<string | null>(null);
  const skipTabFetchRef = useRef<'posts' | 'replies' | 'likes' | null>(null);
  const editModalRef = useRef<HTMLFormElement>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editHostel, setEditHostel] = useState('');
  const [editBranch, setEditBranch] = useState('');
  const [editYearLabel, setEditYearLabel] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useModalFocusTrap(editOpen, editModalRef);

  useEffect(() => {
    const cleanHandle = handle.trim().replace(/^@/, '');
    if (!cleanHandle) {
      loadedHandleRef.current = null;
      userPickedTabRef.current = false;
      skipTabFetchRef.current = null;
      setProfileUser(null);
      setPostIds([]);
      setEditOpen(false);
      setLoading(false);
      return;
    }

    const handleKey = cleanHandle.toLowerCase();
    if (loadedHandleRef.current !== handleKey) {
      loadedHandleRef.current = handleKey;
      userPickedTabRef.current = false;
      skipTabFetchRef.current = null;
      setProfileUser(null);
      setPostIds([]);
      setEditOpen(false);
      setTab((prev) => (prev === 'algorithm' ? 'posts' : prev));
    } else if (tab === 'algorithm') {
      return;
    } else if (skipTabFetchRef.current === tab) {
      skipTabFetchRef.current = null;
      return;
    }

    let cancelled = false;
    setLoading(true);
    const url = userPickedTabRef.current
      ? `/api/users/${encodeURIComponent(cleanHandle)}?tab=${tab}`
      : `/api/users/${encodeURIComponent(cleanHandle)}`;
    (async () => {
      try {
        const res = await apiRequest<{
          user: UserDTO;
          posts: PostDTO[];
          tab?: 'posts' | 'replies' | 'likes';
        }>(url);
        if (cancelled) return;
        ingestPosts(res.posts);
        setProfileUser(res.user);
        setPostIds(res.posts.map((p) => p.id));
        if (!userPickedTabRef.current) {
          const resolvedTab = res.tab ?? (res.user.isAI ? 'replies' : 'posts');
          if (resolvedTab !== tab) {
            skipTabFetchRef.current = resolvedTab;
            setTab(resolvedTab);
          }
        }
      } catch {
        if (!cancelled) {
          setProfileUser(null);
          setPostIds([]);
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
  }, [handle, tab, user?.id, ingestPosts]);

  useEffect(() => {
    if (!editOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setEditOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editOpen]);

  const isOwner = Boolean(user && profileUser && user.id === profileUser.id);
  const displayUser = profileUser
    ? isOwner && user?.rollNumber
      ? { ...profileUser, rollNumber: user.rollNumber }
      : profileUser
    : null;

  const tabPosts = postIds
    .map((id) => postsById[id])
    .filter((post): post is PostDTO => Boolean(post && !post.deleted && post.aiStatus !== 'failed'));

  const openEditModal = () => {
    if (!displayUser) return;
    setEditName(displayUser.name);
    setEditBio(displayUser.bio);
    setEditHostel(displayUser.flair?.hostel ?? '');
    setEditBranch(displayUser.flair?.branch ?? '');
    setEditYearLabel(displayUser.flair?.yearLabel ?? '');
    setEditError(null);
    setEditOpen(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setEditError(null);
    const parsed = updateProfileSchema.safeParse({
      name: editName,
      bio: editBio,
      hostel: editHostel,
      branch: editBranch,
      yearLabel: editYearLabel,
    });
    if (!parsed.success) {
      setEditError(parsed.error.issues[0]?.message ?? 'Invalid profile details');
      return;
    }

    setSaving(true);
    try {
      const updated = await updateProfile(parsed.data);
      setProfileUser(updated);
      setEditOpen(false);
      showToast('Profile updated', 'success');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to update profile');
    } finally {
      setSaving(false);
    }
  };

  const handleFollowToggle = async () => {
    if (!displayUser) return;
    const prevProfile = displayUser;
    const wasFollowing = Boolean(prevProfile.isFollowing);
    const nextFollowing = !wasFollowing;
    const delta = nextFollowing ? 1 : -1;

    setProfileUser({
      ...prevProfile,
      isFollowing: nextFollowing,
      followersCount: Math.max(0, prevProfile.followersCount + delta),
    });

    try {
      const res = await toggleFollow(prevProfile.id, wasFollowing);
      setProfileUser((curr) =>
        curr ? { ...curr, isFollowing: res.following, followersCount: res.followersCount } : curr,
      );
    } catch (err) {
      setProfileUser(prevProfile);
      showToast(err instanceof Error ? err.message : 'Please sign in first', 'error');
    }
  };

  const joinedLabel = displayUser
    ? new Date(displayUser.createdAt).toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      })
    : '';

  return (
    <AppShell title={displayUser ? displayUser.name : 'Profile'}>
      <div className="sticky top-[57px] z-10 flex items-center gap-5 border-b border-[#EFF3F4] bg-white/90 px-4 py-2.5 backdrop-blur-md md:top-0">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Back"
          className="rounded-full p-2 text-[#0F1419] transition-colors hover:bg-[#EFF3F4]"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 className="truncate text-[19px] font-extrabold text-[#0F1419]">
              {displayUser ? displayUser.name : 'Profile'}
            </h2>
            {displayUser?.verified && (
              <BadgeCheck
                className="h-4 w-4 shrink-0 text-[#1D9BF0]"
                aria-label="Verified campus account"
              />
            )}
            {displayUser?.isAI && (
              <span className="rounded-full bg-[#1D9BF0]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#1D9BF0]">
                AI
              </span>
            )}
          </div>
          {displayUser && (
            <p className="text-[12px] text-[#536471]">{displayUser.postsCount} posts</p>
          )}
        </div>
      </div>

      {loading && !displayUser ? (
        <div className="p-6 text-center text-[14px] text-[#536471]">Loading profile…</div>
      ) : !displayUser ? (
        <EmptyState
          title="This account doesn’t exist"
          description="Try searching for another @handle on Explore."
          action={
            <button
              type="button"
              onClick={() => navigate('/explore')}
              className="rounded-full bg-[#1D9BF0] px-5 py-2 text-[14px] font-bold text-white hover:bg-[#1A8CD8]"
            >
              Go to Explore
            </button>
          }
        />
      ) : (
        <>
          <div
            className={`h-32 w-full ${
              displayUser.isAI
                ? 'bg-gradient-to-r from-[#E8F5FD] via-[#EFF3F4] to-[#E8F5FD]'
                : 'bg-[#EFF3F4]'
            }`}
          />

          <div className="px-4 pb-4">
            <div className="-mt-10 flex items-end justify-between">
              <div className="rounded-full bg-white p-1">
                <AvatarBadge
                  name={displayUser.name}
                  handle={displayUser.handle}
                  isAI={displayUser.isAI}
                  size="xl"
                />
              </div>

              {isOwner ? (
                <button
                  type="button"
                  onClick={openEditModal}
                  className="rounded-full border border-[#CFD9DE] bg-white px-4 py-1.5 text-[14px] font-bold text-[#0F1419] transition-colors hover:bg-[#EFF3F4]"
                >
                  Edit profile
                </button>
              ) : (
                <FollowButton
                  size="md"
                  following={Boolean(displayUser.isFollowing)}
                  onToggle={handleFollowToggle}
                />
              )}
            </div>

            <div className="mt-3">
              <div className="flex items-center gap-1.5">
                <h1 className="text-[20px] font-extrabold text-[#0F1419]">{displayUser.name}</h1>
                {displayUser.verified && (
                  <BadgeCheck
                    className="h-5 w-5 shrink-0 text-[#1D9BF0]"
                    aria-label="Verified campus account"
                  />
                )}
                {displayUser.isAI && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#1D9BF0]/10 px-2 py-0.5 text-[11px] font-semibold text-[#1D9BF0]">
                    <Sparkles className="h-3 w-3" />
                    AI Agent
                  </span>
                )}
              </div>
              <div className="text-[15px] text-[#536471]">@{displayUser.handle}</div>
            </div>

            {displayUser.bio && (
              <p className="mt-3 text-[15px] leading-snug text-[#0F1419]">{displayUser.bio}</p>
            )}

            {!displayUser.isAI &&
              [displayUser.flair?.branch, displayUser.flair?.hostel, displayUser.flair?.yearLabel].some(
                Boolean,
              ) && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {[
                    displayUser.flair?.branch,
                    displayUser.flair?.hostel,
                    displayUser.flair?.yearLabel,
                  ]
                    .filter((item): item is string => Boolean(item?.trim()))
                    .map((chip) => (
                      <span
                        key={chip}
                        className="rounded-full bg-[#EFF3F4] px-2.5 py-0.5 text-[12px] font-medium text-[#536471]"
                      >
                        {chip}
                      </span>
                    ))}
                </div>
              )}

            {isOwner && user?.rollNumber && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[13px] text-[#536471]">
                <span>
                  Roll No: <strong className="text-[#0F1419]">{user.rollNumber}</strong>
                </span>
                <span className="text-[#8B98A5]">· Only visible to you</span>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-4 text-[14px] text-[#536471]">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-4 w-4" />
                Joined {joinedLabel}
              </span>
            </div>

            <div className="mt-3 flex items-center gap-5 text-[14px] text-[#536471]">
              <span>
                <strong className="text-[#0F1419]">{displayUser.followingCount}</strong> Following
              </span>
              <span>
                <strong className="text-[#0F1419]">{displayUser.followersCount}</strong> Followers
              </span>
            </div>
          </div>

          {(() => {
            const showAlgorithmTab = isOwner && !displayUser.isAI;
            const tabKeys = showAlgorithmTab
              ? (['posts', 'replies', 'likes', 'algorithm'] as const)
              : (['posts', 'replies', 'likes'] as const);
            return (
              <div
                className={`grid border-b border-[#EFF3F4] ${
                  showAlgorithmTab ? 'grid-cols-4' : 'grid-cols-3'
                }`}
              >
                {tabKeys.map((key) => {
                  const active = tab === key;
                  const label = key === 'algorithm' ? 'My Algorithm' : key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        userPickedTabRef.current = true;
                        setTab(key);
                      }}
                      className="relative flex h-12 items-center justify-center text-[15px] capitalize transition-colors hover:bg-[#EFF3F4]/70"
                    >
                      <span
                        className={active ? 'font-bold text-[#0F1419]' : 'font-medium text-[#536471]'}
                      >
                        {label}
                      </span>
                      {active && (
                        <span className="absolute bottom-0 h-1 w-14 rounded-full bg-[#1D9BF0]" />
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })()}

          {tab === 'algorithm' && isOwner && !displayUser.isAI ? (
            <AlgorithmMRITab userHandle={displayUser.handle} />
          ) : loading ? (
            <div className="p-6 text-center text-[14px] text-[#536471]">Loading {tab}…</div>
          ) : tabPosts.length === 0 ? (
            <EmptyState
              title={`No ${tab} yet`}
              description={`Posts in ${displayUser.name}’s ${tab} tab will show up here.`}
            />
          ) : (
            <div>
              {tabPosts.map((post) => {
                const parent = post.parentPostId ? postsById[post.parentPostId] : undefined;
                return (
                  <PostCard
                    key={post.id}
                    post={post}
                    replyingToHandle={parent && !parent.deleted ? parent.author?.handle : undefined}
                    onLike={actions.handleLike}
                    onRepost={actions.handleRepost}
                    onQuote={actions.handleQuote}
                    onBookmark={actions.handleBookmark}
                    onDelete={actions.canDelete(post) ? actions.handleDelete : undefined}
                    onNavigate={actions.handleNavigatePost}
                    onHashtagClick={actions.handleHashtagClick}
                    onMentionClick={actions.handleMentionClick}
                  />
                );
              })}
            </div>
          )}

          {editOpen && (
            <div
              className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-12"
              role="dialog"
              aria-modal="true"
              aria-label="Edit profile"
              onClick={() => setEditOpen(false)}
            >
              <form
                ref={editModalRef}
                onSubmit={handleSaveProfile}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-[520px] overflow-hidden rounded-2xl bg-white shadow-2xl"
              >
                <div className="flex items-center justify-between border-b border-[#EFF3F4] px-4 py-3">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setEditOpen(false)}
                      aria-label="Close edit profile"
                      className="rounded-full p-1.5 text-[#0F1419] hover:bg-[#EFF3F4]"
                    >
                      <X className="h-5 w-5" />
                    </button>
                    <h3 className="text-[18px] font-bold text-[#0F1419]">Edit profile</h3>
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-full bg-[#0F1419] px-4 py-1.5 text-[14px] font-bold text-white hover:bg-[#272C30] disabled:opacity-50"
                  >
                    {saving ? 'Saving…' : 'Save'}
                  </button>
                </div>

                <div className="space-y-4 p-4">
                  <div>
                    <label
                      htmlFor="edit-profile-name"
                      className="block text-[13px] font-semibold text-[#536471]"
                    >
                      Name
                    </label>
                    <input
                      id="edit-profile-name"
                      type="text"
                      maxLength={50}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#CFD9DE] px-3.5 py-2.5 text-[15px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="edit-profile-bio"
                      className="block text-[13px] font-semibold text-[#536471]"
                    >
                      Bio
                    </label>
                    <textarea
                      id="edit-profile-bio"
                      rows={3}
                      maxLength={160}
                      value={editBio}
                      onChange={(e) => setEditBio(e.target.value)}
                      className="mt-1 w-full resize-none rounded-xl border border-[#CFD9DE] px-3.5 py-2.5 text-[15px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor="edit-profile-hostel"
                        className="block text-[13px] font-semibold text-[#536471]"
                      >
                        Hostel
                      </label>
                      <select
                        id="edit-profile-hostel"
                        value={editHostel}
                        onChange={(e) => setEditHostel(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-[#CFD9DE] bg-white px-3 py-2 text-[14px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
                      >
                        <option value="">None</option>
                        {STUDENT_HOSTELS.map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="edit-profile-branch"
                        className="block text-[13px] font-semibold text-[#536471]"
                      >
                        Branch
                      </label>
                      <select
                        id="edit-profile-branch"
                        value={editBranch}
                        onChange={(e) => setEditBranch(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-[#CFD9DE] bg-white px-3 py-2 text-[14px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
                      >
                        <option value="">None</option>
                        {STUDENT_BRANCHES.map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="edit-profile-year"
                        className="block text-[13px] font-semibold text-[#536471]"
                      >
                        Year
                      </label>
                      <select
                        id="edit-profile-year"
                        value={editYearLabel}
                        onChange={(e) => setEditYearLabel(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-[#CFD9DE] bg-white px-3 py-2 text-[14px] text-[#0F1419] focus:border-[#1D9BF0] focus:outline-none"
                      >
                        <option value="">None</option>
                        {STUDENT_YEARS.map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {editError && (
                    <div
                      role="alert"
                      className="rounded-xl bg-[#F4212E]/10 px-3 py-2 text-[13px] font-medium text-[#F4212E]"
                    >
                      {editError}
                    </div>
                  )}
                </div>
              </form>
            </div>
          )}

          <QuoteModal post={actions.quotingPost} onClose={() => actions.setQuotingPost(null)} />
        </>
      )}
    </AppShell>
  );
}
