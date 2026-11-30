# Sniptide JavaScript and TypeScript SDK

Use Sniptide from Node.js scripts, developer tools, and server applications. The official SDK provides typed access to snippets, collections, environment variable groups, batch creates, and account usage through the Sniptide REST API.

## Install

```sh
npm install @sniptide/sdk
```

Requires Node.js 18 or later. The package uses ES modules, includes TypeScript declarations, and has no runtime dependencies.

## Connect your account

Create a personal API token in [Sniptide Settings](https://app.sniptide.com/settings) with the scopes your application needs. Read operations require `read`; creating or changing data requires `write`. Keep tokens on the server and out of browser bundles and source control.

```ts
import { SniptideClient } from "@sniptide/sdk"

const client = new SniptideClient({ token: process.env.SNIPTIDE_TOKEN! })
const page = await client.pastes.list({ limit: 20 })

const { paste } = await client.pastes.create(
  {
    title: "Hello from the SDK",
    files: [{ name: "hello.ts", content: 'console.log("hello")' }],
  },
  { idempotencyKey: crypto.randomUUID() },
)
```

## Available operations

| Area | Methods |
| --- | --- |
| Snippets | `pastes.list`, `pastes.iterate`, `pastes.get`, `pastes.create`, `pastes.update`, `pastes.updateSettings`, `pastes.trash` |
| Collections | `collections.list`, `collections.create`, `collections.pastes`, `collections.iteratePastes` |
| Environment variables | `env.list`, `env.get`, `env.write`, `env.delete` |
| Account and batch | `me`, `usage`, `batch` |

Methods return the API's JSON envelopes. For example, `pastes.get` returns `{ paste }`, and `pastes.list` and `collections.pastes` return pages with a `nextCursor` when more results are available. Use `pastes.iterate` or `collections.iteratePastes` to stream every page automatically:

```ts
for await (const paste of client.pastes.iterate({ q: "retry", limit: 100 })) {
  console.log(paste.slug, paste.title)
}
```

`env.write` replaces a group's variables and accepts `{ revision }` for optimistic concurrency checks. Environment group reads and writes return values that may contain secrets. Listing groups returns counts without exposing values.

Legacy flat methods (`listPastes`, `readPaste`, `createPaste`, etc.) and the positional constructor (`new SniptideClient(token, baseUrl, fetcher, maxResponseBytes)`) remain supported for backwards compatibility.

## Self-hosted instances and options

```ts
const client = new SniptideClient({
  token: process.env.SNIPTIDE_TOKEN!,
  baseUrl: "https://snippets.example.com",
  timeoutMs: 15_000,
  maxResponseBytes: 16 * 1024 * 1024,
})
```

HTTPS is required except on loopback addresses. Redirects are rejected. Requests time out after 30 seconds by default, and the response-size limit defaults to 64 MiB. Every method also accepts per-request `{ signal, timeoutMs }` options.

## Errors and retries

```ts
import { SniptideError } from "@sniptide/sdk"

try {
  await client.me()
} catch (error) {
  if (error instanceof SniptideError) {
    console.error(error.status, error.code, error.retryAfterSeconds, error.resolution)
  }
  throw error
}
```

The SDK does not retry requests automatically. `pastes.create` and `collections.create` accept `{ idempotencyKey }` to prevent duplicate creates on retry, and `batch` sends up to 20 keyed create operations in one request.

See the [SDK documentation](https://docs.sniptide.com/sdks/javascript) and [source repository](https://github.com/Dino-Kupinic/sniptide/tree/main/packages/sdk) for more details.

## License

[MIT](LICENSE).
