const TTL_MS = 60 * 60 * 1000;

/** @type {Map<string, { userId: number, written: number, total: number, phase: string, updatedAt: number }>} */
const store = new Map();

function init(uploadId, userId, totalBytes) {
  store.set(uploadId, {
    userId,
    written: 0,
    total: totalBytes,
    phase: 'writing',
    updatedAt: Date.now(),
  });
}

function update(uploadId, writtenBytes) {
  const entry = store.get(uploadId);
  if (!entry) return;
  entry.written = writtenBytes;
  entry.updatedAt = Date.now();
}

function get(uploadId, userId) {
  const entry = store.get(uploadId);
  if (!entry || entry.userId !== userId) return null;
  return {
    written: entry.written,
    total: entry.total,
    phase: entry.phase,
  };
}

function complete(uploadId) {
  const entry = store.get(uploadId);
  if (!entry) return;
  entry.phase = 'done';
  entry.written = entry.total;
  entry.updatedAt = Date.now();
}

function fail(uploadId) {
  store.delete(uploadId);
}

function purgeStale() {
  const cutoff = Date.now() - TTL_MS;
  for (const [id, entry] of store.entries()) {
    if (entry.updatedAt < cutoff) store.delete(id);
  }
}

setInterval(purgeStale, 10 * 60 * 1000).unref();

module.exports = {
  init,
  update,
  get,
  complete,
  fail,
};
