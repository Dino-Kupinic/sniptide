"use server"

import { type ConnectedAgent, listConnectedAgents } from "@/lib/agents"
import { getSession } from "@/lib/auth"

export async function getConnectedAgents(): Promise<ConnectedAgent[]> {
  const session = await getSession()
  if (!session) return []
  return listConnectedAgents(session.user.id)
}
