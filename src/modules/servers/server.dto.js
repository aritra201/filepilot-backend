const { body, param } = require('express-validator');

const connectValidation = [
  body('host').trim().notEmpty().withMessage('Host is required'),
  body('port').optional().isInt({ min: 1, max: 65535 }).toInt(),
  body('username').trim().notEmpty().withMessage('Username is required'),
  body('password').notEmpty().withMessage('Password is required'),
];

const reconnectValidation = [
  param('id').isUUID().withMessage('Invalid server id'),
  body('username').trim().notEmpty().withMessage('Username is required'),
  body('password').notEmpty().withMessage('Password is required'),
];

const serverIdParam = [param('id').isUUID().withMessage('Invalid server id')];

const renameValidation = [
  param('id').isUUID().withMessage('Invalid server id'),
  body('label').trim().notEmpty().isLength({ min: 1, max: 255 }).withMessage('Label is required'),
];

module.exports = {
  connectValidation,
  reconnectValidation,
  serverIdParam,
  renameValidation,
};
