import { createHmac } from "node:crypto"

export const DEMO_USER_ID = "demo-guest"
export const DEMO_EMAIL = "guest@demo.sniptide.invalid"
export const DEMO_NAME = "Guest"
export const DEMO_USERNAME = "guest"

export function demoPassword(secret: string) {
  return createHmac("sha256", secret).update("sniptide-demo-guest").digest("hex")
}
