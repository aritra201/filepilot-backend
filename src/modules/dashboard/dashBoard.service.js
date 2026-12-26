const { storage_stats_cache } = require('../../models/init-models');
const serverService = require('../servers/server.service');
const sshService = require('../ssh/ssh.service');
const jobsService = require('../../services/jobs.service');
const { createAppError } = require('../../utils/pathValidator');

async function getDashboardStats(userId, savedServerId) {
  await serverService.assertServerOwnership(userId, savedServerId);

  const stats = await storage_stats_cache.findAll({
    where: { saved_server_id: savedServerId },
    order: [['device_path', 'ASC']],
  });

  return {
    savedServerId,
    devices: stats.map((row) => ({
      id: row.id,
      device_path: row.device_path,
      total_bytes: row.total_bytes,
      used_bytes: row.used_bytes,
      free_bytes: row.free_bytes,
      category_breakdown: row.category_breakdown,
      scanned_at: row.scanned_at,
    })),
  };
}

async function refreshDashboard(userId, savedServerId) {
  await serverService.assertServerOwnership(userId, savedServerId);

  if (!sshService.isConnected(userId, savedServerId)) {
    throw createAppError('Server not connected', 409, 'NOT_CONNECTED');
  }

  // Async scans run in-process in the API (they need the live SSH
  // connection); there is no separate worker anymore (P1 #10).
  const useAsyncQueue = process.env.STORAGE_SCAN_ASYNC === 'true';

  if (useAsyncQueue) {
    try {
      const job = await jobsService.enqueueStorageScan(userId, savedServerId);
      return {
        savedServerId,
        queued: true,
        jobId: job.id,
        message: 'Storage scan queued',
      };
    } catch (err) {
      console.warn('Could not schedule storage scan, running inline:', err.message);
    }
  }

  await jobsService.runStorageScan(userId, savedServerId);
  const stats = await getDashboardStats(userId, savedServerId);
  return {
    ...stats,
    queued: false,
    message: 'Storage scan completed',
  };
}

module.exports = {
  getDashboardStats,
  refreshDashboard,
};
