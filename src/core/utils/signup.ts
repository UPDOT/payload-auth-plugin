import type { PasswordProviderConfig } from "../../types.js"

const DEFAULT_SIGNUP_FIELDS = [
  "name",
  "firstName",
  "lastName",
  "first_name",
  "last_name",
  "displayName",
] as const

export const SCALAR_FIELD_TYPES = new Set([
  "text",
  "textarea",
  "number",
  "checkbox",
  "select",
  "radio",
  "date",
])

const PROTOTYPE_KEYS = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "__definegetter__",
  "__definesetter__",
  "__lookupgetter__",
  "__lookupsetter__",
])

const RESERVED_SIGNUP_FIELDS = new Set([
  // identity and system fields
  "id",
  "_id",
  "email",
  "username",
  "sub",
  "uuid",
  "user",
  "userid",
  "user_id",
  "createdat",
  "updatedat",
  // auth fields
  "password",
  "hashedpassword",
  "hashsalt",
  "hashiterations",
  "salt",
  "hash",
  "loginattempts",
  "lockuntil",
  "loginexpiration",
  "apikey",
  "apikeyindex",
  "enableapikey",
  "hasapikey",
  "auth",
  "authentication",
  "secret",
  "credentials",
  "credential",
  "passkey",
  "otp",
  "totp",
  "mfa",
  "twofactor",
  "2fa",
  // role and permission fields
  "role",
  "roles",
  "permission",
  "permissions",
  "privilege",
  "privileges",
  "access",
  "acl",
  "scope",
  "scopes",
  // verification fields
  "verified",
  "_verified",
  "isverified",
  "is_verified",
  "emailverified",
  "email_verified",
  "phoneverified",
  "phone_verified",
  "verifiedat",
  "verification",
  "verificationcode",
  "verificationhash",
  "verificationtoken",
  "verificationtokenexpire",
  "verificationkind",
  "_verificationtoken",
  // session fields
  "session",
  "sessions",
  "sid",
  "_sid",
  "sessionid",
  "session_id",
  "sessiontoken",
  "token",
  "tokens",
  "jwt",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "authtoken",
  "cookie",
  "cookies",
])

const isPrototypePath = (key: string): boolean => {
  if (key.includes("[") || key.includes("]")) return true
  return key
    .split(".")
    .map((segment) => segment.toLowerCase())
    .some((segment) => PROTOTYPE_KEYS.has(segment))
}

export const isReservedSignupField = (key: string): boolean => {
  if (isPrototypePath(key)) return true
  const lower = key.toLowerCase()
  if (RESERVED_SIGNUP_FIELDS.has(lower)) return true
  return (
    lower.startsWith("verification") ||
    lower.startsWith("_verification") ||
    lower.startsWith("verify") ||
    lower.startsWith("resetpassword")
  )
}

type DeclaredField = {
  name?: unknown
  type?: unknown
  fields?: unknown
  tabs?: unknown
}

const collectDeclaredFields = (
  fields: unknown,
  result: Map<string, string> = new Map(),
): Map<string, string> => {
  if (!Array.isArray(fields)) return result
  for (const entry of fields) {
    if (!entry || typeof entry !== "object") continue
    const field = entry as DeclaredField
    const type = typeof field.type === "string" ? field.type : undefined
    if (typeof field.name === "string" && type) {
      result.set(field.name, type)
    }
    if (type === "tabs" && Array.isArray(field.tabs)) {
      for (const tab of field.tabs) {
        if (tab && typeof tab === "object") {
          collectDeclaredFields(
            (tab as { fields?: unknown }).fields,
            result,
          )
        }
      }
    } else if (type === "row" || type === "collapsible") {
      collectDeclaredFields(field.fields, result)
    }
  }
  return result
}

const isScalarValue = (
  value: unknown,
): value is string | number | boolean | null =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean"

type ProfileValidation =
  | {
      ok: true
      data: Record<string, string | number | boolean | null>
    }
  | { ok: false; message: string }

/**
 * Accepts only allowlisted, declared, scalar profile fields from a public signup.
 * The reserved list is a second barrier for names an app allowlists by mistake.
 */
export const validateSignupUserInfo = ({
  rawUserInfo,
  collectionConfig,
  providerConfig,
}: {
  rawUserInfo: unknown
  collectionConfig: { slug: string; fields?: unknown }
  providerConfig: PasswordProviderConfig
}): ProfileValidation => {
  if (rawUserInfo === undefined || rawUserInfo === null) {
    return { ok: true, data: {} }
  }
  if (typeof rawUserInfo !== "object" || Array.isArray(rawUserInfo)) {
    return { ok: false, message: "userInfo must be an object" }
  }
  const prototype = Object.getPrototypeOf(rawUserInfo)
  if (prototype !== Object.prototype && prototype !== null) {
    return { ok: false, message: "userInfo must be a plain object" }
  }
  const userInfo = rawUserInfo as Record<string, unknown>
  const usingDefaults = providerConfig.signupFields === undefined
  const configuredFields =
    providerConfig.signupFields ?? DEFAULT_SIGNUP_FIELDS
  const allowedFields = new Set<string>(
    configuredFields.filter(
      (field): field is string => typeof field === "string",
    ),
  )
  const declaredFields = collectDeclaredFields(collectionConfig.fields)
  const data: Record<string, string | number | boolean | null> = {}

  for (const key of Object.keys(userInfo)) {
    if (!Object.prototype.hasOwnProperty.call(userInfo, key)) continue
    if (isReservedSignupField(key)) {
      return {
        ok: false,
        message: `Field "${key}" is reserved and cannot be set during signup`,
      }
    }
    if (!allowedFields.has(key)) {
      const allowed = [...allowedFields].join(", ") || "(none)"
      return {
        ok: false,
        message: `Field "${key}" is not allowed during signup. Allowed fields: ${allowed}. Add it to signupFields to accept it.`,
      }
    }
    const declaredType = declaredFields.get(key)
    if (!declaredType) {
      return {
        ok: false,
        message: `Field "${key}" is not declared on the "${collectionConfig.slug}" collection`,
      }
    }
    if (usingDefaults) {
      if (declaredType !== "text" && declaredType !== "textarea") {
        return {
          ok: false,
          message: `Field "${key}" must be a declared plain text field to be accepted during signup`,
        }
      }
    } else if (!SCALAR_FIELD_TYPES.has(declaredType)) {
      return {
        ok: false,
        message: `Field "${key}" must be a declared scalar field to be accepted during signup`,
      }
    }
    const value = userInfo[key]
    if (!isScalarValue(value)) {
      return {
        ok: false,
        message: `Field "${key}" must be a scalar value`,
      }
    }
    data[key] = value
  }

  return { ok: true, data }
}
