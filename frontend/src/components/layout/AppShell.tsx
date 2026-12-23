import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import type { PostChannel } from '@shared';
import { useAuth } from '../../context/AuthContext';
import { useFeed } from '../../context/FeedContext';
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap';
import { AvatarBadge } from '../common/AvatarBadge';
import { useToast } from '../common/Toast';
import { PostComposer } from '../post/PostComposer';
import { LeftSidebar } from './LeftSidebar';
import { MobileBottomNav } from './MobileBottomNav';
import { RightSidebar } from './RightSidebar';

interface AppShellProps {
  children: ReactNode;
  title?: string;
  onNextShortcut?: () => void;
  onPrevShortcut?: () => void;
  onLikeShortcut?: () => void;
  onEnterShortcut?: () => void;
  onEscapeShortcut?: () => void;
}

export function AppShell({
  children,
  title = 'Home',
  onNextShortcut,
  onPrevShortcut,
  onLikeShortcut,
  onEnterShortcut,
  onEscapeShortcut,
}: AppShellProps) {
  const [composeOpen, setComposeOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const composeModalRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { user, suggestions } = useAuth();
  const { createPost, trends } = useFeed();
  const { showToast } = useToast();

  useEffect(() => {
    document.title = title ? `${title} / IITG Threads` : 'IITG Threads';
  }, [title]);

  useModalFocusTrap(composeOpen, composeModalRef);

  const openCompose = () => {
    if (!user) {
      showToast('Please sign in to post', 'error');
      navigate('/auth');
      return;
    }
    setComposeOpen(true);
  };

  useKeyboardShortcuts({
    onCompose: openCompose,
    onSearch: () => {
      if (searchInputRef.current) {
        searchInputRef.current.focus();
      } else {
        navigate('/explore');
      }
    },
    onNext: onNextShortcut,
    onPrev: onPrevShortcut,
    onLike: onLikeShortcut,
    onEnter: onEnterShortcut,
    onEscape: () => {
      if (composeOpen) {
        setComposeOpen(false);
      } else {
        onEscapeShortcut?.();
      }
    },
  });

  const handleModalSubmit = async (content: string, channel?: PostChannel): Promise<boolean> => {
    try {
      const { post, aiPending } = await createPost(content, undefined, channel);
      setComposeOpen(false);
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

  return (
    <div className="min-h-screen bg-white text-[#0F1419]">
      <div className="mx-auto flex max-w-[1265px] justify-center">
        <LeftSidebar onComposeClick={openCompose} />

        <main className="min-h-screen w-full max-w-[600px] border-x border-[#EFF3F4] pb-16 md:pb-0">
          <header className="sticky top-0 z-20 flex h-[57px] items-center gap-3 border-b border-[#EFF3F4] bg-white/90 px-4 py-3 backdrop-blur-md md:hidden">
            {user ? (
              <button
                type="button"
                onClick={() => navigate(`/profile/${user.handle}`)}
                aria-label="Open profile"
                className="flex shrink-0"
              >
                <AvatarBadge name={user.name} handle={user.handle} size="sm" />
              </button>
            ) : (
              <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current" aria-hidden="true">
                <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
              </svg>
            )}
            <h1 className="text-[18px] font-bold text-[#0F1419]">{title}</h1>
          </header>

          {children}
        </main>

        <RightSidebar searchInputRef={searchInputRef} />
      </div>

      <MobileBottomNav onComposeClick={openCompose} />

      {composeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-12"
          role="dialog"
          aria-modal="true"
          aria-label="Compose post"
          onClick={() => setComposeOpen(false)}
        >
          <div
            ref={composeModalRef}
            className="w-full max-w-[600px] overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EFF3F4] px-4 py-3">
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                aria-label="Close composer"
                className="rounded-full p-1.5 text-[#0F1419] transition-colors hover:bg-[#EFF3F4]"
              >
                <X className="h-5 w-5" />
              </button>
              <span className="text-[13px] font-medium text-[#536471]">
                Tip: Mention @grok for campus AI routing
              </span>
            </div>

            <PostComposer
              autoFocus
              authorName={user?.name ?? 'Guest'}
              authorHandle={user?.handle ?? 'guest'}
              mentionCandidates={suggestions}
              trendCandidates={trends}
              onSubmit={handleModalSubmit}
            />
          </div>
        </div>
      )}
    </div>
  );
}
