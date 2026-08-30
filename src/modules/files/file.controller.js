const multer = require('multer');
const filesService = require('./files.service');
const { success, error } = require('../../utils/responseBuilder');
const { MNT_ROOT } = require('../../common/common');

const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1024 * 1024 * 1024 * 5 },
});

function handleError(res, err, fallback) {
  if (err.statusCode === 413 || err.code === 'INSUFFICIENT_STORAGE') {
    return res.status(413).json({
      success: false,
      message: err.message,
      code: 'INSUFFICIENT_STORAGE',
      freeBytes: err.freeBytes,
      requiredBytes: err.requiredBytes,
    });
  }
  if (err.statusCode === 400) return error.badRequest(res, err.message);
  if (err.statusCode === 403) return error.forbidden(res, err.message);
  if (err.statusCode === 404) return error.notFound(res, err.message);
  if (err.statusCode === 409) {
    return res.status(409).json({
      success: false,
      message: err.message,
      code: err.code || 'NOT_CONNECTED',
      expectedOffset: err.expectedOffset,
    });
  }
  return error.internal(res, fallback, err);
}

const list = async (req, res) => {
  try {
    const data = await filesService.listFiles(
      req.user.userId,
      req.savedServerId,
      req.query.path || MNT_ROOT
    );
    return success.ok(res, 'Directory listing', data);
  } catch (err) {
    return handleError(res, err, 'Failed to list files');
  }
};

const mkdir = async (req, res) => {
  try {
    const data = await filesService.mkdir(req.user.userId, req.savedServerId, req.body.path);
    return success.created(res, 'Folder created', data);
  } catch (err) {
    return handleError(res, err, 'Failed to create folder');
  }
};

const rename = async (req, res) => {
  try {
    const data = await filesService.rename(
      req.user.userId,
      req.savedServerId,
      req.body.path,
      req.body.newName
    );
    return success.ok(res, 'Renamed successfully', data);
  } catch (err) {
    return handleError(res, err, 'Failed to rename');
  }
};

const remove = async (req, res) => {
  try {
    const data = await filesService.remove(
      req.user.userId,
      req.savedServerId,
      req.body.path
    );
    return success.ok(res, 'Deleted successfully', data);
  } catch (err) {
    return handleError(res, err, 'Failed to delete');
  }
};

const copy = async (req, res) => {
  try {
    const data = await filesService.copy(
      req.user.userId,
      req.savedServerId,
      req.body.srcPath,
      req.body.destPath
    );
    return success.ok(res, 'Copied successfully', data);
  } catch (err) {
    return handleError(res, err, 'Failed to copy');
  }
};

const move = async (req, res) => {
  try {
    const data = await filesService.move(
      req.user.userId,
      req.savedServerId,
      req.body.srcPath,
      req.body.destPath
    );
    return success.ok(res, 'Moved successfully', data);
  } catch (err) {
    return handleError(res, err, 'Failed to move');
  }
};

const info = async (req, res) => {
  try {
    const data = await filesService.getInfo(
      req.user.userId,
      req.savedServerId,
      req.query.path
    );
    return success.ok(res, 'File info', data);
  } catch (err) {
    return handleError(res, err, 'Failed to get file info');
  }
};

const upload = async (req, res) => {
  try {
    if (!req.files?.length) {
      return error.badRequest(res, 'No files uploaded');
    }

    const totalSize = req.body.totalSize
      ? parseInt(req.body.totalSize, 10)
      : req.files.reduce((sum, f) => sum + f.size, 0);

    const data = await filesService.uploadFiles(
      req.user.userId,
      req.savedServerId,
      req.body.path,
      req.files,
      totalSize,
      req.headers['x-upload-id'] || null
    );
    return success.ok(res, 'Upload complete', data);
  } catch (err) {
    return handleError(res, err, 'Upload failed');
  }
};

const uploadChunk = async (req, res) => {
  try {
    if (!req.file?.buffer) {
      return error.badRequest(res, 'No chunk uploaded');
    }

    const totalSize = parseInt(req.body.totalSize, 10);
    const offset = parseInt(req.body.offset, 10);

    const data = await filesService.uploadChunk(
      req.user.userId,
      req.savedServerId,
      req.body.path,
      {
        uploadId: req.body.uploadId,
        fileName: req.body.fileName,
        totalSize,
        offset,
        chunkBuffer: req.file.buffer,
      }
    );

    const message = data.complete ? 'Upload complete' : 'Chunk received';
    return success.ok(res, message, data);
  } catch (err) {
    return handleError(res, err, 'Chunk upload failed');
  }
};

const chunkUploadStatus = async (req, res) => {
  try {
    const data = await filesService.getChunkUploadStatus(
      req.user.userId,
      req.savedServerId,
      req.query.path,
      req.query.uploadId
    );
    return success.ok(res, 'Chunk upload status', data);
  } catch (err) {
    return handleError(res, err, 'Failed to get chunk upload status');
  }
};

const uploadProgress = async (req, res) => {
  try {
    const uploadProgressService = require('../../services/uploadProgress.service');
    const progress = uploadProgressService.get(req.params.uploadId, req.user.userId);
    if (!progress) {
      return error.notFound(res, 'Upload progress not found');
    }
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
    return success.ok(res, 'Upload progress', { ...progress, ts: Date.now() });
  } catch (err) {
    return handleError(res, err, 'Failed to get upload progress');
  }
};

const download = async (req, res) => {
  try {
    await filesService.downloadFile(
      req.user.userId,
      req.savedServerId,
      req.query.path,
      res,
      req.headers.range
    );
  } catch (err) {
    if (!res.headersSent) {
      return handleError(res, err, 'Download failed');
    }
  }
};

const stream = async (req, res) => {
  try {
    await filesService.streamFile(
      req.user.userId,
      req.savedServerId,
      req.query.path,
      res,
      req.headers.range
    );
  } catch (err) {
    if (!res.headersSent) {
      return handleError(res, err, 'Stream failed');
    }
  }
};

module.exports = {
  multerUpload,
  list,
  mkdir,
  rename,
  remove,
  copy,
  move,
  info,
  upload,
  uploadChunk,
  chunkUploadStatus,
  uploadProgress,
  download,
  stream,
};
