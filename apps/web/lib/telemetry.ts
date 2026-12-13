import "server-only"

import { AsyncLocalStorage } from "node:async_hooks"
import { type IncomingMessage, Server, type ServerResponse } from "node:http"
import { monitorEventLoopDelay, performance } from "node:perf_hooks"

import { envInteger } from "@workspace/db/config"

import { admissionSnapshot, assertRequestActive, withDatabaseAdmission } from "./request-admission"

interface RequestStats {
  queries: number
  queryMs: number
}
interface Metric {
  count: number
  errors: number
  sumMs: number
  maxMs: number
  buckets: number[]
}
const state = globalThis as typeof globalThis & {
  __sniptideTelemetry?: ReturnType<typeof createState>
}
function createState() {
  return {
    requests: new AsyncLocalStorage<RequestStats>(),
    metrics: new Map<string, Metric>(),
    started: false,
    loop: monitorEventLoopDelay({ resolution: 20 }),
    maintenance: {} as Record<string, number | boolean>,
  }
}
state.__sniptideTelemetry ??= createState()
const telemetry = state.__sniptideTelemetry
const boundaries = [10, 50, 100, 250, 500, 1000, 3000, 10000]
const cachedSlowQueryMs =
  process.env.NODE_ENV === "production" ? envInteger("SLOW_QUERY_MS", 500, 1, 60000) : null
function slowQueryThresholdMs() {
  return cachedSlowQueryMs ?? envInteger("SLOW_QUERY_MS", 500, 1, 60000)
}
export function recordMetric(name: string, ms: number, failed = false) {
  let value = telemetry.metrics.get(name)
  if (!value) {
    if (telemetry.metrics.size >= 128) return
    value = {
      count: 0,
      errors: 0,
      sumMs: 0,
      maxMs: 0,
      buckets: Array<number>(boundaries.length + 1).fill(0),
    }
    telemetry.metrics.set(name, value)
  }
  value.count++
  if (failed) value.errors++
  value.sumMs += ms
  if (ms > value.maxMs) value.maxMs = ms
  let bucket = boundaries.length
  for (let i = 0; i < boundaries.length; i++) {
    const limit = boundaries[i]
    if (limit !== undefined && ms <= limit) {
      bucket = i
      break
    }
  }
  value.buckets[bucket] = (value.buckets[bucket] ?? 0) + 1
}
export async function observe<T>(
  name: string,
  work: () => PromiseLike<T> | T,
  query = false,
): Promise<T> {
  const started = performance.now()
  let failed = false
  try {
    return await work()
  } catch (error) {
    failed = true
    throw error
  } finally {
    const durationMs = performance.now() - started
    recordMetric(name, durationMs, failed)
    if (query) {
      const request = telemetry.requests.getStore()
      if (request) {
        request.queries++
        request.queryMs += durationMs
      }
      if (durationMs > slowQueryThresholdMs())
        console.warn(JSON.stringify({ event: "slow_query", operation: name, durationMs, failed }))
    }
  }
}
export function recordMaintenance(values: Record<string, number | boolean>) {
  // Merged, because the purge and the analytics rollup each report their own keys.
  telemetry.maintenance = { ...telemetry.maintenance, ...values }
}
const API_ROUTES = new Set([
  "/api/analytics",
  "/api/favicon",
  "/api/live",
  "/api/locale",
  "/api/mcp",
  "/api/notifications",
  "/api/notifications/unsubscribe",
  "/api/oauth/authorize",
  "/api/oauth/register",
  "/api/oauth/revoke",
  "/api/oauth/token",
  "/api/openapi.json",
  "/api/search",
  "/api/stats",
  "/api/support/chat",
  "/api/support/report",
  "/api/v1/batch",
  "/api/v1/collections",
  "/api/v1/env",
  "/api/v1/me",
  "/api/v1/pastes",
  "/api/v1/usage",
])
const API_V1_PASTE_RE = /^\/api\/v1\/pastes\/[^/]+$/
const API_V1_COLLECTION_PASTES_RE = /^\/api\/v1\/collections\/[^/]+\/pastes$/
const API_V1_ENV_GROUP_RE = /^\/api\/v1\/env\/[^/]+$/
const SECRET_SHARE_RE = /^\/secret-share(?:\/|$)/
const SECRETS_RE = /^\/secrets(?:\/|$)/
const PASTE_PATH_RE = /^\/pastes\/[^/]+/
const COLLECTION_PATH_RE = /^\/collections\/[^/]+/
const STATIC_APP_ROUTES = new Set([
  "/",
  "/dashboard",
  "/pastes",
  "/starred",
  "/shared",
  "/trash",
  "/collections",
  "/new",
  "/settings",
  "/sign-in",
  "/sign-up",
  "/welcome",
])

// The token API and MCP carry agent traffic, so each of their routes gets its own name. An
// unknown path under /api shares one name, which keeps a scanner from filling the metric table.
function apiRoute(pathname: string) {
  if (API_ROUTES.has(pathname)) return pathname
  if (API_V1_PASTE_RE.test(pathname)) return "/api/v1/pastes/[id]"
  if (API_V1_COLLECTION_PASTES_RE.test(pathname)) return "/api/v1/collections/[slug]/pastes"
  if (API_V1_ENV_GROUP_RE.test(pathname)) return "/api/v1/env/[group]"
  if (pathname.startsWith("/api/analytics/")) return "/api/analytics/[...path]"
  if (pathname.startsWith("/api/agent-share/")) return "/api/agent-share/[...path]"
  return "/api/*"
}
// The name a request is logged and measured under: its route with slugs, ids and the query
// string removed.
export function routeName(path = "/") {
  const q = path.indexOf("?")
  const pathname = q === -1 ? path : path.slice(0, q)
  if (SECRET_SHARE_RE.test(pathname))
    return pathname.endsWith("/reveal") ? "/secret-share/[token]/reveal" : "/secret-share/[token]"
  if (SECRETS_RE.test(pathname)) return pathname === "/secrets" ? "/secrets" : "/secrets/[id]"
  if (PASTE_PATH_RE.test(pathname))
    return pathname.endsWith("/edit") ? "/pastes/[slug]/edit" : "/pastes/[slug]"
  if (COLLECTION_PATH_RE.test(pathname)) return "/collections/[slug]"
  if (pathname.startsWith("/api/auth/")) return "/api/auth/[...all]"
  if (pathname.startsWith("/api/jobs/")) return "/api/jobs/[name]"
  if (pathname.startsWith("/_next/")) return "/_next/*"
  if (pathname === "/api/health" || pathname === "/api/metrics") return pathname
  if (pathname.startsWith("/api/")) return apiRoute(pathname)
  if (STATIC_APP_ROUTES.has(pathname)) return pathname
  if (pathname.endsWith("/raw")) return "/[slug]/raw"
  if (pathname.endsWith("/unlock")) return "/[slug]/unlock"
  if (pathname.endsWith("/reveal")) return "/[slug]/reveal"
  return "/[slug]"
}
// REQUEST_LOG chooses which requests get a log line: `all` (the default), `errors` for 5xx and
// aborted responses only, or `off`. Metrics count every request whatever it says. A line is a
// synchronous write, about 5% of the CPU of a token API read.
export function requestLogMode() {
  const value = process.env.REQUEST_LOG?.trim().toLowerCase() || "all"
  if (value !== "all" && value !== "errors" && value !== "off")
    throw new Error("Invalid configuration: REQUEST_LOG must be all, errors or off.")
  return value
}
export function startTelemetry() {
  if (telemetry.started) return
  const requestLog = requestLogMode()
  telemetry.started = true
  telemetry.loop.enable()
  const original = Server.prototype.emit
  Server.prototype.emit = function (event: string | symbol, ...args: unknown[]) {
    if (event !== "request") return Reflect.apply(original, this, [event, ...args])
    const request = args[0] as IncomingMessage
    const response = args[1] as ServerResponse
    const stats: RequestStats = { queries: 0, queryMs: 0 }
    const started = performance.now()
    let completed = false
    const finish = () => {
      if (completed) return
      completed = true
      const name = routeName(request.url)
      const durationMs = performance.now() - started
      recordMetric(
        `http:${name}`,
        durationMs,
        response.statusCode >= 500 || !response.writableFinished,
      )
      const failed = response.statusCode >= 500 || !response.writableFinished
      if (requestLog === "off" || (requestLog === "errors" && !failed)) return
      console.info(
        JSON.stringify({
          event: "request",
          route: name,
          method: request.method,
          status: response.statusCode,
          durationMs,
          queries: stats.queries,
          queryMs: stats.queryMs,
          aborted: !response.writableFinished,
          contentLength: response.getHeader("content-length") ?? null,
        }),
      )
    }
    response.once("finish", finish)
    response.once("close", finish)
    return telemetry.requests.run(stats, () => Reflect.apply(original, this, [event, ...args]))
  }
}
export function telemetrySnapshot() {
  return {
    uptimeSeconds: process.uptime(),
    memory: process.memoryUsage(),
    cpu: process.cpuUsage(),
    eventLoop: { p99Ms: telemetry.loop.percentile(99) / 1e6, maxMs: telemetry.loop.max / 1e6 },
    latencyBucketUpperBoundsMs: [...boundaries, null],
    metrics: Object.fromEntries(telemetry.metrics),
    maintenance: telemetry.maintenance,
    admission: admissionSnapshot(),
  }
}

const RAW_STREAM_METHODS = new Set(["readable", "writable", "cursor"])
const RAW_EXEC_METHODS = new Set(["execute", "forEach", "handle"])
const PROMISE_METHODS = new Set(["then", "catch", "finally"])
const TERMINAL_EXEC_METHODS = new Set(["execute", "all", "get", "run"])

function isQueryBuilderResult(result: object): boolean {
  const r = result as Record<string, unknown>
  return (
    typeof r.then === "function" ||
    typeof r.from === "function" ||
    typeof r.where === "function" ||
    typeof r.values === "function" ||
    typeof r.set === "function" ||
    typeof r.execute === "function" ||
    typeof r.findMany === "function" ||
    typeof r.findFirst === "function"
  )
}

// Builders remain lazy. A transaction owns one permit through commit or rollback; its statements
// use that permit. Individual executions retain theirs until the driver's real promise settles.
export function instrumentDatabase<T extends object>(
  database: T,
  admission = { runDatabaseWork: withDatabaseAdmission, assertRequestActive },
): T {
  const proxies = new WeakMap<object, Map<string, object>>()
  const rawExecutions = new WeakMap<object, Promise<unknown>>()
  function execute(work: () => unknown, operation: string, transactionOwned: boolean) {
    return observe(
      `db:${operation}`,
      () => {
        admission.assertRequestActive()
        return transactionOwned ? work() : admission.runDatabaseWork(work)
      },
      true,
    )
  }
  function wrap(
    target: object,
    operation: string,
    transactionOwned = false,
    databaseObject = false,
  ): object {
    const variant = `${operation}:${transactionOwned}:${databaseObject}`
    let variants = proxies.get(target)
    const cached = variants?.get(variant)
    if (cached) return cached
    if (!variants) {
      variants = new Map()
      proxies.set(target, variants)
    }
    const rawQuery = operation === "raw" && typeof Reflect.get(target, "then") === "function"
    function runRaw(method?: string, args: unknown[] = []) {
      let running = rawExecutions.get(target)
      if (!running) {
        running = execute(
          () => {
            if (method) Reflect.apply(Reflect.get(target, method), target, args)
            return Reflect.apply(Reflect.get(target, "then"), target, [])
          },
          "raw",
          transactionOwned,
        )
        rawExecutions.set(target, running)
      }
      return running
    }
    const proxy = new Proxy(target, {
      apply(object, receiver, args) {
        const result = Reflect.apply(object as (...args: unknown[]) => unknown, receiver, args)
        return result &&
          typeof result === "object" &&
          typeof Reflect.get(result, "then") === "function"
          ? wrap(result, operation, transactionOwned)
          : result
      },
      get(object, key) {
        const value = Reflect.get(object, key, object)
        if (key === "$client") return wrap(value, "raw", transactionOwned)
        const keyStr = typeof key === "string" ? key : ""
        if (rawQuery) {
          if (keyStr === "cancel") return value.bind(object)
          if (RAW_STREAM_METHODS.has(keyStr))
            return () => {
              throw new Error("Raw streams and cursors require a dedicated database connection.")
            }
          if (RAW_EXEC_METHODS.has(keyStr))
            return (...args: unknown[]) => {
              void runRaw(keyStr, args).catch(() => {})
              return proxy
            }
        }
        if (
          typeof value === "function" &&
          PROMISE_METHODS.has(keyStr) &&
          typeof Reflect.get(object, "then") === "function"
        ) {
          return (...args: unknown[]) => {
            const running = rawQuery
              ? runRaw()
              : execute(
                  () => Reflect.apply(Reflect.get(object, "then"), object, []),
                  operation,
                  transactionOwned,
                )
            return Reflect.apply(Reflect.get(running, key), running, args)
          }
        }
        if (operation === "raw") {
          // LISTEN retains its pre-existing dedicated connection. It is not a query lease.
          if (keyStr === "listen" || keyStr === "end")
            return typeof value === "function" ? value.bind(object) : value
          if (keyStr === "reserve")
            return () => {
              throw new Error("Use database.transaction() instead of reserving a raw connection.")
            }
          if (keyStr === "notify")
            return (...args: unknown[]) =>
              execute(() => Reflect.apply(value, object, args), "notify", transactionOwned)
        }
        if (key === "query" && value && typeof value === "object")
          return wrap(value, "query", transactionOwned)
        if (typeof value !== "function" || typeof key !== "string") {
          if (operation === "query" && value && typeof value === "object")
            return wrap(value, operation, transactionOwned)
          return value
        }
        if (TERMINAL_EXEC_METHODS.has(key) && !(databaseObject && key === "execute"))
          return (...args: unknown[]) =>
            execute(() => Reflect.apply(value, object, args), operation, transactionOwned)
        if (operation === "raw" && (key === "begin" || key === "savepoint"))
          return (...args: unknown[]) => {
            const work = () => {
              admission.assertRequestActive()
              return Reflect.apply(
                value,
                object,
                args.map((arg) =>
                  typeof arg === "function"
                    ? (client: object) => arg(wrap(client, "raw", true))
                    : arg,
                ),
              )
            }
            return transactionOwned ? work() : admission.runDatabaseWork(work)
          }
        if (key === "transaction")
          return (callback: (tx: object) => unknown, ...args: unknown[]) => {
            const work = () => {
              admission.assertRequestActive()
              const started = performance.now()
              return Reflect.apply(value, object, [
                (tx: object) => {
                  recordMetric("db:transaction_acquire", performance.now() - started)
                  return callback(wrap(tx, "execute", true, true))
                },
                ...args,
              ])
            }
            return transactionOwned ? work() : admission.runDatabaseWork(work)
          }
        return (...args: unknown[]) => {
          const result = Reflect.apply(value, object, args)
          if (result && typeof result === "object" && isQueryBuilderResult(result))
            return wrap(result, operation === "execute" ? key : operation, transactionOwned)
          return result
        }
      },
    })
    variants.set(variant, proxy)
    return proxy
  }
  return wrap(database, "execute", false, true) as T
}
