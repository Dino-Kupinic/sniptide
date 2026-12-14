import "server-only"

import { z } from "zod"

import { getConfig } from "@/lib/config"
import { hasFeature } from "@/lib/edition"
import {
  isTemplateCategory,
  isTemplateDepartment,
  type TemplateCategory,
  type TemplateDepartment,
} from "@/lib/template-filter"

export type TemplateDraft = {
  title: string
  description: string
  files: { name: string; content: string }[]
}

export function gallerySource() {
  const config = getConfig()
  return hasFeature("gallery", config) ? config.templatesUrl : undefined
}

const templateName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const templateJson = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(280).default(""),
  files: z
    .array(z.object({ name: z.string().trim().min(1).max(120), content: z.string() }))
    .min(1)
    .max(10),
})

export function templateJsonUrl(base: string, name: string): string | null {
  if (!templateName.test(name)) return null
  return `${base.replace(/\/+$/, "")}/${name}.json`
}

export function parseTemplate(value: unknown): TemplateDraft | null {
  const result = templateJson.safeParse(value)
  if (!result.success) return null
  const { title, description, files } = result.data
  return { title, description, files: files.map(({ name, content }) => ({ name, content })) }
}

export async function templateDraft(name: string): Promise<TemplateDraft | null> {
  const base = gallerySource()
  const url = base ? templateJsonUrl(base, name) : null
  if (!url) return null
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 3600 },
    })
    if (!response.ok) return null
    return parseTemplate(await response.json())
  } catch {
    return null
  }
}

export type TemplateVisual =
  { kind: "logo"; src: string; ratio: number } | { kind: "icon"; src: string; mark: string }

export type TemplateSummary = {
  name: string
  title: string
  description: string

  category: TemplateCategory | null
  department: TemplateDepartment | null
  files: string[]
  visual: TemplateVisual | null

  preview: string | null
}

const CATALOG_LIMIT = 100

const PREVIEW_LINES = 10

const catalogEntry = z.object({
  name: z.string().regex(templateName),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(280).default(""),
  category: z
    .unknown()
    .optional()
    .transform((value) => (isTemplateCategory(value) ? value : null)),
  department: z
    .unknown()
    .optional()
    .transform((value) => (isTemplateDepartment(value) ? value : null)),
  files: z.array(z.string().trim().min(1).max(120)).min(1).max(10),
  visual: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("logo"), src: z.string().min(1), ratio: z.number().positive() }),
      z.object({
        kind: z.literal("icon"),
        src: z.string().min(1),
        mark: z.string().min(1).max(16),
      }),
    ])
    .nullable()
    .catch(null),
  preview: z
    .string()
    .transform((value) => value.split("\n").slice(0, PREVIEW_LINES).join("\n").slice(0, 2000))
    .nullish()
    .catch(null)
    .transform((value) => value ?? null),
})

export function templateCatalogUrl(base: string): string {
  return `${base.replace(/\/+$/, "")}.json`
}

export function parseTemplateCatalog(value: unknown, url: string): TemplateSummary[] {
  const entries =
    value && typeof value === "object" && "templates" in value && Array.isArray(value.templates)
      ? value.templates
      : []
  const summaries: TemplateSummary[] = []
  for (const entry of entries) {
    const result = catalogEntry.safeParse(entry)
    if (!result.success) continue
    const { visual, ...template } = result.data
    summaries.push({ ...template, visual: visual && resolveArtwork(visual, url) })
    if (summaries.length === CATALOG_LIMIT) break
  }
  return summaries
}

function resolveArtwork(visual: TemplateVisual, base: string): TemplateVisual | null {
  try {
    const src = new URL(visual.src, base)
    const local = src.hostname === "localhost" || src.hostname === "127.0.0.1"
    if (src.protocol !== "https:" && !(local && src.protocol === "http:")) return null
    return { ...visual, src: src.href }
  } catch {
    return null
  }
}

export async function templateCatalog(): Promise<TemplateSummary[]> {
  const base = gallerySource()
  if (!base) return []
  const url = templateCatalogUrl(base)
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 3600 },
    })
    if (!response.ok) return []
    return parseTemplateCatalog(await response.json(), url)
  } catch {
    return []
  }
}
