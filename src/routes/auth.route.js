const express = require('express');
const authController = require('../modules/auth/auth.controller');
const authDto = require('../modules/auth/auth.dto');
const { validateRequest } = require('../middlewares/requestValidator');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { rateLimits } = require('../middlewares/rateLimit');

const router = express.Router();

router.post('/login', ...rateLimits.login, authDto.loginValidation, validateRequest, authController.login);
router.post('/google', ...rateLimits.login, authDto.googleAuthValidation, validateRequest, authController.googleAuth);
router.post('/register', ...rateLimits.emailIssuance, authDto.registerValidation, validateRequest, authController.register);
router.post(
  '/verify-registration-otp',
  ...rateLimits.otpVerify,
  authDto.verifyRegistrationOtpValidation,
  validateRequest,
  authController.verifyRegistrationOtp
);
router.post(
  '/resend-registration-otp',
  ...rateLimits.emailIssuance,
  authDto.resendRegistrationOtpValidation,
  validateRequest,
  authController.resendRegistrationOtp
);
router.post(
  '/change-password',
  ...rateLimits.otpVerify,
  authMiddleware,
  authDto.changePasswordValidation,
  validateRequest,
  authController.changePassword
);
router.post(
  '/forgot-password',
  ...rateLimits.emailIssuance,
  authDto.forgotPasswordValidation,
  validateRequest,
  authController.forgotPassword
);
router.post(
  '/verify-forgot-password-otp',
  ...rateLimits.otpVerify,
  authDto.verifyForgotPasswordOtpValidation,
  validateRequest,
  authController.verifyForgotPasswordOtp
);
router.post(
  '/resend-forgot-password-otp',
  ...rateLimits.emailIssuance,
  authDto.resendForgotPasswordOtpValidation,
  validateRequest,
  authController.resendForgotPasswordOtp
);
router.post(
  '/reset-password',
  ...rateLimits.otpVerify,
  authDto.resetPasswordValidation,
  validateRequest,
  authController.resetPassword
);
router.post(
  '/refresh-token',
  ...rateLimits.refresh,
  authDto.refreshTokenValidation,
  validateRequest,
  authController.refreshToken
);
router.post('/logout', ...rateLimits.refresh, authDto.logoutValidation, validateRequest, authController.logout);
router.get('/get-user', authMiddleware, authController.getUser);

module.exports = router;
