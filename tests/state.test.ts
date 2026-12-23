import * as oauth from "oauth4webapi"
import { test, a, boot, email, pair, jwt } from "./h.js"
import {
  assertOAuthFailure,
  assertOAuthFailureCookies,
  flow,
} from "./flow.js"
import { flowCookieName, flowCookieNames } from "../src/flowCookie.js"
import {
  DiscordAuthProvider,
  type OAuth2ProviderConfig,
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

const s256Provider = (): OAuth2ProviderConfig => ({
  id: "s256",
  name: "S256",
  scope: "email",
  algorithm: "oauth2",
  kind: "oauth",
  client_id: "s256-client",
  client_secret: "s256-secret",
  authorization_server: {
    issuer: "https://s256.test",
    authorization_endpoint: "https://s256.test/authorize",
    token_endpoint: "https://s256.test/token",
    userinfo_endpoint: "https://s256.test/userinfo",
    code_challenge_methods_supported: ["S256"],
  },
  profile: (raw) => ({
    sub: String(raw.id),
    name: "S256 User",
    email: String(raw.email),
    picture: "",
  }),
})

const paramsProvider = (): OAuth2ProviderConfig => ({
  id: "params",
  name: "Params",
  scope: "email",
  algorithm: "oauth2",
  kind: "oauth",
  client_id: "configured-client",
  client_secret: "configured-secret",
  params: {
    client_id: "evil-client",
    redirect_uri: "https://evil.test/cb",
    response_type: "token",
    code_challenge: "evil-challenge",
    code_challenge_method: "plain",
    state: "evil-state",
    scope: "identify",
    prompt: "consent",
  },
  authorization_server: {
    issuer: "https://params.test",
    authorization_endpoint: "https://params.test/authorize",
    token_endpoint: "https://params.test/token",
    userinfo_endpoint: "https://params.test/userinfo",
  },
  profile: (raw) => ({
    sub: String(raw.id),
    name: "Params User",
    email: String(raw.email),
    picture: "",
  }),
})

const discord = () =>
  DiscordAuthProvider({ client_id: "x", client_secret: "y" })

test("S256 still needs fresh state", async (t) => {
  const f = await boot(t, { extra: [s256Provider()] })
  const names = flowCookieNames("app", "s256")
  const starts: {
    state: string
    verifier: string
    challenge: string
    cookies: string
  }[] = []
  for (let i = 0; i < 2; i++) {
    const r = await f.call("GET", "/app/oauth/authorization/s256")
    a.equal(r.status, 302)
    const url = new URL(r.headers.get("location")!)
    a.equal(url.origin, "https://s256.test")
    const state = url.searchParams.get("state")
    const challenge = url.searchParams.get("code_challenge")
    a.ok(state && state.length > 0, "state is sent")
    a.ok(challenge && challenge.length > 0, "challenge is sent")
    a.equal(url.searchParams.get("code_challenge_method"), "S256")
    a.equal(url.searchParams.get("client_id"), "s256-client")
    a.equal(url.searchParams.get("response_type"), "code")
    a.equal(
      url.searchParams.get("redirect_uri"),
      "https://app.test/api/app/oauth/callback/s256",
    )
    const cookies = cookieMap(r)
    a.deepEqual(
      [...cookies.keys()].sort(),
      [names.state, names.verifier].sort(),
    )
    const verifier = cookies.get(names.verifier)!
    const stateCookie = cookies.get(names.state)!
    a.equal(stateCookie.value, state)
    a.equal(await oauth.calculatePKCECodeChallenge(verifier.value), challenge)
    for (const [name, cookie] of cookies) {
      a.ok(cookie.attributes.includes("Path=/"), name)
      a.ok(cookie.attributes.includes("HttpOnly"), name)
      a.ok(cookie.attributes.includes("SameSite=Lax"), name)
      a.ok(cookie.attributes.includes("Max-Age=300"), name)
      a.ok(cookie.attributes.includes("Secure"), name)
      const expires = cookie.attributes.find((attr) =>
        attr.startsWith("Expires="),
      )
      a.ok(expires, `${name} has Expires`)
      const delta = Date.parse(expires!.slice("Expires=".length)) - Date.now()
      a.ok(
        delta > 250_000 && delta <= 310_000,
        `${name} expires in about 300s: ${delta}`,
      )
    }
    starts.push({
      state: state!,
      verifier: verifier.value,
      challenge: challenge!,
      cookies: cookieHeader(r),
    })
  }
  a.notEqual(starts[0].state, starts[1].state)
  a.notEqual(starts[0].verifier, starts[1].verifier)
  a.notEqual(starts[0].challenge, starts[1].challenge)

  const mock = t.mock.method(globalThis, "fetch", async (input: any) => {
    const u = new URL(input.url ?? String(input))
    if (u.pathname.endsWith("/token"))
      return Response.json({
        access_token: "fake",
        token_type: "Bearer",
        scope: "email",
      })
    if (u.pathname === "/userinfo")
      return Response.json({ id: 1, email })
    throw new Error("Unexpected fake URL: " + u.pathname)
  })
  try {
    const done = await f.call(
      "GET",
      `/app/oauth/callback/s256?code=fixture&state=${encodeURIComponent(starts[0].state)}`,
      undefined,
      starts[0].cookies,
    )
    a.equal(done.status, 302)
    a.equal(done.headers.get("location"), "https://app.test/ok")
    a.ok(pair(done))
    a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
  } finally {
    mock.mock.restore()
  }
})

test("protocol parameters win and configured scope survives", async (t) => {
  const f = await boot(t, { extra: [paramsProvider()] })
  const names = flowCookieNames("app", "params")
  const scopeCookie = `${flowCookieName("app", "params", "scope")}=guilds`
  const r = await f.call(
    "GET",
    "/app/oauth/authorization/params",
    undefined,
    scopeCookie,
  )
  a.equal(r.status, 302)
  const url = new URL(r.headers.get("location")!)
  const cookies = cookieMap(r)
  a.equal(url.searchParams.get("client_id"), "configured-client")
  a.equal(
    url.searchParams.get("redirect_uri"),
    "https://app.test/api/app/oauth/callback/params",
  )
  a.equal(url.searchParams.get("response_type"), "code")
  a.equal(url.searchParams.get("code_challenge_method"), "S256")
  a.notEqual(url.searchParams.get("code_challenge"), "evil-challenge")
  a.equal(
    await oauth.calculatePKCECodeChallenge(cookies.get(names.verifier)!.value),
    url.searchParams.get("code_challenge"),
  )
  a.notEqual(url.searchParams.get("state"), "evil-state")
  a.equal(url.searchParams.get("state"), cookies.get(names.state)!.value)
  a.equal(url.searchParams.get("scope"), "identify guilds")
  a.equal(url.searchParams.get("prompt"), "consent")

  const done = await flow(t, f, "params", { id: 2, email })
  a.equal(done.status, 302)
  a.equal(done.headers.get("location"), "https://app.test/ok")
  a.ok(pair(done))
})

test("missing cookies and bad returned state expire before exchange", async (t) => {
  const f = await boot(t)
  const names = flowCookieNames("app", "github")
  const start = await f.call("GET", "/app/oauth/authorization/github")
  const url = new URL(start.headers.get("location")!)
  const state = url.searchParams.get("state")!
  const verifier = cookieMap(start).get(names.verifier)!.value
  const cookies = cookieHeader(start)
  a.ok(state)
  const encodedState = encodeURIComponent(state)
  const cases: [string, string, string][] = [
    [
      "missing verifier",
      `${names.state}=${state}`,
      `code=fixture&state=${encodedState}`,
    ],
    [
      "missing state cookie",
      `${names.verifier}=${verifier}`,
      `code=fixture&state=${encodedState}`,
    ],
    ["absent returned state", cookies, "code=fixture"],
    [
      "duplicate returned state",
      cookies,
      `code=fixture&state=${encodedState}&state=${encodedState}`,
    ],
    ["unequal returned state", cookies, "code=fixture&state=wrong"],
  ]
  for (const [label, jar, query] of cases) {
    const exchange = t.mock.method(globalThis, "fetch", async () => {
      throw new Error(`token exchange must not run: ${label}`)
    })
    try {
      const r = await f.call(
        "GET",
        `/app/oauth/callback/github?${query}`,
        undefined,
        jar,
      )
      assertOAuthFailure(
        r,
        "flow_expired",
        "Sign-in expired. Please try again.",
        "/err",
        { instance: "app", provider: "github" },
      )
      a.equal(exchange.mock.calls.length, 0, label)
      a.equal(await f.row(), undefined, label)
    } finally {
      exchange.mock.restore()
    }
  }

  const denial = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("token exchange must not run")
  })
  try {
    const r = await f.call(
      "GET",
      `/app/oauth/callback/github?error=access_denied&state=${encodedState}`,
      undefined,
      cookies,
    )
    assertOAuthFailure(
      r,
      "access_denied",
      "Sign-in was cancelled.",
      "/err",
      { instance: "app", provider: "github" },
    )
    a.equal(denial.mock.calls.length, 0)
  } finally {
    denial.mock.restore()
  }
})

test("two instances and providers", async (t) => {
  const f = await boot(t, { extra: [discord()], two: true })
  const combos = [
    ["app", "github"],
    ["app", "discord"],
    ["second", "github"],
    ["second", "discord"],
  ] as const
  const starts = new Map<string, { state: string; cookies: string }>()
  const allNames = new Set<string>()
  for (const [instance, provider] of combos) {
    const r = await f.call(
      "GET",
      `/${instance}/oauth/authorization/${provider}`,
    )
    a.equal(r.status, 302)
    const url = new URL(r.headers.get("location")!)
    const state = url.searchParams.get("state")
    a.ok(state, `${instance}/${provider} state`)
    const names = flowCookieNames(instance, provider)
    for (const name of Object.values(names)) allNames.add(name)
    for (const cookie of r.headers.getSetCookie()) {
      const name = cookie.slice(0, cookie.indexOf("="))
      a.ok(
        name === names.verifier || name === names.state,
        `unexpected start cookie ${name} for ${instance}/${provider}`,
      )
    }
    starts.set(`${instance}/${provider}`, {
      state: state!,
      cookies: cookieHeader(r),
    })
  }
  a.equal(allNames.size, combos.length * 4, "scoped names are unique")
  const jar = [...starts.values()].map((entry) => entry.cookies).join("; ")
  const mock = t.mock.method(globalThis, "fetch", async (input: any) => {
    const u = new URL(input.url ?? String(input))
    if (u.pathname.includes(".well-known"))
      return Response.json({
        issuer: u.origin,
        authorization_endpoint: u.origin + "/authorize",
        token_endpoint: u.origin + "/token",
        userinfo_endpoint: u.origin + "/userinfo",
      })
    if (u.pathname.endsWith("/token") || u.pathname.endsWith("/access_token"))
      return Response.json({
        access_token: "fake",
        token_type: "Bearer",
        scope: "email",
      })
    if (u.pathname === "/user")
      return Response.json({ id: 42, email })
    if (u.pathname === "/api/users/@me")
      return Response.json({
        id: "7",
        username: "Discord",
        email: "d@example.org",
        avatar: null,
      })
    throw new Error("Unexpected fake URL: " + u.pathname)
  })
  try {
    const finish = async (instance: string, provider: string) => {
      const entry = starts.get(`${instance}/${provider}`)!
      return await f.call(
        "GET",
        `/${instance}/oauth/callback/${provider}?code=fixture&state=${encodeURIComponent(entry.state)}`,
        undefined,
        jar,
      )
    }
    const results: [Response, string, string][] = []
    for (const [instance, provider] of [
      ["app", "github"],
      ["app", "discord"],
      ["second", "github"],
    ] as const) {
      const r = await finish(instance, provider)
      a.equal(r.status, 302, `${instance}/${provider}`)
      a.equal(r.headers.get("location"), "https://app.test/ok")
      a.ok(
        pair(
          r,
          instance === "second"
            ? "__second-session-token"
            : "__app-session-token",
        ),
        `${instance}/${provider} auth cookie`,
      )
      results.push([r, instance, provider])
    }
    for (const [r, instance, provider] of results) {
      const authName =
        instance === "second"
          ? "__second-session-token"
          : "__app-session-token"
      const expired = r.headers
        .getSetCookie()
        .filter((cookie) => !cookie.startsWith(authName + "="))
        .map((cookie) => cookie.slice(0, cookie.indexOf("=")))
        .sort()
      a.deepEqual(
        expired,
        Object.values(flowCookieNames(instance, provider)).sort(),
        `${instance}/${provider} expiry`,
      )
    }
    const { docs } = await f.p.find({ collection: "accts" })
    a.equal(docs.length, 2)
  } finally {
    mock.mock.restore()
  }
})

test("callback success expires only matching flow cookies and keeps auth cookie", async (t) => {
  const f = await boot(t, { extra: [discord()] })
  const ghStart = await f.call("GET", "/app/oauth/authorization/github")
  const dcStart = await f.call("GET", "/app/oauth/authorization/discord")
  const ghState = new URL(ghStart.headers.get("location")!).searchParams.get(
    "state",
  )!
  const dcState = new URL(dcStart.headers.get("location")!).searchParams.get(
    "state",
  )!
  const ghNames = flowCookieNames("app", "github")
  const dcNames = flowCookieNames("app", "discord")
  const jar = [
    cookieHeader(ghStart),
    cookieHeader(dcStart),
    `${ghNames.scope}=repo`,
    `${dcNames.scope}=guilds`,
    "__app-session-token=keep-auth",
    "__session-webpk-challenge=keep-challenge",
  ].join("; ")
  const mock = t.mock.method(globalThis, "fetch", async (input: any) => {
    const u = new URL(input.url ?? String(input))
    if (u.pathname.endsWith("/access_token") || u.pathname.endsWith("/token"))
      return Response.json({
        access_token: "fake",
        token_type: "Bearer",
        scope: "email",
      })
    if (u.pathname === "/user")
      return Response.json({ id: 42, email })
    if (u.pathname === "/api/users/@me")
      return Response.json({
        id: "7",
        username: "Discord",
        email: "d@example.org",
        avatar: null,
      })
    throw new Error("Unexpected fake URL: " + u.pathname)
  })
  try {
    const r = await f.call(
      "GET",
      `/app/oauth/callback/github?code=fixture&state=${encodeURIComponent(ghState)}`,
      undefined,
      jar,
    )
    a.equal(r.status, 302)
    a.equal(r.headers.get("location"), "https://app.test/ok")
    a.ok(pair(r))
    a.equal(jwt(r).email, email)
    const cookies = cookieMap(r)
    const auth = cookies.get("__app-session-token")
    a.ok(auth)
    a.ok(auth!.value.length > 0)
    a.ok(!auth!.attributes.includes("Max-Age=0"))
    a.ok(!auth!.attributes.some((attr) => attr.includes("1970")))
    const expiredNames = r.headers
      .getSetCookie()
      .filter((cookie) => !cookie.startsWith("__app-session-token="))
      .map((cookie) => cookie.slice(0, cookie.indexOf("=")))
      .sort()
    a.deepEqual(expiredNames, Object.values(ghNames).sort())
    for (const name of Object.values(dcNames))
      a.ok(!cookies.has(name), `discord cookie ${name} not cleared`)
    a.ok(!cookies.has("__session-webpk-challenge"))

    const discordDone = await f.call(
      "GET",
      `/app/oauth/callback/discord?code=fixture&state=${encodeURIComponent(dcState)}`,
      undefined,
      jar,
    )
    a.equal(discordDone.status, 302)
    a.equal(discordDone.headers.get("location"), "https://app.test/ok")
    a.ok(pair(discordDone))
  } finally {
    mock.mock.restore()
  }
})

test("terminal failures expire only matching flow cookies, including unsafe target", async (t) => {
  const f = await boot(t, { extra: [discord()] })
  const ghStart = await f.call("GET", "/app/oauth/authorization/github")
  const dcStart = await f.call("GET", "/app/oauth/authorization/discord")
  const ghNames = flowCookieNames("app", "github")
  const dcNames = flowCookieNames("app", "discord")
  const jar = [
    cookieHeader(ghStart),
    cookieHeader(dcStart),
    `${ghNames.scope}=repo`,
    `${dcNames.scope}=guilds`,
    "__app-session-token=keep-auth",
    "__session-webpk-challenge=keep-challenge",
  ].join("; ")
  const exchange = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("token exchange must not run")
  })
  try {
    const r = await f.call(
      "GET",
      "/app/oauth/callback/github?code=fixture&state=wrong",
      undefined,
      jar,
    )
    assertOAuthFailure(
      r,
      "flow_expired",
      "Sign-in expired. Please try again.",
      "/err",
      { instance: "app", provider: "github" },
    )
    a.equal(exchange.mock.calls.length, 0)
    const cookies = cookieMap(r)
    for (const name of Object.values(dcNames))
      a.ok(!cookies.has(name), `discord cookie ${name} not cleared`)
    a.ok(!cookies.has("__session-webpk-challenge"))
    a.ok(
      !r.headers
        .getSetCookie()
        .some((cookie) => cookie.startsWith("__app-session-token=")),
    )
  } finally {
    exchange.mock.restore()
  }

  const bad = await boot(t, {
    plugin: { errorRedirectPath: "//evil.test" },
    extra: [discord()],
  })
  const badGh = await bad.call("GET", "/app/oauth/authorization/github")
  const badDc = await bad.call("GET", "/app/oauth/authorization/discord")
  const badJar = [
    cookieHeader(badGh),
    cookieHeader(badDc),
    `${ghNames.scope}=repo`,
    `${dcNames.scope}=guilds`,
  ].join("; ")
  const badExchange = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("token exchange must not run")
  })
  try {
    const r = await bad.call(
      "GET",
      "/app/oauth/callback/github?code=fixture&state=wrong",
      undefined,
      badJar,
    )
    a.equal(r.status, 500)
    a.equal(r.headers.get("location"), null)
    a.equal(r.headers.get("cache-control"), "no-store")
    a.match(r.headers.get("content-type") ?? "", /application\/json/)
    a.deepEqual(await r.json(), {
      error: "flow_expired",
      message: "Sign-in expired. Please try again.",
    })
    assertOAuthFailureCookies(r, { instance: "app", provider: "github" })
    const cookies = cookieMap(r)
    for (const name of Object.values(dcNames))
      a.ok(!cookies.has(name), `discord cookie ${name} not cleared`)
    a.equal(badExchange.mock.calls.length, 0)
  } finally {
    badExchange.mock.restore()
  }
})

test("built-in object names are not providers", async (t) => {
  const f = await boot(t)
  for (const id of ["constructor", "__proto__", "toString"])
    for (const step of ["authorization", "callback"]) {
      const r = await f.call("GET", `/app/oauth/${step}/${id}`)
      a.equal(r.status, 302, id)
      const url = new URL(r.headers.get("location")!)
      a.equal(url.searchParams.get("error"), "sign_in_failed", id)
      a.deepEqual(r.headers.getSetCookie(), [], id)
    }
})
