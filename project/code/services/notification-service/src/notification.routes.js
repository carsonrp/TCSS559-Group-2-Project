import { Router } from 'express';
import { sendNotification } from './notification.controller.js';

const router = Router();
router.post('/', sendNotification);

export default router;
