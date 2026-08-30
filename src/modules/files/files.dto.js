const { body, param, query } = require('express-validator');

const serverIdParam = [param('id').isUUID().withMessage('Invalid server id')];

const pathQueryRequired = [
  query('path').trim().notEmpty().withMessage('Path query parameter is required'),
];

const pathQueryOptional = [
  query('path').optional().trim().notEmpty(),
];

const pathBody = [
  body('path').trim().notEmpty().withMessage('Path is required'),
];

const renameBody = [
  body('path').trim().notEmpty().withMessage('Path is required'),
  body('newName').trim().notEmpty().withMessage('newName is required'),
];

const copyMoveBody = [
  body('srcPath').trim().notEmpty().withMessage('srcPath is required'),
  body('destPath').trim().notEmpty().withMessage('destPath is required'),
];

const uploadMeta = [
  body('path').trim().notEmpty().withMessage('Target path is required'),
  body('totalSize')
    .optional()
    .isInt({ min: 0 })
    .withMessage('totalSize must be a non-negative integer'),
];

const uploadProgressParam = [
  param('uploadId').isUUID().withMessage('Invalid upload id'),
];

const uploadChunkMeta = [
  body('path').trim().notEmpty().withMessage('Target path is required'),
  body('uploadId').isUUID().withMessage('Invalid upload id'),
  body('fileName').trim().notEmpty().withMessage('fileName is required'),
  body('totalSize').isInt({ min: 1 }).withMessage('totalSize must be a positive integer'),
  body('offset').isInt({ min: 0 }).withMessage('offset must be a non-negative integer'),
];

const chunkUploadStatusQuery = [
  query('path').trim().notEmpty().withMessage('Path query parameter is required'),
  query('uploadId').isUUID().withMessage('Invalid upload id'),
];

module.exports = {
  serverIdParam,
  pathQueryRequired,
  pathQueryOptional,
  pathBody,
  renameBody,
  copyMoveBody,
  uploadMeta,
  uploadChunkMeta,
  chunkUploadStatusQuery,
  uploadProgressParam,
};
