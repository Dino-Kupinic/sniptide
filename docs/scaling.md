# Operate a Sniptide instance

Start with one app process and one PostgreSQL database. Use the instance metrics to decide
whether to adjust connection limits, provision more storage or add replicas. For installation
and upgrades, see [Self-hosting](../apps/docs/content/docs/self-hosting/index.mdx).

## Read paths

Lists return ten summaries without file bodies. Adjacent navigation uses a cursor containing
sort value and UUID; numbered jumps still use OFFSET. Access filters are applied on every query.
Malformed or mismatched cursors fall back to numbered pagination. The list groups the authorized rows by language once to produce both the language options and
the exact overall total. Filtered lists issue a separate matching count. These aggregates still
scan the authorized scope,
while language filtering uses the database-maintained first-language projection. List summaries
and trash totals use stored byte totals without reading file contents. The file trigger maintains
both fields for every writer, including older app versions. Substring title/slug search uses ILIKE with literal wildcards
escaped and pg_trgm GIN indexes. Very short search terms may still scan many rows.

Sidebar, collection, and owned-detail reads use React request memoization. Detail metadata reads
only the title. Revision messages are paged in groups of twenty. Daily chart rows retain 90 days
by default (minimum 60); lifetime view totals remain intact. Revision messages are retained.

Highlighting caches derived tokens by content hash, grammar, and renderer version. Callers authorize
and read current content before using it. Each process has a ten-minute LRU cache, at most 1,024
entries, and a default 32 MiB serialized-token budget. Actual heap use is larger than serialized
size and must be monitored. Files over 200,000 UTF-8 bytes or 2,000 lines, and token payloads over
1 MiB, render as plain text. This cache is disposable and needs no replica coordination.

Files of 2 KiB or more also keep their result in the `highlight_cache` table, so a restart or
another replica doesn't tokenize them again. A row is found by a hash of the grammar and the code
and holds run lengths and colour numbers, never the code itself. Read pages decode cached rows
directly into compact syntax run strings without allocating intermediate token arrays. The cleanup
run removes rows after 30 days, and the next view rebuilds them.

In production, anonymous public and unlisted `GET`/`HEAD /<slug>`, `/<slug>/embed` and
`/<slug>/raw` responses use a bounded in-process HTTP fast-path (`lib/http-fast-path.ts`,
`lib/pastes/read-cache.ts`) inside request admission and telemetry. Verified anonymous 200
responses are stored with pre-compressed Brotli and gzip payloads plus weak `ETag` validators
(answering `304 Not Modified` with zero body bytes when `If-None-Match` matches). Entries have a
5-second TTL clamped to paste expiry, cap total cached HTML at 16 MiB (256 slugs, 512 KiB per
entry), bypass whenever session or unlock cookies, query strings, router headers or
non-HTML/Markdown accepts are present, coalesce concurrent misses per key so a TTL expiry triggers
one render rather than a stampede, and evict immediately on mutations in the same process. Cold
unhighlighted share pages still stream immediately through React Suspense while warming the
in-process run cache; once highlighted, subsequent views render single-pass HTML and enter the
fast-path cache. Immutable `/_next/static/*` assets are pre-compressed once at Brotli quality 9
and gzip level 6 into a 32 MiB / 256-entry LRU (`lib/http-fast-path-static.ts`) with `ETag`/`304`
support, and `/<slug>/preview` PNG cards coalesce concurrent renders and cache in a 64-slug /
8 MiB / 5-second LRU with `ETag`/`304` and unified slug invalidation. Server-rendered code views
pass compact syntax run strings to the client viewer (`CodeBlock`) and draw line numbers with CSS
counters, keeping HTML and RSC payloads small without duplicating highlighted markup. Next.js
route modules load on demand (`experimental.preloadEntriesOnStart: false`) rather than preloading
every route at startup, keeping idle heap usage and cold-start blocking lower.

## Storage and write behavior

The defaults are 100 MiB of current UTF-8 file content and 1,000 pastes per account. Trash counts
until permanent deletion. Settings show these measured bytes rather than a placeholder. The quota does
not represent total physical database size: revision messages, indexes, metadata and daily views
also consume space. Monitor `database.bytes` and provision disk headroom separately.

Create/edit transactions lock the owning user row before checking quotas, serializing writers for
that account across replicas. Initial file and revision inserts, plus revision snapshot inserts
with 20-snapshot pruning, run as consolidated writable CTE statements. Multi-file edits lock the
user row and load prior file rows together, then diff existing `paste_file` rows in place so
unchanged files write nothing and modified files update in place instead of deleting and
reinserting all rows. File changes maintain `paste.bytes` and `paste.first_language` through a
database trigger (skipping no-op updates when totals and first language already match), including
writes from an older container during rollout. Existing accounts above quota keep read access and
can delete or shrink content; new or growing content is rejected. Older app versions maintain byte
accounting but do not enforce quotas, so complete the rolling deployment promptly.

Ordinary views commit an immutable pending visit before returning content, while anonymous cached
fast-path views aggregate per `(paste_id, day)` in memory and apply in the same one-second batch
drain. A worker drains up to 500 pending rows plus buffered fast-path counts once per second under
an advisory lock, updating all touched pastes, daily view rows and milestone notifications in
batched statements; a failed transaction rolls back and restores buffered counts for retry. Counts
and milestone notifications are eventually applied, including accepted visits whose paste is
subsequently trashed or moderated. Permanent deletion cascades. Burn-after-read claims, counters
and notifications remain synchronous and atomic.

Token authentication caches valid bearer tokens in a bounded in-process LRU (4,096 entries, 5-second
TTL clamped to token expiry) and evicts immediately on revocation, OAuth grant rotation, account
suspension, account deletion, or demo reset, propagating revocations and suspensions across
processes over Postgres `LISTEN/NOTIFY` (`sniptide_auth_revoke`). Verified `GET`/`HEAD` responses
on `/api/v1/pastes`, `/api/v1/pastes/:id`, `/api/v1/collections`, and
`/api/v1/collections/:slug/pastes` are cached per owner in a bounded LRU (`lib/api/read-cache.ts`,
`lib/http-fast-path-api.ts`: 256 owners, 64 entries per owner, 16 MiB total, 5-second TTL clamped
to earliest paste expiry) with single-flight miss coalescing per `(owner, key)`, pre-compressed
Brotli/gzip payloads, weak `ETag`/`304` validation, RFC `RateLimit`/`RateLimit-Policy` headers,
`429` enforcement, and immediate per-owner eviction on any paste, collection, moderation, or
revocation event. Token requests count in memory (`lib/api/meter.ts`): the token's rate limit, the
account's daily usage, the token's last-used time and reads of a paste. Each process writes its
counts in one transaction a second, so a token API read commits nothing. The first request for a
token in a window asks the database, and each write returns what all processes have counted. A
token can pass its limit by what other processes admit within a second; graceful `SIGTERM`/`SIGINT`
shutdown flushes buffered visits, paste events, token meters, and public rate-limit counters
before exiting (bounded by a 3-second deadline), while a hard crash (`SIGKILL`) can lose up to a
second of buffered counts. A failed write keeps its counts for the next one and logs
`meter_flush_failed`.

The worker samples capped backlog and oldest age after every pass, even when another replica holds
the drain lock. Drain failure, backlog at 10,000 or oldest age above 30 seconds causes early dynamic
HTTP admission to return 503 until recovery. These per-process samples permit overshoot between
samples and do not impose a hard global disk limit. Queue rows survive app restarts.

## Connection and execution budgets

Node HTTP admission bounds dynamic requests before Next renders them. Defaults admit 64 normal
requests, two health/metrics requests, and 128 live-update streams in a separate finite lane.
Live streams use normal DB capacity. Only exact existing immutable static asset paths bypass
this gate. Exhaustion returns a small private/no-store 503 with Retry-After: 1. Unknown routes,
prefetches, Server Actions and RSC requests count toward admission.

Database admission caps actual executions at pool capacity and retains a transaction permit through
commit or rollback. The default pool of ten reserves one execution each for probes and maintenance;
pools of one or two share the total cap. A bounded FIFO holds up to 64 additional submissions.
Disconnected requests lose queued work, while already-running driver work keeps its permit until
settlement. Responses that have already streamed headers cannot change their status; late refusals
are separately measured. Observe lateDatabaseRejected when tuning limits for real traffic.

All settings below are runtime environment variables except the deployment build settings.
Invalid integer settings fail explicitly. The account limits count only current paste content, so
older revisions (the newest 20 per paste keep a copy) add to the real database size. Size the pool from the database's usable connection
budget, not from traffic alone:

`maximum app connections = app processes (including overlapping releases) × (DATABASE_POOL_SIZE + 1)`

The extra connection is the dedicated live-update listener, opened when live updates are used.
Probes and maintenance share the configured pool. Reserve additional connections for migrations,
backups, monitoring, and administration. Two replicas with ten pool connections and one listener
each need twenty-two normally and forty-four while both releases overlap.
Transaction-acquisition duration includes pool queueing and BEGIN; individual query durations
include queueing, SQL execution, and result mapping. PostgreSQL deadlines limit SQL execution and
lock waits, not the entire HTTP request or pool queue. Configure the reverse proxy's request
and upstream deadlines to suit the service, and alert on request latency and acquisition waits.

| Setting | Default | Purpose |
| --- | --- | --- |
| DATABASE_POOL_SIZE | 20 | Connections per process |
| HTTP_ADMISSION_LIMIT | 64 | Active normal dynamic HTTP requests |
| PROBE_ADMISSION_LIMIT | 2 | Active health/metrics HTTP requests |
| LIVE_ADMISSION_LIMIT | 128 | Active live-update streams |
| DATABASE_PROBE_RESERVE | 1 | Probe execution capacity |
| DATABASE_MAINTENANCE_RESERVE | 1 | Maintenance execution capacity |
| DATABASE_ADMISSION_QUEUE_LIMIT | 64 | Waiting DB submissions; zero disables waiting |
| VISIT_DRAIN_BATCH_SIZE | 500 | Maximum ordinary visits consumed per tick |
| VISIT_QUEUE_MAX_LAG_MS | 30000 | Oldest pending age before pressure |
| VISIT_QUEUE_MAX_BACKLOG | 10000 | Sampled backlog threshold |
| DATABASE_CONNECT_TIMEOUT_SECONDS | 10 | Opening a database connection |
| DATABASE_IDLE_TIMEOUT_SECONDS | 20 | Retire idle connections |
| DATABASE_MAX_LIFETIME_SECONDS | 1800 | Recycle connections |
| DATABASE_STATEMENT_TIMEOUT_MS | 10000 | SQL execution deadline |
| DATABASE_LOCK_TIMEOUT_MS | 3000 | Lock wait deadline |
| DATABASE_IDLE_TRANSACTION_TIMEOUT_MS | 15000 | Abandoned transaction deadline |
| ACCOUNT_STORAGE_BYTES | 100MB | Per-account current-content budget; a size, bytes, or `unlimited` |
| ACCOUNT_PASTE_LIMIT | 1000 | Per-account paste count, including trash; a number or `unlimited` |
| VIEW_HISTORY_RETENTION_DAYS | 90 | Retained daily chart history |
| ANALYTICS_RETENTION_DAYS | 180 | Retained daily analytics rollups (at least 180) |
| PURGE_BATCH_SIZE | 500 | Maximum deletions per table in each transaction |
| PURGE_TIME_BUDGET_MS | 2000 | Time between batches before ending a cleanup run |
| ANALYTICS_ROLLUP_TIME_BUDGET_MS | 2000 | Time between committed analytics days or pruning batches before ending a run |
| NOTIFICATION_EMAIL_CONCURRENCY | 2 | Concurrent notification deliveries per process, from 1 to 10 |
| HIGHLIGHT_CACHE_BYTES | 33554432 | Serialized tokens per process; zero disables retention |
| SLOW_QUERY_MS | 500 | Threshold for slow-query log events |
| REQUEST_LOG | all | Requests that get a log line: `all`, `errors` or `off` |
| METRICS_TOKEN | unset | Operator bearer token for metrics and explicit maintenance execution |

Cleanup runs at startup and hourly. Transactions commit between batches and use a shared advisory
lock and SKIP LOCKED. One batch can exceed the run budget up to SQL deadlines; cascaded child rows
are not bounded by the parent batch size. A trash visit removes at most 500 old pastes and excludes
older trash pending cleanup. Trash and expired pastes are permanently removed after 30 days;
daily views and stale rate-limit records are also pruned. Increasing the batch size is a measured
operational choice, not a substitute for finding slow cascades or blocked transactions.

## Analytics

Each counted visit, raw read and code copy is one row in `paste_event`, buffered in memory and
flushed once a second (or at 4,000 queued events) in a single batched insert against existing
pastes (`lib/pastes/events.ts`); a failed write is logged and never fails the read. A job inside each process
folds the rows into `paste_stats_day` and `paste_breakdown_day` every 15 minutes under an advisory
lock, so replicas don't duplicate the work. It recomputes only days after the last finalized day,
replacing their rows, so a repeated or interrupted run is safe. Rows are deleted once their day is
finalized and more than two days old; the Analytics page reads days that aren't finalized yet
straight from `paste_event`, so its figures never wait for the job. Expect `paste_event` to hold
about three days of traffic, one row per hit; if it grows past that the job is failing (look for
`maintenance_job` with `name: analytics` and `outcome: failed` in the logs or job status in the metrics). Rollup rows are removed
after `ANALYTICS_RETENTION_DAYS` by the cleanup run.

## Telemetry

Set METRICS_TOKEN to a long random value and scrape GET /api/metrics using an Authorization bearer
header. The response is private/no-store; without a configured token the endpoint returns 404.
Keep the endpoint behind your normal access controls. It returns per-process latency histograms,
query counts/errors, transaction acquisition, memory, CPU time, event-loop delay, last cleanup
progress, database size/connections/lock waiters, and stale-paste backlog. Scrape every replica;
metrics are cumulative since process start and reset on restart. Histogram buckets are disjoint,
so aggregate buckets before deriving percentiles. CPU time is cumulative; derive utilization
from deltas. Event-loop delay percentiles cover process lifetime.

Structured request logs include normalized routes (no slugs, ids or query strings; each token
API and MCP route has its own name, and unknown paths under `/api` share `/api/*`), status, duration,
observed query count/time, and Content-Length when provided. Streaming responses often lack that
header; use proxy response-byte metrics for complete payload measurements. Slow-query logs omit
SQL and bound values. Drizzle fluent, prepared and relational queries, plus raw tagged/unsafe queries and transactions,
are observed and admitted. Raw connection reservation and raw stream/cursor methods are refused;
LISTEN keeps its pre-existing dedicated connection behavior. Route instrumentation
uses Node HTTP request events, as does trusted-peer capture; an alternate server requires its own
request hook. Protect logs and metrics like operational data.

Alert on repeated SQL deadlines, rising transaction acquisition or lock waits, increasing 5xx
rates, event-loop delay, heap pressure, and purge backlog that grows across hourly runs. A backlog
with `exhausted: false` means the cleanup budget ended or another process held the lock; use
fleet-wide progress when diagnosing it. Request/query histograms and proxy metrics should supply
p95/p99 latency and traffic volume.

## Run and observe maintenance

Web startup schedules purge hourly, analytics every 15 minutes, and usage reconciliation and
notification email every minute. All run immediately on startup; email is disabled without
SMTP and an app URL. Each job retains its database locks, leases, batching, and retries.
Purge also attempts expiry notifications even when cleanup fails.

To run one bounded attempt independently of startup timers, send an authenticated POST:

```sh
curl --fail-with-body -X POST \
  -H "Authorization: Bearer $METRICS_TOKEN" \
  https://your-instance.example/api/jobs/purge
```

The job names are `purge`, `analytics`, `usage`, and `email`. Treat `METRICS_TOKEN` as an operator
credential that permits maintenance writes. An unset token disables both operations endpoints;
a wrong token returns 401. GET never starts a job. The response returns a run ID and outcome.
`completed` means that attempt finished, `contended` means another worker held the task's lock,
and `disabled` means email is not configured. A second invocation of the same job in this process
returns `busy` with HTTP 409. Failed attempts return HTTP 500 with a safe failure code. Email
retry or permanent-delivery failures count as a failed attempt, while retaining existing retries.

`GET /api/metrics` includes `maintenanceJobs` with last success, last failure, current running
state, and the latest attempt outcome for each job. Contention and failure do not advance the
success timestamp. A job is overdue when no successful attempt completes for two intervals,
counted from process observation if it has never succeeded. Disabled jobs are not overdue.
Successful batches can leave backlog, so continue checking task-specific progress and counters.

Status is per process and resets on restart. Scrape every replica and retain metrics and
structured `maintenance_job` logs in your monitoring system for history across restarts. A
restart resumes normal scheduling; existing coordination and resumable batches handle
interrupted work. Email retains its at-least-once delivery and claim-lease behavior.
A stopped web process cannot run timers; an external scheduler can POST to a live instance.
No separate worker service or additional runtime is required.

## Migration and rollout

Back up the database before upgrading. Review the release notes for migrations that can block
writes. See [Upgrading](../apps/docs/content/docs/self-hosting/upgrading.mdx) for how to check
the deployment and recover after a failed upgrade.

Build once and deploy the exact image to every replica of a release. Pass the commit SHA as the
DEPLOYMENT_VERSION build argument (it sets Next deploymentId). For separate builds that must share
Server Actions, supply the same stable build-time key using BuildKit secret `server_actions_key`:

```sh
# The secret file contains an AES key encoded as base64 (e.g. 32 random bytes).
docker build --build-arg DEPLOYMENT_VERSION=<commit-sha> \
  --secret id=server_actions_key,src=/secure/server-actions-key \
  -t sniptide:<commit-sha> .
```

Keep the key out of source control, build arguments, and logs. The resulting image contains the
compiled server action key and must remain private to trusted operators. Runtime-only key changes
do not change an already-built artifact. Coordinate key rotation as a release; expect open old
clients to refresh. Without a supplied key, Next generates one per build; replicas of the same
image still share it. Compose accepts DEPLOYMENT_VERSION as a build argument. Drain old instances,
retain the previous image for rollback, and verify readiness through /api/health.
