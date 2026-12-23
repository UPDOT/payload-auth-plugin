import type { OAuthProfileInput, OAuthProfileMapping } from "../../types.js"
import { isReservedSignupField, SCALAR_FIELD_TYPES } from "./signup.js"

type ScalarValue = string | number | boolean | null

type DeclaredField = {
  type: string
  hidden?: unknown
  virtual?: unknown
  hasMany?: unknown
  options?: unknown
}

// On top of the names that sign-up reserves.
const RESERVED = new Set([
  "claims",
  "admin",
  "isadmin",
  "superadmin",
  "issuperadmin",
  "recoverytoken",
])

const isReserved = (name: string): boolean => {
  const plain = name.replace(/_/g, "").toLowerCase()
  return (
    isReservedSignupField(name) ||
    isReservedSignupField(plain) ||
    RESERVED.has(plain)
  )
}

/** Fields whose value sits at the top level of the user document. */
const topLevelFields = (
  fields: unknown,
  found = new Map<string, DeclaredField>(),
): Map<string, DeclaredField> => {
  for (const field of Array.isArray(fields) ? fields : []) {
    if (!field || typeof field !== "object") continue
    if (typeof field.name === "string") {
      found.set(field.name, field)
    } else {
      topLevelFields(field.fields, found)
      topLevelFields(field.tabs, found)
    }
  }
  return found
}

const optionValues = (options: unknown): unknown[] =>
  Array.isArray(options)
    ? options.map((option) =>
        option && typeof option === "object" ? option.value : option,
      )
    : []

const rejectionReason = (
  name: string,
  field: DeclaredField | undefined,
): string | null => {
  if (isReserved(name)) {
    return "is reserved and cannot be filled from a provider profile"
  }
  if (!field) return "is not a top-level field of the users collection"
  if (field.hidden) return "is hidden"
  if (field.virtual) return "is virtual and is not stored"
  if (!SCALAR_FIELD_TYPES.has(field.type)) {
    return `has the type "${field.type}", which cannot hold a single value`
  }
  if (field.hasMany) return "must hold a single value"
  return null
}

const accepts = (field: DeclaredField, value: unknown): boolean => {
  if (value === null) return true
  switch (field.type) {
    case "number":
      return Number.isFinite(value)
    case "checkbox":
      return typeof value === "boolean"
    case "select":
    case "radio":
      return optionValues(field.options).includes(value)
    default:
      return typeof value === "string"
  }
}

/** Checks the option at startup, so that a wrong field name is found early. */
export const validateOAuthProfileMapping = (
  mapping: OAuthProfileMapping | undefined,
  fields: unknown,
): void => {
  if (mapping === undefined) return
  if (
    !mapping ||
    !Array.isArray(mapping.fields) ||
    typeof mapping.map !== "function"
  ) {
    throw new Error(
      "oauthProfile needs a `fields` array and a `map` function.",
    )
  }
  const declared = topLevelFields(fields)
  for (const name of mapping.fields) {
    const reason = rejectionReason(String(name), declared.get(name))
    if (reason) {
      throw new Error(`oauthProfile field "${String(name)}" ${reason}.`)
    }
  }
}

/**
 * Runs the mapper and returns the values to save. Nothing is saved unless every
 * value is valid. Errors name the field but never contain provider data.
 */
export const mapOAuthProfile = (
  mapping: OAuthProfileMapping,
  fields: unknown,
  input: OAuthProfileInput,
): Record<string, ScalarValue> => {
  let output: unknown
  try {
    output = mapping.map(input)
  } catch {
    throw new Error("oauthProfile.map threw an error.")
  }
  const prototype =
    output && typeof output === "object" ? Object.getPrototypeOf(output) : false
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error("oauthProfile.map must return a plain object, not a promise.")
  }
  const declared = topLevelFields(fields)
  const patch: Record<string, ScalarValue> = {}
  for (const [name, value] of Object.entries(output as object)) {
    const field = declared.get(name)
    if (
      !field ||
      !mapping.fields.includes(name) ||
      rejectionReason(name, field)
    ) {
      throw new Error(
        "oauthProfile.map returned a field that is not listed in `fields`.",
      )
    }
    if (value === undefined) continue
    if (!accepts(field, value)) {
      throw new Error(
        `oauthProfile.map returned an invalid value for "${name}".`,
      )
    }
    patch[name] = value
  }
  return patch
}
