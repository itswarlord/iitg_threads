import { markNotificationsReadSchema } from '@shared';
import { Router } from 'express';
import { getNotifications, markRead } from '../controllers/notifications.controller';
import { requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

const router = Router();

router.get('/', requireAuth, getNotifications);
router.post('/read', requireAuth, validateBody(markNotificationsReadSchema), markRead);

export default router;
