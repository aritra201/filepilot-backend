const { Op } = require('sequelize');
const { authConfig } = require('../config/config');
const authHelper = require('../utils/authHelper');
const { hashRefreshToken } = require('../utils/registartionOtpHelper');
const { users, refresh_tokens } = require('../models/init-models');

function createAuthError(message, statusCode = 401) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function buildTokenClaims(user) {
  return {
    userId: user.id,
    email: user.email,
    displayName: user.display_name,
  };
}

function generateTokenPair(user) {
  const claims = buildTokenClaims(user);
  const accessToken = authHelper.generateAccessToken(claims);
  const refreshToken = authHelper.generateRefreshToken(claims);
  const refreshTokenExpiry = authHelper.calculateTokenExpiry(authConfig.JWT_REFRESH_EXPIRY);
  return { accessToken, refreshToken, refreshTokenExpiry };
}

function getDeviceInfo(req) {
  return req?.headers?.['user-agent'] || 'Unknown device';
}

async function createRefreshTokenRecord(userId, refreshTokenValue, req = null, transaction = null) {
  const refreshTokenExpiry = authHelper.calculateTokenExpiry(authConfig.JWT_REFRESH_EXPIRY);

  return refresh_tokens.create(
    {
      user_id: userId,
      token_hash: hashRefreshToken(refreshTokenValue),
      device_info: getDeviceInfo(req),
      expires_at: refreshTokenExpiry,
    },
    { transaction }
  );
}

async function findActiveTokenRecord(refreshTokenValue, userId = null) {
  const where = {
    token_hash: hashRefreshToken(refreshTokenValue),
    revoked_at: null,
    expires_at: { [Op.gt]: new Date() },
  };

  if (userId) {
    where.user_id = userId;
  }

  return refresh_tokens.findOne({ where });
}

async function hasActiveSession(userId) {
  const count = await refresh_tokens.count({
    where: {
      user_id: userId,
      revoked_at: null,
      expires_at: { [Op.gt]: new Date() },
    },
  });
  return count > 0;
}

async function revokeTokenByValue(refreshTokenValue, userId = null, transaction = null) {
  const where = {
    token_hash: hashRefreshToken(refreshTokenValue),
    revoked_at: null,
  };

  if (userId) {
    where.user_id = userId;
  }

  return refresh_tokens.update({ revoked_at: new Date() }, { where, transaction });
}

async function revokeAllUserSessions(userId, transaction = null) {
  return refresh_tokens.update(
    { revoked_at: new Date() },
    {
      where: {
        user_id: userId,
        revoked_at: null,
      },
      transaction,
    }
  );
}

function decodeRefreshToken(refreshTokenValue) {
  try {
    return { decoded: authHelper.verifyRefreshToken(refreshTokenValue), jwtExpired: false };
  } catch (jwtError) {
    if (jwtError.name === 'TokenExpiredError') {
      return {
        decoded: authHelper.verifyRefreshTokenIgnoreExpiration(refreshTokenValue),
        jwtExpired: true,
      };
    }
    throw jwtError;
  }
}

async function rotateTokenRecord(tokenRecord, user, refreshTokenValue) {
  const { accessToken, refreshToken, refreshTokenExpiry } = generateTokenPair(user);
  const transaction = await refresh_tokens.sequelize.transaction();

  try {
    const [revokedCount] = await refresh_tokens.update(
      { revoked_at: new Date() },
      {
        where: {
          id: tokenRecord.id,
          token_hash: hashRefreshToken(refreshTokenValue),
          revoked_at: null,
        },
        transaction,
      }
    );

    if (revokedCount === 0) {
      await transaction.rollback();
      return null;
    }

    await refresh_tokens.create(
      {
        user_id: user.id,
        token_hash: hashRefreshToken(refreshToken),
        device_info: tokenRecord.device_info || getDeviceInfo(null),
        expires_at: refreshTokenExpiry,
      },
      { transaction }
    );

    await transaction.commit();
    return { accessToken, refreshToken };
  } catch (err) {
    await transaction.rollback();
    throw err;
  }
}

async function refreshAccessToken(refreshTokenValue) {
  if (!refreshTokenValue) {
    throw createAuthError('Refresh token is required', 400);
  }

  let decoded;
  let jwtExpired = false;

  try {
    const result = decodeRefreshToken(refreshTokenValue);
    decoded = result.decoded;
    jwtExpired = result.jwtExpired;
  } catch {
    throw createAuthError('Invalid refresh token');
  }

  if (decoded?.tokenType !== 'refresh') {
    throw createAuthError('Invalid token type');
  }

  if (jwtExpired) {
    await revokeTokenByValue(refreshTokenValue, decoded.userId);
    throw createAuthError('Refresh token expired');
  }

  const tokenRecord = await findActiveTokenRecord(refreshTokenValue, decoded.userId);

  if (!tokenRecord) {
    const staleRecord = await refresh_tokens.findOne({
      where: {
        token_hash: hashRefreshToken(refreshTokenValue),
        user_id: decoded.userId,
      },
    });

    if (staleRecord?.revoked_at) {
      await revokeAllUserSessions(decoded.userId);
      throw createAuthError('Refresh token reuse detected. Please sign in again.');
    }

    throw createAuthError('Token has been invalidated or expired');
  }

  const user = await users.findOne({
    where: {
      id: decoded.userId,
      is_verified: true,
    },
  });

  if (!user) {
    await revokeTokenByValue(refreshTokenValue, decoded.userId);
    throw createAuthError('User not found or not verified');
  }

  const rotated = await rotateTokenRecord(tokenRecord, user, refreshTokenValue);

  if (!rotated) {
    await revokeAllUserSessions(decoded.userId);
    throw createAuthError('Refresh token reuse detected. Please sign in again.');
  }

  const { password_hash, ...publicUserData } = user.toJSON();

  return {
    success: true,
    message: 'Token refreshed successfully',
    data: {
      user: publicUserData,
      accessToken: rotated.accessToken,
      refreshToken: rotated.refreshToken,
    },
  };
}

async function logoutSession(refreshTokenValue, accessToken = null) {
  if (!refreshTokenValue) {
    throw createAuthError('Refresh token is required', 400);
  }

  let userId = null;

  if (accessToken) {
    try {
      userId = authHelper.verifyAccessTokenIgnoreExpiration(accessToken).userId;
    } catch {
      /* ignore */
    }
  }

  if (!userId) {
    try {
      userId = authHelper.verifyRefreshTokenIgnoreExpiration(refreshTokenValue).userId;
    } catch {
      /* ignore */
    }
  }

  if (!userId) {
    throw createAuthError('Unable to determine user from provided tokens', 400);
  }

  const [updatedCount] = await revokeTokenByValue(refreshTokenValue, userId);

  if (updatedCount === 0) {
    throw createAuthError('Token not found or already revoked', 404);
  }

  return { success: true, message: 'Logged out successfully' };
}

module.exports = {
  buildTokenClaims,
  generateTokenPair,
  createRefreshTokenRecord,
  findActiveTokenRecord,
  hasActiveSession,
  revokeTokenByValue,
  revokeAllUserSessions,
  refreshAccessToken,
  logoutSession,
};
