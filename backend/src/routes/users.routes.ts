import { onboardingSchema, updateProfileSchema, updateUserContextSettingsSchema } from '@shared';
import { Router } from 'express';
import {
  getMyContext,
  refreshMyContext,
  resetMyContext,
  updateMyContextSettings,
} from '../controllers/userContext.controller';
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
router.get('/me/context', requireAuth, getMyContext);
router.put(
  '/me/context/settings',
  requireAuth,
  validateBody(updateUserContextSettingsSchema),
  updateMyContextSettings,
);
router.post('/me/context/refresh', requireAuth, refreshMyContext);
router.delete('/me/context', requireAuth, resetMyContext);
router.post('/:id/follow', requireAuth, followToggle);
router.get('/:handle', optionalAuth, getProfile);

export default router;
