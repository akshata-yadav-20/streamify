import bcrypt from 'bcrypt';

/** Password hashing lives in one place so the cost factor is consistent. */
const BCRYPT_COST = 12;

export const hashPassword = (plain) => bcrypt.hash(plain, BCRYPT_COST);
export const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);
