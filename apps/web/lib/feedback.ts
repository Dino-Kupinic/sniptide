import { toast } from "@sniptide/ui/components/toast"

export async function copyText(
  text: string,
  messages: { success: string; error: string },
): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(messages.success)
    return true
  } catch {
    toast.error(messages.error)
    return false
  }
}

export async function runAction<T>(
  action: () => Promise<T>,
  messages: { success?: string; error: string },
): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    const value = await action()
    if (typeof value === "object" && value !== null && "ok" in value && value.ok === false) {
      const message = "error" in value && typeof value.error === "string" ? value.error : null
      toast.error(message ?? messages.error)
      return { ok: false }
    }
    if (messages.success) toast.success(messages.success)
    return { ok: true, value }
  } catch {
    toast.error(messages.error)
    return { ok: false }
  }
}
