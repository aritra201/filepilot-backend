const { MNT_ROOT } = require('../common/common');

function createAppError(message, statusCode = 400, code = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

/**
 * Normalize and validate client paths — must stay under /mnt (no traversal).
 */
function normalizeAndValidatePath(inputPath) {
  if (inputPath == null || typeof inputPath !== 'string') {
    throw createAppError('Path is required', 400);
  }

  let raw = inputPath.trim();
  if (!raw) {
    throw createAppError('Path is required', 400);
  }

  if (!raw.startsWith('/')) {
    raw = `/${raw}`;
  }

  const segments = raw.split('/').filter(Boolean);
  const resolved = [];

  for (const segment of segments) {
    if (segment === '..') {
      throw createAppError('Path traversal is not allowed', 403);
    }
    if (segment !== '.') {
      resolved.push(segment);
    }
  }

  const normalized = resolved.length ? `/${resolved.join('/')}` : '/';

  if (normalized !== MNT_ROOT && !normalized.startsWith(`${MNT_ROOT}/`)) {
    throw createAppError('Path must be under /mnt', 403);
  }

  return normalized;
}

function shellEscapePath(filePath) {
  return `'${String(filePath).replace(/'/g, `'\\''`)}'`;
}

function joinRemotePath(basePath, name) {
  if (basePath === MNT_ROOT) {
    return `${MNT_ROOT}/${name}`;
  }
  return `${basePath}/${name}`.replace(/\/+/g, '/');
}

function basename(filePath) {
  const parts = filePath.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

function dirname(filePath) {
  const parts = filePath.split('/').filter(Boolean);
  parts.pop();
  if (parts.length === 0) return '/';
  return `/${parts.join('/')}`;
}

module.exports = {
  createAppError,
  normalizeAndValidatePath,
  shellEscapePath,
  joinRemotePath,
  basename,
  dirname,
};
