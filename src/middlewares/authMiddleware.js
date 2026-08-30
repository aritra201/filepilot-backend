const jwt = require('jsonwebtoken');
const { authConfig } = require('../config/config');
const { error } = require('../utils/responseBuilder');
const refreshTokenService = require('../services/refreshToken.service');

const authMiddleware = async (req, res, next) => {
  try {
    const headerToken = req.headers.authorization?.split(' ')[1];
    const queryToken =
      req.method === 'GET' && typeof req.query.access_token === 'string'
        ? req.query.access_token
        : null;
    const token = headerToken || queryToken;

    if (!token) {
      return error.unauthorized(res, 'Authentication required');
    }

    const decoded = jwt.verify(token, authConfig.JWT_SECRET);
    const hasSession = await refreshTokenService.hasActiveSession(decoded.userId);

    if (!hasSession) {
      return res.status(401).json({
        success: false,
        message: 'Token has been revoked',
        code: 'TOKEN_REVOKED',
      });
    }

    req.user = decoded;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Token expired',
        code: 'TOKEN_EXPIRED',
      });
    }
    return res.status(401).json({
      success: false,
      message: 'Invalid token',
      code: 'INVALID_TOKEN',
    });
  }
};

module.exports = { authMiddleware };
