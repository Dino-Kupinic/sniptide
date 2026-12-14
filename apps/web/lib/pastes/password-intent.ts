export type PasswordField = string | null

export type PasswordIntent =
  { kind: "keep" } | { kind: "remove" } | { kind: "set"; password: string }

export function passwordIntent(field: PasswordField): PasswordIntent {
  if (field === null) return { kind: "remove" }
  if (field === "") return { kind: "keep" }
  return { kind: "set", password: field }
}

export function passwordField(intent: PasswordIntent): PasswordField {
  switch (intent.kind) {
    case "remove":
      return null
    case "keep":
      return ""
    case "set":
      return intent.password
  }
}

export function storedPasswordField(hasPassword: boolean): PasswordField {
  return passwordField(hasPassword ? { kind: "keep" } : { kind: "remove" })
}
