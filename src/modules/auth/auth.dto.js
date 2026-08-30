const { body } = require('express-validator');

const emailValidation = body('email')
  .trim()
  .notEmpty()
  .withMessage('Email is required')
  .isEmail()
  .withMessage('Please provide a valid email address')
  .normalizeEmail();

const passwordValidation = body('password')
  .trim()
  .notEmpty()
  .withMessage('Password is required')
  .isLength({ min: 6 })
  .withMessage('Password must be at least 6 characters long');

const otpValidation = body('otp')
  .trim()
  .notEmpty()
  .withMessage('Verification code is required')
  .isLength({ min: 6, max: 6 })
  .withMessage('Verification code must be 6 digits')
  .matches(/^\d{6}$/)
  .withMessage('Verification code must be numeric');

const loginValidation = [emailValidation, passwordValidation];

const registerValidation = [
  emailValidation,
  passwordValidation,
  body('display_name')
    .trim()
    .notEmpty()
    .withMessage('Display name is required')
    .isLength({ min: 2, max: 100 })
    .withMessage('Display name must be between 2 and 100 characters'),
];

const verifyRegistrationOtpValidation = [emailValidation, otpValidation];
const resendRegistrationOtpValidation = [emailValidation];
const verifyForgotPasswordOtpValidation = verifyRegistrationOtpValidation;
const resendForgotPasswordOtpValidation = resendRegistrationOtpValidation;
const forgotPasswordValidation = [emailValidation];

const changePasswordValidation = [
  body('current_password').trim().notEmpty().isLength({ min: 6 }),
  body('new_password').trim().notEmpty().isLength({ min: 6 }),
  body('confirm_password').trim().notEmpty().isLength({ min: 6 }),
];

const resetPasswordValidation = [
  body('token').trim().notEmpty().withMessage('Token is required'),
  body('new_password').trim().notEmpty().isLength({ min: 6 }),
  body('confirm_password').trim().notEmpty().isLength({ min: 6 }),
];

const googleAuthValidation = [
  body('id_token')
    .trim()
    .notEmpty()
    .withMessage('Google ID token is required')
    .isLength({ min: 20 })
    .withMessage('Invalid Google ID token'),
];

const refreshTokenValidation = [
  body('refreshToken')
    .optional()
    .trim()
    .isLength({ min: 10 })
    .withMessage('Invalid refresh token format'),
];

const logoutValidation = [
  body('refreshToken')
    .optional()
    .trim()
    .isLength({ min: 10 })
    .withMessage('Invalid refresh token format'),
  body('accessToken')
    .optional()
    .trim()
    .isLength({ min: 10 })
    .withMessage('Invalid access token format'),
];

module.exports = {
  loginValidation,
  registerValidation,
  verifyRegistrationOtpValidation,
  resendRegistrationOtpValidation,
  verifyForgotPasswordOtpValidation,
  resendForgotPasswordOtpValidation,
  changePasswordValidation,
  forgotPasswordValidation,
  resetPasswordValidation,
  googleAuthValidation,
  refreshTokenValidation,
  logoutValidation,
};
