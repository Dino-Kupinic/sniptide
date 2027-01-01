import "server-only"

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto"

import { getConfig } from "@/lib/config"

const VERSION = "v1"
const keys = new Map<string, { secret: string; key: Buffer }>()

function key(purpose: string) {
  const { envSecretsKey, authSecret } = getConfig()
  const secret = envSecretsKey ?? authSecret
  if (!secret) throw new Error("Set ENV_SECRETS_KEY or BETTER_AUTH_SECRET to store secrets.")
  let cached = keys.get(purpose)
  if (cached?.secret !== secret) {
    cached = { secret, key: Buffer.from(hkdfSync("sha256", secret, "sniptide", purpose, 32)) }
    keys.set(purpose, cached)
  }
  return cached.key
}

export function seal(value: string, context: string, purpose: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key(purpose), iv)
  cipher.setAAD(Buffer.from(context))
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
  return [VERSION, iv, cipher.getAuthTag(), data]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(":")
}

export function unseal(stored: string, context: string, purpose: string) {
  const parts = stored.split(":")
  if (parts.length !== 4) throw new Error("Unknown sealed value format.")
  const [version, iv, tag, data] = parts
  if (version !== VERSION || !iv || !tag || data === undefined)
    throw new Error("Unknown sealed value format.")
  const ivBuf = Buffer.from(iv, "base64url")
  const tagBuf = Buffer.from(tag, "base64url")
  if (ivBuf.length !== 12 || tagBuf.length !== 16) throw new Error("Unknown sealed value format.")
  const decipher = createDecipheriv("aes-256-gcm", key(purpose), ivBuf, { authTagLength: 16 })
  decipher.setAAD(Buffer.from(context))
  decipher.setAuthTag(tagBuf)
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8")
}
