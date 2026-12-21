import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PendingAIReplyDTO, PostDTO } from '@shared';
import { useToast } from '../components/common/Toast';
import { useAuth } from '../context/AuthContext';
import { useFeed } from '../context/FeedContext';

export function usePostActions() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toggleLike, toggleRepost, toggleBookmark, deletePost, retryFailedAI } = useFeed();
  const { showToast } = useToast();
  const [quotingPost, setQuotingPost] = useState<PostDTO | null>(null);

  const requireUser = (actionLabel: string): boolean => {
    if (user) return true;
    showToast(`Please sign in to ${actionLabel}`, 'error');
    return false;
  };

  const runAction = async (
    actionLabel: string,
    fn: () => Promise<void>,
    successMessage?: string,
  ): Promise<boolean> => {
    if (!requireUser(actionLabel)) return false;
    try {
      await fn();
      if (successMessage) showToast(successMessage, 'success');
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : `Unable to ${actionLabel}`, 'error');
      return false;
    }
  };

  return {
    quotingPost,
    setQuotingPost,
    handleLike: (postId: string) => void runAction('like posts', () => toggleLike(postId)),
    handleRepost: (postId: string) => void runAction('repost', () => toggleRepost(postId)),
    handleBookmark: (postId: string) => void runAction('bookmark posts', () => toggleBookmark(postId)),
    handleQuote: (post: PostDTO) => {
      if (!requireUser('quote posts')) return;
      setQuotingPost(post);
    },
    handleDelete: (postId: string) =>
      runAction(
        'delete post',
        async () => {
          await deletePost(postId);
        },
        'Post deleted',
      ),
    handleRetryAI: async (postId: string): Promise<PendingAIReplyDTO | null> => {
      if (!requireUser('retry AI reply')) return null;
      try {
        const pending = await retryFailedAI(postId);
        showToast('AI retry requested', 'success');
        return pending;
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Unable to retry AI reply', 'error');
        return null;
      }
    },
    handleNavigatePost: (postId: string) => navigate(`/post/${postId}`),
    handleHashtagClick: (tag: string) => navigate(`/explore?q=${encodeURIComponent(`#${tag}`)}`),
    handleMentionClick: (handle: string) => navigate(`/profile/${handle}`),
    canDelete: (post: PostDTO) => Boolean(user && post.author?.id === user.id),
  };
}
