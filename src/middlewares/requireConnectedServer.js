const sshService = require('../modules/ssh/ssh.service');

const requireConnectedServer = (req, res, next) => {
  try {
    const userId = req.user?.userId;
    const savedServerId = req.params.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
        code: 'UNAUTHORIZED',
      });
    }

    if (!savedServerId) {
      return res.status(400).json({
        success: false,
        message: 'Server id is required',
      });
    }

    const connection = sshService.getConnection(userId, savedServerId);
    req.sshConnection = connection;
    req.savedServerId = savedServerId;
    next();
  } catch (err) {
    if (err.statusCode === 409 || err.code === 'NOT_CONNECTED') {
      return res.status(409).json({
        success: false,
        message: err.message || 'Server not connected',
        code: 'NOT_CONNECTED',
      });
    }
    next(err);
  }
};

module.exports = { requireConnectedServer };
