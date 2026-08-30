const axios = require('axios');
const { authConfig } = require('../config/config');

const GOOGLE_TOKEN_INFO_URL = 'https://oauth2.googleapis.com/tokeninfo';

async function verifyGoogleIdToken(idToken) {
  const clientId = authConfig.GOOGLE_CLIENT_ID;
  if (!clientId) {
    const err = new Error('Google sign-in is not configured on the server.');
    err.statusCode = 503;
    throw err;
  }

  let payload;
  try {
    const { data } = await axios.get(GOOGLE_TOKEN_INFO_URL, {
      params: { id_token: idToken },
      timeout: 10000,
    });
    payload = data;
  } catch {
    const err = new Error('Invalid or expired Google sign-in. Please try again.');
    err.statusCode = 401;
    throw err;
  }

  if (payload.aud !== clientId) {
    const err = new Error('Invalid Google sign-in token.');
    err.statusCode = 401;
    throw err;
  }

  if (payload.email_verified !== 'true' && payload.email_verified !== true) {
    const err = new Error('Google account email is not verified.');
    err.statusCode = 400;
    throw err;
  }

  if (!payload.email || !payload.sub) {
    const err = new Error('Google account did not provide required profile information.');
    err.statusCode = 400;
    throw err;
  }

  const expSec = Number(payload.exp);
  if (Number.isFinite(expSec) && expSec * 1000 < Date.now()) {
    const err = new Error('Google sign-in session expired. Please try again.');
    err.statusCode = 401;
    throw err;
  }

  return {
    sub: String(payload.sub),
    email: String(payload.email).toLowerCase().trim(),
    emailVerified: true,
    displayName: (payload.name || payload.given_name || 'User').trim(),
    avatarUrl: payload.picture || null,
  };
}

module.exports = { verifyGoogleIdToken };
