import * as jose from "jose"
import { test, a, boot, pair, jwt, email } from "./h.js"
import { createLocalReq } from "payload"
import { resendVerificationEmail } from "../src/core/protocols/oauth/verification.js"
import { assertOAuthFailure, flow } from "./flow.js"
import type { OAuth2ProviderConfig } from "../src/providers/index.js"

const rawUser = async (f: any, address = email) =>
  (await f.p.db.findOne({
    collection: "members",
    where: { email: { equals: address } },
  })) as any

const setRow = async (f: any, id: any, data: Record<string, unknown>) =>
  f.p.db.updateOne({ collection: "members", id, data })

const accounts = async (f: any) =>
  (((await f.p.db.find({ collection: "accts" })) as any).docs ?? []) as any[]

const linkAccount = async (
  f: any,
  userId: any,
  issuerName: string,
  sub: string,
  extra: Record<string, unknown> = {},
) =>
  f.p.db.create({
    collection: "accts",
    data: {
      user: userId,
      issuerName,
      sub,
      scope: "email",
      name: "",
      picture: "",
      ...extra,
    },
  })

const google = () => ({
  id: "google",
  name: "Google",
  scope: "email openid profile",
  algorithm: "oidc" as const,
  kind: "oauth" as const,
  client_id: "x",
  client_secret: "y",
  issuer: "https://accounts.google.com",
  profile: (profile: any) => ({
    sub: String(profile.sub),
    name: String(profile.name ?? ""),
    email: String(profile.email ?? ""),
    picture: String(profile.picture ?? ""),
  }),
})

const googleFlow = async (t: any, f: any, raw: Record<string, any>) => {
  const { privateKey } = await jose.generateKeyPair("RS256")
  const grant: { id_token?: string } = {}
  return flow(
    t,
    f,
    "google",
    raw,
    async (url) => {
      const nonce = url.searchParams.get("nonce")
      a.ok(nonce, "authorization sends a nonce")
      const now = Math.floor(Date.now() / 1000)
      grant.id_token = await new jose.SignJWT({ nonce })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer("https://accounts.google.com")
        .setAudience("x")
        .setSubject(String(raw.sub))
        .setIssuedAt(now)
        .setExpirationTime(now + 300)
        .sign(privateKey)
    },
    grant,
  )
}

const customProvider = (
  id: string,
  profile: (raw: any) => any,
  extra: Record<string, unknown> = {},
): OAuth2ProviderConfig => ({
  id,
  name: id,
  scope: "email",
  algorithm: "oauth2",
  kind: "oauth",
  client_id: "x",
  client_secret: "y",
  authorization_server: {
    issuer: `https://${id}.test`,
    authorization_endpoint: `https://${id}.test/authorize`,
    token_endpoint: `https://${id}.test/token`,
    userinfo_endpoint: `https://${id}.test/userinfo`,
  },
  profile: (raw: any) => profile(raw),
  ...extra,
})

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

const verifyAuth = (extra: Record<string, unknown> = {}) => ({
  verify: {
    generateEmailHTML: async ({ token }: any) => `verify:${token}`,
    generateEmailSubject: async () => "Verify your email",
    ...extra,
  },
})

const startOAuth2 = async (f: any, id: string) => {
  const start = await f.call("GET", `/app/oauth/authorization/${id}`)
  a.equal(start.status, 302)
  const url = new URL(start.headers.get("location")!)
  const cookies = start.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ")
  const state = url.searchParams.get("state")!
  return {
    query: new URLSearchParams({ code: "fixture", state }).toString(),
    cookies,
  }
}

test("Google with linking off is verified at once", async (t) => {
  const f = await boot(t, {
    admin: true,
    auth: verifyAuth(),
    plugin: {
      useAdmin: true,
      allowOAuthAutoSignUp: true,
      allowVerifiedLink: false,
    },
    extra: [google()],
  })
  const r = await googleFlow(t, f, {
    sub: "google-sub-1",
    email,
    name: "Ada",
    email_verified: true,
  })
  a.equal(r.status, 302)
  a.equal(r.headers.get("location"), "https://app.test/ok")
  const cookie = pair(r, "custom-token")
  a.equal(f.mail.length, 0)
  const user = await rawUser(f)
  a.equal(user._verified, true)
  a.equal(user._verificationToken ?? null, null)
  a.equal((await f.p.auth({
    headers: new Headers({ cookie, "sec-fetch-site": "same-origin" }),
  })).user?.id, user.id)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
})

test("Discord verified signs up already verified without mail", async (t) => {
  const f = await boot(t, {
    auth: verifyAuth(),
    plugin: { allowOAuthAutoSignUp: true },
    extra: [
      customProvider("discord", (raw) => ({
        sub: String(raw.id),
        name: "Ada",
        email: String(raw.email),
        picture: "",
      })),
    ],
  })
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    username: "ada",
    avatar: null,
  })
  a.equal(r.status, 302)
  a.equal(r.headers.get("location"), "https://app.test/ok")
  a.ok(pair(r))
  a.equal(f.mail.length, 0)
  const user = await rawUser(f)
  a.equal(user._verified, true)
  a.equal(user._verificationToken ?? null, null)
  a.equal((await accounts(f)).length, 1)
})

test("GitHub sign-up waits for the email", async (t) => {
  let loginHooks = 0
  const f = await boot(t, {
    auth: verifyAuth(),
    users: {
      hooks: {
        beforeLogin: [
          () => {
            loginHooks++
          },
        ],
        afterLogin: [
          () => {
            loginHooks++
          },
        ],
      },
    },
    plugin: { allowOAuthAutoSignUp: true },
  })
  const first = await flow(t, f, "github", {
    id: 42,
    email,
    name: "Ada",
    avatar_url: "",
  })
  assertOAuthFailure(
    first,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal(f.mail.length, 1)
  let user = await rawUser(f)
  a.equal(user._verified, false)
  a.ok(user._verificationToken)
  a.equal(Array.isArray(user.sessions) ? user.sessions.length : 0, 0)
  a.equal(user.claims ?? null, null)
  a.equal(loginHooks, 0)
  let acct = (await accounts(f))[0]
  a.ok(acct)
  a.equal(acct.access_token ?? null, null)
  a.equal(acct.refresh_token ?? null, null)
  a.equal(acct.expires_in ?? null, null)

  await f.p.verifyEmail({
    collection: "members",
    token: user._verificationToken,
  })
  user = await rawUser(f)
  a.equal(user._verified, true)

  // GitHub now hides the email; the existing account still signs in.
  const retry = await flow(t, f, "github", {
    id: 42,
    email: null,
    name: "Ada",
    avatar_url: "",
  })
  a.equal(retry.status, 302)
  a.equal(retry.headers.get("location"), "https://app.test/ok")
  a.equal(jwt(retry).id, user.id)
  a.ok(pair(retry))
  a.equal(loginHooks, 2)
  a.equal(f.mail.length, 1)
})

test("retry resends at most once per 5 minutes", async (t) => {
  const f = await boot(t, {
    auth: verifyAuth(),
    plugin: { allowOAuthAutoSignUp: true },
  })
  const first = await flow(t, f, "github", { id: 42, email, name: "Ada" })
  assertOAuthFailure(
    first,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "github" },
  )
  const user = await rawUser(f)
  const token = user._verificationToken
  a.ok(token)
  const sent: any[] = []
  const adapter = f.p.email as any
  const original = adapter.sendEmail
  adapter.sendEmail = async (message: any) => {
    sent.push(message)
    return original(message)
  }
  t.after(() => {
    adapter.sendEmail = original
  })

  // Recent retry: same response, no mail.
  const recent = await flow(t, f, "github", { id: 42, email, name: "Ada" })
  assertOAuthFailure(
    recent,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal(sent.length, 0)

  // Old row: resend keeps the existing token, to the stored address.
  const old = new Date(Date.now() - 6 * 60_000).toISOString()
  await setRow(f, user.id, { updatedAt: old })
  const resent = await flow(t, f, "github", { id: 42, email, name: "Ada" })
  assertOAuthFailure(
    resent,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal(sent.length, 1)
  a.equal(sent[0].to, email)
  a.equal(sent[0].subject, "Verify your email")
  a.match(sent[0].html, new RegExp(token))
  a.equal((await rawUser(f))._verificationToken, token)

  // Old row without a token: generates 20 random bytes as hex.
  await setRow(f, user.id, {
    updatedAt: old,
    _verificationToken: null,
  })
  const noToken = await flow(t, f, "github", { id: 42, email, name: "Ada" })
  assertOAuthFailure(
    noToken,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal(sent.length, 2)
  const fresh = await rawUser(f)
  a.match(fresh._verificationToken, /^[0-9a-f]{40}$/)
  a.match(sent[1].html, new RegExp(fresh._verificationToken))

  // Two requests that saw the same old row: only one sends.
  await setRow(f, user.id, { updatedAt: old, _verificationToken: token })
  sent.length = 0
  const owner = await rawUser(f)
  const collectionConfig = f.p.collections.members.config
  await Promise.all(
    [1, 2].map(async () =>
      resendVerificationEmail({
        request: await createLocalReq({}, f.p),
        collectionConfig,
        owner,
      }),
    ),
  )
  a.equal(sent.length, 1)
  a.equal(sent[0].to, email)
})

test("the default resend links to Payload's verify page", async (t) => {
  const f = await boot(t, { auth: { verify: true } })
  await flow(t, f, "github", { id: 42, email, name: "Ada" })
  a.equal(f.mail.length, 1)
  const user = await rawUser(f)
  await setRow(f, user.id, {
    updatedAt: new Date(Date.now() - 6 * 60_000).toISOString(),
  })
  await flow(t, f, "github", { id: 42, email, name: "Ada" })
  a.equal(f.mail.length, 2)
  // Exactly what Payload sent the first time.
  a.deepEqual(f.mail[1], f.mail[0])
})

test("old unverified Google user is promoted without transactions", async (t) => {
  for (const initialVerified of [false]) {
    const f = await boot(t, {
      tx: false,
      auth: verifyAuth(),
      extra: [google()],
      plugin: { allowOAuthAutoSignUp: false },
    })
    await f.signup()
    await f.set({ _verified: true })
    const login = await f.login()
    a.equal(login.status, 302)
    const oldSession = jwt(login)
    const seeded = await rawUser(f)
    await f.p.update({
      collection: "members",
      id: seeded.id,
      data: {
        password: "native-old-123",
        resetPasswordToken: "native-reset-token",
        resetPasswordExpiration: new Date(
          Date.now() + 600_000,
        ).toISOString(),
        resetPasswordRequestedAt: new Date().toISOString(),
        verificationHash: "recovery-hash",
        verificationKind: "PASSWORD_RESTORE_V2",
        verificationTokenExpire: Math.floor(Date.now() / 1000) + 600,
      },
      overrideAccess: true,
    })
    await setRow(f, seeded.id, {
      _verified: initialVerified,
      _verificationToken: "verify-token",
    })
    await linkAccount(
      f,
      seeded.id,
      "https://accounts.google.com",
      "google-sub-1",
      { access_token: "old-at", refresh_token: "old-rt" },
    )
    f.mail.length = 0

    const r = await googleFlow(t, f, {
      sub: "google-sub-1",
      email,
      name: "Ada",
      email_verified: true,
    })
    a.equal(r.status, 302, String(initialVerified))
    a.equal(r.headers.get("location"), "https://app.test/ok")
    a.equal(jwt(r).id, seeded.id)
    const fresh = await rawUser(f)
    a.equal(fresh._verified, true)
    a.equal(fresh._verificationToken ?? null, null)
    for (const field of [
      "hashedPassword",
      "hashSalt",
      "hashIterations",
      "verificationHash",
      "verificationKind",
      "verificationTokenExpire",
      "resetPasswordToken",
      "resetPasswordExpiration",
      "resetPasswordRequestedAt",
    ]) {
      a.equal(fresh[field] ?? null, null, field)
    }
    a.ok(fresh.hash)
    a.ok(fresh.salt)
    a.notEqual(fresh.hash, seeded.hash)
    a.equal(
      fresh.sessions.some((session: any) => session.id === oldSession.sid),
      false,
    )
    a.equal(f.mail.length, 0)

    a.equal((await f.login()).status, 400)
    await a.rejects(
      f.p.login({
        collection: "members",
        data: { email, password: "native-old-123" },
      }),
    )
    await a.rejects(
      f.p.resetPassword({
        collection: "members",
        data: { token: "native-reset-token", password: "new-pass-123" },
      }),
    )
  }
})

test("rows older than verify are confirmed and keep their password", async (t) => {
  const f = await boot(t, {
    tx: false,
    auth: verifyAuth(),
    extra: [google()],
    plugin: { allowOAuthAutoSignUp: false },
  })
  await f.signup()
  const seeded = await rawUser(f)
  await setRow(f, seeded.id, { _verified: null })
  const session = pair(await f.login())
  await linkAccount(f, seeded.id, "https://accounts.google.com", "google-sub-1")
  // A second provider must not lock them out either.
  await linkAccount(f, seeded.id, "https://other.test", "1")
  const r = await googleFlow(t, f, {
    sub: "google-sub-1",
    email,
    email_verified: true,
  })
  a.equal(r.headers.get("location"), "https://app.test/ok")
  const fresh = await rawUser(f)
  a.equal(fresh._verified, true)
  a.equal(fresh.hashedPassword, seeded.hashedPassword)
  a.equal((await f.session("user", session)).status, 200)
  a.equal((await f.login()).status, 302)
})

test("changed provider address does not verify the stored one", async (t) => {
  for (const initialVerified of [false, null]) {
    const f = await boot(t, {
      auth: verifyAuth(),
      extra: [google()],
      plugin: { allowOAuthAutoSignUp: false },
    })
    await f.signup()
    const seeded = await rawUser(f)
    await setRow(f, seeded.id, { _verified: initialVerified })
    await linkAccount(
      f,
      seeded.id,
      "https://accounts.google.com",
      "google-sub-1",
    )
    f.mail.length = 0
    const changed = "changed@example.org"
    const r = await googleFlow(t, f, {
      sub: "google-sub-1",
      email: changed,
      name: "Changed",
      email_verified: true,
    })
    if (initialVerified === false) {
      assertOAuthFailure(
        r,
        "email_unverified",
        "Verify your email before signing in.",
        "/err",
        { instance: "app", provider: "google" },
      )
    } else {
      a.equal(r.status, 302)
      a.equal(r.headers.get("location"), "https://app.test/ok")
    }
    const fresh = await rawUser(f)
    a.equal(fresh._verified, initialVerified)
    a.equal(fresh.email, email)
    a.ok(fresh.hashedPassword)
    a.equal(f.mail.length, 0)
  }
})

test("null rows are not locked out", async (t) => {
  const f = await boot(t, {
    auth: verifyAuth(),
    extra: [{ ...google(), skip_email_verification: true }],
    plugin: { allowOAuthAutoSignUp: false },
  })
  await f.signup()
  const seeded = await rawUser(f)
  await setRow(f, seeded.id, { _verified: null })
  await linkAccount(
    f,
    seeded.id,
    "https://accounts.google.com",
    "google-sub-1",
  )
  const r = await googleFlow(t, f, {
    sub: "google-sub-1",
    email,
    name: "Ada",
    email_verified: false,
  })
  a.equal(r.status, 302)
  a.equal(r.headers.get("location"), "https://app.test/ok")
  a.equal(jwt(r).id, seeded.id)
  const fresh = await rawUser(f)
  a.equal(fresh._verified, null)
  a.ok(fresh.hashedPassword)
})

test("profile() cannot forge evidence", async (t) => {
  const f = await boot(t, {
    auth: verifyAuth(),
    plugin: { allowOAuthAutoSignUp: true },
    extra: [
      customProvider("discord", (raw) => {
        raw.verified = true
        raw.email_verified = true
        return {
          sub: String(raw.id),
          name: "Ada",
          email: String(raw.email),
          picture: "",
        }
      }),
    ],
  })
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    username: "ada",
    avatar: null,
  })
  assertOAuthFailure(
    r,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "discord" },
  )
  a.equal(f.mail.length, 1)
  const user = await rawUser(f)
  a.equal(user._verified, false)
  a.equal((await accounts(f)).length, 1)
})

test("create hook that swaps the address is refused", async (t) => {
  const swapped = "swapped@example.org"
  const f = await boot(t, {
    auth: verifyAuth(),
    plugin: { allowOAuthAutoSignUp: true },
    extra: [
      customProvider("discord", (raw) => ({
        sub: String(raw.id),
        name: "Ada",
        email: String(raw.email),
        picture: "",
      })),
    ],
    users: {
      hooks: {
        beforeChange: [
          ({ data, operation }: any) =>
            operation === "create" ? { ...data, email: swapped } : data,
        ],
      },
    },
  })
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    username: "ada",
    avatar: null,
  })
  assertOAuthFailure(
    r,
    "sign_in_denied",
    "Sign-in was not allowed.",
    "/err",
    { instance: "app", provider: "discord" },
  )
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  a.equal(f.mail.length, 0)
})

test("synthetic address", async (t) => {
  const f = await boot(t, {
    auth: verifyAuth(),
    plugin: { allowOAuthAutoSignUp: true },
    extra: [
      customProvider(
        "discord",
        (raw) => ({
          sub: String(raw.id),
          name: "Ada",
          email: String(raw.email),
          picture: "",
        }),
        { emailDomain: "users.test" },
      ),
    ],
  })
  const warn = t.mock.method(f.p.logger, "warn", () => {})
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    username: "ada",
    avatar: null,
  })
  assertOAuthFailure(
    r,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "discord" },
  )
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  a.equal(f.mail.length, 0)
  const warnings = logTextOf(warn)
  a.match(warnings, /emailDomain/)
  a.doesNotMatch(warnings, new RegExp(email))
})

test("verify off changes nothing", async (t) => {
  for (const auth of [true, false]) {
    const f = await boot(t, {
      auth,
      plugin: { allowOAuthAutoSignUp: true },
    })
    if (auth) {
      await f.signup()
      const seeded = await rawUser(f)
      await setRow(f, seeded.id, { _verified: false })
      await linkAccount(f, seeded.id, "https://github.com", "42")
      f.mail.length = 0
      const r = await flow(t, f, "github", { id: 42, email, name: "Ada" })
      a.equal(r.status, 302)
      a.equal(r.headers.get("location"), "https://app.test/ok")
      a.equal(jwt(r).id, seeded.id)
      const fresh = await rawUser(f)
      a.notEqual(fresh._verified, true)
      a.ok(fresh.hashedPassword)
      a.equal(f.mail.length, 0)
    } else {
      const r = await flow(t, f, "github", { id: 99, email, name: "Ada" })
      a.equal(r.status, 302)
      a.equal(r.headers.get("location"), "https://app.test/ok")
      a.ok(pair(r))
      a.equal(f.mail.length, 0)
      const fresh = await rawUser(f)
      a.ok(fresh)
      a.equal(fresh._verified ?? null, null)
      const acct = (await accounts(f))[0]
      a.equal(acct.access_token, "fake")
      a.equal(acct.refresh_token, "")
    }
  }
})

test("promotion refuses an owner with another provider account", async (t) => {
  const f = await boot(t, {
    tx: false,
    auth: verifyAuth(),
    extra: [google()],
    plugin: { allowOAuthAutoSignUp: false },
  })
  await f.signup()
  const seeded = await rawUser(f)
  await setRow(f, seeded.id, { _verified: false })
  await linkAccount(
    f,
    seeded.id,
    "https://accounts.google.com",
    "google-sub-1",
  )
  await linkAccount(f, seeded.id, "https://other.test", "1")
  f.mail.length = 0
  const r = await googleFlow(t, f, {
    sub: "google-sub-1",
    email,
    name: "Ada",
    email_verified: true,
  })
  assertOAuthFailure(
    r,
    "sign_in_denied",
    "Sign-in was not allowed.",
    "/err",
    { instance: "app", provider: "google" },
  )
  const fresh = await rawUser(f)
  a.equal(fresh._verified, false)
  a.ok(fresh.hashedPassword)
  a.equal((await accounts(f)).length, 2)
})

test("failed resend logs neither address nor token and keeps the response", async (t) => {
  const f = await boot(t, {
    auth: verifyAuth(),
    plugin: { allowOAuthAutoSignUp: true },
  })
  const first = await flow(t, f, "github", { id: 42, email, name: "Ada" })
  assertOAuthFailure(
    first,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "github" },
  )
  const user = await rawUser(f)
  const token = user._verificationToken
  await setRow(f, user.id, {
    updatedAt: new Date(Date.now() - 6 * 60_000).toISOString(),
  })
  const adapter = f.p.email as any
  const original = adapter.sendEmail
  adapter.sendEmail = async () => {
    throw new Error(`send failed for ${email} with ${token}`)
  }
  t.after(() => {
    adapter.sendEmail = original
  })
  const logged = t.mock.method(f.p.logger, "error", () => {})
  const failed = await flow(t, f, "github", { id: 42, email, name: "Ada" })
  assertOAuthFailure(
    failed,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "github" },
  )
  const text = logTextOf(logged)
  a.ok(logged.mock.calls.length > 0)
  a.doesNotMatch(text, new RegExp(email))
  a.doesNotMatch(text, new RegExp(token))
  a.equal((await rawUser(f))._verified, false)
})

test("linking an unverified user verifies them", async (t) => {
  const f = await boot(t, {
    auth: verifyAuth(),
    plugin: { allowVerifiedLink: true, allowOAuthAutoSignUp: false },
    extra: [
      customProvider("discord", (raw) => ({
        sub: String(raw.id),
        name: "Ada",
        email: String(raw.email),
        picture: "",
      })),
    ],
  })
  await f.signup()
  const seeded = await rawUser(f)
  a.equal(seeded._verified, false)
  a.ok(seeded._verificationToken)
  a.ok(seeded.hashedPassword)
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    username: "ada",
    avatar: null,
  })
  a.equal(r.status, 302)
  a.equal(r.headers.get("location"), "https://app.test/ok")
  a.equal(jwt(r).id, seeded.id)
  a.ok(pair(r))
  const fresh = await rawUser(f)
  a.equal(fresh._verified, true)
  a.equal(fresh._verificationToken ?? null, null)
  a.equal(fresh.hashedPassword ?? null, null)
  a.equal(fresh.hashSalt ?? null, null)
  a.equal(fresh.hashIterations ?? null, null)
  a.ok(fresh.hash)
  a.notEqual(fresh.hash, seeded.hash)
  a.equal((await accounts(f)).length, 1)
  a.equal((await f.login()).status, 400)
})
