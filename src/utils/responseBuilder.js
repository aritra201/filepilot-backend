const StatusCodes = {
  OK: 200,
  CREATED: 201,
  NO_CONTENT: 204,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  UNPROCESSABLE_ENTITY: 422,
  INTERNAL_SERVER_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
};

const buildResponse = (res, { statusCode, success, message, data = null, meta = null, errors = null }) => {
  const response = { success, message };
  if (data !== null) response.data = data;
  if (meta !== null) response.meta = meta;
  if (errors !== null) response.errors = errors;
  return res.status(statusCode).json(response);
};

const success = {
  ok: (res, message = 'Success', data = null, meta = null) =>
    buildResponse(res, { statusCode: StatusCodes.OK, success: true, message, data, meta }),
  created: (res, message = 'Resource created successfully', data = null) =>
    buildResponse(res, { statusCode: StatusCodes.CREATED, success: true, message, data }),
  noContent: (res, message = 'No content') =>
    buildResponse(res, { statusCode: StatusCodes.NO_CONTENT, success: true, message }),
  paginated: (res, data, pagination, message = 'Data retrieved successfully') =>
    buildResponse(res, {
      statusCode: StatusCodes.OK,
      success: true,
      message,
      data,
      meta: { pagination },
    }),
};

const error = {
  badRequest: (res, message = 'Bad request', errors = null) =>
    buildResponse(res, { statusCode: StatusCodes.BAD_REQUEST, success: false, message, errors }),
  unauthorized: (res, message = 'Unauthorized access') =>
    buildResponse(res, { statusCode: StatusCodes.UNAUTHORIZED, success: false, message }),
  forbidden: (res, message = 'Access forbidden') =>
    buildResponse(res, { statusCode: StatusCodes.FORBIDDEN, success: false, message }),
  notFound: (res, message = 'Resource not found') =>
    buildResponse(res, { statusCode: StatusCodes.NOT_FOUND, success: false, message }),
  conflict: (res, message = 'Resource conflict', errors = null) =>
    buildResponse(res, { statusCode: StatusCodes.CONFLICT, success: false, message, errors }),
  validation: (res, message = 'Validation failed', errors = null) =>
    buildResponse(res, {
      statusCode: StatusCodes.UNPROCESSABLE_ENTITY,
      success: false,
      message,
      errors,
    }),
  internal: (res, message = 'Internal server error', err = null) =>
    buildResponse(res, {
      statusCode: StatusCodes.INTERNAL_SERVER_ERROR,
      success: false,
      message,
      errors: err
        ? [{ message: err.message, stack: process.env.NODE_ENV === 'development' ? err.stack : undefined }]
        : null,
    }),
  serviceUnavailable: (res, message = 'Service temporarily unavailable') =>
    buildResponse(res, { statusCode: StatusCodes.SERVICE_UNAVAILABLE, success: false, message }),
};

module.exports = { StatusCodes, success, error };
