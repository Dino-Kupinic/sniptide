import { CollectionsResource, EnvResource, PastesResource } from "./resources.js"
import {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_USER_AGENT,
  MAX_RESPONSE_BYTES,
  Transport,
  validateBaseUrl,
  validateHeaderValue,
  validateTimeoutMs,
} from "./transport.js"
import type {
  Account,
  BatchOperation,
  BatchResponse,
  CaptureInput,
  EnvVariable,
  ListOptions,
  RequestOptions,
  SettingsInput,
  SniptideClientOptions,
  UpdatePasteInput,
  Usage,
  WriteEnvGroupOptions,
} from "./types.js"

function normalizeCreateOptions(arg?: string | RequestOptions): RequestOptions | undefined {
  if (typeof arg === "string") return { idempotencyKey: arg }
  return arg
}

export class SniptideClient {
  private readonly transport: Transport

  public readonly pastes: PastesResource
  public readonly collections: CollectionsResource
  public readonly env: EnvResource

  constructor(options: SniptideClientOptions)
  constructor(token: string, baseUrl?: string, fetcher?: typeof fetch, maxResponseBytes?: number)
  constructor(
    tokenOrOptions: string | SniptideClientOptions,
    baseUrlArg?: string,
    fetcherArg?: typeof fetch,
    maxResponseBytesArg?: number,
  ) {
    const options: SniptideClientOptions =
      typeof tokenOrOptions === "string"
        ? {
            token: tokenOrOptions,
            baseUrl: baseUrlArg,
            fetch: fetcherArg,
            maxResponseBytes: maxResponseBytesArg,
          }
        : tokenOrOptions

    const token = options.token
    if (!token || /[\r\n]/.test(token)) {
      throw new TypeError("A valid token is required.")
    }

    const maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES
    if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) {
      throw new TypeError("maxResponseBytes must be a positive integer.")
    }

    const timeoutMs = validateTimeoutMs(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const baseUrl = validateBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL)
    const userAgent = validateHeaderValue(options.userAgent ?? DEFAULT_USER_AGENT, "userAgent")
    const fetcher = options.fetch ?? globalThis.fetch

    this.transport = new Transport({
      token,
      baseUrl,
      timeoutMs,
      fetcher,
      maxResponseBytes,
      userAgent,
    })

    this.pastes = new PastesResource(this.transport)
    this.collections = new CollectionsResource(this.transport)
    this.env = new EnvResource(this.transport)
  }

  me(requestOptions?: RequestOptions) {
    return this.transport.request<Account>("me", "GET", undefined, requestOptions)
  }

  usage(requestOptions?: RequestOptions) {
    return this.transport.request<Usage>("usage", "GET", undefined, requestOptions)
  }

  batch(operations: BatchOperation[], requestOptions?: RequestOptions) {
    return this.transport.request<BatchResponse>("batch", "POST", { operations }, requestOptions)
  }

  /** @deprecated Use `client.pastes.list(options, requestOptions)`. */
  listPastes(options: ListOptions = {}, requestOptions?: RequestOptions) {
    return this.pastes.list(options, requestOptions)
  }

  /** @deprecated Use `client.pastes.get(id, requestOptions)`. */
  readPaste(id: string, requestOptions?: RequestOptions) {
    return this.pastes.get(id, requestOptions)
  }

  /** @deprecated Use `client.pastes.create(input, requestOptions)`. */
  createPaste(input: CaptureInput, idempotencyKeyOrOptions?: string | RequestOptions) {
    return this.pastes.create(input, normalizeCreateOptions(idempotencyKeyOrOptions))
  }

  /** @deprecated Use `client.pastes.update(id, input, requestOptions)`. */
  updatePaste(id: string, input: UpdatePasteInput, requestOptions?: RequestOptions) {
    return this.pastes.update(id, input, requestOptions)
  }

  /** @deprecated Use `client.pastes.updateSettings(id, input, requestOptions)`. */
  updateSettings(id: string, input: SettingsInput, requestOptions?: RequestOptions) {
    return this.pastes.updateSettings(id, input, requestOptions)
  }

  /** @deprecated Use `client.pastes.trash(id, requestOptions)`. */
  trashPaste(id: string, requestOptions?: RequestOptions) {
    return this.pastes.trash(id, requestOptions)
  }

  /** @deprecated Use `client.env.list(requestOptions)`. */
  listEnvGroups(requestOptions?: RequestOptions) {
    return this.env.list(requestOptions)
  }

  /** @deprecated Use `client.env.get(group, requestOptions)`. */
  readEnvGroup(group: string, requestOptions?: RequestOptions) {
    return this.env.get(group, requestOptions)
  }

  /** @deprecated Use `client.env.write(group, variables, options)`. */
  writeEnvGroup(group: string, variables: EnvVariable[], options: WriteEnvGroupOptions = {}) {
    return this.env.write(group, variables, options)
  }

  /** @deprecated Use `client.env.delete(group, requestOptions)`. */
  deleteEnvGroup(group: string, requestOptions?: RequestOptions) {
    return this.env.delete(group, requestOptions)
  }

  /** @deprecated Use `client.collections.list(requestOptions)`. */
  listCollections(requestOptions?: RequestOptions) {
    return this.collections.list(requestOptions)
  }

  /** @deprecated Use `client.collections.create(name, requestOptions)`. */
  createCollection(name: string, idempotencyKeyOrOptions?: string | RequestOptions) {
    return this.collections.create(name, normalizeCreateOptions(idempotencyKeyOrOptions))
  }

  /** @deprecated Use `client.collections.pastes(slug, { cursor })`. */
  collectionPastes(slug: string, cursor?: string, requestOptions?: RequestOptions) {
    return this.collections.pastes(slug, { ...requestOptions, cursor })
  }
}
