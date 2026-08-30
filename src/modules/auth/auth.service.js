const { Op } = require('sequelize');
const {
  AUTH_PROVIDER,
  OTP_PURPOSE,
  REGISTRATION_OTP_EXPIRY_MINUTES,
  REGISTRATION_OTP_MAX_ATTEMPTS,
} = require('../../common/common');
const { users, otp_verifications } = require('../../models/init-models');
const { hashPassword } = require('../../utils/password');
const authHelper = require('../../utils/authHelper');
const refreshTokenService = require('../../services/refreshToken.service');
const {
  sendRegistrationOtpEmail,
  sendPasswordResetOtpEmail,
} = require('../../services/nodemailler.service');
const {
  hashSignupOtp,
  hashPasswordResetOtp,
  generateOtp,
} = require('../../utils/registartionOtpHelper');
const { verifyGoogleIdToken } = require('../../utils/googleTokenVerifier');

const GOOGLE_ONLY_MESSAGE =
  'This account uses Google sign-in only. Use Forgot password to set a password first.';

function isGoogleOnlyUser(user) {
  if (!user) return false;
  const hasPassword = Boolean(user.password_hash && String(user.password_hash).trim());
  return !hasPassword && user.auth_provider === AUTH_PROVIDER.GOOGLE;
}

function googleOnlyAccountError() {
  const err = new Error(GOOGLE_ONLY_MESSAGE);
  err.statusCode = 400;
  return err;
}

function sanitizeUser(user) {
  const { password_hash, ...publicUserData } = user.toJSON();
  return publicUserData;
}

async function issueSessionForUser(user, req = null) {
  const claims = refreshTokenService.buildTokenClaims(user);
  const accessToken = authHelper.generateAccessToken(claims);
  const refreshToken = authHelper.generateRefreshToken(claims);

  await refreshTokenService.createRefreshTokenRecord(user.id, refreshToken, req);

  return {
    user: sanitizeUser(user),
    accessToken,
    refreshToken,
  };
}

async function createOtpRecord(userId, purpose, plainOtp, transaction = null) {
  const expiresAt = new Date();
  expiresAt.setMinutes(expiresAt.getMinutes() + REGISTRATION_OTP_EXPIRY_MINUTES);

  const hashFn = purpose === OTP_PURPOSE.SIGNUP ? hashSignupOtp : hashPasswordResetOtp;

  return otp_verifications.create(
    {
      user_id: userId,
      otp_code_hash: hashFn(plainOtp),
      purpose,
      expires_at: expiresAt,
      attempts: 0,
    },
    { transaction }
  );
}

async function findActiveOtp(userId, purpose) {
  return otp_verifications.findOne({
    where: {
      user_id: userId,
      purpose,
      consumed_at: null,
      expires_at: { [Op.gt]: new Date() },
    },
    order: [['created_at', 'DESC']],
  });
}

async function verifyOtpRecord(otpRecord, otp, hashFn) {
  if (!otpRecord) {
    const err = new Error('Verification code expired or invalid. Request a new code.');
    err.statusCode = 400;
    throw err;
  }

  if (otpRecord.attempts >= REGISTRATION_OTP_MAX_ATTEMPTS) {
    const err = new Error('Too many attempts. Request a new verification code.');
    err.statusCode = 400;
    throw err;
  }

  if (hashFn(String(otp).trim()) !== otpRecord.otp_code_hash) {
    await otpRecord.increment('attempts');
    const err = new Error('Invalid verification code.');
    err.statusCode = 400;
    throw err;
  }
}

async function login(email, password, req = null) {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await users.findOne({ where: { email: normalizedEmail } });

  if (!user) {
    const err = new Error('Invalid email or password.');
    err.statusCode = 401;
    throw err;
  }

  if (!user.is_verified) {
    const err = new Error('Please verify your email using the code we sent you before logging in.');
    err.statusCode = 403;
    throw err;
  }

  if (isGoogleOnlyUser(user)) {
    throw googleOnlyAccountError();
  }

  const isPasswordValid = await authHelper.comparePassword(password, user.password_hash);
  if (!isPasswordValid) {
    const err = new Error('Invalid email or password.');
    err.statusCode = 401;
    throw err;
  }

  const session = await issueSessionForUser(user, req);

  return {
    success: true,
    message: 'Login successful',
    data: session,
  };
}

async function googleAuth({ id_token: idToken }, req = null) {
  const profile = await verifyGoogleIdToken(idToken);
  const normalizedEmail = profile.email;

  let user = await users.findOne({ where: { email: normalizedEmail } });
  let isNewUser = false;

  if (!user) {
    isNewUser = true;
    user = await users.create({
      email: normalizedEmail,
      password_hash: null,
      auth_provider: AUTH_PROVIDER.GOOGLE,
      google_id: profile.sub,
      is_verified: true,
      display_name: profile.displayName,
      avatar_url: profile.avatarUrl,
    });
  } else {
    if (user.google_id && user.google_id !== profile.sub) {
      const err = new Error(
        'This email is linked to a different Google account. Use the original Google account or email login.'
      );
      err.statusCode = 409;
      throw err;
    }

    const updates = {};

    if (!user.is_verified) {
      updates.is_verified = true;
      await otp_verifications.update(
        { consumed_at: new Date() },
        {
          where: {
            user_id: user.id,
            purpose: OTP_PURPOSE.SIGNUP,
            consumed_at: null,
          },
        }
      );
    }

    if (!user.google_id) {
      updates.google_id = profile.sub;
      updates.auth_provider = user.password_hash ? AUTH_PROVIDER.BOTH : AUTH_PROVIDER.GOOGLE;
    }

    if (!user.display_name && profile.displayName) {
      updates.display_name = profile.displayName;
    }

    if (!user.avatar_url && profile.avatarUrl) {
      updates.avatar_url = profile.avatarUrl;
    }

    if (Object.keys(updates).length > 0) {
      await user.update(updates);
      await user.reload();
    }
  }

  const session = await issueSessionForUser(user, req);

  return {
    success: true,
    message: isNewUser ? 'Account created successfully.' : 'Login successful',
    data: { ...session, isNewUser },
  };
}

async function register({ email, password, display_name }) {
  const normalizedEmail = email.toLowerCase().trim();

  const existingUser = await users.findOne({ where: { email: normalizedEmail } });

  if (existingUser) {
    if (isGoogleOnlyUser(existingUser)) {
      throw googleOnlyAccountError();
    }
    const err = new Error('User email already exists');
    err.statusCode = 409;
    throw err;
  }

  const transaction = await users.sequelize.transaction();

  try {
    const newUser = await users.create(
      {
        email: normalizedEmail,
        password_hash: await hashPassword(password),
        display_name: display_name.trim(),
        auth_provider: AUTH_PROVIDER.LOCAL,
        is_verified: false,
      },
      { transaction }
    );

    const plainOtp = generateOtp();
    await createOtpRecord(newUser.id, OTP_PURPOSE.SIGNUP, plainOtp, transaction);

    await transaction.commit();

    try {
      await sendRegistrationOtpEmail(normalizedEmail, display_name.trim(), plainOtp);
    } catch (emailError) {
      console.error('Error sending registration OTP email:', emailError);
      const err = new Error(
        'Account created but we could not send the verification email. Use resend OTP or try again later.'
      );
      err.statusCode = 503;
      throw err;
    }

    return {
      success: true,
      message:
        'Registration successful. Please check your email for a verification code to activate your account.',
      data: {
        userId: newUser.id,
        email: normalizedEmail,
      },
    };
  } catch (err) {
    await transaction.rollback();
    throw err;
  }
}

async function verifyRegistrationOtp({ email, otp }, req = null) {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await users.findOne({ where: { email: normalizedEmail } });

  if (!user || user.is_verified) {
    const err = new Error('Invalid email or verification code.');
    err.statusCode = 400;
    throw err;
  }

  const otpRecord = await findActiveOtp(user.id, OTP_PURPOSE.SIGNUP);
  await verifyOtpRecord(otpRecord, otp, hashSignupOtp);

  const transaction = await users.sequelize.transaction();
  try {
    await otpRecord.update({ consumed_at: new Date() }, { transaction });
    await user.update({ is_verified: true }, { transaction });
    await transaction.commit();
  } catch (err) {
    await transaction.rollback();
    throw err;
  }

  await user.reload();
  const session = await issueSessionForUser(user, req);

  return {
    success: true,
    message: 'Email verified successfully.',
    data: session,
  };
}

async function resendRegistrationOtp({ email }) {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await users.findOne({ where: { email: normalizedEmail } });

  if (!user || user.is_verified) {
    const err = new Error('No pending verification for this email, or the account is already active.');
    err.statusCode = 400;
    throw err;
  }

  await otp_verifications.update(
    { consumed_at: new Date() },
    {
      where: {
        user_id: user.id,
        purpose: OTP_PURPOSE.SIGNUP,
        consumed_at: null,
      },
    }
  );

  const plainOtp = generateOtp();
  await createOtpRecord(user.id, OTP_PURPOSE.SIGNUP, plainOtp);

  try {
    await sendRegistrationOtpEmail(
      normalizedEmail,
      user.display_name || 'there',
      plainOtp
    );
  } catch (emailError) {
    console.error('Error sending registration OTP email:', emailError);
    const err = new Error('Could not send verification email. Try again later.');
    err.statusCode = 503;
    throw err;
  }

  return {
    success: true,
    message: 'A new verification code has been sent to your email.',
    data: { email: normalizedEmail },
  };
}

async function changePassword(req) {
  const { current_password, new_password, confirm_password } = req.body;
  const { userId } = req.user;

  if (new_password !== confirm_password) {
    const err = new Error('New password and confirm password do not match');
    err.statusCode = 400;
    throw err;
  }

  const user = await users.findByPk(userId);
  if (!user) {
    const err = new Error('User not found');
    err.statusCode = 404;
    throw err;
  }

  if (isGoogleOnlyUser(user)) {
    throw googleOnlyAccountError();
  }

  const isPasswordValid = await authHelper.comparePassword(current_password, user.password_hash);
  if (!isPasswordValid) {
    const err = new Error('Current password is incorrect');
    err.statusCode = 400;
    throw err;
  }

  const isSamePassword = await authHelper.comparePassword(new_password, user.password_hash);
  if (isSamePassword) {
    const err = new Error('New password must be different from current password');
    err.statusCode = 400;
    throw err;
  }

  await user.update({ password_hash: await hashPassword(new_password) });

  return { success: true, message: 'Password changed successfully' };
}

async function forgotPassword({ email }) {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await users.findOne({ where: { email: normalizedEmail } });

  if (!user) {
    const err = new Error('Email not found in our system. Please check and try again.');
    err.statusCode = 404;
    throw err;
  }

  if (!user.is_verified) {
    const err = new Error('Your account is not verified. Please verify your email first.');
    err.statusCode = 400;
    throw err;
  }

  await otp_verifications.update(
    { consumed_at: new Date() },
    {
      where: {
        user_id: user.id,
        purpose: OTP_PURPOSE.RESET_PASSWORD,
        consumed_at: null,
      },
    }
  );

  const plainOtp = generateOtp();
  await createOtpRecord(user.id, OTP_PURPOSE.RESET_PASSWORD, plainOtp);

  try {
    await sendPasswordResetOtpEmail(
      normalizedEmail,
      user.display_name || 'there',
      plainOtp
    );
  } catch (emailError) {
    console.error('Error sending password reset OTP email:', emailError);
    const err = new Error('Could not send verification email. Try again later.');
    err.statusCode = 503;
    throw err;
  }

  return {
    success: true,
    message: 'A verification code has been sent to your email.',
    data: { email: normalizedEmail },
  };
}

async function verifyForgotPasswordOtp({ email, otp }) {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await users.findOne({ where: { email: normalizedEmail } });

  if (!user || !user.is_verified) {
    const err = new Error('Invalid email or verification code.');
    err.statusCode = 400;
    throw err;
  }

  const otpRecord = await findActiveOtp(user.id, OTP_PURPOSE.RESET_PASSWORD);
  await verifyOtpRecord(otpRecord, otp, hashPasswordResetOtp);

  await otpRecord.update({ consumed_at: new Date() });

  const resetToken = authHelper.generatePasswordResetToken({
    userId: user.id,
    email: normalizedEmail,
  });

  return {
    success: true,
    message: 'Code verified. You can set a new password.',
    data: {
      token: resetToken,
      email: normalizedEmail,
    },
  };
}

async function resendForgotPasswordOtp({ email }) {
  return forgotPassword({ email });
}

async function resetPassword({ token, new_password, confirm_password }) {
  if (new_password !== confirm_password) {
    const err = new Error('New password and confirm password do not match');
    err.statusCode = 400;
    throw err;
  }

  let decoded;
  try {
    decoded = authHelper.verifyPasswordResetToken(token);
  } catch {
    const err = new Error('Invalid or expired reset token');
    err.statusCode = 400;
    throw err;
  }

  const user = await users.findOne({
    where: {
      id: decoded.userId,
      email: decoded.email,
      is_verified: true,
    },
  });

  if (!user) {
    const err = new Error('User not found');
    err.statusCode = 404;
    throw err;
  }

  const updates = {
    password_hash: await hashPassword(new_password),
  };

  if (user.auth_provider === AUTH_PROVIDER.GOOGLE) {
    updates.auth_provider = AUTH_PROVIDER.BOTH;
  }

  await user.update(updates);

  await refreshTokenService.revokeAllUserSessions(user.id);

  return { success: true, message: 'Password reset successfully' };
}

async function refreshToken(refreshTokenValue) {
  return refreshTokenService.refreshAccessToken(refreshTokenValue);
}

async function logout(refreshTokenValue, accessToken = null) {
  return refreshTokenService.logoutSession(refreshTokenValue, accessToken);
}

async function getUser(tokenUser) {
  const user = await users.findByPk(tokenUser.userId);
  if (!user) {
    const err = new Error('User not found');
    err.statusCode = 404;
    throw err;
  }

  return {
    success: true,
    message: 'User retrieved successfully',
    data: sanitizeUser(user),
  };
}

module.exports = {
  login,
  googleAuth,
  register,
  verifyRegistrationOtp,
  resendRegistrationOtp,
  changePassword,
  forgotPassword,
  verifyForgotPasswordOtp,
  resendForgotPasswordOtp,
  resetPassword,
  refreshToken,
  logout,
  getUser,
  issueSessionForUser,
};
