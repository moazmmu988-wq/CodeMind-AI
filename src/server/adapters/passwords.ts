import { scrypt, randomBytes, timingSafeEqual } from "node:crypto";

// Argon2id is not available in Node's stdlib. scrypt is a memory-hard KDF
// recommended by OWASP when Argon2id is unavailable. Parameters are stored in
// the hash string so they can be raised later without breaking old hashes.
const N = 16384, R = 8, P = 1, KEYLEN = 32;

function derive(password: string, salt: Buffer, n: number, r: number, p: number, len: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize("NFKC"), salt, len, { N: n, r, p, maxmem: 128 * n * r * 2 }, (e, k) =>
      e ? reject(e) : resolve(k)));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P, KEYLEN);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB, keyB] = parts;
  const expected = Buffer.from(keyB, "base64url");
  const actual = await derive(password, Buffer.from(saltB, "base64url"), Number(n), Number(r), Number(p), expected.length);
  return timingSafeEqual(actual, expected);
}

// Verified against when the email is unknown, so response time does not reveal which emails exist.
let dummy: Promise<string> | undefined;
export function dummyHash(): Promise<string> {
  return (dummy ??= hashPassword(randomBytes(12).toString("hex")));
}
