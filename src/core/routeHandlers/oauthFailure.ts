import * as oauth from "oauth4webapi"
import type { PayloadRequest } from "payload"
import {
  AuthenticationFailed,
  InvalidAPIRequest,
  MissingCollection,
  MissingEmailAPIError,
  UnVerifiedAccountAPIError,
  UserNotFoundAPIError,
} from "../errors/apiErrors.js"
import {
  InvalidProvider,
  MissingOrInvalidSession,
} from "../errors/consoleErrors.js"
import { expireFlowCookies } from "../utils/cookies.js"

export type OAuthFailureFlow = {
  instance: string
  provider: string
}

export const oauthErrorMessages = {
  access_denied: "Sign-in was cancelled.",
  flow_expired: "Sign-in expired. Please try again.",
  email_missing: "An email address is required.",
  email_unverified: "Verify your email before signing in.",
  sign_in_denied: "Sign-in was not allowed.",
  provider_error: "The provider could not complete sign-in.",
  sign_in_failed: "Sign-in failed. Please try again.",
} as const

export type OAuthErrorCode = keyof typeof oauthErrorMessages

export function classifyOAuthFailure(error: unknown): OAuthErrorCode {
  if (error instanceof oauth.AuthorizationResponseError) {
    return error.error === "access_denied" ? "access_denied" : "provider_error"
  }
  if (error instanceof MissingOrInvalidSession) {
    return "flow_expired"
  }
  if (error instanceof MissingEmailAPIError) {
    return "email_missing"
  }
  if (error instanceof UnVerifiedAccountAPIError) {
    return "email_unverified"
  }
  if (
    error instanceof UserNotFoundAPIError ||
    error instanceof AuthenticationFailed
  ) {
    return "sign_in_denied"
  }
  if (
    error instanceof InvalidAPIRequest ||
    error instanceof oauth.ResponseBodyError ||
    error instanceof oauth.WWWAuthenticateChallengeError ||
    error instanceof oauth.OperationProcessingError
  ) {
    return "provider_error"
  }
  return "sign_in_failed"
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/

export function oauthErrorURL(
  serverURL: string,
  path: string,
  code: OAuthErrorCode,
): URL | null {
  try {
    if (typeof serverURL !== "string" || serverURL.length === 0) {
      return null
    }
    if (typeof path !== "string" || path.length === 0 || path[0] !== "/") {
      return null
    }
    if (path.startsWith("//")) {
      return null
    }
    if (path.includes("\\")) {
      return null
    }
    if (CONTROL_CHARACTERS.test(path)) {
      return null
    }
    const base = new URL(serverURL)
    if (base.protocol !== "http:" && base.protocol !== "https:") {
      return null
    }
    if (base.username !== "" || base.password !== "") {
      return null
    }
    const url = new URL(`${serverURL}${path}`)
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null
    }
    if (url.origin !== base.origin) {
      return null
    }
    if (url.username !== "" || url.password !== "") {
      return null
    }
    url.searchParams.set("error", code)
    url.searchParams.set("message", oauthErrorMessages[code])
    return url
  } catch {
    return null
  }
}

const settingHint = (failure: unknown): string => {
  if (failure instanceof MissingCollection) {
    return " Check usersCollectionSlug and accountsCollectionSlug."
  }
  if (failure instanceof InvalidProvider) {
    return " No provider with this id is configured in authPlugin."
  }
  if (
    failure instanceof oauth.ResponseBodyError &&
    failure.error === "invalid_client"
  ) {
    return " Check the provider's client_id and client_secret."
  }
  return ""
}

const logFailure = (
  request: PayloadRequest,
  failure: unknown,
  code: OAuthErrorCode,
): void => {
  const { resource, provider } = request.routeParams ?? {}
  // Log the message and stack but never the error object itself: the OAuth
  // library attaches provider responses, which can hold tokens, as its cause.
  const cause = failure instanceof Error ? failure.cause : undefined
  request.payload.logger.error({
    msg: `[payload-auth-plugin] OAuth ${resource} failed (${code}).${settingHint(failure)}`,
    provider,
    ...(failure instanceof Error
      ? { reason: failure.message, stack: failure.stack }
      : { reason: failure?.constructor?.name }),
    ...(failure instanceof oauth.ResponseBodyError
      ? { status: failure.status, providerError: failure.error }
      : {}),
    // Network errors such as ENOTFOUND only show up on the cause.
    ...(cause && typeof cause === "object" && "code" in cause
      ? { causeCode: cause.code }
      : {}),
  })
}

const failureCookies = (flow?: OAuthFailureFlow): string[] => {
  if (!flow) return []
  return expireFlowCookies(flow.instance, flow.provider)
}

const buildConfigurationFailure = (
  code: OAuthErrorCode,
  flow?: OAuthFailureFlow,
): Response => {
  const res = new Response(
    JSON.stringify({
      error: code,
      message: oauthErrorMessages[code],
    }),
    {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    },
  )
  for (const cookie of failureCookies(flow)) {
    res.headers.append("Set-Cookie", cookie)
  }
  return res
}

const buildRedirectFailure = (
  url: URL,
  flow?: OAuthFailureFlow,
): Response => {
  const res = new Response(null, {
    status: 302,
    headers: {
      Location: url.href,
      "Cache-Control": "no-store",
    },
  })
  for (const cookie of failureCookies(flow)) {
    res.headers.append("Set-Cookie", cookie)
  }
  return res
}

const isSuccessfulRedirect = (value: unknown): value is Response => {
  if (!(value instanceof Response) || value.status !== 302) {
    return false
  }
  const location = value.headers.get("location")
  return typeof location === "string" && location.length > 0
}

export async function withOAuthErrorRedirect(
  request: PayloadRequest,
  errorRedirectPath: string,
  run: () => Promise<Response>,
  flow?: OAuthFailureFlow,
): Promise<Response> {
  let result: Response | undefined
  let thrown: unknown
  let failed = false
  try {
    result = await run()
  } catch (error) {
    failed = true
    thrown = error
  }

  if (!failed && isSuccessfulRedirect(result)) {
    return result
  }

  const failure = failed ? thrown : result
  const code = classifyOAuthFailure(failure)
  if (code === "sign_in_failed" || code === "provider_error") {
    logFailure(request, failure, code)
  }

  const target = oauthErrorURL(
    request.payload.config.serverURL,
    errorRedirectPath,
    code,
  )
  if (!target) {
    request.payload.logger.error(
      `[payload-auth-plugin] Cannot redirect after a failed OAuth sign-in (${code}). errorRedirectPath must be a path such as "/signin", and serverURL must be an http(s) URL.`,
    )
    return buildConfigurationFailure(code, flow)
  }
  return buildRedirectFailure(target, flow)
}
