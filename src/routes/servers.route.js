const express = require('express');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { validateRequest } = require('../middlewares/requestValidator');
const { requireConnectedServer } = require('../middlewares/requireConnectedServer');
const { rateLimits } = require('../middlewares/rateLimit');
const serverController = require('../modules/servers/server.controller');
const serverDto = require('../modules/servers/server.dto');
const fileController = require('../modules/files/file.controller');
const filesDto = require('../modules/files/files.dto');
const filesRoute = require('./files.route');
const dashboardRoute = require('./dashboard.route');

const router = express.Router();

router.use(authMiddleware);

router.get('/', serverController.list);

router.post(
  '/connect',
  ...rateLimits.sshConnect,
  serverDto.connectValidation,
  validateRequest,
  serverController.firstConnect
);

router.patch(
  '/:id',
  serverDto.renameValidation,
  validateRequest,
  serverController.rename
);

router.delete(
  '/:id',
  serverDto.serverIdParam,
  validateRequest,
  serverController.remove
);

router.post(
  '/:id/connect',
  ...rateLimits.sshConnect,
  serverDto.reconnectValidation,
  validateRequest,
  serverController.reconnect
);

router.post(
  '/:id/disconnect',
  serverDto.serverIdParam,
  validateRequest,
  serverController.disconnect
);

router.get(
  '/:id/files/upload-progress/:uploadId',
  serverDto.serverIdParam,
  filesDto.uploadProgressParam,
  validateRequest,
  fileController.uploadProgress
);

router.use('/:id/files', requireConnectedServer, filesRoute);
router.use('/:id/dashboard', requireConnectedServer, dashboardRoute);

module.exports = router;
