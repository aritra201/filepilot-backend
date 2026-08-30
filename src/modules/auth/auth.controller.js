const authService = require('./auth.service');
const { success, error } = require('../../utils/responseBuilder');
const {
  attachTokensToResponse,
  clearRefreshTokenCookie,
  getRefreshTokenFromRequest,
} = require('../../utils/cookieHelper');

function handleAuthError(res, err, fallbackMessage) {
  if (err.statusCode === 400) return error.badRequest(res, err.message);
  if (err.statusCode === 401) return error.unauthorized(res, err.message);
  if (err.statusCode === 403) return error.forbidden(res, err.message);
  if (err.statusCode === 404) return error.notFound(res, err.message);
  if (err.statusCode === 409) return error.conflict(res, err.message);
  if (err.statusCode === 503) return error.serviceUnavailable(res, err.message);
  return error.internal(res, fallbackMessage, err);
}

function sendSession(res, message, session) {
  const data = attachTokensToResponse(res, session);
  return success.ok(res, message, data);
}

const login = async (req, res) => {
  try {
    const result = await authService.login(req.body.email, req.body.password, req);
    return sendSession(res, result.message, result.data);
  } catch (err) {
    return handleAuthError(res, err, 'Login failed');
  }
};

const googleAuth = async (req, res) => {
  try {
    const result = await authService.googleAuth(req.body, req);
    return sendSession(res, result.message, result.data);
  } catch (err) {
    return handleAuthError(res, err, 'Google sign-in failed');
  }
};

const register = async (req, res) => {
  try {
    const result = await authService.register(req.body);
    return success.ok(res, result.message, result.data);
  } catch (err) {
    return handleAuthError(res, err, 'Registration failed');
  }
};

const verifyRegistrationOtp = async (req, res) => {
  try {
    const result = await authService.verifyRegistrationOtp(req.body, req);
    return sendSession(res, result.message, result.data);
  } catch (err) {
    return handleAuthError(res, err, 'Email verification failed');
  }
};

const resendRegistrationOtp = async (req, res) => {
  try {
    const result = await authService.resendRegistrationOtp(req.body);
    return success.ok(res, result.message, result.data);
  } catch (err) {
    return handleAuthError(res, err, 'Could not resend verification code');
  }
};

const changePassword = async (req, res) => {
  try {
    const result = await authService.changePassword(req);
    return success.ok(res, result.message);
  } catch (err) {
    return handleAuthError(res, err, 'Change password failed');
  }
};

const forgotPassword = async (req, res) => {
  try {
    const result = await authService.forgotPassword(req.body);
    return success.ok(res, result.message, result.data);
  } catch (err) {
    return handleAuthError(res, err, 'Forgot password failed');
  }
};

const verifyForgotPasswordOtp = async (req, res) => {
  try {
    const result = await authService.verifyForgotPasswordOtp(req.body);
    return success.ok(res, result.message, result.data);
  } catch (err) {
    return handleAuthError(res, err, 'Verification failed');
  }
};

const resendForgotPasswordOtp = async (req, res) => {
  try {
    const result = await authService.resendForgotPasswordOtp(req.body);
    return success.ok(res, result.message, result.data);
  } catch (err) {
    return handleAuthError(res, err, 'Could not resend verification code');
  }
};

const resetPassword = async (req, res) => {
  try {
    const result = await authService.resetPassword(req.body);
    return success.ok(res, result.message);
  } catch (err) {
    return handleAuthError(res, err, 'Reset password failed');
  }
};

const refreshToken = async (req, res) => {
  try {
    const token = getRefreshTokenFromRequest(req);
    const result = await authService.refreshToken(token);
    const data = attachTokensToResponse(res, {
      accessToken: result.data.accessToken,
      refreshToken: result.data.refreshToken,
      user: result.data.user,
    });
    return success.ok(res, result.message, data);
  } catch (err) {
    clearRefreshTokenCookie(res);
    return handleAuthError(res, err, 'Refresh token failed');
  }
};

const logout = async (req, res) => {
  try {
    const refreshTokenValue = getRefreshTokenFromRequest(req);
    const accessToken =
      req.headers.authorization?.split(' ')[1] || req.body.accessToken || null;
    const result = await authService.logout(refreshTokenValue, accessToken);
    clearRefreshTokenCookie(res);
    return success.ok(res, result.message);
  } catch (err) {
    clearRefreshTokenCookie(res);
    return handleAuthError(res, err, 'Logout failed');
  }
};

const getUser = async (req, res) => {
  try {
    const result = await authService.getUser(req.user);
    return success.ok(res, result.message, result.data);
  } catch (err) {
    return handleAuthError(res, err, 'Failed to get user');
  }
};

module.exports = {
  login,
  googleAuth,
  register,
  verifyRegistrationOtp,
  resendRegistrationOtp,
  verifyForgotPasswordOtp,
  resendForgotPasswordOtp,
  changePassword,
  forgotPassword,
  resetPassword,
  refreshToken,
  logout,
  getUser,
};
