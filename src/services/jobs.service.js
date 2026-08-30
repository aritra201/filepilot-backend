const { storageScanQueue } = require('../config/queue');
const sshService = require('../modules/ssh/ssh.service');
const { MNT_ROOT } = require('../common/common');
const { storage_stats_cache } = require('../models/init-models');
const { normalizeAndValidatePath } = require('../utils/pathValidator');
const {
  emptyCategoryBreakdown,
  categorizeFilePath,
  addToBreakdown,
  formatDeviceStats,
} = require('../utils/dashboardHelper');
const { listDirectory, isSftpDirectory } = require('../utils/sftpHelpers');
const { createAppError } = require('../utils/pathValidator');

async function enqueueStorageScan(userId, savedServerId) {
  if (!sshService.isConnected(userId, savedServerId)) {
    throw createAppError('Server not connected', 409, 'NOT_CONNECTED');
  }

  return storageScanQueue.add(
    'storage-scan',
    { userId, savedServerId },
    { jobId: `scan-${savedServerId}-${Date.now()}` }
  );
}

async function scanDevice(userId, savedServerId, devicePath) {
  const validatedDevice = normalizeAndValidatePath(devicePath);
  const df = await sshService.execDf(userId, savedServerId, validatedDevice);
  const filePaths = await sshService.execFindFiles(userId, savedServerId, validatedDevice);

  const breakdown = emptyCategoryBreakdown();
  const { sftp } = sshService.getConnection(userId, savedServerId);

  for (const filePath of filePaths) {
    try {
      normalizeAndValidatePath(filePath);
      const stat = await sftp.stat(filePath);
      if (!isSftpDirectory(stat)) {
        const category = categorizeFilePath(filePath);
        addToBreakdown(breakdown, category, stat.size || 0);
      }
    } catch {
      /* skip inaccessible files */
    }
  }

  const scannedAt = new Date();
  const payload = {
    saved_server_id: savedServerId,
    device_path: validatedDevice,
    total_bytes: df?.total_bytes ?? '0',
    used_bytes: df?.used_bytes ?? '0',
    free_bytes: df?.free_bytes ?? '0',
    category_breakdown: breakdown,
    scanned_at: scannedAt,
  };

  const existing = await storage_stats_cache.findOne({
    where: {
      saved_server_id: savedServerId,
      device_path: validatedDevice,
    },
  });

  if (existing) {
    await existing.update(payload);
    return existing;
  }

  return storage_stats_cache.create(payload);
}

async function runStorageScan(userId, savedServerId) {
  if (!sshService.isConnected(userId, savedServerId)) {
    throw createAppError('Server not connected', 409, 'NOT_CONNECTED');
  }

  const { sftp } = sshService.getConnection(userId, savedServerId);
  const devices = await listDirectory(sftp, MNT_ROOT);
  const mountDirs = devices.filter((d) => d.type === 'directory');

  const results = [];
  for (const device of mountDirs) {
    const stat = await scanDevice(userId, savedServerId, device.path);
    results.push(stat);
  }

  return results;
}

async function processStorageScanJob(job) {
  const { userId, savedServerId } = job.data;
  return runStorageScan(userId, savedServerId);
}

module.exports = {
  enqueueStorageScan,
  runStorageScan,
  scanDevice,
  processStorageScanJob,
};
