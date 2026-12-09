import { beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const repository = { findUserByEmail: jest.fn() };
jest.unstable_mockModule('../src/modules/auth/auth.repository.js', () => repository);

const env = (await import('../src/common/config/env.js')).default;
const authService = await import('../src/modules/auth/auth.service.js');
const { authenticateJWT } = await import('../src/modules/auth/auth.middleware.js');
let passwordHash;

beforeAll(async () => {
  env.JWT_SECRET = 'test-secret-with-sufficient-randomness';
  passwordHash = await bcrypt.hash('Password123', 4);
});

beforeEach(() => {
  jest.clearAllMocks();
  repository.findUserByEmail.mockResolvedValue({
    id: 1,
    email: 'admin@example.com',
    role: 'admin',
    password_hash: passwordHash,
  });
});

describe('JWT authentication', () => {
  test('returns a signed JWT and public user after valid login', async () => {
    const result = await authService.login({
      email: 'admin@example.com',
      password: 'Password123',
    });
    expect(result.user).toEqual({ id: 1, email: 'admin@example.com', role: 'admin' });
    expect(jwt.verify(result.token, env.JWT_SECRET)).toMatchObject({
      sub: '1',
      email: 'admin@example.com',
      role: 'admin',
    });
  });

  test('rejects an invalid password', async () => {
    await expect(authService.login({
      email: 'admin@example.com',
      password: 'incorrect',
    })).rejects.toMatchObject({ statusCode: 401, code: 'INVALID_CREDENTIALS' });
  });

  test('rejects an expired token', () => {
    const token = jwt.sign(
      { email: 'admin@example.com', role: 'admin' },
      env.JWT_SECRET,
      { subject: '1', expiresIn: -1 }
    );
    const next = jest.fn();
    authenticateJWT()({ get: () => `Bearer ${token}` }, {}, next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });

  test('rejects a missing token', () => {
    const next = jest.fn();
    authenticateJWT()({ get: () => undefined }, {}, next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });
});
