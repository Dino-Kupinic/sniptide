"use client"

import dynamic from "next/dynamic"

// Lazy-loaded gates for burn-after-read, password-locked, and encrypted pastes so normal public
// share pages do not ship gate UI, form primitives, or language detection tables in entry chunks.
export const LazyRevealPaste = dynamic(() =>
  import("@/components/paste/reveal-paste").then((module) => module.RevealPaste),
)

export const LazyUnlockForm = dynamic(() =>
  import("@/components/paste/unlock-form").then((module) => module.UnlockForm),
)

export const LazyEncryptedSharedPaste = dynamic(() =>
  import("@/components/paste/encrypted-paste").then((module) => module.EncryptedSharedPaste),
)
