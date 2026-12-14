import { requireSession } from "@/lib/auth"

export default async function PrivateLayout({ children }: { children: React.ReactNode }) {
  await requireSession()
  return children
}
