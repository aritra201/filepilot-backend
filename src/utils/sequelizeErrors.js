const formatSequelizeServiceError = (error) => {
  if (error?.statusCode) return error;

  if (error?.name === 'SequelizeUniqueConstraintError') {
    const field = error.errors?.[0]?.path;
    const message =
      field === 'email'
        ? 'A user with this email already exists'
        : error.errors?.[0]?.message || 'A record with this value already exists';
    const err = new Error(message);
    err.statusCode = 409;
    return err;
  }

  if (error?.name === 'SequelizeValidationError') {
    const messages = (error.errors || []).map((e) => e.message).filter(Boolean);
    const err = new Error(messages.length ? messages.join('. ') : error.message);
    err.statusCode = 400;
    return err;
  }

  if (error?.name === 'SequelizeDatabaseError') {
    const err = new Error(error.parent?.detail || error.message || 'Database error');
    err.statusCode = 500;
    return err;
  }

  return error;
};

const throwSequelizeServiceError = (error) => {
  throw formatSequelizeServiceError(error);
};

module.exports = { formatSequelizeServiceError, throwSequelizeServiceError };
