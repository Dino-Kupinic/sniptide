import "server-only"

import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: string,
  keylen: number,
) => Promise<Buffer>

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex")
  const hash = await scrypt(password, salt, 32)
  return `${salt}:${hash.toString("hex")}`
}

export async function verifyPassword(password: string, stored: string) {
  const parts = stored.split(":")
  if (parts.length !== 2) return false
  const [salt, hash] = parts
  if (!salt || !hash || hash.length !== 64) return false
  const expected = Buffer.from(hash, "hex")
  if (expected.length !== 32) return false
  const actual = await scrypt(password, salt, 32)
  return timingSafeEqual(actual, expected)
}
