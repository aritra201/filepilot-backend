const express = require('express');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { validateRequest } = require('../middlewares/requestValidator');
const sshController = require('../modules/ssh/ssh.controller');
const { serverIdParam } = require('../modules/servers/server.dto');

const router = express.Router();

router.get(
  '/servers/:id/status',
  authMiddleware,
  serverIdParam,
  validateRequest,
  sshController.getConnectionStatus
);

module.exports = router;
