"use client"

import { createContext, useContext } from "react"

import { DEFAULT_RESOURCE_LINKS, type ResourceLinks } from "@/lib/resource-links"

const ResourceLinksContext = createContext<ResourceLinks>(DEFAULT_RESOURCE_LINKS)

export function ResourceLinksProvider({
  links,
  children,
}: {
  links: ResourceLinks
  children: React.ReactNode
}) {
  return <ResourceLinksContext value={links}>{children}</ResourceLinksContext>
}

export function useResourceLinks() {
  return useContext(ResourceLinksContext)
}
