import { DAY } from "@/lib/time"

const NEW_ACCOUNT_NOINDEX_DAYS = 7

export function isNewAccount(createdAt: Date, now = Date.now()) {
  return now - createdAt.getTime() < NEW_ACCOUNT_NOINDEX_DAYS * DAY
}
