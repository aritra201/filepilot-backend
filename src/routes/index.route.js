const express = require('express');
const authRoute = require('./auth.route');
const serversRoute = require('./servers.route');
const sshRoute = require('./ssh.route');

const router = express.Router();

router.use('/auth', authRoute);
router.use('/servers', serversRoute);
router.use('/ssh', sshRoute);

module.exports = router;
