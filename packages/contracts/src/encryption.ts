export const ENCRYPTION_SCHEME = "sniptide.e2e.v1"

export const ENCRYPTED_FILE_NAME = "encrypted"

const SALT_BYTES = 16
const NONCE_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32
const KEY_ID_BYTES = 12
const LENGTH_PREFIX_BYTES = 4
export const MIN_PADDED_BYTES = 512

const base64url = (bytes: number) => Math.ceil((bytes * 4) / 3)
const MIN_ENVELOPE_BODY = base64url(SALT_BYTES + NONCE_BYTES + MIN_PADDED_BYTES + TAG_BYTES)

export const ENVELOPE_PATTERN = new RegExp(
  `^${ENCRYPTION_SCHEME.replaceAll(".", "\\.")}\\.[A-Za-z0-9_-]{${MIN_ENVELOPE_BODY},}$`,
)
export const KEY_PATTERN = new RegExp(`^[A-Za-z0-9_-]{${base64url(KEY_BYTES)}}$`)
export const KEY_ID_PATTERN = new RegExp(`^[A-Za-z0-9_-]{${base64url(KEY_ID_BYTES)}}$`)

export interface EncryptedPayload {
  description: string
  files: { name: string; content: string }[]
}

export class DecryptionError extends Error {
  constructor() {
    super("This paste can't be decrypted with that key.")
    this.name = "DecryptionError"
  }
}

const encoder = new TextEncoder()
const schemeBytes = encoder.encode(ENCRYPTION_SCHEME)

export function toBase64Url(bytes: Uint8Array) {
  let binary = ""
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}

export function fromBase64Url(text: string) {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export function paddedLength(length: number) {
  if (length <= MIN_PADDED_BYTES) return MIN_PADDED_BYTES
  const exponent = 31 - Math.clz32(length)
  const kept = 32 - Math.clz32(exponent)
  const mask = 2 ** (exponent - kept) - 1
  return length + mask - ((length + mask) % (mask + 1))
}

export function generateKey() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(KEY_BYTES)))
}

async function importSecret(key: string) {
  if (!KEY_PATTERN.test(key)) throw new DecryptionError()
  return crypto.subtle.importKey("raw", fromBase64Url(key), "HKDF", false, [
    "deriveKey",
    "deriveBits",
  ])
}

export async function keyIdOf(key: string) {
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: encoder.encode(`${ENCRYPTION_SCHEME} key-id`),
    },
    await importSecret(key),
    KEY_ID_BYTES * 8,
  )
  return toBase64Url(new Uint8Array(bits))
}

async function contentKey(key: string, salt: Uint8Array, usage: "encrypt" | "decrypt") {
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt as BufferSource,
      info: encoder.encode(`${ENCRYPTION_SCHEME} content`),
    },
    await importSecret(key),
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  )
}

export async function encryptPayload(payload: EncryptedPayload, key: string) {
  const json = encoder.encode(
    JSON.stringify({
      description: payload.description,
      files: payload.files.map(({ name, content }) => ({ name, content })),
    }),
  )
  const plaintext = new Uint8Array(paddedLength(LENGTH_PREFIX_BYTES + json.length))
  new DataView(plaintext.buffer).setUint32(0, json.length)
  plaintext.set(json, LENGTH_PREFIX_BYTES)

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: schemeBytes },
      await contentKey(key, salt, "encrypt"),
      plaintext,
    ),
  )
  const body = new Uint8Array(SALT_BYTES + NONCE_BYTES + ciphertext.length)
  body.set(salt)
  body.set(nonce, SALT_BYTES)
  body.set(ciphertext, SALT_BYTES + NONCE_BYTES)
  return `${ENCRYPTION_SCHEME}.${toBase64Url(body)}`
}

function parsePayload(value: unknown): EncryptedPayload {
  if (typeof value !== "object" || value === null) throw new DecryptionError()
  const { description, files } = value as Record<string, unknown>
  if (typeof description !== "string" || !Array.isArray(files) || files.length === 0)
    throw new DecryptionError()
  return {
    description,
    files: files.map((file: unknown) => {
      if (typeof file !== "object" || file === null) throw new DecryptionError()
      const { name, content } = file as Record<string, unknown>
      if (typeof name !== "string" || typeof content !== "string") throw new DecryptionError()
      return { name, content }
    }),
  }
}

export async function decryptPayload(envelope: string, key: string): Promise<EncryptedPayload> {
  if (!ENVELOPE_PATTERN.test(envelope)) throw new DecryptionError()
  try {
    const body = fromBase64Url(envelope.slice(ENCRYPTION_SCHEME.length + 1))
    const salt = body.subarray(0, SALT_BYTES)
    const nonce = body.subarray(SALT_BYTES, SALT_BYTES + NONCE_BYTES)
    const plaintext = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: nonce as BufferSource, additionalData: schemeBytes },
        await contentKey(key, salt, "decrypt"),
        body.subarray(SALT_BYTES + NONCE_BYTES) as BufferSource,
      ),
    )
    const length = new DataView(plaintext.buffer).getUint32(0)
    if (length > plaintext.length - LENGTH_PREFIX_BYTES) throw new DecryptionError()
    const json = plaintext.subarray(LENGTH_PREFIX_BYTES, LENGTH_PREFIX_BYTES + length)
    return parsePayload(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)))
  } catch {
    throw new DecryptionError()
  }
}

const FRAGMENT_NAME = "key"

export function withKeyFragment(url: string, key: string) {
  return `${url.split("#")[0]}#${FRAGMENT_NAME}=${key}`
}

export function readKey(input: string): string | null {
  const text = input.trim()
  if (KEY_PATTERN.test(text)) return text
  const fragment = text.includes("#") ? text.slice(text.indexOf("#") + 1) : ""
  const key = new URLSearchParams(fragment).get(FRAGMENT_NAME)
  return key && KEY_PATTERN.test(key) ? key : null
}
