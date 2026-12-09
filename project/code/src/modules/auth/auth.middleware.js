import jwt from 'jsonwebtoken';
import AppError from '../../common/errors/AppError.js';
import env from '../../common/config/env.js';

export function authenticateJWT() {
  return (req, _res, next) => {
    const authorization = req.get('authorization') ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (!match || !env.JWT_SECRET) {
      return next(new AppError('A valid bearer token is required', 401, 'UNAUTHORIZED'));
    }
    try {
      const payload = jwt.verify(match[1], env.JWT_SECRET);
      const id = Number(payload?.sub);
      if (!payload || typeof payload !== 'object' || !Number.isSafeInteger(id) || id <= 0 ||
          typeof payload.email !== 'string' || typeof payload.role !== 'string') {
        throw new Error('Invalid JWT claims');
      }
      req.user = {
        id,
        email: payload.email,
        role: payload.role,
      };
      return next();
    } catch {
      return next(new AppError('The bearer token is invalid or expired', 401, 'UNAUTHORIZED'));
    }
  };
}

/**
 * Allows only signed-in users with one of the given roles. Use after
 * authenticateJWT(). Others get 403.
 */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new AppError('You do not have permission to access this resource', 403, 'FORBIDDEN', {
        required_roles: roles,
      }));
    }
    return next();
  };
}

export default authenticateJWT;
