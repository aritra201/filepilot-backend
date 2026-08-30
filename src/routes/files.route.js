const express = require('express');
const { validateRequest } = require('../middlewares/requestValidator');
const fileController = require('../modules/files/file.controller');
const filesDto = require('../modules/files/files.dto');

const router = express.Router({ mergeParams: true });

router.get('/', filesDto.pathQueryOptional, validateRequest, fileController.list);

router.get(
  '/info',
  filesDto.pathQueryRequired,
  validateRequest,
  fileController.info
);

router.post(
  '/mkdir',
  filesDto.pathBody,
  validateRequest,
  fileController.mkdir
);

router.patch(
  '/rename',
  filesDto.renameBody,
  validateRequest,
  fileController.rename
);

router.delete(
  '/',
  filesDto.pathBody,
  validateRequest,
  fileController.remove
);

router.post(
  '/copy',
  filesDto.copyMoveBody,
  validateRequest,
  fileController.copy
);

router.post(
  '/move',
  filesDto.copyMoveBody,
  validateRequest,
  fileController.move
);

router.post(
  '/upload',
  fileController.multerUpload.array('files'),
  filesDto.uploadMeta,
  validateRequest,
  fileController.upload
);

router.post(
  '/upload-chunk',
  fileController.multerUpload.single('chunk'),
  filesDto.uploadChunkMeta,
  validateRequest,
  fileController.uploadChunk
);

router.get(
  '/upload-chunk/status',
  filesDto.chunkUploadStatusQuery,
  validateRequest,
  fileController.chunkUploadStatus
);

router.get(
  '/download',
  filesDto.pathQueryRequired,
  validateRequest,
  fileController.download
);

router.get(
  '/stream',
  filesDto.pathQueryRequired,
  validateRequest,
  fileController.stream
);

module.exports = router;
