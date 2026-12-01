import { encodeSegment, type Transport } from "./transport.js"
import type {
  CaptureInput,
  Collection,
  EnvGroup,
  EnvGroupSummary,
  EnvVariable,
  ListOptions,
  Page,
  Paste,
  PasteSummary,
  RequestOptions,
  Settings,
  SettingsInput,
  UpdatePasteInput,
  WriteEnvGroupOptions,
} from "./types.js"

function buildListQuery(options: ListOptions): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(options)) {
    if (Array.isArray(value)) {
      for (const item of value) query.append(key, item)
    } else if (value !== undefined) {
      query.set(key, String(value))
    }
  }
  const encoded = query.toString()
  return encoded ? `?${encoded}` : ""
}

export class PastesResource {
  constructor(private readonly transport: Transport) {}

  list(options: ListOptions = {}, requestOptions?: RequestOptions) {
    return this.transport.request<Page<PasteSummary>>(
      `pastes${buildListQuery(options)}`,
      "GET",
      undefined,
      requestOptions,
    )
  }

  async *iterate(
    options: ListOptions = {},
    requestOptions?: RequestOptions,
  ): AsyncGenerator<PasteSummary, void, undefined> {
    let cursor = options.cursor
    const seenCursors = new Set<string>()
    while (true) {
      const page = await this.list({ ...options, cursor }, requestOptions)
      for (const paste of page.pastes) {
        yield paste
      }
      if (!page.nextCursor || seenCursors.has(page.nextCursor)) break
      seenCursors.add(page.nextCursor)
      cursor = page.nextCursor
    }
  }

  get(id: string, requestOptions?: RequestOptions) {
    return this.transport.request<{ paste: Paste }>(
      `pastes/${encodeSegment(id)}`,
      "GET",
      undefined,
      requestOptions,
    )
  }

  create(input: CaptureInput, requestOptions?: RequestOptions) {
    return this.transport.request<{ paste: Paste }>("pastes", "POST", input, requestOptions)
  }

  update(id: string, input: UpdatePasteInput, requestOptions?: RequestOptions) {
    return this.transport.request<{ paste: Paste }>(
      `pastes/${encodeSegment(id)}`,
      "PUT",
      input,
      requestOptions,
    )
  }

  updateSettings(id: string, input: SettingsInput, requestOptions?: RequestOptions) {
    return this.transport.request<{ paste: Omit<Paste, "files">; settings: Settings }>(
      `pastes/${encodeSegment(id)}`,
      "PATCH",
      input,
      requestOptions,
    )
  }

  trash(id: string, requestOptions?: RequestOptions) {
    return this.transport.request<{ trashed: { id: string; slug: string } }>(
      `pastes/${encodeSegment(id)}`,
      "DELETE",
      undefined,
      requestOptions,
    )
  }
}

export class CollectionsResource {
  constructor(private readonly transport: Transport) {}

  list(requestOptions?: RequestOptions) {
    return this.transport.request<{ collections: Collection[] }>(
      "collections",
      "GET",
      undefined,
      requestOptions,
    )
  }

  create(name: string, requestOptions?: RequestOptions) {
    return this.transport.request<{ collection: Collection }>(
      "collections",
      "POST",
      { name },
      requestOptions,
    )
  }

  pastes(slug: string, options?: { cursor?: string } & RequestOptions) {
    const query =
      options?.cursor === undefined ? "" : `?${new URLSearchParams({ cursor: options.cursor })}`
    return this.transport.request<Page<Paste>>(
      `collections/${encodeSegment(slug)}/pastes${query}`,
      "GET",
      undefined,
      options,
    )
  }

  async *iteratePastes(
    slug: string,
    options?: { cursor?: string } & RequestOptions,
  ): AsyncGenerator<Paste, void, undefined> {
    let cursor = options?.cursor
    const seenCursors = new Set<string>()
    while (true) {
      const page = await this.pastes(slug, { ...options, cursor })
      for (const paste of page.pastes) {
        yield paste
      }
      if (!page.nextCursor || seenCursors.has(page.nextCursor)) break
      seenCursors.add(page.nextCursor)
      cursor = page.nextCursor
    }
  }
}

export class EnvResource {
  constructor(private readonly transport: Transport) {}

  list(requestOptions?: RequestOptions) {
    return this.transport.request<{ groups: EnvGroupSummary[] }>(
      "env",
      "GET",
      undefined,
      requestOptions,
    )
  }

  get(group: string, requestOptions?: RequestOptions) {
    return this.transport.request<{ group: EnvGroup }>(
      `env/${encodeSegment(group)}`,
      "GET",
      undefined,
      requestOptions,
    )
  }

  // With `revision`, the instance answers 412 and changes nothing once the group moved past it.
  write(group: string, variables: EnvVariable[], options: WriteEnvGroupOptions = {}) {
    const { revision, ...requestOptions } = options
    return this.transport.request<{ group: EnvGroup }>(
      `env/${encodeSegment(group)}`,
      "PUT",
      {
        variables,
        ...(revision === undefined ? {} : { revision }),
      },
      requestOptions,
    )
  }

  delete(group: string, requestOptions?: RequestOptions) {
    return this.transport.request<{ ok: true }>(
      `env/${encodeSegment(group)}`,
      "DELETE",
      undefined,
      requestOptions,
    )
  }
}
