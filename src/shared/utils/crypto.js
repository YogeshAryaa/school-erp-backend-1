import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';

export const randomToken = (bytes = 48) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

export const hashPassword = (plain) => bcrypt.hash(plain, env.BCRYPT_ROUNDS);
export const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);

let dummy;
/** Burns comparable CPU time when the account does not exist, to blunt user-enumeration timing. */
export async function burnPasswordCheck(plain) {
  dummy ??= await bcrypt.hash('dummy-password-for-timing', env.BCRYPT_ROUNDS);
  await bcrypt.compare(plain, dummy);
}
