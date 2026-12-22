import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import type { PostDTO } from '@shared';
import { useAuth } from '../../context/AuthContext';
import { useFeed } from '../../context/FeedContext';
import { useToast } from '../common/Toast';
import { PostComposer } from './PostComposer';

interface QuoteModalProps {
  post: PostDTO | null;
  onClose: () => void;
}

export function QuoteModal({ post, onClose }: QuoteModalProps) {
  const navigate = useNavigate();
  const { user, suggestions } = useAuth();
  const { createPost, trends } = useFeed();
  const { showToast } = useToast();

  const isOpen = Boolean(post);

  useEffect(() => {
    if (!isOpen) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    return () => {
      if (prevFocused?.isConnected) prevFocused.focus();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!post) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [post, onClose]);

  if (!post) return null;

  const handleSubmit = async (content: string): Promise<boolean> => {
    try {
      const { post: created, aiPending } = await createPost(content, post.id);
      onClose();
      if (aiPending.length > 0) {
        showToast('Quote published — streaming AI reply…', 'info');
        navigate(`/post/${created.id}`, { state: { aiPending } });
      } else {
        showToast('Quote post published', 'success');
      }
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to publish quote', 'error');
      return false;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-12"
      role="dialog"
      aria-modal="true"
      aria-label="Quote post"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[600px] overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#EFF3F4] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quote modal"
            className="rounded-full p-1.5 text-[#0F1419] transition-colors hover:bg-[#EFF3F4]"
          >
            <X className="h-5 w-5" />
          </button>
          <span className="text-[14px] font-bold text-[#0F1419]">Quote post</span>
        </div>

        <PostComposer
          autoFocus
          placeholder="Add a comment..."
          submitLabel="Post"
          quotedPost={post}
          authorName={user?.name ?? 'Guest'}
          authorHandle={user?.handle ?? 'guest'}
          mentionCandidates={suggestions}
          trendCandidates={trends}
          onSubmit={handleSubmit}
        />
      </div>
    </div>
  );
}
