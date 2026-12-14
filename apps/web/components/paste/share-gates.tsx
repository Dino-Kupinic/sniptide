"use client"

import dynamic from "next/dynamic"

export const LazyRevealPaste = dynamic(() =>
  import("@/components/paste/reveal-paste").then((module) => module.RevealPaste),
)

export const LazyUnlockForm = dynamic(() =>
  import("@/components/paste/unlock-form").then((module) => module.UnlockForm),
)

export const LazyEncryptedSharedPaste = dynamic(() =>
  import("@/components/paste/encrypted-paste").then((module) => module.EncryptedSharedPaste),
)
