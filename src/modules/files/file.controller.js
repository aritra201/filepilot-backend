const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const filesService = require('./files.service');
const { success, error } = require('../../utils/responseBuilder');
const { MNT_ROOT } = require('../../common/common');

/**
 * Upload admission limits (P1 #8).
 *
 * Previously both upload routes used Multer memory storage with a 5 GiB
 * per-file limit and no file-count limit, so one request could buffer
 * multiple gigabytes in the API process. Now:
 * - Chunk uploads (clients send 2 MiB chunks) are capped at 4 MiB in
 *   memory, one file per request.
 * - Normal uploads stream to a temp file on disk (never RAM), capped per
 *   file and per request, with a bounded number of files.
 * - Concurrent upload requests are bounded; excess requests get 503
 *   instead of piling up. Temp files are always cleaned up.
 * Limits are tunable via env: MAX_UPLOAD_FILE_BYTES,
 * MAX_UPLOAD_TOTAL_BYTES, MAX_UPLOAD_FILES, MAX_CHUNK_BYTES.
 */
const MAX_CHUNK_BYTES = Number(process.env.MAX_CHUNK_BYTES) || 4 * 1024 * 1024;
const MAX_UPLOAD_FILE_BYTES =
  Number(process.env.MAX_UPLOAD_FILE_BYTES) || 5 * 1024 * 1024 * 1024;
const MAX_UPLOAD_TOTAL_BYTES =
  Number(process.env.MAX_UPLOAD_TOTAL_BYTES) || 10 * 1024 * 1024 * 1024;
const MAX_UPLOAD_FILES = Number(process.env.MAX_UPLOAD_FILES) || 20;
const MAX_CONCURRENT_UPLOADS = 2;
const MAX_CONCURRENT_CHUNKS = 8;

const uploadTmpDir = path.join(os.tmpdir(), 'filepilot-uploads');
fs.mkdirSync(uploadTmpDir, { recursive: true });

const multerUpload = multer({
  storage: multer.diskStorage({
    destination: uploadTmpDir,
    filename: (req, file, cb) => {
      cb(null, `${Date.now()}-${crypto.randomUUID()}.upload`);
    },
  }),
  limits: {
    fileSize: MAX_UPLOAD_FILE_BYTES,
    files: MAX_UPLOAD_FILES,
    fields: 10,
    fieldSize: 64 * 1024,
  },
});

const multerChunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_CHUNK_BYTES,
    files: 1,
    fields: 10,
    fieldSize: 64 * 1024,
  },
});

/** Bounded-concurrency gate; rejects with 503 instead of queueing in RAM. */
function concurrencyGate(maxConcurrent, label) {
  let active = 0;
  return function gate(req, res, next) {
    if (active >= maxConcurrent) {
      return res.status(503).json({
        success: false,
        message: `Too many concurrent ${label}. Please retry shortly.`,
        code: 'UPLOAD_BUSY',
      });
    }
    active += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      active -= 1;
    };
    res.on('finish', release);
    res.on('close', release);
    return next();
  };
}

/** Reject oversized requests from Content-Length before Multer reads them. */
function contentLengthCap(maxBytes) {
  return function cap(req, res, next) {
    const length = Number(req.headers['content-length']);
    if (Number.isFinite(length) && length > maxBytes) {
      return res.status(413).json({
        success: false,
        message: 'Upload is too large',
        code: 'UPLOAD_TOO_LARGE',
      });
    }
    return next();
  };
}

/** Run a Multer middleware and translate its errors into API responses. */
function runMulter(middleware) {
  return function multerRunner(req, res, next) {
    middleware(req, res, (err) => {
      if (!err) return next();
      cleanupTempFiles(req);
      if (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT') {
        return res.status(413).json({
          success: false,
          message:
            err.code === 'LIMIT_FILE_COUNT'
              ? `Too many files in one upload (max ${MAX_UPLOAD_FILES})`
              : 'Uploaded file/chunk is too large',
          code: 'UPLOAD_TOO_LARGE',
        });
      }
      return error.badRequest(res, err.message || 'Invalid upload');
    });
  };
}

function cleanupTempFiles(req) {
  const files = req.files || (req.file ? [req.file] : []);
  for (const file of files) {
    if (file.path) {
      fs.promises.unlink(file.path).catch(() => {});
    }
  }
}

const uploadMiddleware = [
  concurrencyGate(MAX_CONCURRENT_UPLOADS, 'uploads'),
  contentLengthCap(MAX_UPLOAD_TOTAL_BYTES),
  runMulter(multerUpload.array('files', MAX_UPLOAD_FILES)),
];

const uploadChunkMiddleware = [
  concurrencyGate(MAX_CONCURRENT_CHUNKS, 'chunk uploads'),
  contentLengthCap(MAX_CHUNK_BYTES + 1024 * 1024),
  runMulter(multerChunkUpload.single('chunk')),
];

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
  if (err.statusCode === 400) {
    return res.status(400).json({
      success: false,
      message: err.message,
      ...(err.code ? { code: err.code } : {}),
    });
  }
  if (err.statusCode === 403) {
    return res.status(403).json({
      success: false,
      message: err.message,
      ...(err.code ? { code: err.code } : {}),
    });
  }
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
  } finally {
    cleanupTempFiles(req);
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
  multerChunkUpload,
  uploadMiddleware,
  uploadChunkMiddleware,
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
