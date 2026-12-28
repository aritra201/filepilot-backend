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
const { assertCanonicalWithinMnt } = require('../utils/remotePathGuard');

/**
 * Storage scans run in-process (P1 #10).
 *
 * A scan needs the live SSH connection, which exists only in the API
 * process's memory. The previous design enqueued BullMQ jobs for a
 * standalone worker process, which by construction had an empty
 * connection pool and failed every scan with NOT_CONNECTED. For this
 * single-instance deployment the scan is scheduled in the API process
 * instead, de-duplicated per user/server so repeated connects/refreshes
 * do not stack up duplicate scans.
 */
const inFlightScans = new Map();

function enqueueStorageScan(userId, savedServerId) {
  if (!sshService.isConnected(userId, savedServerId)) {
    throw createAppError('Server not connected', 409, 'NOT_CONNECTED');
  }

  const key = `${userId}:${savedServerId}`;
  const existing = inFlightScans.get(key);
  if (existing) {
    return existing;
  }

  const job = {
    id: `scan-${savedServerId}-${Date.now()}`,
    data: { userId, savedServerId },
  };
  job.promise = (async () => {
    // Yield once so callers (connect/refresh) are not blocked by scan setup.
    await new Promise((resolve) => setImmediate(resolve));
    try {
      return await runStorageScan(userId, savedServerId);
    } catch (err) {
      console.warn(
        `Storage scan failed for server ${savedServerId}:`,
        err.message
      );
      throw err;
    } finally {
      inFlightScans.delete(key);
    }
  })();
  // Background failures are logged above; avoid unhandled rejections when
  // nobody awaits the returned job.
  job.promise.catch(() => {});

  inFlightScans.set(key, job);
  return job;
}

async function scanDevice(userId, savedServerId, devicePath) {
  const validatedDevice = normalizeAndValidatePath(devicePath);
  const { sftp } = sshService.getConnection(userId, savedServerId);
  // A symlinked device entry must not redirect df/find outside /mnt.
  await assertCanonicalWithinMnt(sftp, validatedDevice);
  const df = await sshService.execDf(userId, savedServerId, validatedDevice);
  const filePaths = await sshService.execFindFiles(userId, savedServerId, validatedDevice);

  const breakdown = emptyCategoryBreakdown();

  for (const file of filePaths) {
    try {
      const filePath = typeof file === 'string' ? file : file.path;
      normalizeAndValidatePath(filePath);
      const category = categorizeFilePath(filePath);
      addToBreakdown(breakdown, category, file.size || 0);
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

  // Prune cache rows for devices that are no longer mounted.
  const { Op } = require('sequelize');
  await storage_stats_cache.destroy({
    where: {
      saved_server_id: savedServerId,
      device_path: { [Op.notIn]: mountDirs.map((d) => d.path) },
    },
  }).catch(() => {});

  const results = [];
  for (const device of mountDirs) {
    try {
      const stat = await scanDevice(userId, savedServerId, device.path);
      results.push(stat);
    } catch (err) {
      console.warn(`Storage scan failed for ${device.path}:`, err.message);
    }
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
