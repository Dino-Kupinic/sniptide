# Sniptide Python SDK

Use Sniptide from Python scripts, command-line tools, and server applications. The official SDK provides typed access to code snippets, collections, environment variable groups, batch creates, and account usage through the Sniptide REST API.

The client is synchronous, ships with `TypedDict` definitions and a `py.typed` marker, uses only the Python standard library, and has no runtime dependencies. Requires Python 3.9 or later.

## Install

```sh
python -m pip install sniptide
```

## Connect your account

Create a personal API token in [Sniptide Settings](https://app.sniptide.com/settings) with the scopes your application needs. Read operations require `read`; creating or changing data requires `write`. Keep tokens out of source control and logs.

```python
import os
import uuid
from sniptide import SniptideClient

client = SniptideClient(os.environ["SNIPTIDE_TOKEN"])
page = client.pastes.list(limit=20)

created = client.pastes.create(
    {
        "title": "Hello from the Python SDK",
        "files": [{"name": "hello.py", "content": 'print("hello")'}],
    },
    idempotency_key=str(uuid.uuid4()),
)
paste = created["paste"]
```

## Available operations

| Area | Methods |
| --- | --- |
| Snippets | `pastes.list`, `pastes.iter`, `pastes.get`, `pastes.create`, `pastes.update`, `pastes.update_settings`, `pastes.trash` |
| Collections | `collections.list`, `collections.create`, `collections.pastes`, `collections.iter_pastes` |
| Environment variables | `env.list`, `env.get`, `env.write`, `env.delete` |
| Account and batch | `me`, `usage`, `batch` |

Methods return the API's JSON envelopes as Python dictionaries. For example, `pastes.get` returns a dictionary containing `paste`, and `pastes.list` and `collections.pastes` return pages with a `nextCursor` when more results are available. Use `pastes.iter` or `collections.iter_pastes` to walk every page automatically:

```python
for paste in client.pastes.iter(q="retry", limit=100):
    print(paste["slug"], paste["title"])
```

`env.write` replaces a group's variables and accepts `revision=` for optimistic concurrency checks. Environment group reads and writes return values that may contain secrets. Listing groups returns counts without exposing values.

Legacy flat methods (`list_pastes`, `read_paste`, `create_paste`, etc.) remain supported for backwards compatibility.

## Self-hosted instances

Set `base_url` to your instance URL. A path prefix is supported.

```python
client = SniptideClient(
    os.environ["SNIPTIDE_TOKEN"],
    base_url="https://snippets.example.com",
    timeout=30,
    max_response_bytes=64 * 1024 * 1024,
)
```

HTTPS is required except on loopback addresses. Redirects are rejected. The default request timeout is 30 seconds, and every method accepts a per-request `timeout=` override. The response-size limit defaults to 64 MiB; `max_response_bytes` must be a positive integer.

## Errors and retries

```python
from sniptide import SniptideError

try:
    client.me()
except SniptideError as error:
    print(error.status, error.code, error.retry_after_seconds, error.resolution)
    raise
```

The SDK does not retry requests automatically. `pastes.create` and `collections.create` accept an optional `idempotency_key` argument to prevent duplicate creates on retry, and `batch` sends up to 20 keyed create operations in one request.

See the [SDK documentation](https://docs.sniptide.com/sdks/python) and [source repository](https://github.com/Dino-Kupinic/sniptide/tree/main/packages/sdk-python) for more details.

## License

This package is licensed under the [MIT License](https://github.com/Dino-Kupinic/sniptide/blob/main/packages/sdk-python/LICENSE).
