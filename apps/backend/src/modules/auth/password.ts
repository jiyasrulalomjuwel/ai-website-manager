import argon2, { type HashOptions } from 'argon2';

const ARGON2_OPTIONS: HashOptions = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
};

/** Small list of the most common passwords (top ~50), checked at registration. */
const COMMON_PASSWORDS = new Set([
  '123456',
  '123456789',
  '12345678',
  '1234567890',
  '12345',
  '1234567',
  'qwerty',
  'password',
  'password1',
  'password123',
  'password1234',
  'abc123',
  '111111',
  '123123',
  '000000',
  'iloveyou',
  'admin',
  'admin123',
  'qwerty123',
  'letmein',
  'monkey',
  'dragon',
  'sunshine',
  'princess',
  'football',
  'welcome',
  'login',
  'passw0rd',
  'master',
  'hello',
  'freedom',
  'whatever',
  'trustno1',
  'starwars',
  '654321',
  'superman',
  'qazwsx',
  'michael',
  'shadow',
  '123321',
  '666666',
  'batman',
  'qwertyuiop',
  '121212',
  '7777777',
  'zxcvbnm',
  '112233',
  '888888',
  '555555',
  '87654321',
  '1qaz2wsx',
  'jordan23',
  'harley',
  'password!',
  'welcome12345',
  'letmein12345',
  'qwertyuiop123',
  '123456789012',
  '1234567890123',
]);

export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.toLowerCase());
}

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

export function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argon2.verify(hash, password);
}
