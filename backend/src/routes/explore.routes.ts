import { Router } from 'express';
import { getTrends, search } from '../controllers/explore.controller';
import { optionalAuth } from '../middleware/auth';

const router = Router();

router.get('/search', optionalAuth, search);
router.get('/trends', optionalAuth, getTrends);

export default router;
