import bcrypt from 'bcryptjs';
import { DEFAULT_BCRYPT_COST } from './config.js';

// Precomputed valid bcrypt hash used to equalize timing when a login email does not exist.
const DUMMY_BCRYPT_HASH = '$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234';

/**
 * Hashes a plaintext password using bcrypt with the configured work factor.
 */
export async function hashPassword(
  password: string,
  cost: number = DEFAULT_BCRYPT_COST,
): Promise<string> {
  return bcrypt.hash(password, cost);
}

/**
 * Verifies a plaintext password against a stored bcrypt hash.
 */
export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

/**
 * Performs a constant-shape bcrypt comparison when no user record exists to reduce timing leaks.
 */
export async function verifyDummyPassword(password: string): Promise<void> {
  await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
}
