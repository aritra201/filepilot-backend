const serverService = require('./server.service');
const { success, error } = require('../../utils/responseBuilder');

function handleError(res, err, fallback) {
  if (err.statusCode === 400) return error.badRequest(res, err.message);
  if (err.statusCode === 404) return error.notFound(res, err.message);
  if (err.statusCode === 409) {
    return res.status(409).json({
      success: false,
      message: err.message,
      code: err.code || 'CONFLICT',
      // Host-key trust flow (P1 #9): fingerprint for the user to confirm,
      // or the expected/presented pair when a pinned key changed.
      ...(err.hostKeyFingerprint
        ? { hostKeyFingerprint: err.hostKeyFingerprint }
        : {}),
      ...(err.expectedHostKeyFingerprint
        ? {
            expectedHostKeyFingerprint: err.expectedHostKeyFingerprint,
            presentedHostKeyFingerprint: err.presentedHostKeyFingerprint,
          }
        : {}),
    });
  }
  return error.internal(res, fallback, err);
}

const list = async (req, res) => {
  try {
    const data = await serverService.listSavedServers(req.user.userId);
    return success.ok(res, 'Saved servers retrieved', data);
  } catch (err) {
    return handleError(res, err, 'Failed to list servers');
  }
};

const firstConnect = async (req, res) => {
  try {
    const data = await serverService.firstTimeConnect(req.user.userId, req.body);
    return success.ok(res, 'Connected successfully', data);
  } catch (err) {
    return handleError(res, err, 'Failed to connect to server');
  }
};

const reconnect = async (req, res) => {
  try {
    const data = await serverService.reconnect(req.user.userId, req.params.id, req.body);
    return success.ok(res, 'Reconnected successfully', data);
  } catch (err) {
    return handleError(res, err, 'Failed to reconnect');
  }
};

const disconnect = async (req, res) => {
  try {
    const data = await serverService.disconnect(req.user.userId, req.params.id);
    return success.ok(res, 'Disconnected successfully', data);
  } catch (err) {
    return handleError(res, err, 'Failed to disconnect');
  }
};

const rename = async (req, res) => {
  try {
    const data = await serverService.renameServer(req.user.userId, req.params.id, req.body.label);
    return success.ok(res, 'Server renamed', data);
  } catch (err) {
    return handleError(res, err, 'Failed to rename server');
  }
};

const remove = async (req, res) => {
  try {
    const data = await serverService.deleteSavedServer(req.user.userId, req.params.id);
    return success.ok(res, 'Server removed', data);
  } catch (err) {
    return handleError(res, err, 'Failed to delete server');
  }
};

module.exports = {
  list,
  firstConnect,
  reconnect,
  disconnect,
  rename,
  remove,
};
