import pool from '../../common/db/pool.js';

export async function findUserByEmail(email) {
  const result = await pool.query(
    `SELECT id, email, password_hash, role
     FROM users_auth
     WHERE email = $1`,
    [email]
  );
  return result.rows[0] ?? null;
}

export default { findUserByEmail };
