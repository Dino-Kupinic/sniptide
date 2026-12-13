import { describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import path from "node:path"

import { type MessageFormatElement, parse, TYPE } from "@formatjs/icu-messageformat-parser"
import { createTranslator, type TranslationValues } from "next-intl"

import { POST as changeLocale } from "@/app/api/locale/route"
import { POST as revealSharedSecrets } from "@/app/secret-share/[token]/reveal/route"
import { POST as manageSecrets } from "@/app/secrets/manage/route"
import { formatBytes, formatNumber, timeAgo, timeUntil } from "@/lib/format"
import { setLocale } from "@/lib/i18n/actions"
import { localeCookie, locales, resolveLocale } from "@/lib/i18n/config"
import { loadMessages, pickKeys, pickMessages } from "@/lib/i18n/messages"
import { describeNotification } from "@/lib/notifications/describe"
import { HOUR } from "@/lib/time"

import { request } from "./request"

describe("locale selection", () => {
  test("a saved choice wins over the browser preference", () => {
    expect(resolveLocale("ja", "de-DE,de;q=0.9")).toBe("ja")
  })

  test("regional browser languages resolve in quality order", () => {
    expect(resolveLocale(undefined, "fr-FR,de-AT;q=0.8,en;q=0.5")).toBe("de")
    expect(resolveLocale(undefined, "en;q=0.5,es-MX;q=0.9")).toBe("es")
    expect(resolveLocale(undefined, "zh-CN,ja;q=0.8")).toBe("zh")
    expect(resolveLocale(undefined, "ja-JP")).toBe("ja")
  })

  test("invalid and excluded language preferences fall back safely", () => {
    expect(resolveLocale("../../en", "de;q=0,es;q=oops,ja;q=2")).toBe("en")
    expect(resolveLocale(undefined, null)).toBe("en")
    expect(resolveLocale(undefined, "fr,*;q=0.5")).toBe("en")
  })

  test("the language action persists only supported locales", async () => {
    request.cookies.clear()
    await setLocale("es")
    expect(request.cookies.get(localeCookie)).toBe("es")
    await expect(setLocale("fr")).rejects.toThrow("Unsupported locale")
    expect(request.cookies.get(localeCookie)).toBe("es")
    request.cookies.clear()
  })

  test("a proxied share page can save a language through the route handler", async () => {
    request.cookies.clear()
    const response = await changeLocale(
      new Request("https://app.example.test/api/locale", {
        method: "POST",
        headers: { origin: "https://example.test", "content-type": "application/json" },
        body: JSON.stringify("de"),
      }),
    )
    expect(response.status).toBe(200)
    expect(request.cookies.get(localeCookie)).toBe("de")
    const invalid = await changeLocale(
      new Request("https://app.example.test/api/locale", {
        method: "POST",
        body: JSON.stringify("fr"),
      }),
    )
    expect(invalid.status).toBe(400)
    expect(request.cookies.get(localeCookie)).toBe("de")
    request.cookies.clear()
  })
})

test("notification sentences use the locale and preserve the paste title", () => {
  expect(
    describeNotification(
      {
        kind: "shared",
        count: null,
        title: "my-config.ts",
        slug: "config",
        burnAfterRead: false,
        expiresAt: null,
        actor: "Alice",
      },
      0,
      "de",
    ),
  ).toEqual({
    title: "Alice hat „my-config.ts“ mit dir geteilt",
    detail: "Öffne es unter Mit mir geteilt",
    href: "/pastes/config",
  })
})

test("numbers, bytes and relative times use the chosen locale", () => {
  expect(formatNumber(12345, "de")).toBe("12.345")
  expect(formatBytes(1536, "de")).toBe("1,5 KB")
  expect(timeAgo(0, 2 * HOUR, "es")).toBe("hace 2 horas")
  expect(timeUntil(2 * HOUR, 0, "ja")).toBe("2 時間後")
})

function flattenMessages(value: unknown, prefix = ""): Record<string, string> {
  if (typeof value === "string") return { [prefix]: value }
  if (typeof value !== "object" || value === null) throw new Error(`Invalid message at ${prefix}`)
  return Object.assign(
    {},
    ...Object.entries(value).map(([key, child]) =>
      flattenMessages(child, prefix ? `${prefix}.${key}` : key),
    ),
  )
}

function messageArguments(elements: MessageFormatElement[]): Set<string> {
  const names = new Set<string>()
  for (const element of elements) {
    if (element.type === TYPE.literal || element.type === TYPE.pound) continue
    if (element.type === TYPE.tag) {
      for (const name of messageArguments(element.children)) names.add(name)
      continue
    }
    names.add(element.value)
    if (element.type === TYPE.plural || element.type === TYPE.select) {
      for (const option of Object.values(element.options)) {
        for (const name of messageArguments(option.value)) names.add(name)
      }
    }
  }
  return names
}

test("all five catalogs have the same messages and valid ICU arguments", async () => {
  const directory = path.join(import.meta.dir, "../messages")
  const files = (await readdir(path.join(directory, "en"))).filter((file) => file.endsWith(".json"))
  expect(files.sort()).toEqual([
    "auth.json",
    "core.json",
    "email.json",
    "errors.json",
    "legal.json",
    "not-found.json",
    "oauth.json",
    "onboarding.json",
    "paste.json",
    "settings.json",
    "workspace.json",
  ])

  for (const file of files) {
    const source = flattenMessages(await Bun.file(path.join(directory, "en", file)).json())
    for (const locale of locales) {
      const messages = await Bun.file(path.join(directory, locale, file)).json()
      const flat = flattenMessages(messages)
      expect(Object.keys(flat).sort()).toEqual(Object.keys(source).sort())
      const t = createTranslator({
        locale,
        messages,
        timeZone: "UTC",
        onError(error) {
          throw error
        },
      })
      for (const [key, message] of Object.entries(flat)) {
        expect(message.trim().length).toBeGreaterThan(0)
        const args = [...messageArguments(parse(message))]
        const sourceArgs = [...messageArguments(parse(source[key] ?? ""))]
        expect(args.sort()).toEqual(sourceArgs.sort())
        const values: TranslationValues = Object.fromEntries(args.map((arg) => [arg, 2]))
        const richValues = {
          ...values,
          ...Object.fromEntries(
            [...message.matchAll(/<(\w+)>/g)].map((match) => [
              match[1],
              (chunks: React.ReactNode) => chunks,
            ]),
          ),
        }
        expect(t.rich(key, richValues)).toBeDefined()
      }
    }
  }
})

// Keys the code assembles while it runs, so no source file spells them out.
const ASSEMBLED_KEYS = [/^Workspace\.template_/, /^Copyright\.notice\d+$/]

test("every message is used by the app", async () => {
  const root = path.join(import.meta.dir, "..")
  const glob = new Bun.Glob("{app,components,emails,i18n,lib}/**/*.{ts,tsx}")
  let code = ""
  for await (const file of glob.scan(root)) code += await Bun.file(path.join(root, file)).text()
  const words = new Set(code.match(/[\w$]+/g))

  const unused: string[] = []
  for (const file of await readdir(path.join(root, "messages/en"))) {
    const messages = flattenMessages(await Bun.file(path.join(root, "messages/en", file)).json())
    for (const [key, message] of Object.entries(messages)) {
      if (words.has(key.split(".").at(-1) ?? "")) continue
      if (ASSEMBLED_KEYS.some((pattern) => pattern.test(key))) continue
      // translateActionError finds an error's key by the English sentence the server returned.
      if (key.startsWith("Errors.") && code.includes(message)) continue
      unused.push(`${file}: ${key}`)
    }
  }
  expect(unused).toEqual([])
})

test("secret endpoints translate safe errors and prevent caching", async () => {
  request.cookies.set(localeCookie, "de")
  try {
    const refused = await manageSecrets(
      new Request("https://app.example.test/secrets/manage", {
        method: "POST",
        headers: { origin: "https://other.example.test" },
      }),
    )
    expect(refused.status).toBe(403)
    expect(await refused.json()).toEqual({ error: "Anfrage abgelehnt." })
    expect(refused.headers.get("cache-control")).toContain("no-store")

    request.cookies.set(localeCookie, "ja")
    const unavailable = await revealSharedSecrets(
      new Request("https://app.example.test/secret-share/invalid/reveal", { method: "POST" }),
      { params: Promise.resolve({ token: "invalid" }) },
    )
    expect(unavailable.status).toBe(403)
    expect(await unavailable.json()).toEqual({
      error: "リンクが利用できないか、パスワードが正しくありません。",
    })
    expect(unavailable.headers.get("cache-control")).toContain("no-store")
  } finally {
    request.cookies.clear()
  }
})

test("pickMessages and pickKeys keep only requested client namespaces and keys", async () => {
  const messages = await loadMessages("en")
  expect(await loadMessages("en")).toBe(messages)
  const namespaces = pickMessages(messages, ["Core", "NotFound", "Missing"])
  expect(Object.keys(namespaces).sort()).toEqual(["Core", "NotFound"])
  const subset = pickKeys(messages, {
    Core: ["language", "languageError"],
    Paste: ["copy", "copied"],
  })
  expect(subset).toEqual({
    Core: {
      language: String((messages.Core as Record<string, string>).language),
      languageError: String((messages.Core as Record<string, string>).languageError),
    },
    Paste: {
      copy: String((messages.Paste as Record<string, string>).copy),
      copied: String((messages.Paste as Record<string, string>).copied),
    },
  })
})
