import { Router } from 'express';
import { body } from 'express-validator';
import handleValidationErrors from '../../common/middleware/validation.js';
import { login } from './auth.controller.js';

const router = Router();

router.post(
  '/login',
  [
    body('email').isEmail().withMessage('email must be a valid email address'),
    body('password').isString().notEmpty().withMessage('password is required'),
  ],
  handleValidationErrors,
  login
);

export default router;
