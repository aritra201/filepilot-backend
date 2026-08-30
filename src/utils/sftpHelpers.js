const path = require('path');
const { MNT_ROOT } = require('../common/common');
const { joinRemotePath } = require('./pathValidator');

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

async function deleteRecursive(sftp, targetPath) {
  const stat = await sftp.stat(targetPath);
  if (isSftpDirectory(stat)) {
    const children = await sftp.list(targetPath);
    for (const child of children) {
      if (child.name === '.' || child.name === '..') continue;
      await deleteRecursive(sftp, joinRemotePath(targetPath, child.name));
    }
    await sftp.rmdir(targetPath);
  } else {
    await sftp.delete(targetPath);
  }
}

async function copyEntry(sftp, srcPath, destPath) {
  const stat = await sftp.stat(srcPath);
  if (isSftpDirectory(stat)) {
    await sftp.mkdir(destPath, true);
    const children = await sftp.list(srcPath);
    for (const child of children) {
      if (child.name === '.' || child.name === '..') continue;
      await copyEntry(
        sftp,
        joinRemotePath(srcPath, child.name),
        joinRemotePath(destPath, child.name)
      );
    }
  } else {
    await streamCopyFile(sftp, srcPath, destPath);
  }
}

function streamCopyFile(sftp, srcPath, destPath) {
  return new Promise((resolve, reject) => {
    const readStream = sftp.createReadStream(srcPath);
    const writeStream = sftp.createWriteStream(destPath);

    readStream.on('error', reject);
    writeStream.on('error', reject);
    writeStream.on('close', resolve);
    readStream.pipe(writeStream);
  });
}

async function moveEntry(sftp, srcPath, destPath) {
  try {
    await sftp.rename(srcPath, destPath);
  } catch {
    await copyEntry(sftp, srcPath, destPath);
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
