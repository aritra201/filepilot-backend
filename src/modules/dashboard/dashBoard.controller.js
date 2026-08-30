const dashBoardService = require('./dashBoard.service');
const { success, error } = require('../../utils/responseBuilder');

function handleError(res, err, fallback) {
  if (err.statusCode === 404) return error.notFound(res, err.message);
  if (err.statusCode === 409) {
    return res.status(409).json({
      success: false,
      message: err.message,
      code: err.code || 'NOT_CONNECTED',
    });
  }
  return error.internal(res, fallback, err);
}

const getStats = async (req, res) => {
  try {
    const data = await dashBoardService.getDashboardStats(req.user.userId, req.savedServerId);
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
    return success.ok(res, 'Dashboard stats', data);
  } catch (err) {
    return handleError(res, err, 'Failed to load dashboard');
  }
};

const refresh = async (req, res) => {
  try {
    const data = await dashBoardService.refreshDashboard(req.user.userId, req.savedServerId);
    return success.ok(res, data.message, data);
  } catch (err) {
    return handleError(res, err, 'Failed to refresh dashboard');
  }
};

module.exports = {
  getStats,
  refresh,
};
