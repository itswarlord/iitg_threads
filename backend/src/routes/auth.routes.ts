import { loginSchema, signupSchema } from '@shared';
import { Router } from 'express';
import { login, lookupRoll, me, signup } from '../controllers/auth.controller';
import { requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

const router = Router();

router.get('/roll/:rollNumber', lookupRoll);
router.post('/signup', validateBody(signupSchema), signup);
router.post('/login', validateBody(loginSchema), login);
router.get('/me', requireAuth, me);

export default router;
