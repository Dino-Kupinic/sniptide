import { timingSafeEqual } from "node:crypto"
import { type IncomingMessage, Server } from "node:http"
import { BlockList, isIP } from "node:net"

const CLIENT_IP_SOURCES = ["direct", "x-forwarded-for", "x-real-ip", "cloudflare"] as const
type ClientIpSource = (typeof CLIENT_IP_SOURCES)[number]

export const PEER_ADDRESS_HEADER = "x-sniptide-peer-address"

export const RESOLVED_IP_HEADER = "x-sniptide-resolved-ip"

const PRIVATE_RANGES = [
  "127.0.0.0/8",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "169.254.0.0/16",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
]

interface ClientIpConfig {
  source: ClientIpSource
  hops: number
  trusted: BlockList | null
}

let cached: { key: string; config: ClientIpConfig } | undefined

function addRange(list: BlockList, range: string) {
  const [address = "", prefix] = range.split("/")
  const family = isIP(address)
  if (!family) throw new Error(`TRUSTED_PROXIES: "${range}" is not an IP address or CIDR range.`)
  const type = family === 4 ? "ipv4" : "ipv6"
  if (prefix === undefined) return list.addAddress(address, type)
  const bits = Number(prefix)
  if (!Number.isInteger(bits) || bits < 0 || bits > (family === 4 ? 32 : 128)) {
    throw new Error(`TRUSTED_PROXIES: "${range}" has an invalid prefix length.`)
  }
  list.addSubnet(address, bits, type)
}

export function clientIpConfig(): ClientIpConfig {
  const { CLIENT_IP_SOURCE, TRUSTED_PROXY_HOPS, TRUSTED_PROXIES } = process.env
  const key = `${CLIENT_IP_SOURCE}|${TRUSTED_PROXY_HOPS}|${TRUSTED_PROXIES}`
  if (cached?.key === key) return cached.config

  const source = (CLIENT_IP_SOURCE?.trim().toLowerCase() || "direct") as ClientIpSource
  if (!CLIENT_IP_SOURCES.includes(source)) {
    throw new Error(`CLIENT_IP_SOURCE must be one of ${CLIENT_IP_SOURCES.join(", ")}.`)
  }

  const hops = TRUSTED_PROXY_HOPS?.trim() ? Number(TRUSTED_PROXY_HOPS) : 1
  if (!Number.isInteger(hops) || hops < 1) {
    throw new Error("TRUSTED_PROXY_HOPS must be a whole number of at least 1.")
  }

  const ranges = (TRUSTED_PROXIES ?? "")
    .split(",")
    .map((range) => range.trim())
    .filter(Boolean)
  let trusted: BlockList | null = null
  if (ranges.length > 0) {
    trusted = new BlockList()
    for (const range of ranges) {
      for (const each of range.toLowerCase() === "private" ? PRIVATE_RANGES : [range]) {
        addRange(trusted, each)
      }
    }
  }

  const config = { source, hops, trusted }
  cached = { key, config }
  return config
}

function normalize(value: string | null | undefined) {
  const address = value?.trim()
  if (!address) return null
  const mapped = address.toLowerCase().startsWith("::ffff:") ? address.slice(7) : null
  if (mapped && isIP(mapped) === 4) return mapped
  return isIP(address) ? address : null
}

function isTrusted(list: BlockList, address: string) {
  return list.check(address, isIP(address) === 4 ? "ipv4" : "ipv6")
}

const installed = Symbol.for("sniptide.peerAddresses")
export function recordPeerAddresses() {
  const state = globalThis as typeof globalThis & { [installed]?: boolean }
  if (state[installed]) return
  state[installed] = true

  const emit = Server.prototype.emit
  Server.prototype.emit = function (this: Server, event: string | symbol, ...args: unknown[]) {
    if (event === "request") {
      const [request] = args as [IncomingMessage]
      request.headers[PEER_ADDRESS_HEADER] = request.socket.remoteAddress ?? ""
    }
    return Reflect.apply(emit, this, [event, ...args])
  } as typeof Server.prototype.emit
}

function peerAddress(headers: Headers) {
  const state = globalThis as typeof globalThis & { [installed]?: boolean }
  return state[installed] ? normalize(headers.get(PEER_ADDRESS_HEADER)) : null
}

function forwardedAddress(headers: Headers, config: ClientIpConfig, peer: string | null) {
  const chain = (headers.get("x-forwarded-for") ?? "").split(",").map(normalize)

  if (config.trusted) {
    if (peer && !isTrusted(config.trusted, peer)) return peer
    for (const address of [...chain].reverse()) {
      if (!address) return null
      if (!isTrusted(config.trusted, address)) return address
    }
    return null
  }

  return chain.length >= config.hops ? (chain[chain.length - config.hops] ?? null) : null
}

function proxiedAddress(headers: Headers) {
  const secret = process.env.SHARE_PROXY_SECRET
  const sent = headers.get("x-sniptide-proxy-secret")
  const address = headers.get("x-sniptide-client-ip")?.trim()
  if (!secret || !sent || !address) return null

  const expected = Buffer.from(secret)
  const actual = Buffer.from(sent)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
  return address
}

export function clientAddress(headers: Headers) {
  const proxied = proxiedAddress(headers)
  if (proxied) return proxied

  const config = clientIpConfig()
  const peer = peerAddress(headers)
  const fromSource =
    config.source === "cloudflare"
      ? normalize(headers.get("cf-connecting-ip"))
      : config.source === "x-real-ip"
        ? normalize(headers.get("x-real-ip"))
        : config.source === "x-forwarded-for"
          ? forwardedAddress(headers, config, peer)
          : null
  return fromSource ?? peer ?? "unknown"
}

export function withResolvedIp(headers: Headers) {
  const result = new Headers(headers)
  result.delete(RESOLVED_IP_HEADER)
  const address = clientAddress(headers)
  if (address !== "unknown") result.set(RESOLVED_IP_HEADER, address)
  return result
}
