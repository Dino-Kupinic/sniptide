import { redirect } from "next/navigation"

import { getSession, isDemoMode } from "@/lib/auth"

export default async function Page() {
  const session = await getSession()

  redirect(session ? "/dashboard" : isDemoMode() ? "/demo" : "/sign-in")
}
