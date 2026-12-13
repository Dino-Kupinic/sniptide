import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { notFound, redirect } from "next/navigation"
import { z } from "zod"

import { SecretDetail } from "@/components/secrets/secret-detail"
import { getSession } from "@/lib/auth"
import { listAudit } from "@/lib/env/audit"
import { secretDetail } from "@/lib/env/web-store"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Secrets")
  return { title: `${t("title")} · Sniptide`, robots: { index: false, follow: false } }
}
export const dynamic = "force-dynamic"
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSession()
  if (!session) redirect("/sign-in")
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) notFound()
  const group = await secretDetail(session.user.id, id)
  if (!group) notFound()
  const activity =
    group.role === "owner"
      ? (await listAudit(session.user.id, { groupId: id, limit: 8 })).entries
      : []
  return <SecretDetail key={`${id}:${group.revision}`} group={group} activity={activity} />
}
