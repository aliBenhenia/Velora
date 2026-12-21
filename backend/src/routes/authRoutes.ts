import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  registrationControler,
  loginController,
  authFeatures,
  verifyEmailByToken,
  resendCode,
  resendVerificationPublic,
  requestPasswordReset,
  confirmPasswordReset,
  refreshTokenController,
  logoutController,
} from '../controllers/authController.js';
import JWT from '../middlewares/authMiddleware.js';
import {
  validateRegistrationMiddleware, 
  validateLoginMiddleware,
  validatePasswordMiddleware 
} from '../middlewares/validationMiddleware.js';
import { body, validationResult } from 'express-validator';
import { type Request, type Response, type NextFunction } from 'express'

export const registerRoute = express.Router();

// Slows down password guessing and mass sign-ups. Refreshing a session is not limited.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again in a few minutes.' },
});
registerRoute.use(['/register', '/login', '/reset-password', '/resend-verification', '/resend-code'], limiter);


// express-validator chain to sanitize / normalize registration inputs
const registrationValidation = [
  body('email').trim().isEmail().toLowerCase(),
  body('username').trim(),
  body('newPassword').isLength({ min: 8 }).withMessage('password must be at least 8 characters'),
  body('firstName').trim(),
  body('lastName').trim(),
];

// helper to run validationResult after express-validator checks
const runValidators = (req: Request, res: Response, next: NextFunction) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg, errors: errors.array() });
  }
  next();
};

registerRoute.post(
  '/register',
  registrationValidation,
  runValidators,
  validateRegistrationMiddleware,
  validatePasswordMiddleware,
  registrationControler
);
registerRoute.post('/login', validateLoginMiddleware, loginController);
registerRoute.post('/logout', logoutController);
registerRoute.get('/features', authFeatures);
registerRoute.post('/verify-email/token', verifyEmailByToken);

registerRoute.post('/resend-code', JWT.verifyAndDecodeToken, resendCode);
registerRoute.post('/resend-verification', resendVerificationPublic);
// Step 1: Request reset link
registerRoute.post('/reset-password/request', requestPasswordReset);
// Step 2: Confirm reset and set new password (with password validation)
registerRoute.post('/reset-password/confirm', validatePasswordMiddleware, confirmPasswordReset);
// Refresh token endpoint
registerRoute.post('/refresh', refreshTokenController);
