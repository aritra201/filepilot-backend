const { readSftpRange } = require('./mp4Probe');

const TAIL_BYTES = 2 * 1024 * 1024;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 24;

/** @type {Map<string, { size: number, buffer: Buffer, fetchedAt: number }>} */
const cache = new Map();

function cacheKey(filePath) {
  return filePath;
}

function evictOldest() {
  if (cache.size <= MAX_ENTRIES) return;
  let oldestKey = null;
  let oldestAt = Infinity;
  for (const [key, entry] of cache) {
    if (entry.fetchedAt < oldestAt) {
      oldestAt = entry.fetchedAt;
      oldestKey = key;
    }
  }
  if (oldestKey) cache.delete(oldestKey);
}

async function getTailBuffer(sftp, filePath, fileSize) {
  const size = Number(fileSize);
  const key = cacheKey(filePath);
  const hit = cache.get(key);
  if (hit && hit.size === size && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
    return hit.buffer;
  }

  const readLen = Math.min(TAIL_BYTES, size);
  const start = size - readLen;
  const buffer = await readSftpRange(sftp, filePath, start, size - 1);
  cache.set(key, { size, buffer, fetchedAt: Date.now() });
  evictOldest();
  return buffer;
}

/** Serve suffix-byte-range from cached tail (moov-at-end MP4s on mobile). */
async function readSuffixRange(sftp, filePath, fileSize, rangeStart, rangeEnd) {
  const size = Number(fileSize);
  const tail = await getTailBuffer(sftp, filePath, size);
  const tailStart = size - tail.length;
  if (rangeStart < tailStart) {
    return readSftpRange(sftp, filePath, rangeStart, rangeEnd);
  }
  const offset = rangeStart - tailStart;
  return tail.subarray(offset, offset + (rangeEnd - rangeStart + 1));
}

module.exports = {
  getTailBuffer,
  readSuffixRange,
};
