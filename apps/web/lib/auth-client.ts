"use client"

import { usernameClient } from "better-auth/client/plugins"
import { createAuthClient } from "better-auth/react"
import { forgetShapes } from "skullet"

export const authClient = createAuthClient({
  plugins: [usernameClient()],
})

export async function signOut() {
  forgetShapes()
  return authClient.signOut()
}
