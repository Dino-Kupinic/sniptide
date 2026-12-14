const MAX_WIDTH = 1200
const PASS_THROUGH = new Set(["image/png", "image/jpeg", "image/gif"])

export type UploadedImage = { url: string; width: number; height: number }

export type UploadFailure =
  "notFound" | "alreadySent" | "tooLarge" | "unsupported" | "signedOut" | "failed"

export class UploadError extends Error {
  constructor(readonly code: UploadFailure) {
    super(code)
  }
}

export function isImageFile(file: File) {
  return file.type.startsWith("image/")
}

export function altFromName(name: string) {
  const stem = name
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return stem.replace(/[[\]]/g, "") || "Image"
}

async function prepare(file: File): Promise<Blob> {
  if (file.type === "image/gif") return file
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) throw new UploadError("unsupported")
  try {
    if (PASS_THROUGH.has(file.type) && bitmap.width <= MAX_WIDTH) return file
    const scale = Math.min(1, MAX_WIDTH / bitmap.width)
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const context = canvas.getContext("2d")
    if (!context) throw new UploadError("unsupported")
    const type =
      file.type === "image/png" || file.type === "image/webp" ? "image/png" : "image/jpeg"
    if (type === "image/jpeg") {
      context.fillStyle = "#ffffff"
      context.fillRect(0, 0, canvas.width, canvas.height)
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.86))
    if (!blob) throw new UploadError("unsupported")
    return blob
  } finally {
    bitmap.close()
  }
}

export async function uploadImage(broadcastId: string, file: File): Promise<UploadedImage> {
  const blob = await prepare(file)
  const form = new FormData()
  form.set("broadcastId", broadcastId)
  form.set("file", blob, file.name)
  const response = await fetch("/api/images", { method: "POST", body: form }).catch(() => null)
  if (!response) throw new UploadError("failed")
  const result = (await response.json().catch(() => null)) as
    ({ ok: true } & UploadedImage) | { ok: false; error: UploadFailure } | null
  if (result?.ok) return { url: result.url, width: result.width, height: result.height }

  if (response.status === 413) throw new UploadError("tooLarge")
  throw new UploadError(result?.ok === false ? result.error : "failed")
}
