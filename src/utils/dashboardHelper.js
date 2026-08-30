const { FILE_CATEGORIES } = require('../common/common');
const { inferMimeCategory } = require('./sftpHelpers');

function emptyCategoryBreakdown() {
  return {
    [FILE_CATEGORIES.VIDEO]: 0,
    [FILE_CATEGORIES.AUDIO]: 0,
    [FILE_CATEGORIES.IMAGE]: 0,
    [FILE_CATEGORIES.DOCS]: 0,
    [FILE_CATEGORIES.OTHER]: 0,
  };
}

function categorizeFilePath(filePath) {
  return inferMimeCategory(filePath);
}

function addToBreakdown(breakdown, category, bytes) {
  if (breakdown[category] == null) {
    breakdown[category] = 0;
  }
  breakdown[category] += Number(bytes) || 0;
}

/**
 * Parse `df -B1` last line: filesystem size used avail use% mount
 */
function parseDfOutput(output) {
  const line = String(output || '')
    .trim()
    .split('\n')
    .pop();

  if (!line) {
    return null;
  }

  const parts = line.trim().split(/\s+/);
  if (parts.length < 4) {
    return null;
  }

  const totalBytes = BigInt(parts[1]);
  const usedBytes = BigInt(parts[2]);
  const freeBytes = BigInt(parts[3]);

  return {
    total_bytes: totalBytes.toString(),
    used_bytes: usedBytes.toString(),
    free_bytes: freeBytes.toString(),
  };
}

/**
 * Parse `find ... -type f` lines and bucket sizes via separate stat if needed.
 * find output is one path per line; size comes from follow-up du or stat batch.
 */
function parseFindPaths(output) {
  return String(output || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

function formatDeviceStats(devicePath, dfStats, categoryBreakdown, scannedAt) {
  return {
    device_path: devicePath,
    total_bytes: dfStats?.total_bytes ?? '0',
    used_bytes: dfStats?.used_bytes ?? '0',
    free_bytes: dfStats?.free_bytes ?? '0',
    category_breakdown: categoryBreakdown,
    scanned_at: scannedAt,
  };
}

module.exports = {
  emptyCategoryBreakdown,
  categorizeFilePath,
  addToBreakdown,
  parseDfOutput,
  parseFindPaths,
  formatDeviceStats,
};
