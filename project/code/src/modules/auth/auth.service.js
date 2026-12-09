import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import AppError from '../../common/errors/AppError.js';
import env from '../../common/config/env.js';
import { findUserByEmail } from './auth.repository.js';

export async function login({ email, password }) {
  const user = await findUserByEmail(email.trim().toLowerCase());
  const validPassword = user && await bcrypt.compare(password, user.password_hash);
  if (!validPassword) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }
  if (!env.JWT_SECRET) {
    throw new AppError('JWT authentication is not configured', 503, 'AUTH_NOT_CONFIGURED');
  }
  const publicUser = { id: user.id, email: user.email, role: user.role ?? 'user' };
  const token = jwt.sign(publicUser, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRATION,
    subject: String(user.id),
  });
  return { token, user: publicUser };
}

export default { login };
