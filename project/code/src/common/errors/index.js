import AppError from './AppError.js';

export { AppError };

export function notFoundHandler(req, _res, next) {
  next(
    new AppError(`Route not found: ${req.originalUrl}`, 404, 'NOT_FOUND', {
      method: req.method,
      path: req.originalUrl,
    })
  );
}

// PostgreSQL foreign-key violation on delete (23503, or 23001 for ON DELETE
// RESTRICT): the row is still referenced, e.g. a meeting that has dependencies
// or action items.
function fromPostgresError(error) {
  // Malformed JSON body (thrown by express.json before any route runs).
  if (error?.type === 'entity.parse.failed') {
    return new AppError('Request body is not valid JSON', 400, 'INVALID_JSON', {
      reason: error.message,
    });
  }
  if ((error?.code === '23503' || error?.code === '23001') && /update or delete/i.test(error.message ?? '')) {
    return new AppError(
      'This record is still referenced by other data (for example dependencies or action items)',
      409,
      'RECORD_IN_USE',
      { constraint: error.constraint, table: error.table }
    );
  }
  return error;
}

export function errorHandler(rawError, _req, res, _next) {
  const error = fromPostgresError(rawError);
  const statusCode = error?.statusCode || 500;
  const code = error?.code || 'INTERNAL_SERVER_ERROR';
  const message = error?.message || 'An unexpected error occurred';
  const details = error?.details ?? null;

  if (code === 'DEPENDENCY_CYCLE_DETECTED') {
    return res.status(statusCode).json({ error: 'Dependency cycle detected' });
  }

  const payload = {
    error: {
      code,
      message,
      details,
    },
  };

  res.status(statusCode).json(payload);
}
