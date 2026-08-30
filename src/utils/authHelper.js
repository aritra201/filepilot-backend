const { authConfig } = require('../config/config');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

function generateRefreshToken({ userId, email, displayName }) {
  return jwt.sign(
    { userId, email, displayName, tokenType: 'refresh' },
    authConfig.JWT_SECRET_REFRESH,
    { expiresIn: authConfig.JWT_REFRESH_EXPIRY }
  );
}

function generateAccessToken({ userId, email, displayName }) {
  return jwt.sign(
    { userId, email, displayName },
    authConfig.JWT_SECRET,
    { expiresIn: authConfig.JWT_ACCESS_EXPIRY }
  );
}

function generatePasswordResetToken({ userId, email }) {
  return jwt.sign(
    { userId, email, tokenType: 'password_reset' },
    authConfig.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function verifyAccessToken(token) {
  return jwt.verify(token, authConfig.JWT_SECRET);
}

function verifyAccessTokenIgnoreExpiration(token) {
  return jwt.verify(token, authConfig.JWT_SECRET, { ignoreExpiration: true });
}

function verifyRefreshToken(token) {
  return jwt.verify(token, authConfig.JWT_SECRET_REFRESH);
}

function verifyRefreshTokenIgnoreExpiration(token) {
  return jwt.verify(token, authConfig.JWT_SECRET_REFRESH, { ignoreExpiration: true });
}

function verifyPasswordResetToken(token) {
  const decoded = jwt.verify(token, authConfig.JWT_SECRET);
  if (decoded.tokenType !== 'password_reset') {
    throw new Error('Invalid token type');
  }
  return decoded;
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
