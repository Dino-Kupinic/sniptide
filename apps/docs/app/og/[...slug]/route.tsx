import { notFound } from "next/navigation"

import { renderOgImage } from "@/lib/og"
import { source } from "@/lib/source"

export const dynamicParams = false

export function generateStaticParams() {
  return source.getPages().map((page) => ({ slug: [...page.slugs, "image.png"] }))
}

export async function GET(_request: Request, { params }: RouteContext<"/og/[...slug]">) {
  const { slug } = await params
  if (slug.at(-1) !== "image.png") notFound()
  const page = source.getPage(slug.slice(0, -1))
  if (!page) notFound()

  return renderOgImage({ title: page.data.title })
}
