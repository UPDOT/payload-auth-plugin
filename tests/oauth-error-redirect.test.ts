import * as jose from "jose"
import { test, a, boot, email, pair, jwt } from "./h.js"
import {
  assertOAuthFailure,
  assertOAuthFailureCookies,
  flow,
} from "./flow.js"
import { GoogleAuthProvider } from "../src/providers/index.js"

const logTextOf = (mock: any): string =>
  mock.mock.calls
    .map((call: any) =>
      call.arguments
        .map((value: any) =>
          typeof value === "string" ? value : JSON.stringify(value),
        )
        .join(" "),
    )
    .join(" ")

test("Missing verifier keeps configured query and ignores request targets", async (t) => {
  const path = "/err?lang=en&tag=a&tag=b&error=x&message=y#retry"
  for (const useAdmin of [false, true]) {
    const f = await boot(t, {
      admin: useAdmin,
      plugin: { useAdmin, errorRedirectPath: path },
    })
    const r = await f.call(
      "GET",
      "/app/oauth/callback/github?code=secret&next=https://evil.test&error=access_denied",
    )
    assertOAuthFailure(
      r,
      "flow_expired",
      "Sign-in expired. Please try again.",
      path,
      { instance: "app", provider: "github" },
    )
    const location = r.headers.get("location")!
    a.match(location, /^https:\/\/app\.test\/err\?/)
    a.doesNotMatch(location, /evil\.test/)
    a.doesNotMatch(location, /access_denied/)
    const url = new URL(location)
    a.equal(url.origin, "https://app.test")
    a.equal(url.pathname, "/err")
    a.equal(url.searchParams.get("lang"), "en")
    a.deepEqual(url.searchParams.getAll("tag"), ["a", "b"])
    a.equal(url.searchParams.get("error"), "flow_expired")
    a.equal(
      url.searchParams.get("message"),
      "Sign-in expired. Please try again.",
    )
    a.equal(url.hash, "#retry")
  }
})

test("Consent denial uses validated state", async (t) => {
  const f = await boot(t)
  const start = await f.call("GET", "/app/oauth/authorization/github")
  a.equal(start.status, 302)
  const authURL = new URL(start.headers.get("location")!)
  const cookies = start.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ")
  const query = new URLSearchParams({
    error: "access_denied",
    error_description: "sensitive-consent-detail",
    error_uri: "https://evil.test/error-doc",
  })
  const state = authURL.searchParams.get("state")
  if (state) query.set("state", state)
  const exchange = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("token exchange must not run")
  })
  try {
    const r = await f.call(
      "GET",
      `/app/oauth/callback/github?${query}`,
      undefined,
      cookies,
    )
    assertOAuthFailure(r, "access_denied", "Sign-in was cancelled.", "/err", {
      instance: "app",
      provider: "github",
    })
    const location = r.headers.get("location")!
    a.doesNotMatch(location, /sensitive-consent-detail/)
    a.doesNotMatch(location, /evil\.test/)
    a.equal(exchange.mock.calls.length, 0)
  } finally {
    exchange.mock.restore()
  }
})

test("Missing email and rejected token use fixed messages", async (t) => {
  const f = await boot(t)
  const missing = await flow(t, f, "github", { id: 42, email: null })
  assertOAuthFailure(
    missing,
    "email_missing",
    "An email address is required.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)

  const error = t.mock.method(f.p.logger, "error", () => {})
  const rejected = await flow(
    t,
    f,
    "github",
    { id: 42, email },
    undefined,
    {
      access_token: null,
      sensitive_provider_field: "sensitive-token-body",
    },
  )
  assertOAuthFailure(
    rejected,
    "provider_error",
    "The provider could not complete sign-in.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  a.ok(error.mock.calls.length > 0)
  const logText = logTextOf(error)
  a.match(logText, /access_token/, "the server log names the bad field")
  a.doesNotMatch(logText, /sensitive-token-body/)
  a.doesNotMatch(rejected.headers.get("location")!, /sensitive-token-body/)
})

test("Unknown and unlinkable users are indistinguishable", async (t) => {
  const f = await boot(t, {
    plugin: { allowOAuthAutoSignUp: false, allowVerifiedLink: false },
  })
  const warn = t.mock.method(f.p.logger, "warn", () => {})
  const unknown = await flow(t, f, "github", { id: 42, email })
  assertOAuthFailure(
    unknown,
    "sign_in_denied",
    "Sign-in was not allowed.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  const firstWarnings = logTextOf(warn)
  a.match(firstWarnings, /allowOAuthAutoSignUp/)
  a.doesNotMatch(firstWarnings, new RegExp(email))
  a.doesNotMatch(firstWarnings, /42/)

  await f.signup()
  const beforeExisting = warn.mock.calls.length
  const existing = await flow(t, f, "github", { id: 42, email })
  assertOAuthFailure(
    existing,
    "sign_in_denied",
    "Sign-in was not allowed.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal(existing.headers.get("location"), unknown.headers.get("location"))
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  const linkWarnings = warn.mock.calls
    .slice(beforeExisting)
    .map((call: any) =>
      call.arguments
        .map((value: any) =>
          typeof value === "string" ? value : JSON.stringify(value),
        )
        .join(" "),
    )
    .join(" ")
  a.match(linkWarnings, /allowVerifiedLink/)
  a.match(linkWarnings, /verified/i)
  a.doesNotMatch(linkWarnings, new RegExp(email))
  a.doesNotMatch(linkWarnings, /42/)

  const failedLogin = await f.login({ password: "wrong-password-123" })
  a.ok(failedLogin.status >= 400)
  a.equal(failedLogin.headers.get("location"), null)
  const loginBody = JSON.parse(await failedLogin.text())
  a.equal(loginBody.isError, true)

  const unauth = await f.session("user", "")
  a.ok(unauth.status >= 400)
  a.equal(unauth.headers.get("location"), null)
  const sessionBody = JSON.parse(await unauth.text())
  a.equal(sessionBody.isError, true)
})

test("OIDC authorization discovery failure is logged", async (t) => {
  const f = await boot(t, {
    extra: [GoogleAuthProvider({ client_id: "x", client_secret: "y" })],
  })
  const error = t.mock.method(f.p.logger, "error", () => {})
  const sentinel = "sentinel-discovery-failure"
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw new Error(sentinel)
  })
  try {
    const r = await f.call("GET", "/app/oauth/authorization/google")
    assertOAuthFailure(
      r,
      "sign_in_failed",
      "Sign-in failed. Please try again.",
      "/err",
      { instance: "app", provider: "google" },
    )
    a.equal(r.body, null)
    a.doesNotMatch(r.headers.get("location")!, new RegExp(sentinel))
    a.ok(error.mock.calls.length > 0)
    const logText = logTextOf(error)
    a.match(logText, /google/i)
    a.match(logText, /authorization/i)
    a.match(logText, /sign_in_failed/)
    a.match(logText, new RegExp(sentinel), "the server log keeps the reason")
  } finally {
    network.mock.restore()
  }
})

test("OIDC unverified email redirects", async (t) => {
  const f = await boot(t, {
    extra: [GoogleAuthProvider({ client_id: "x", client_secret: "y" })],
  })
  const { privateKey } = await jose.generateKeyPair("RS256")
  const grant: { id_token?: string } = {}
  const r = await flow(
    t,
    f,
    "google",
    { sub: "google-sub-1", email, email_verified: false },
    async (url) => {
      const nonce = url.searchParams.get("nonce")
      a.ok(nonce, "authorization sends the nonce")
      const now = Math.floor(Date.now() / 1000)
      grant.id_token = await new jose.SignJWT({ nonce })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer("https://accounts.google.com")
        .setAudience("x")
        .setSubject("google-sub-1")
        .setIssuedAt(now)
        .setExpirationTime(now + 300)
        .sign(privateKey)
    },
    grant,
  )
  assertOAuthFailure(
    r,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "google" },
  )
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
})

test("Login hook failure rolls back before redirect", async (t) => {
  let fail = true
  const sensitive = "hook-private-token-sentinel"
  const f = await boot(t, {
    users: {
      hooks: {
        afterLogin: [
          () => {
            if (fail) throw new Error(`stop ${email} ${sensitive}`)
          },
        ],
      },
    },
  })
  const error = t.mock.method(f.p.logger, "error", () => {})
  const failed = await flow(t, f, "github", { id: 42, email })
  assertOAuthFailure(
    failed,
    "sign_in_failed",
    "Sign-in failed. Please try again.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal(await f.row(), undefined)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  a.ok(error.mock.calls.length > 0)
  const logText = logTextOf(error)
  a.match(logText, /stop/, "the server log keeps the hook's message")
  a.match(logText, /oauth-error-redirect\.test/, "and where it was thrown")
  a.doesNotMatch(
    failed.headers.get("location")!,
    /stop|hook-private-token-sentinel/,
  )

  fail = false
  const ok = await flow(t, f, "github", { id: 42, email })
  a.equal(ok.status, 302)
  a.equal(ok.headers.get("location"), "https://app.test/ok")
  a.ok(pair(ok))
  a.equal(jwt(ok).email, email)
  a.ok(await f.row())
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
})

test("Bad error path fails closed", async (t) => {
  const cases: [string, unknown][] = [
    ["undefined", undefined],
    ["empty", ""],
    ["relative", "err"],
    ["absolute", "https://evil.test/err"],
    ["network", "//evil.test"],
    ["slash-backslash", "/\\evil.test"],
  ]
  for (const [label, badPath] of cases) {
    const f = await boot(t, {
      plugin: { errorRedirectPath: badPath },
    })
    const error = t.mock.method(f.p.logger, "error", () => {})
    const r = await f.call(
      "GET",
      "/app/oauth/callback/github?code=secret&error=access_denied",
    )
    a.equal(r.status, 500, label)
    a.equal(r.headers.get("location"), null, label)
    a.equal(r.headers.get("cache-control"), "no-store", label)
    a.match(r.headers.get("content-type") ?? "", /application\/json/, label)
    assertOAuthFailureCookies(r, { instance: "app", provider: "github" })
    const body = await r.json()
    a.deepEqual(
      body,
      {
        error: "flow_expired",
        message: "Sign-in expired. Please try again.",
      },
      label,
    )
    a.ok(error.mock.calls.length > 0, label)
    const logText = logTextOf(error)
    a.match(logText, /errorRedirectPath/, label)
    a.match(logText, /serverURL/, label)
    a.doesNotMatch(logText, /evil\.test/, label)
  }
})
