import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "crypto"

const SCRYPT_PREFIX = "scrypt"
const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_LEN = 64

function scrypt(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, options, (err, key) => (err ? reject(err) : resolve(key)))
  })
}

export function isLegacyHash(hash: string): boolean {
  return !hash.startsWith(`${SCRYPT_PREFIX}$`)
}

async function legacySha256(password: string): Promise<string> {
  const data = new TextEncoder().encode(password + (process.env.AUTH_SECRET || ""))
  const hash = await crypto.subtle.digest("SHA-256", data)
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
}

/** Format: scrypt$N$r$p$salt$hash (base64), with a random per-user salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
  return [SCRYPT_PREFIX, SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString("base64"), key.toString("base64")].join("$")
}

/** Accepts scrypt hashes and the old SHA-256(password + AUTH_SECRET) format. */
export async function comparePassword(password: string, hashedPassword: string): Promise<boolean> {
  if (!hashedPassword) return false
  if (isLegacyHash(hashedPassword)) {
    return (await legacySha256(password)) === hashedPassword
  }
  const [, n, r, p, saltB64, keyB64] = hashedPassword.split("$")
  const expected = Buffer.from(keyB64 || "", "base64")
  if (!expected.length) return false
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
  })
  return timingSafeEqual(actual, expected)
}
