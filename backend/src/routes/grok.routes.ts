import { testRouteSchema } from '@shared';
import { Router } from 'express';
import { getGrokTelemetry, testGrokRoute } from '../controllers/grok.controller';
import { optionalAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

const router = Router();

router.get('/telemetry', optionalAuth, getGrokTelemetry);
router.post('/test-route', optionalAuth, validateBody(testRouteSchema), testGrokRoute);

export default router;
