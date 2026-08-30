const sshService = require('./ssh.service');
const { success } = require('../../utils/responseBuilder');

async function getConnectionStatus(req, res, next) {
  try {
    const userId = req.user.userId;
    const savedServerId = req.params.id;
    const status = await sshService.getSessionMeta(userId, savedServerId);
    return success.ok(res, 'Connection status', status);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getConnectionStatus,
};
