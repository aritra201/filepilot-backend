const { readSftpRange } = require('./mp4Probe');

const TAIL_BYTES = 2 * 1024 * 1024;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_ENTRIES_PER_CONNECTION = 24;

/**
 * Tail cache scoped to the SFTP connection object (P1 #1).
 *
 * Previously the cache was a single process-wide Map keyed only by remote
 * path, so a suffix request on one user/server could be served bytes cached
 * from another user/server that happened to have the same path and size.
 * Entries now live in a WeakMap keyed by the connection object itself, and
 * the per-connection key includes the file version (size + mtime), so a
 * replaced file never reuses stale bytes. When a connection ends its cache
 * becomes garbage-collectable; disconnect also clears it explicitly.
 *
 * @type {WeakMap<object, Map<string, { buffer: Buffer, fetchedAt: number }>>}
 */
const cachesByConnection = new WeakMap();

function cacheForConnection(sftp) {
  let cache = cachesByConnection.get(sftp);
  if (!cache) {
    cache = new Map();
    cachesByConnection.set(sftp, cache);
  }
  return cache;
}

function cacheKey(filePath, size, mtime) {
  return `${filePath}\0${size}\0${mtime ?? ''}`;
}

function evictOldest(cache) {
  while (cache.size > MAX_ENTRIES_PER_CONNECTION) {
    let oldestKey = null;
    let oldestAt = Infinity;
    for (const [key, entry] of cache) {
      if (entry.fetchedAt < oldestAt) {
        oldestAt = entry.fetchedAt;
        oldestKey = key;
      }
    }
    if (!oldestKey) break;
    cache.delete(oldestKey);
  }
}

async function getTailBuffer(sftp, filePath, fileSize, fileMtime = null) {
  const size = Number(fileSize);
  const cache = cacheForConnection(sftp);
  const key = cacheKey(filePath, size, fileMtime);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
    return hit.buffer;
  }

  const readLen = Math.min(TAIL_BYTES, size);
  const start = size - readLen;
  const buffer = await readSftpRange(sftp, filePath, start, size - 1);
  cache.set(key, { buffer, fetchedAt: Date.now() });
  evictOldest(cache);
  return buffer;
}

/** Serve suffix-byte-range from cached tail (moov-at-end MP4s on mobile). */
async function readSuffixRange(sftp, filePath, fileSize, rangeStart, rangeEnd, fileMtime = null) {
  const size = Number(fileSize);
  const tail = await getTailBuffer(sftp, filePath, size, fileMtime);
  const tailStart = size - tail.length;
  if (rangeStart < tailStart) {
    return readSftpRange(sftp, filePath, rangeStart, rangeEnd);
  }
  const offset = rangeStart - tailStart;
  return tail.subarray(offset, offset + (rangeEnd - rangeStart + 1));
}

/** Drop every cached tail for a connection (call on disconnect/drop). */
function clearTailCache(sftp) {
  if (sftp) cachesByConnection.delete(sftp);
}

module.exports = {
  getTailBuffer,
  readSuffixRange,
  clearTailCache,
};
