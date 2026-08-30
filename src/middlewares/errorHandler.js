const { error } = require('../utils/responseBuilder');

const errorHandler = (err, req, res, next) => {
  const statusCode = err.statusCode || err.status || 500;
  const message = err.message || 'Server Error';

  if (statusCode >= 500) {
    console.error(err);
  }

  if (res.headersSent) {
    return next(err);
  }

  if (statusCode === 400) return error.badRequest(res, message);
  if (statusCode === 401) return error.unauthorized(res, message);
  if (statusCode === 403) return error.forbidden(res, message);
  if (statusCode === 404) return error.notFound(res, message);
  if (statusCode === 409) return error.conflict(res, message);
  if (statusCode === 503) return error.serviceUnavailable(res, message);

  return error.internal(res, message, process.env.NODE_ENV === 'development' ? err : null);
};

module.exports = errorHandler;
