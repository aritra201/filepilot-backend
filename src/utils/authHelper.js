const crypto = require('crypto');
const { authConfig } = require('../config/config');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

/**
 * Every token carries an explicit purpose (tokenType), issuer and audience,
 * and verifiers require all three (P1 #3). A password-reset token therefore
 * can never be accepted as an API access token, even though both are signed
 * with JWT_SECRET. Every token also gets a random jti so two tokens minted
 * in the same second are never identical (P1 #4).
 */
const TOKEN_ISSUER = 'filepilot-api';
const TOKEN_AUDIENCES = {
  access: 'filepilot-access',
  refresh: 'filepilot-refresh',
  password_reset: 'filepilot-password-reset',
};

function signToken(claims, tokenType, secret, expiresIn) {
  return jwt.sign({ ...claims, tokenType }, secret, {
    expiresIn,
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCES[tokenType],
    jwtid: crypto.randomUUID(),
  });
}

function verifyToken(token, tokenType, secret, options = {}) {
  const decoded = jwt.verify(token, secret, {
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCES[tokenType],
    ...options,
  });
  if (decoded.tokenType !== tokenType) {
    throw new Error('Invalid token type');
  }
  return decoded;
}

function generateRefreshToken({ userId, email, displayName }) {
  return signToken(
    { userId, email, displayName },
    'refresh',
    authConfig.JWT_SECRET_REFRESH,
    authConfig.JWT_REFRESH_EXPIRY
  );
}

function generateAccessToken({ userId, email, displayName }) {
  return signToken(
    { userId, email, displayName },
    'access',
    authConfig.JWT_SECRET,
    authConfig.JWT_ACCESS_EXPIRY
  );
}

function generatePasswordResetToken({ userId, email }) {
  return signToken({ userId, email }, 'password_reset', authConfig.JWT_SECRET, '1h');
}

function verifyAccessToken(token) {
  return verifyToken(token, 'access', authConfig.JWT_SECRET);
}

function verifyAccessTokenIgnoreExpiration(token) {
  return verifyToken(token, 'access', authConfig.JWT_SECRET, { ignoreExpiration: true });
}

function verifyRefreshToken(token) {
  return verifyToken(token, 'refresh', authConfig.JWT_SECRET_REFRESH);
}

function verifyRefreshTokenIgnoreExpiration(token) {
  return verifyToken(token, 'refresh', authConfig.JWT_SECRET_REFRESH, {
    ignoreExpiration: true,
  });
}

function verifyPasswordResetToken(token) {
  return verifyToken(token, 'password_reset', authConfig.JWT_SECRET);
}

function comparePassword(plainPassword, hashedPassword) {
  return bcrypt.compare(plainPassword, hashedPassword);
}

function calculateTokenExpiry(expiryString) {
  const expiry = new Date();

  if (expiryString.endsWith('d')) {
    expiry.setDate(expiry.getDate() + parseInt(expiryString, 10));
  } else if (expiryString.endsWith('h')) {
    expiry.setHours(expiry.getHours() + parseInt(expiryString, 10));
  } else if (expiryString.endsWith('m')) {
    expiry.setMinutes(expiry.getMinutes() + parseInt(expiryString, 10));
  } else if (expiryString.endsWith('s')) {
    expiry.setSeconds(expiry.getSeconds() + parseInt(expiryString, 10));
  } else {
    expiry.setDate(expiry.getDate() + 30);
  }

  return expiry;
}

module.exports = {
  generateRefreshToken,
  generateAccessToken,
  generatePasswordResetToken,
  verifyAccessToken,
  verifyAccessTokenIgnoreExpiration,
  verifyRefreshToken,
  verifyRefreshTokenIgnoreExpiration,
  verifyPasswordResetToken,
  comparePassword,
  calculateTokenExpiry,
};
