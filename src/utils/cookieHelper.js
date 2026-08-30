const { authConfig, node_env } = require('../config/config');

function setRefreshTokenCookie(res, refreshToken) {
  res.cookie(authConfig.refreshCookieName, refreshToken, {
    httpOnly: true,
    secure: node_env === 'production',
    sameSite: 'strict',
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/api/v1/auth',
  });
}

function clearRefreshTokenCookie(res) {
  res.clearCookie(authConfig.refreshCookieName, {
    httpOnly: true,
    secure: node_env === 'production',
    sameSite: 'strict',
    path: '/api/v1/auth',
  });
}

function getRefreshTokenFromRequest(req) {
  return (
    req.cookies?.[authConfig.refreshCookieName] ||
    req.body?.refreshToken ||
    null
  );
}

function attachTokensToResponse(res, session) {
  if (session?.refreshToken) {
    setRefreshTokenCookie(res, session.refreshToken);
  }

  const { refreshToken, ...rest } = session;
  return {
    ...rest,
    accessToken: session.accessToken,
  };
}

module.exports = {
  setRefreshTokenCookie,
  clearRefreshTokenCookie,
  getRefreshTokenFromRequest,
  attachTokensToResponse,
};
