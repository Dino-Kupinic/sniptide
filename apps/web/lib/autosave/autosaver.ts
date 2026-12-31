export type AutosaveState =
  | { kind: "idle" }
  | { kind: "dirty" }
  | { kind: "blocked"; reason: string }
  | { kind: "saving" }
  | { kind: "saved"; at: number }
  | { kind: "retrying"; attempt: number; offline: boolean }
  | { kind: "error"; message: string }
  | { kind: "conflict" }

export type SaveOutcome<T> =
  { ok: true; saved?: T } | { ok: false; error: string } | { ok: false; conflict: true }

export interface Timers {
  set(callback: () => void, ms: number): unknown
  clear(handle: unknown): void
}

const realTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export interface AutosaverOptions<T> {
  initial: T
  save(value: T): Promise<SaveOutcome<T>>

  validate?(value: T): string | null
  onState(state: AutosaveState): void
  delayMs?: number
  maxWaitMs?: number

  retryDelaysMs?: number[]

  manual?: boolean

  isOffline?(): boolean
  now?(): number
  timers?: Timers
}

export class Autosaver<T> {
  private readonly options: AutosaverOptions<T>
  private readonly timers: Timers
  private readonly delayMs: number
  private readonly maxWaitMs: number
  private readonly retryDelaysMs: number[]

  private current: T
  private currentKey: string
  private savedKey: string
  private lastState: AutosaveState = { kind: "idle" }
  private lastSavedAt: number | null = null
  private conflicted = false
  private disposed = false
  private attempt = 0
  private inflight: Promise<void> | null = null

  private pendingTimers: Record<"debounce" | "maxWait" | "retry", unknown> = {
    debounce: null,
    maxWait: null,
    retry: null,
  }

  constructor(options: AutosaverOptions<T>) {
    this.options = options
    this.timers = options.timers ?? realTimers
    this.delayMs = options.delayMs ?? 1500
    this.maxWaitMs = options.maxWaitMs ?? 15_000
    this.retryDelaysMs = options.retryDelaysMs ?? [2000, 4000, 8000, 16_000, 30_000]
    this.current = options.initial
    this.currentKey = JSON.stringify(options.initial)
    this.savedKey = this.currentKey
  }

  get state() {
    return this.lastState
  }

  hasUnsavedChanges() {
    return this.currentKey !== this.savedKey
  }

  update(value: T) {
    if (this.disposed) return
    this.current = value
    this.currentKey = JSON.stringify(value)

    if (!this.hasUnsavedChanges()) {
      this.cancelTimers()

      if (this.lastState.kind !== "saving" && this.lastState.kind !== "conflict") {
        this.set(
          this.lastSavedAt === null ? { kind: "idle" } : { kind: "saved", at: this.lastSavedAt },
        )
      }
      return
    }

    if (this.conflicted) return

    if (this.options.manual) {
      this.set({ kind: "dirty" })
      return
    }

    this.clear("retry")
    this.attempt = 0
    const reason = this.options.validate?.(value) ?? null
    if (reason) {
      this.cancelTimers()
      this.set({ kind: "blocked", reason })
      return
    }

    if (this.inflight) return
    this.set({ kind: "dirty" })
    this.schedule()
  }

  async flush() {
    if (this.disposed) return true
    if (this.options.manual) return !this.hasUnsavedChanges()
    for (let round = 0; round < 3; round++) {
      if (this.inflight) await this.inflight
      if (!this.hasUnsavedChanges()) return true
      if (
        this.conflicted ||
        this.lastState.kind === "error" ||
        this.lastState.kind === "retrying" ||
        this.options.validate?.(this.current)
      )
        return false
      await this.run()
    }
    return !this.hasUnsavedChanges()
  }

  resolveConflict() {
    this.conflicted = false
    this.update(this.current)
  }

  rebase(value: T) {
    this.cancelTimers()
    this.conflicted = false
    this.attempt = 0
    this.current = value
    this.currentKey = JSON.stringify(value)
    this.savedKey = this.currentKey
    this.lastSavedAt = null
    this.set({ kind: "idle" })
  }

  markConflict() {
    if (this.disposed || this.conflicted) return
    this.conflicted = true
    this.cancelTimers()
    this.set({ kind: "conflict" })
  }

  retryNow() {
    if (this.disposed || this.conflicted || !this.hasUnsavedChanges() || this.inflight) return
    this.cancelTimers()
    void this.run()
  }

  dispose() {
    this.disposed = true
    this.cancelTimers()
  }

  private now() {
    return this.options.now?.() ?? Date.now()
  }

  private set(state: AutosaveState) {
    this.lastState = state
    if (!this.disposed) this.options.onState(state)
  }

  private clear(name: "debounce" | "maxWait" | "retry") {
    if (this.pendingTimers[name] !== null) this.timers.clear(this.pendingTimers[name])
    this.pendingTimers[name] = null
  }

  private cancelTimers() {
    this.clear("debounce")
    this.clear("maxWait")
    this.clear("retry")
  }

  private schedule() {
    this.clear("debounce")
    this.pendingTimers.debounce = this.timers.set(() => {
      this.pendingTimers.debounce = null
      void this.run()
    }, this.delayMs)

    if (this.pendingTimers.maxWait === null) {
      this.pendingTimers.maxWait = this.timers.set(() => {
        this.pendingTimers.maxWait = null
        void this.run()
      }, this.maxWaitMs)
    }
  }

  private run(): Promise<void> {
    this.cancelTimers()
    if (this.inflight) return this.inflight
    if (this.disposed || this.options.manual || this.conflicted || !this.hasUnsavedChanges())
      return Promise.resolve()

    const reason = this.options.validate?.(this.current) ?? null
    if (reason) {
      this.set({ kind: "blocked", reason })
      return Promise.resolve()
    }

    const sent = this.current
    const sentKey = this.currentKey
    this.set({ kind: "saving" })
    this.inflight = (async () => {
      let outcome: SaveOutcome<T>
      try {
        outcome = await this.options.save(sent)
      } catch {
        this.attempt += 1
        this.set({
          kind: "retrying",
          attempt: this.attempt,
          offline: this.options.isOffline?.() ?? false,
        })
        const wait =
          this.retryDelaysMs[Math.min(this.attempt, this.retryDelaysMs.length) - 1] ?? 30_000
        this.pendingTimers.retry = this.timers.set(() => {
          this.pendingTimers.retry = null
          void this.run()
        }, wait)
        return
      }

      this.attempt = 0
      if (outcome.ok) {
        this.lastSavedAt = this.now()
        this.savedKey =
          outcome.saved === undefined || outcome.saved === null
            ? sentKey
            : JSON.stringify(outcome.saved)
        if (this.hasUnsavedChanges()) {
          const next = this.options.validate?.(this.current) ?? null
          if (next) this.set({ kind: "blocked", reason: next })
          else {
            this.set({ kind: "dirty" })
            this.schedule()
          }
        } else {
          this.set({ kind: "saved", at: this.lastSavedAt })
        }
      } else if ("conflict" in outcome) {
        this.conflicted = true
        this.set({ kind: "conflict" })
      } else {
        this.set({ kind: "error", message: outcome.error })
      }
    })().finally(() => {
      this.inflight = null
    })
    return this.inflight
  }
}
