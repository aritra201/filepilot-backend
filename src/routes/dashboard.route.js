const express = require('express');
const dashBoardController = require('../modules/dashboard/dashBoard.controller');

const router = express.Router({ mergeParams: true });

router.get('/', dashBoardController.getStats);
router.post('/refresh', dashBoardController.refresh);

module.exports = router;
