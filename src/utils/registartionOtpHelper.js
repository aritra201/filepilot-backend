const crypto = require('crypto');
const { authConfig } = require('../config/config');
const { OTP_PURPOSE } = require('../common/common');

function hashOtp(plainOtp, purpose) {
  return crypto
    .createHmac('sha256', authConfig.JWT_SECRET)
    .update(`${purpose}:${String(plainOtp)}`)
    .digest('hex');
}

function hashSignupOtp(plainOtp) {
  return hashOtp(plainOtp, OTP_PURPOSE.SIGNUP);
}

function hashPasswordResetOtp(plainOtp) {
  return hashOtp(plainOtp, OTP_PURPOSE.RESET_PASSWORD);
}

function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function hashRefreshToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function generateRegistrationOtp() {
  return generateOtp();
}

module.exports = {
  hashOtp,
  hashSignupOtp,
  hashPasswordResetOtp,
  generateOtp,
  generateRegistrationOtp,
  hashRefreshToken,
};
