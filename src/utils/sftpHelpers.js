const path = require('path');
const { MNT_ROOT } = require('../common/common');
const { joinRemotePath, createAppError } = require('./pathValidator');
const { assertCanonicalWithinMnt } = require('./remotePathGuard');

/** ssh2-sftp-client exposes isDirectory as a boolean; raw ssh2 Stats use a method. */
function isSftpDirectory(stat) {
  if (!stat) return false;
  if (typeof stat.isDirectory === 'function') return stat.isDirectory();
  return Boolean(stat.isDirectory);
}

function mapSftpEntry(entry, parentPath, options = {}) {
  const entryPath = joinRemotePath(parentPath, entry.name);
  const isDirectory = entry.type === 'd' || entry.type === 'dir';

  return {
    name: entry.name,
    type: isDirectory ? 'directory' : 'file',
    size: entry.size ?? 0,
    mtime: entry.modifyTime ? new Date(entry.modifyTime).toISOString() : null,
    path: entryPath,
    ...(options.isRootListing ? { isRoot: true } : {}),
  };
}

async function listDirectory(sftp, dirPath, options = {}) {
  const entries = await sftp.list(dirPath);
  return entries
    .filter((e) => e.name !== '.' && e.name !== '..')
    .map((e) => mapSftpEntry(e, dirPath, options))
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

async function statEntry(sftp, filePath) {
  const stat = await sftp.stat(filePath);
  const isDirectory = isSftpDirectory(stat);
  return {
    path: filePath,
    type: isDirectory ? 'directory' : 'file',
    size: stat.size ?? 0,
    mtime: stat.modifyTime ? new Date(stat.modifyTime).toISOString() : null,
    permissions: stat.mode,
  };
}

/** True if `candidate` equals `base` or is nested inside it (segment-aware). */
function isSameOrDescendant(candidate, base) {
  return candidate === base || candidate.startsWith(`${base}/`);
}

/**
 * Reject copy/move destinations that are the source itself or inside the
 * source directory (P1 #5). Without this, copying a folder into its own
 * descendant recurses forever creating nested folders.
 */
function assertValidCopyMoveDestination(srcPath, destPath) {
  if (srcPath === destPath) {
    throw createAppError(
      'Source and destination are the same path',
      400,
      'SAME_PATH'
    );
  }
  if (isSameOrDescendant(destPath, srcPath)) {
    throw createAppError(
      'Cannot copy or move a folder into itself or its own subfolder',
      400,
      'INVALID_DESTINATION'
    );
  }
}

/** lstat-based existence check: a symlink (even broken) counts as existing. */
async function remoteEntryExists(sftp, targetPath) {
  try {
    await sftp.lstat(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function assertDestinationFree(sftp, destPath) {
  if (await remoteEntryExists(sftp, destPath)) {
    throw createAppError(
      'A file or folder already exists at the destination',
      409,
      'DESTINATION_EXISTS'
    );
  }
}

function isSftpSymlink(stat) {
  if (!stat) return false;
  if (typeof stat.isSymbolicLink === 'function') return stat.isSymbolicLink();
  return Boolean(stat.isSymbolicLink);
}

/**
 * Recursive delete that never follows symlinks (P1 #2): a symlink is
 * removed as a link, its target is never listed or touched.
 */
async function deleteRecursive(sftp, targetPath) {
  const stat = await sftp.lstat(targetPath);
  if (isSftpSymlink(stat) || !isSftpDirectory(stat)) {
    await sftp.delete(targetPath);
    return;
  }
  const children = await sftp.list(targetPath);
  for (const child of children) {
    if (child.name === '.' || child.name === '..') continue;
    await deleteRecursive(sftp, joinRemotePath(targetPath, child.name));
  }
  await sftp.rmdir(targetPath);
}

/**
 * Copy a file or directory tree. The destination must not already exist
 * (P1 #6: no silent overwrite) and must not be the source or inside it
 * (P1 #5). Symlinks are only followed when they resolve inside /mnt
 * (P1 #2); a symlink escaping the boundary aborts the copy.
 */
async function copyEntry(sftp, srcPath, destPath) {
  assertValidCopyMoveDestination(srcPath, destPath);
  await assertDestinationFree(sftp, destPath);
  await copyEntryInner(sftp, srcPath, destPath);
}

async function copyEntryInner(sftp, srcPath, destPath) {
  const stat = await sftp.lstat(srcPath);

  if (isSftpSymlink(stat)) {
    // Only follow links that stay inside the /mnt boundary.
    await assertCanonicalWithinMnt(sftp, srcPath);
  }

  const followed = isSftpSymlink(stat) ? await sftp.stat(srcPath) : stat;
  if (isSftpDirectory(followed)) {
    await sftp.mkdir(destPath, false);
    const children = await sftp.list(srcPath);
    for (const child of children) {
      if (child.name === '.' || child.name === '..') continue;
      await copyEntryInner(
        sftp,
        joinRemotePath(srcPath, child.name),
        joinRemotePath(destPath, child.name)
      );
    }
  } else {
    await streamCopyFile(sftp, srcPath, destPath);
  }
}

/**
 * Stream-copy one file with exclusive creation ('wx'), so an existing
 * destination can never be truncated/overwritten (P1 #6). On failure the
 * partial destination created by this copy is removed.
 */
function streamCopyFile(sftp, srcPath, destPath) {
  return new Promise((resolve, reject) => {
    const readStream = sftp.createReadStream(srcPath);
    const writeStream = sftp.createWriteStream(destPath, { flags: 'wx' });
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      readStream.destroy?.();
      writeStream.destroy?.();
      // Best-effort cleanup of the partial file we just created.
      Promise.resolve(sftp.delete(destPath))
        .catch(() => {})
        .finally(() => reject(err));
    };

    readStream.on('error', fail);
    writeStream.on('error', fail);
    writeStream.on('close', () => {
      if (settled) return;
      settled = true;
      resolve();
    });
    readStream.pipe(writeStream);
  });
}

/**
 * Move via rename, falling back to copy+delete. The destination must not
 * already exist (P1 #6) and must not be inside the source (P1 #5); the
 * source is only deleted after a complete copy succeeds.
 */
async function moveEntry(sftp, srcPath, destPath) {
  assertValidCopyMoveDestination(srcPath, destPath);
  await assertDestinationFree(sftp, destPath);
  try {
    await sftp.rename(srcPath, destPath);
  } catch (renameErr) {
    // If the destination appeared in the meantime, do not overwrite it.
    await assertDestinationFree(sftp, destPath);
    await copyEntryInner(sftp, srcPath, destPath);
    await deleteRecursive(sftp, srcPath);
  }
}

function getMountPointFromPath(filePath) {
  if (filePath === MNT_ROOT) return MNT_ROOT;
  const parts = filePath.split('/').filter(Boolean);
  if (parts.length < 2 || parts[0] !== 'mnt') {
    return MNT_ROOT;
  }
  return `/${parts[0]}/${parts[1]}`;
}

function isMountDevicePath(filePath) {
  if (filePath === MNT_ROOT) return false;
  return filePath === getMountPointFromPath(filePath);
}

function inferMimeCategory(filename) {
  const ext = path.extname(filename).toLowerCase();
  const video = new Set(['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v']);
  const audio = new Set(['.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.wma']);
  const image = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg', '.ico']);
  const docs = new Set([
    '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
    '.txt', '.md', '.csv', '.json', '.xml', '.html', '.htm',
  ]);

  if (video.has(ext)) return 'video';
  if (audio.has(ext)) return 'audio';
  if (image.has(ext)) return 'image';
  if (docs.has(ext)) return 'docs';
  return 'other';
}

module.exports = {
  isSftpDirectory,
  isSftpSymlink,
  isSameOrDescendant,
  assertValidCopyMoveDestination,
  remoteEntryExists,
  assertDestinationFree,
  mapSftpEntry,
  listDirectory,
  statEntry,
  deleteRecursive,
  copyEntry,
  moveEntry,
  streamCopyFile,
  getMountPointFromPath,
  isMountDevicePath,
  inferMimeCategory,
};
