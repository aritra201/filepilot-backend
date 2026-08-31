const path = require('path');
const mime = require('mime-types');
const archiver = require('archiver');
const { MNT_ROOT } = require('../../common/common');
const sshService = require('../ssh/ssh.service');
const {
  normalizeAndValidatePath,
  createAppError,
  joinRemotePath,
  basename,
  dirname,
} = require('../../utils/pathValidator');
const {
  listDirectory,
  statEntry,
  deleteRecursive,
  copyEntry,
  moveEntry,
  getMountPointFromPath,
  isMountDevicePath,
  isSftpDirectory,
} = require('../../utils/sftpHelpers');
const { isVideoPath, probeMp4, readSftpRange } = require('../../utils/mp4Probe');
const { readSuffixRange } = require('../../utils/videoTailCache');
const uploadProgress = require('../../services/uploadProgress.service');

function writeBufferToSftp(sftp, destPath, buffer, onChunkWritten) {
  const CHUNK_SIZE = 64 * 1024;

  return new Promise((resolve, reject) => {
    const writeStream = sftp.createWriteStream(destPath);
    let offset = 0;
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };

    writeStream.on('error', finish);

    const pump = () => {
      try {
        while (offset < buffer.length) {
          const end = Math.min(offset + CHUNK_SIZE, buffer.length);
          const chunk = buffer.subarray(offset, end);
          const canContinue = writeStream.write(chunk);
          offset = end;
          if (onChunkWritten) onChunkWritten(offset);
          if (!canContinue) {
            writeStream.once('drain', pump);
            return;
          }
        }
        writeStream.end(() => finish());
      } catch (err) {
        finish(err);
      }
    };

    pump();
  });
}

function getSftp(userId, savedServerId) {
  return sshService.getConnection(userId, savedServerId).sftp;
}

async function listFiles(userId, savedServerId, rawPath) {
  const path = normalizeAndValidatePath(rawPath || MNT_ROOT);
  const sftp = getSftp(userId, savedServerId);
  const isRoot = path === MNT_ROOT;

  const entries = await listDirectory(sftp, path, { isRootListing: isRoot });

  return {
    path,
    isRoot,
    entries,
  };
}

async function mkdir(userId, savedServerId, rawPath) {
  const path = normalizeAndValidatePath(rawPath);
  if (path === MNT_ROOT) {
    throw createAppError('Cannot create folder at /mnt root', 400);
  }
  const sftp = getSftp(userId, savedServerId);
  await sftp.mkdir(path, true);
  return { path, created: true };
}

async function rename(userId, savedServerId, rawPath, newName) {
  const path = normalizeAndValidatePath(rawPath);
  if (path === MNT_ROOT) {
    throw createAppError('Cannot rename /mnt root', 400);
  }

  const safeName = String(newName).trim();
  if (!safeName || safeName.includes('/') || safeName.includes('..')) {
    throw createAppError('Invalid new name', 400);
  }

  const parent = dirname(path);
  const destPath = joinRemotePath(parent, safeName);
  normalizeAndValidatePath(destPath);

  const sftp = getSftp(userId, savedServerId);
  await sftp.rename(path, destPath);

  return { oldPath: path, newPath: destPath };
}

async function remove(userId, savedServerId, rawPath) {
  const path = normalizeAndValidatePath(rawPath);
  if (path === MNT_ROOT) {
    throw createAppError('Cannot delete /mnt root', 400);
  }

  const sftp = getSftp(userId, savedServerId);
  await deleteRecursive(sftp, path);
  return { path, deleted: true };
}

async function copy(userId, savedServerId, rawSrc, rawDest) {
  const srcPath = normalizeAndValidatePath(rawSrc);
  const destPath = normalizeAndValidatePath(rawDest);
  const sftp = getSftp(userId, savedServerId);
  await copyEntry(sftp, srcPath, destPath);
  return { srcPath, destPath, copied: true };
}

async function move(userId, savedServerId, rawSrc, rawDest) {
  const srcPath = normalizeAndValidatePath(rawSrc);
  const destPath = normalizeAndValidatePath(rawDest);
  const sftp = getSftp(userId, savedServerId);
  await moveEntry(sftp, srcPath, destPath);
  return { srcPath, destPath, moved: true };
}

async function getInfo(userId, savedServerId, rawPath) {
  const path = normalizeAndValidatePath(rawPath);
  const sftp = getSftp(userId, savedServerId);
  const info = await statEntry(sftp, path);

  if (info.type === 'directory' && isMountDevicePath(path)) {
    const df = await sshService.execDf(userId, savedServerId, path);
    if (df) {
      info.storage = df;
    }
  }

  if (info.type === 'file' && isVideoPath(path)) {
    try {
      info.videoProbe = await probeMp4(sftp, path, info.size);
    } catch {
      /* probe is best-effort */
    }
  }

  return info;
}

async function checkAvailableSpace(userId, savedServerId, targetPath, requiredBytes) {
  const mountPoint = getMountPointFromPath(targetPath);
  const validatedMount = normalizeAndValidatePath(mountPoint);
  const df = await sshService.execDf(userId, savedServerId, validatedMount);

  if (!df) {
    throw createAppError('Could not read disk space for target device', 500);
  }

  const freeBytes = BigInt(df.free_bytes);
  const required = BigInt(requiredBytes || 0);

  if (freeBytes < required) {
    const err = createAppError('Insufficient storage on target device', 413, 'INSUFFICIENT_STORAGE');
    err.freeBytes = df.free_bytes;
    err.requiredBytes = String(required);
    throw err;
  }

  return df;
}

async function remoteFileExists(sftp, filePath) {
  try {
    const stat = await sftp.stat(filePath);
    return !isSftpDirectory(stat);
  } catch {
    return false;
  }
}

async function resolveUniqueUploadFilename(sftp, dirPath, originalName) {
  const ext = path.extname(originalName);
  const base = path.basename(originalName, ext);
  let candidate = originalName;
  let counter = 0;

  while (await remoteFileExists(sftp, joinRemotePath(dirPath, candidate))) {
    counter += 1;
    candidate = `${base}(${counter})${ext}`;
  }

  return candidate;
}

async function uploadFiles(userId, savedServerId, targetDir, files, totalSize, uploadId = null) {
  const dirPath = normalizeAndValidatePath(targetDir);
  if (dirPath === MNT_ROOT) {
    throw createAppError('Cannot upload directly to /mnt root', 400);
  }

  const uploadBytes = totalSize ?? files.reduce((sum, f) => sum + (f.size || 0), 0);
  await checkAvailableSpace(userId, savedServerId, dirPath, uploadBytes);

  if (uploadId) {
    uploadProgress.init(uploadId, userId, uploadBytes);
  }

  const sftp = getSftp(userId, savedServerId);
  const results = [];

  try {
    for (const file of files) {
      const savedName = await resolveUniqueUploadFilename(sftp, dirPath, file.originalname);
      const destPath = joinRemotePath(dirPath, savedName);
      normalizeAndValidatePath(destPath);

      await writeBufferToSftp(sftp, destPath, file.buffer, (fileWritten) => {
        const cumulative = results.reduce((sum, r) => sum + r.size, 0) + fileWritten;
        if (uploadId) uploadProgress.update(uploadId, cumulative);
      });

      results.push({
        name: savedName,
        path: destPath,
        size: file.size,
        originalName: file.originalname,
      });
      if (uploadId) {
        const cumulative = results.reduce((sum, r) => sum + r.size, 0);
        uploadProgress.update(uploadId, cumulative);
      }
    }

    if (uploadId) uploadProgress.complete(uploadId);
    return { uploaded: results };
  } catch (err) {
    if (uploadId) uploadProgress.fail(uploadId);
    throw err;
  }
}

function parseByteRange(rangeHeader, fileSize) {
  if (!rangeHeader || fileSize == null || fileSize <= 0) return null;

  const match = /^bytes=(.+)$/i.exec(String(rangeHeader).trim());
  if (!match) return null;

  const spec = match[1].trim().split(',')[0].trim();

  // Suffix-byte-range-spec, e.g. bytes=-524288 (mobile Safari/Chrome use this for MP4 metadata)
  if (spec.startsWith('-')) {
    const suffixLength = parseInt(spec.slice(1), 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return { invalid: true };
    if (suffixLength >= fileSize) {
      return { start: 0, end: fileSize - 1 };
    }
    return { start: fileSize - suffixLength, end: fileSize - 1 };
  }

  const dashIndex = spec.indexOf('-');
  if (dashIndex === -1) return { invalid: true };

  const startPart = spec.slice(0, dashIndex);
  const endPart = spec.slice(dashIndex + 1);

  let start = 0;
  let end = fileSize - 1;

  if (startPart !== '') {
    start = parseInt(startPart, 10);
    if (!Number.isFinite(start) || start < 0) return { invalid: true };
  }

  if (endPart !== '') {
    end = parseInt(endPart, 10);
    if (!Number.isFinite(end) || end < 0) return { invalid: true };
  }

  if (start >= fileSize) return { invalid: true };
  end = Math.min(end, fileSize - 1);
  if (end < start) return { invalid: true };

  return { start, end };
}

function streamContentDisposition(filePath, disposition = 'inline') {
  const raw = basename(filePath);
  const name = raw.replace(/["\\[\]]/g, '_').replace(/[^\x20-\x7E]/g, '_') || 'video';
  const encoded = encodeURIComponent(raw);
  return `${disposition}; filename="${name}"; filename*=UTF-8''${encoded}`;
}

function pipeSftpReadStream(sftp, filePath, res, options = {}) {
  const {
    contentType = 'application/octet-stream',
    disposition = 'inline',
    rangeHeader = null,
    fileSize = null,
    omitDisposition = false,
    preferTailCache = false,
  } = options;

  const RANGE_BUFFER_MAX = 4 * 1024 * 1024;
  const TAIL_WINDOW = 2 * 1024 * 1024;

  return new Promise(async (resolve, reject) => {
    try {
      const size = fileSize != null ? Number(fileSize) : null;

      if (size != null && Number.isFinite(size) && size > 0) {
        res.set('Accept-Ranges', 'bytes');
        res.set('Cache-Control', 'no-store');
      }

      let start = 0;
      let end = size != null ? size - 1 : null;
      let useRange = false;

      if (rangeHeader && size != null) {
        const parsed = parseByteRange(rangeHeader, size);
        if (!parsed || parsed.invalid) {
          res.status(416).set('Content-Range', `bytes */${size}`).end();
          resolve();
          return;
        }
        useRange = true;
        start = parsed.start;
        end = parsed.end;
        res.status(206);
        res.set('Content-Range', `bytes ${start}-${end}/${size}`);
        res.set('Content-Length', String(end - start + 1));
      } else if (size != null) {
        res.set('Content-Length', String(size));
      }

      res.set('Content-Type', contentType);
      if (!omitDisposition) {
        res.set('Content-Disposition', streamContentDisposition(filePath, disposition));
      }

      const chunkBytes = useRange ? end - start + 1 : 0;
      const canBufferRange =
        useRange && chunkBytes > 0 && chunkBytes <= RANGE_BUFFER_MAX && Number.isFinite(size);

      if (canBufferRange) {
        const useTail =
          preferTailCache && start >= Math.max(0, size - TAIL_WINDOW);
        const buffer = useTail
          ? await readSuffixRange(sftp, filePath, size, start, end)
          : await readSftpRange(sftp, filePath, start, end);
        res.end(buffer);
        resolve();
        return;
      }

      const rangeOpts = useRange ? { start, end: end ?? size - 1 } : undefined;
      const readStream = sftp.createReadStream(filePath, rangeOpts);
      readStream.on('error', reject);
      readStream.on('end', resolve);
      readStream.pipe(res);
    } catch (err) {
      reject(err);
    }
  });
}

async function downloadFile(userId, savedServerId, rawPath, res, rangeHeader = null) {
  const path = normalizeAndValidatePath(rawPath);
  const sftp = getSftp(userId, savedServerId);
  const stat = await sftp.stat(path);

  if (isSftpDirectory(stat)) {
    return downloadFolderAsZip(userId, savedServerId, path, res);
  }

  const contentType = mime.lookup(path) || 'application/octet-stream';
  await pipeSftpReadStream(sftp, path, res, {
    contentType,
    disposition: 'attachment',
    rangeHeader,
    fileSize: stat.size,
  });
}

async function streamFile(userId, savedServerId, rawPath, res, rangeHeader = null) {
  const filePath = normalizeAndValidatePath(rawPath);
  const sftp = getSftp(userId, savedServerId);
  const stat = await sftp.stat(filePath);

  if (isSftpDirectory(stat)) {
    throw createAppError('Cannot stream a directory', 400);
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType =
    ext === '.pdf'
      ? 'application/pdf'
      : ext === '.mp4' || ext === '.m4v'
        ? 'video/mp4'
        : ext === '.mov'
          ? 'video/quicktime'
          : ext === '.webm'
            ? 'video/webm'
            : mime.lookup(filePath) || 'application/octet-stream';
  const isVideoStream = contentType.startsWith('video/');

  await pipeSftpReadStream(sftp, filePath, res, {
    contentType,
    disposition: 'inline',
    rangeHeader,
    fileSize: stat.size,
    omitDisposition: isVideoStream,
    preferTailCache: isVideoStream,
  });
}

async function downloadFolderAsZip(userId, savedServerId, folderPath, res) {
  const sftp = getSftp(userId, savedServerId);
  const folderName = basename(folderPath) || 'folder';

  res.set('Content-Type', 'application/zip');
  res.set('Content-Disposition', `attachment; filename="${folderName}.zip"`);

  const archive = archiver('zip', { zlib: { level: 5 } });
  archive.on('error', (err) => {
    throw err;
  });
  archive.pipe(res);

  async function appendDir(currentPath, zipPrefix) {
    const items = await sftp.list(currentPath);
    for (const item of items) {
      if (item.name === '.' || item.name === '..') continue;
      const fullPath = joinRemotePath(currentPath, item.name);
      const archivePath = zipPrefix ? `${zipPrefix}/${item.name}` : item.name;
      const isDir = item.type === 'd' || item.type === 'dir';

      if (isDir) {
        await appendDir(fullPath, archivePath);
      } else {
        const readStream = sftp.createReadStream(fullPath);
        archive.append(readStream, { name: archivePath });
      }
    }
  }

  await appendDir(folderPath, '');
  await archive.finalize();
}

function stagingDirFor(dirPath) {
  return joinRemotePath(dirPath, '.filepilot-uploads');
}

function partialPathFor(stagingDir, uploadId) {
  return joinRemotePath(stagingDir, `${uploadId}.part`);
}

async function getRemoteFileSize(sftp, filePath) {
  try {
    const stat = await sftp.stat(filePath);
    if (isSftpDirectory(stat)) return null;
    return stat.size ?? 0;
  } catch {
    return null;
  }
}

async function appendBufferToSftp(sftp, destPath, buffer, flags = 'a') {
  return new Promise((resolve, reject) => {
    const writeStream = sftp.createWriteStream(destPath, { flags });
    writeStream.on('error', reject);
    writeStream.on('close', resolve);
    writeStream.end(buffer);
  });
}

async function uploadChunk(
  userId,
  savedServerId,
  targetDir,
  { uploadId, fileName, totalSize, offset, chunkBuffer }
) {
  const dirPath = normalizeAndValidatePath(targetDir);
  if (dirPath === MNT_ROOT) {
    throw createAppError('Cannot upload directly to /mnt root', 400);
  }

  const total = Number(totalSize);
  const startOffset = Number(offset);
  const chunkLen = chunkBuffer?.length || 0;

  if (!uploadId || !fileName || !Number.isFinite(total) || total < 1) {
    throw createAppError('Invalid upload chunk metadata', 400);
  }
  if (startOffset + chunkLen > total) {
    throw createAppError('Chunk exceeds declared file size', 400);
  }

  const sftp = getSftp(userId, savedServerId);
  const stagingDir = stagingDirFor(dirPath);
  await sftp.mkdir(stagingDir, true);
  const partialPath = partialPathFor(stagingDir, uploadId);
  normalizeAndValidatePath(partialPath);

  const existingSize = (await getRemoteFileSize(sftp, partialPath)) ?? 0;
  if (startOffset !== existingSize) {
    const err = createAppError(
      `Resume offset mismatch (expected ${existingSize}, got ${startOffset})`,
      409,
      'OFFSET_MISMATCH'
    );
    err.expectedOffset = existingSize;
    throw err;
  }

  if (startOffset === 0) {
    await checkAvailableSpace(userId, savedServerId, dirPath, total);
    uploadProgress.init(uploadId, userId, total);
  } else if (!uploadProgress.get(uploadId, userId)) {
    uploadProgress.init(uploadId, userId, total);
  }

  const flags = startOffset === 0 && existingSize === 0 ? 'w' : 'a';
  await appendBufferToSftp(sftp, partialPath, chunkBuffer, flags);

  const written = startOffset + chunkLen;
  uploadProgress.update(uploadId, written);

  const isComplete = written >= total;
  if (!isComplete) {
    return { uploadId, received: written, total, complete: false };
  }

  const savedName = await resolveUniqueUploadFilename(sftp, dirPath, fileName);
  const destPath = joinRemotePath(dirPath, savedName);
  normalizeAndValidatePath(destPath);
  await sftp.rename(partialPath, destPath);
  uploadProgress.complete(uploadId);

  return {
    uploadId,
    complete: true,
    uploaded: {
      name: savedName,
      path: destPath,
      size: total,
      originalName: fileName,
    },
  };
}

async function getChunkUploadStatus(userId, savedServerId, targetDir, uploadId) {
  const dirPath = normalizeAndValidatePath(targetDir);
  if (dirPath === MNT_ROOT) {
    throw createAppError('Cannot upload directly to /mnt root', 400);
  }

  const sftp = getSftp(userId, savedServerId);
  const stagingDir = stagingDirFor(dirPath);
  const partialPath = partialPathFor(stagingDir, uploadId);
  normalizeAndValidatePath(partialPath);

  const received = (await getRemoteFileSize(sftp, partialPath)) ?? 0;
  return { uploadId, received };
}

module.exports = {
  listFiles,
  mkdir,
  rename,
  remove,
  copy,
  move,
  getInfo,
  uploadFiles,
  uploadChunk,
  getChunkUploadStatus,
  downloadFile,
  streamFile,
};
