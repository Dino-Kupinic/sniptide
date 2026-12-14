import "server-only"

import { seal, unseal } from "@/lib/sealed"

const PURPOSE = "env-variables:v1"

export function encryptValue(value: string, context: string) {
  return seal(value, context, PURPOSE)
}

export function decryptValue(stored: string, context: string) {
  return unseal(stored, context, PURPOSE)
}
