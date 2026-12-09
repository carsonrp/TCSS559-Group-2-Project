import bcrypt from 'bcryptjs';
import pool from '../src/common/db/pool.js';

const [rawEmail, password, role = 'user'] = process.argv.slice(2);
if (!rawEmail || !password || password.length < 8 || role.length > 50) {
  console.error('Usage: npm run create-user -- <email> <password (8+ characters)> [role]');
  process.exitCode = 1;
} else {
  try {
    const email = rawEmail.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(password, 12);
    await pool.query(
      `INSERT INTO users_auth (email, password_hash, role)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE
         SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role`,
      [email, passwordHash, role]
    );
    console.log(`Authentication user ${email} is ready.`);
  } catch (error) {
    console.error('Could not create authentication user:', error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
