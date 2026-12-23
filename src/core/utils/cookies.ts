import * as jwt from "jose"
import { generateCookie } from "payload"
import * as payloadExports from "payload"
import type { SanitizedCollectionConfig } from "payload"

const DEFAULT_TOKEN_EXPIRATION = 7200

export const getTokenExpiration = (tokenExpiration: unknown): number =>
  typeof tokenExpiration === "number" &&
  Number.isInteger(tokenExpiration) &&
  tokenExpiration > 0
    ? tokenExpiration
    : DEFAULT_TOKEN_EXPIRATION

const isSecureServerURL = (serverURL?: string): boolean => {
  if (!serverURL) return false
  try {
    return new URL(serverURL).protocol === "https:"
  } catch {
    return false
  }
}

// Payload >= 3.90 requires this in the signed protected header and rejects any
// token without it. It only exports the constant from that version onwards, so
// read it off the namespace and fall back to the literal rather than naming it
// in the import — a named import would break the ^3.0.0 peer range. Earlier
// versions simply ignore the extra header field.
const JWT_AUTH_VERSION: number =
  (payloadExports as { JWT_AUTH_VERSION?: number }).JWT_AUTH_VERSION ?? 1

export function createAuthCookie({
  name,
  value,
  exp,
  collectionAuthConfig,
  serverURL,
}: {
  name: string
  value: string
  exp: number
  collectionAuthConfig?: SanitizedCollectionConfig["auth"] | false
  serverURL?: string
}): string {
  const expires = new Date(exp * 1000)
  if (collectionAuthConfig) {
    const sameSite =
      typeof collectionAuthConfig.cookies.sameSite === "string"
        ? collectionAuthConfig.cookies.sameSite
        : collectionAuthConfig.cookies.sameSite
          ? "Strict"
          : undefined
    return generateCookie({
      name,
      domain: collectionAuthConfig.cookies.domain ?? undefined,
      expires,
      httpOnly: true,
      path: "/",
      returnCookieAsObject: false,
      sameSite,
      secure: collectionAuthConfig.cookies.secure,
      value,
    }) as string
  }
  return generateCookie({
    name,
    expires,
    httpOnly: true,
    path: "/",
    returnCookieAsObject: false,
    sameSite: "Lax",
    secure: isSecureServerURL(serverURL),
    value,
  }) as string
}

export async function createSessionCookies(
  name: string,
  secret: string,
  fieldsToSign: Record<string, unknown>,
  expiration?: number,
  collectionAuthConfig?: SanitizedCollectionConfig["auth"] | false,
  serverURL?: string,
) {
  const tokenExpiration = getTokenExpiration(expiration)
  const secretKey = new TextEncoder().encode(secret)
  const issuedAt = Math.floor(Date.now() / 1000)
  const exp = issuedAt + tokenExpiration
  // OAuthAuthentication signs `sid: useSessions ? uuid() : null`, so a session id
  // of null reaches here whenever sessions are disabled. Payload >= 3.90 validates
  // claim shapes and rejects a token whose sid is present but not a string, which
  // null is not — dropping empty claims keeps the token well formed either way.
  const definedFields = Object.fromEntries(
    Object.entries(fieldsToSign).filter(([, value]) => value !== null && value !== undefined),
  )
  const token = await new jwt.SignJWT(definedFields)
    .setProtectedHeader({ alg: "HS256", authVersion: JWT_AUTH_VERSION, typ: "JWT" })
    .setIssuedAt(issuedAt)
    .setExpirationTime(exp)
    .sign(secretKey)

  return [
    createAuthCookie({
      name,
      value: token,
      exp,
      collectionAuthConfig,
      serverURL,
    }),
  ]
}

export async function verifySessionCookie(
  token: string,
  secret: string,
  expectedCollection: string,
  tokenExpiration?: number,
) {
  const secretKey = new TextEncoder().encode(secret)
  const result = await jwt.jwtVerify<{
    id: string | number
    email: string
    collection: string
    iat: number
    exp: number
  }>(token, secretKey, { algorithms: ["HS256"] })
  const { protectedHeader, payload } = result

  if (protectedHeader.alg !== "HS256") {
    throw new Error("Invalid session token algorithm")
  }
  if (payload.collection !== expectedCollection) {
    throw new Error("Invalid session token collection")
  }
  if (
    (typeof payload.id !== "string" && typeof payload.id !== "number") ||
    (typeof payload.id === "string" && payload.id.length === 0) ||
    (typeof payload.id === "number" && !Number.isFinite(payload.id))
  ) {
    throw new Error("Invalid session token id")
  }
  const { iat, exp } = payload
  if (
    typeof iat !== "number" ||
    typeof exp !== "number" ||
    !Number.isFinite(iat) ||
    !Number.isFinite(exp) ||
    !(iat < exp)
  ) {
    throw new Error("Invalid session token timestamps")
  }
  if (exp - iat > getTokenExpiration(tokenExpiration)) {
    throw new Error("Invalid session token duration")
  }

  return result
}

export function invalidateOAuthFlowCookies(cookies: string[]) {
  const expired = "Thu, 01 Jan 1970 00:00:00 GMT"
  cookies.push(
    `__session-oauth-state=; Path=/; HttpOnly; SameSite=Lax; Expires=${expired}`,
  )
  cookies.push(
    `__session-oauth-nonce=; Path=/; HttpOnly; SameSite=Lax; Expires=${expired}`,
  )
  cookies.push(
    `__session-code-verifier=; Path=/; HttpOnly; SameSite=Lax; Expires=${expired}`,
  )
  return cookies
}

export function invalidateOAuthCookies(cookies: string[]) {
  invalidateOAuthFlowCookies(cookies)
  const expired = "Thu, 01 Jan 1970 00:00:00 GMT"
  cookies.push(
    `__session-webpk-challenge=; Path=/; HttpOnly; SameSite=Lax; Expires=${expired}`,
  )
  return cookies
}

export const invalidateSessionCookies = (name: string, cookies: string[]) => {
  const expired = "Thu, 01 Jan 1970 00:00:00 GMT"
  cookies.push(`${name}=; Path=/; HttpOnly; SameSite=Lax; Expires=${expired}`)
  return cookies
}
