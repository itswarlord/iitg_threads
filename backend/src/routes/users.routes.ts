import { onboardingSchema, updateProfileSchema } from '@shared';
import { Router } from 'express';
import {
  followToggle,
  getProfile,
  onboarding,
  suggestions,
  updateProfile,
} from '../controllers/users.controller';
import { optionalAuth, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

const router = Router();

router.put('/onboarding', requireAuth, validateBody(onboardingSchema), onboarding);
router.get('/suggestions', requireAuth, suggestions);
router.put('/profile', requireAuth, validateBody(updateProfileSchema), updateProfile);
router.post('/:id/follow', requireAuth, followToggle);
router.get('/:handle', optionalAuth, getProfile);

export default router;
