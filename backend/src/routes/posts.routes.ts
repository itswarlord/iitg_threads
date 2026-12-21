import { createPostSchema, createReplySchema } from '@shared';
import { Router } from 'express';
import {
  bookmarkPost,
  createPost,
  deletePost,
  getFeed,
  getPostDetail,
  likePost,
  replyToPost,
  repostPost,
  retryPostAI,
  streamPostAI,
} from '../controllers/posts.controller';
import { optionalAuth, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

const router = Router();

router.get('/feed', requireAuth, getFeed);
router.post('/', requireAuth, validateBody(createPostSchema), createPost);
router.get('/:id/stream', requireAuth, streamPostAI);
router.post('/:id/retry-ai', requireAuth, retryPostAI);
router.get('/:id', optionalAuth, getPostDetail);
router.delete('/:id', requireAuth, deletePost);
router.post('/:id/like', requireAuth, likePost);
router.post('/:id/repost', requireAuth, repostPost);
router.post('/:id/bookmark', requireAuth, bookmarkPost);
router.post('/:id/reply', requireAuth, validateBody(createReplySchema), replyToPost);

export default router;
