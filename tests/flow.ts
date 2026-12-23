import a from "node:assert/strict"
import { flowCookieNames } from "../src/flowCookie.js"

const expectedOAuthMessages: Record<string, string> = {
  access_denied: "Sign-in was cancelled.",
  flow_expired: "Sign-in expired. Please try again.",
  email_missing: "An email address is required.",
  email_unverified: "Verify your email before signing in.",
  sign_in_denied: "Sign-in was not allowed.",
  provider_error: "The provider could not complete sign-in.",
  sign_in_failed: "Sign-in failed. Please try again.",
}

export type OAuthFlowExpectation = {
  instance?: string
  provider?: string
}

const SCOPED_COOKIE =
  /^__session-oauth\.([\w-]+)\.([\w~-]+)\.(verifier|state|nonce|scope)$/

export function assertOAuthFailureCookies(
  r: Response,
  flow: OAuthFlowExpectation = {},
): void {
  const cookies = r.headers.getSetCookie()
  a.equal(
    cookies.length,
    4,
    `unexpected Set-Cookie headers: ${cookies.join(" | ")}`,
  )
  const expired = "Expires=Thu, 01 Jan 1970 00:00:00 GMT"
  const byName = new Map<
    string,
    { value: string; attributes: string[] }
  >()
  for (const cookie of cookies) {
    const [pair, ...attributes] = cookie.split(";").map((part) => part.trim())
    const separator = pair.indexOf("=")
    a.ok(separator > 0, `malformed cookie: ${cookie}`)
    byName.set(pair.slice(0, separator), {
      value: pair.slice(separator + 1),
      attributes,
    })
  }
  const names = [...byName.keys()].sort()
  let expectedNames: string[]
  if (flow.provider !== undefined) {
    const scoped = flowCookieNames(flow.instance ?? "app", flow.provider)
    expectedNames = [
      scoped.verifier,
      scoped.state,
      scoped.nonce,
      scoped.scope,
    ].sort()
  } else {
    const parsed = names.map((name) => {
      const match = SCOPED_COOKIE.exec(name)
      a.ok(match, `unexpected cookie name: ${name}`)
      return {
        instance: match![1],
        provider: match![2],
        purpose: match![3],
      }
    })
    a.equal(
      new Set(parsed.map((entry) => entry.instance)).size,
      1,
      `cookies mix instances: ${names.join(", ")}`,
    )
    a.equal(
      new Set(parsed.map((entry) => entry.provider)).size,
      1,
      `cookies mix providers: ${names.join(", ")}`,
    )
    a.deepEqual(
      parsed.map((entry) => entry.purpose).sort(),
      ["nonce", "scope", "state", "verifier"],
    )
    expectedNames = names
  }
  a.deepEqual(names, expectedNames)

  const httpOnlyNames = names.filter(
    (name) =>
      name.endsWith(".verifier") ||
      name.endsWith(".state") ||
      name.endsWith(".nonce"),
  )
  a.equal(httpOnlyNames.length, 3)
  for (const name of httpOnlyNames) {
    const cookie = byName.get(name)!
    a.equal(cookie.value, "", name)
    a.equal(
      cookie.attributes.length,
      4,
      `${name}: ${cookie.attributes.join("; ")}`,
    )
    a.ok(cookie.attributes.includes("Path=/"), name)
    a.ok(cookie.attributes.includes("HttpOnly"), name)
    a.ok(cookie.attributes.includes("SameSite=Lax"), name)
    a.ok(cookie.attributes.includes(expired), name)
  }
  const scopeName = names.find((name) => name.endsWith(".scope"))!
  const scope = byName.get(scopeName)!
  a.equal(scope.value, "")
  a.deepEqual(scope.attributes.slice().sort(), [
    "Max-Age=0",
    "Path=/",
    "SameSite=Lax",
  ])
  a.ok(!cookies.some((cookie) => cookie.startsWith("__app-session-token=")))
  a.ok(!cookies.some((cookie) => cookie.startsWith("custom-token=")))
  a.ok(!cookies.some((cookie) => cookie.startsWith("__session-webpk-challenge=")))
  a.ok(
    !cookies.some((cookie) =>
      /^(?:__session-code-verifier|__session-oauth-state|__session-oauth-nonce|oauth_scope)=/.test(
        cookie,
      ),
    ),
  )
}

export function assertOAuthFailure(
  r: Response,
  code: string,
  message: string,
  path = "/err",
  flow: OAuthFlowExpectation = {},
): void {
  a.equal(r.status, 302)
  a.equal(message, expectedOAuthMessages[code])
  const expected = new URL(`https://app.test${path}`)
  expected.searchParams.set("error", code)
  expected.searchParams.set("message", message)
  a.equal(r.headers.get("location"), expected.href)
  a.equal(r.headers.get("cache-control"), "no-store")
  a.equal(r.body, null)
  assertOAuthFailureCookies(r, flow)
}

export async function flow(
  t,
  f,
  id,
  raw,
  alter = (u: URL) => {},
  grant = {},
  instance = "app",
  discovery = {},
) {
  const mock = t.mock.method(globalThis, "fetch", async (input) => {
    const u = new URL(input.url ?? String(input))
    if (u.pathname.includes(".well-known"))
      return Response.json({
        issuer: u.origin,
        authorization_endpoint: u.origin + "/authorize",
        token_endpoint: u.origin + "/token",
        userinfo_endpoint: u.origin + "/userinfo",
        code_challenge_methods_supported: ["S256"],
        ...discovery,
      })
    if (u.pathname.endsWith("/token") || u.pathname.endsWith("/access_token"))
      return Response.json({
        access_token: "fake",
        token_type: "Bearer",
        scope: "email",
        ...grant,
      })
    if (
      ["/user", "/api/users/@me", "/userinfo", "/oauth2/userinfo"].includes(
        u.pathname,
      )
    )
      return Response.json(raw)
    throw Error("Unexpected fake URL: " + u.pathname)
  })
  try {
    const start = await f.call("GET", `/${instance}/oauth/authorization/` + id)
    const url = new URL(start.headers.get("location")!)
    await alter(url)
    const q = new URLSearchParams({ code: "fixture" })
    if (url.searchParams.has("state"))
      q.set("state", url.searchParams.get("state")!)
    const cookies = start.headers
      .getSetCookie()
      .map((x) => x.split(";")[0])
      .join("; ")
    return await f.call(
      "GET",
      `/${instance}/oauth/callback/${id}?${q}`,
      undefined,
      cookies,
    )
  } finally {
    mock.mock.restore()
  }
}
