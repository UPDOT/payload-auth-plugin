import * as oauth from "oauth4webapi"
import * as jose from "jose"
import { test, a, boot, email, pair, jwt } from "./h.js"
import {
  assertOAuthFailure,
  flow,
} from "./flow.js"
import { flowCookieName, flowCookieNames } from "../src/flowCookie.js"
import {
  GoogleAuthProvider,
  type OIDCProviderConfig,
} from "../src/providers/index.js"

const cookieHeader = (r: Response): string =>
  r.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ")

const cookieMap = (r: Response) => {
  const map = new Map<string, { value: string; attributes: string[] }>()
  for (const cookie of r.headers.getSetCookie()) {
    const [pair, ...attributes] = cookie.split(";").map((part) => part.trim())
    const separator = pair.indexOf("=")
    a.ok(separator > 0, `malformed cookie: ${cookie}`)
    map.set(pair.slice(0, separator), {
      value: pair.slice(separator + 1),
      attributes,
    })
  }
  return map
}

const startOIDC = async (
  t: any,
  f: any,
  path: string,
  opts: {
    cookie?: string
    discovery?: Record<string, unknown>
  } = {},
): Promise<Response> => {
  const network = t.mock.method(globalThis, "fetch", async (input: any) => {
    const u = new URL(input.url ?? String(input))
    if (u.pathname.includes(".well-known"))
      return Response.json({
        issuer: u.origin,
        authorization_endpoint: u.origin + "/authorize",
        token_endpoint: u.origin + "/token",
        userinfo_endpoint: u.origin + "/userinfo",
        code_challenge_methods_supported: ["S256"],
        ...opts.discovery,
      })
    throw new Error("Unexpected fake URL: " + u.pathname)
  })
  try {
    return await f.call("GET", path, undefined, opts.cookie)
  } finally {
    network.mock.restore()
  }
}

const signIdToken = async (
  privateKey: CryptoKey,
  opts: {
    nonce?: string | undefined
    issuer?: string | undefined
    audience?: string | undefined
    subject?: string | null | undefined
  } = {},
): Promise<string> => {
  const claims =
    opts.nonce === undefined ? {} : { nonce: opts.nonce }
  const token = new jose.SignJWT(claims)
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(opts.issuer ?? "https://accounts.google.com")
    .setAudience(opts.audience ?? "x")
    .setIssuedAt()
    .setExpirationTime("5m")
  if (opts.subject !== null) {
    token.setSubject(opts.subject ?? "google-sub-1")
  }
  return await token.sign(privateKey)
}

const paramsOIDCProvider = (): OIDCProviderConfig => ({
  id: "params-oidc",
  name: "Params OIDC",
  scope: "email",
  algorithm: "oidc",
  kind: "oauth",
  client_id: "configured-client",
  client_secret: "configured-secret",
  issuer: "https://params-oidc.test",
  params: {
    client_id: "evil-client",
    redirect_uri: "https://evil.test/cb",
    response_type: "token",
    code_challenge: "evil-challenge",
    code_challenge_method: "plain",
    state: "evil-state",
    nonce: "evil-nonce",
    scope: "identify",
    prompt: "consent",
  },
  profile: (raw) => ({
    sub: String(raw.sub),
    name: "Params User",
    email: String(raw.email),
    picture: "",
  }),
})

test("OIDC sends scoped flow cookies, state, nonce and PKCE", async (t) => {
  const f = await boot(t, {
    extra: [GoogleAuthProvider({ client_id: "x", client_secret: "y" })],
  })
  const start = await startOIDC(t, f, "/app/oauth/authorization/google")
  a.equal(start.status, 302)
  const url = new URL(start.headers.get("location")!)
  const names = flowCookieNames("app", "google")
  const cookies = cookieMap(start)
  a.deepEqual(
    [...cookies.keys()].sort(),
    [names.verifier, names.state, names.nonce].sort(),
  )
  const verifier = cookies.get(names.verifier)!
  const state = cookies.get(names.state)!
  const nonce = cookies.get(names.nonce)!
  a.equal(url.searchParams.get("client_id"), "x")
  a.equal(
    url.searchParams.get("redirect_uri"),
    "https://app.test/api/app/oauth/callback/google",
  )
  a.equal(url.searchParams.get("response_type"), "code")
  a.equal(url.searchParams.get("scope"), "openid email profile")
  a.equal(url.searchParams.get("state"), state.value)
  a.equal(url.searchParams.get("nonce"), nonce.value)
  a.ok(state.value.length > 0)
  a.ok(nonce.value.length > 0)
  a.equal(url.searchParams.get("code_challenge_method"), "S256")
  a.equal(
    await oauth.calculatePKCECodeChallenge(verifier.value),
    url.searchParams.get("code_challenge"),
  )
  for (const [name, cookie] of cookies) {
    a.ok(cookie.attributes.includes("HttpOnly"), name)
    a.ok(cookie.attributes.includes("SameSite=Lax"), name)
    a.ok(cookie.attributes.includes("Max-Age=300"), name)
    a.ok(cookie.attributes.includes("Secure"), name)
  }

  const { privateKey } = await jose.generateKeyPair("RS256")
  const grant: { id_token?: string } = {}
  const done = await flow(
    t,
    f,
    "google",
    { sub: "google-sub-1", email, email_verified: true },
    async (u) => {
      const q = u.searchParams
      a.ok(q.get("state"))
      const nonce = q.get("nonce")
      a.ok(nonce)
      a.ok(q.get("code_challenge"))
      a.equal(q.get("code_challenge_method"), "S256")
      grant.id_token = await signIdToken(privateKey, { nonce: nonce! })
    },
    grant,
  )
  a.equal(done.status, 302)
  a.equal(done.headers.get("location"), "https://app.test/ok")
  a.ok(pair(done))
  a.equal(jwt(done).email, email)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
})

test("OIDC sends and checks state and nonce without advertised S256", async (t) => {
  const f = await boot(t, {
    extra: [GoogleAuthProvider({ client_id: "x", client_secret: "y" })],
  })
  const { privateKey } = await jose.generateKeyPair("RS256")
  const grant: { id_token?: string } = {}
  let seen: {
    state: string | null
    nonce: string | null
    challenge: string | null
    method: string | null
  } | null = null
  const done = await flow(
    t,
    f,
    "google",
    { sub: "google-sub-1", email, email_verified: true },
    async (u) => {
      const q = u.searchParams
      seen = {
        state: q.get("state"),
        nonce: q.get("nonce"),
        challenge: q.get("code_challenge"),
        method: q.get("code_challenge_method"),
      }
      a.ok(seen.state)
      a.ok(seen.nonce)
      a.ok(seen.challenge)
      a.equal(seen.method, "S256")
      grant.id_token = await signIdToken(privateKey, {
        nonce: seen.nonce!,
      })
    },
    grant,
    "app",
    { code_challenge_methods_supported: [] },
  )
  a.ok(seen)
  a.equal(done.status, 302)
  a.equal(done.headers.get("location"), "https://app.test/ok")
  a.ok(pair(done))
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
})

test("OIDC missing cookies and bad state expire before exchange", async (t) => {
  const f = await boot(t, {
    extra: [GoogleAuthProvider({ client_id: "x", client_secret: "y" })],
  })
  const names = flowCookieNames("app", "google")
  const start = await startOIDC(t, f, "/app/oauth/authorization/google")
  const url = new URL(start.headers.get("location")!)
  const state = url.searchParams.get("state")!
  const nonce = url.searchParams.get("nonce")!
  const verifier = cookieMap(start).get(names.verifier)!.value
  a.ok(state)
  a.ok(nonce)
  const full = cookieHeader(start)
  const encodedState = encodeURIComponent(state)
  const cases: [string, string, string][] = [
    [
      "missing verifier cookie",
      `${names.state}=${state}; ${names.nonce}=${nonce}`,
      `code=fixture&state=${encodedState}`,
    ],
    [
      "missing state cookie",
      `${names.verifier}=${verifier}; ${names.nonce}=${nonce}`,
      `code=fixture&state=${encodedState}`,
    ],
    [
      "missing nonce cookie",
      `${names.verifier}=${verifier}; ${names.state}=${state}`,
      `code=fixture&state=${encodedState}`,
    ],
    ["absent returned state", full, "code=fixture"],
    [
      "duplicate returned state",
      full,
      `code=fixture&state=${encodedState}&state=${encodedState}`,
    ],
    ["unequal returned state", full, "code=fixture&state=wrong"],
  ]
  for (const [label, jar, query] of cases) {
    const exchange = t.mock.method(globalThis, "fetch", async () => {
      throw new Error(`token exchange must not run: ${label}`)
    })
    try {
      const r = await f.call(
        "GET",
        `/app/oauth/callback/google?${query}`,
        undefined,
        jar,
      )
      assertOAuthFailure(
        r,
        "flow_expired",
        "Sign-in expired. Please try again.",
        "/err",
        { instance: "app", provider: "google" },
      )
      a.equal(exchange.mock.calls.length, 0, label)
      a.equal((await f.p.count({ collection: "members" })).totalDocs, 0, label)
      a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0, label)
    } finally {
      exchange.mock.restore()
    }
  }
})

test("OIDC ID token nonce rejects missing or wrong and accepts match", async (t) => {
  const f = await boot(t, {
    extra: [GoogleAuthProvider({ client_id: "x", client_secret: "y" })],
  })
  const { privateKey } = await jose.generateKeyPair("RS256")
  for (const mode of ["absent", "wrong", "match"] as const) {
    const grant: { id_token?: string } = {}
    const r = await flow(
      t,
      f,
      "google",
      { sub: "google-sub-1", email, email_verified: true },
      async (u) => {
        const actual = u.searchParams.get("nonce") ?? undefined
        a.ok(actual, `${mode}: authorization sends nonce`)
        const nonce =
          mode === "absent"
            ? undefined
            : mode === "wrong"
              ? `${actual}-wrong`
              : actual
        grant.id_token = await signIdToken(privateKey, { nonce })
      },
      grant,
    )
    if (mode === "match") {
      a.equal(r.status, 302, mode)
      a.equal(r.headers.get("location"), "https://app.test/ok", mode)
      a.ok(pair(r), mode)
      a.equal((await f.p.count({ collection: "members" })).totalDocs, 1, mode)
      a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1, mode)
    } else {
      assertOAuthFailure(
        r,
        "provider_error",
        "The provider could not complete sign-in.",
        "/err",
        { instance: "app", provider: "google" },
      )
      a.equal((await f.p.count({ collection: "members" })).totalDocs, 0, mode)
      a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0, mode)
    }
  }
})

test("OIDC rejects wrong issuer, audience and subject", async (t) => {
  const f = await boot(t, {
    extra: [GoogleAuthProvider({ client_id: "x", client_secret: "y" })],
  })
  const { privateKey } = await jose.generateKeyPair("RS256")
  const cases: [
    string,
    {
      token?: {
        issuer?: string
        audience?: string
        subject?: string | null
      }
      raw?: Record<string, unknown>
    },
  ][] = [
    ["wrong issuer", { token: { issuer: "https://evil.test" } }],
    ["wrong audience", { token: { audience: "other-client" } }],
    ["missing subject", { token: { subject: null } }],
    [
      "subject mismatch",
      {
        raw: { sub: "google-sub-2", email, email_verified: true },
      },
    ],
  ]
  for (const [label, entry] of cases) {
    const grant: { id_token?: string } = {}
    const r = await flow(
      t,
      f,
      "google",
      entry.raw ?? { sub: "google-sub-1", email, email_verified: true },
      async (u) => {
        const nonce = u.searchParams.get("nonce")
        a.ok(nonce, label)
        grant.id_token = await signIdToken(privateKey, {
          nonce: nonce!,
          ...entry.token,
        })
      },
      grant,
    )
    assertOAuthFailure(
      r,
      "provider_error",
      "The provider could not complete sign-in.",
      "/err",
      { instance: "app", provider: "google" },
    )
    a.equal((await f.p.count({ collection: "members" })).totalDocs, 0, label)
    a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0, label)
  }
})

test("OIDC protocol parameters win and configured scope extends", async (t) => {
  const f = await boot(t, { extra: [paramsOIDCProvider()] })
  const names = flowCookieNames("app", "params-oidc")
  const scopeCookie = `${flowCookieName("app", "params-oidc", "scope")}=guilds`
  const start = await startOIDC(t, f, "/app/oauth/authorization/params-oidc", {
    cookie: scopeCookie,
  })
  a.equal(start.status, 302)
  const url = new URL(start.headers.get("location")!)
  const cookies = cookieMap(start)
  a.equal(url.searchParams.get("client_id"), "configured-client")
  a.equal(
    url.searchParams.get("redirect_uri"),
    "https://app.test/api/app/oauth/callback/params-oidc",
  )
  a.equal(url.searchParams.get("response_type"), "code")
  a.equal(url.searchParams.get("code_challenge_method"), "S256")
  a.notEqual(url.searchParams.get("code_challenge"), "evil-challenge")
  a.equal(
    await oauth.calculatePKCECodeChallenge(cookies.get(names.verifier)!.value),
    url.searchParams.get("code_challenge"),
  )
  const state = url.searchParams.get("state")
  const nonce = url.searchParams.get("nonce")
  a.ok(state)
  a.ok(nonce)
  a.notEqual(state, "evil-state")
  a.notEqual(nonce, "evil-nonce")
  a.equal(state, cookies.get(names.state)!.value)
  a.equal(nonce, cookies.get(names.nonce)!.value)
  a.equal(url.searchParams.get("scope"), "identify guilds")
  a.equal(url.searchParams.get("prompt"), "consent")

  const exchange = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("token exchange must not run")
  })
  try {
    const r = await f.call(
      "GET",
      "/app/oauth/callback/params-oidc?code=fixture&state=evil-state",
      undefined,
      cookieHeader(start),
    )
    assertOAuthFailure(
      r,
      "flow_expired",
      "Sign-in expired. Please try again.",
      "/err",
      { instance: "app", provider: "params-oidc" },
    )
    a.equal(exchange.mock.calls.length, 0)
  } finally {
    exchange.mock.restore()
  }

  const { privateKey } = await jose.generateKeyPair("RS256")
  const grant: { id_token?: string } = {}
  const done = await flow(
    t,
    f,
    "params-oidc",
    { sub: "params-sub", email, email_verified: true },
    async (u) => {
      const actualNonce = u.searchParams.get("nonce")
      a.ok(actualNonce)
      a.notEqual(u.searchParams.get("state"), "evil-state")
      a.notEqual(actualNonce, "evil-nonce")
      grant.id_token = await signIdToken(privateKey, {
        nonce: actualNonce!,
        issuer: "https://params-oidc.test",
        audience: "configured-client",
        subject: "params-sub",
      })
    },
    grant,
  )
  a.equal(done.status, 302)
  a.equal(done.headers.get("location"), "https://app.test/ok")
  a.ok(pair(done))
})
