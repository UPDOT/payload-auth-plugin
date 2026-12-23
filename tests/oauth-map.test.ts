import * as jose from "jose"
import { test, a, boot, pair, jwt, email } from "./h.js"
import { assertOAuthFailure, flow } from "./flow.js"
import {
  DiscordAuthProvider,
  KeyCloakAuthProvider,
  MicrosoftEntraAuthProvider,
} from "../src/providers/index.js"

const rawUser = async (f: any, id?: any): Promise<any> => {
  if (id !== undefined) {
    return (await f.p.db.findOne({
      collection: "members",
      where: { id: { equals: id } },
    })) as any
  }
  return (await f.p.db.findOne({
    collection: "members",
    where: { email: { equals: email } },
  })) as any
}

const accounts = async (f: any): Promise<any[]> =>
  (((await f.p.db.find({ collection: "accts", limit: 0, pagination: false })) as any)
    .docs ?? []) as any[]

const verifyAuth = () => ({
  verify: {
    generateEmailHTML: async ({ token }: any) => `verify:${token}`,
    generateEmailSubject: async () => "Verify your email",
  },
})

const providerInputKeys = [
  "claims",
  "issuer",
  "name",
  "picture",
  "provider",
  "sub",
  "userInfo",
]

const errorLogText = (mock: any): string =>
  mock.mock.calls
    .map((call: any) =>
      call.arguments
        .map((value: any) =>
          typeof value === "string" ? value : JSON.stringify(value),
        )
        .join(" "),
    )
    .join(" ")

const keycloakIssuer = "https://keycloak.test/realms/acme"
const entraIssuer = "https://tenant.ciamlogin.com/tenant/v2.0"

const keycloak = () =>
  KeyCloakAuthProvider({
    realm: "acme",
    domain: "keycloak.test",
    identifier: "keycloak",
    name: "Keycloak",
    client_id: "x",
    client_secret: "y",
  })

const entra = () =>
  MicrosoftEntraAuthProvider({
    tenant_id: "tenant",
    client_id: "x",
    client_secret: "y",
  })

const oidcFlow = async (
  t: any,
  f: any,
  id: string,
  issuer: string,
  raw: Record<string, any>,
  idClaims: Record<string, any>,
) => {
  const { privateKey } = await jose.generateKeyPair("RS256")
  const grant: {
    id_token?: string
    access_token: string
    refresh_token: string
  } = {
    access_token: "grant-secret-access-token",
    refresh_token: "grant-secret-refresh-token",
  }
  return flow(
    t,
    f,
    id,
    raw,
    async (url) => {
      const nonce = url.searchParams.get("nonce")
      a.ok(nonce, "authorization sends a nonce")
      const now = Math.floor(Date.now() / 1000)
      grant.id_token = await new jose.SignJWT({ nonce, ...idClaims })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer(issuer)
        .setAudience("x")
        .setSubject(String(raw.sub))
        .setIssuedAt(now)
        .setExpirationTime(now + 300)
        .sign(privateKey)
    },
    grant,
    "app",
    { issuer },
  )
}

test("GitHub avatar satisfies required field", async (t) => {
  const seen: any[] = []
  const createHookData: any[] = []
  const avatarUrl = "https://avatars.test/ada.png"
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "avatar", type: "text", required: true },
        { name: "bio", type: "text" },
      ],
      hooks: {
        beforeChange: [
          ({ data, operation }: any) => {
            if (operation === "create") {
              createHookData.push(structuredClone(data))
            }
            return data
          },
        ],
      },
    },
    plugin: {
      oauthProfile: {
        fields: ["avatar"],
        map: (input: any) => {
          seen.push({
            ...input,
            claims: structuredClone(input.claims),
            userInfo: structuredClone(input.userInfo),
          })
          const avatar = input.userInfo.avatar_url
          input.userInfo.avatar_url = "https://mutated.test/bad.png"
          input.userInfo.injected = "bad"
          input.claims.injected = "bad"
          return {
            avatar: typeof avatar === "string" ? avatar : null,
          }
        },
      },
    },
  })

  const r = await flow(
    t,
    f,
    "github",
    {
      id: 42,
      email,
      name: "Ada",
      avatar_url: avatarUrl,
      bio: "provider bio must not be saved",
    },
    undefined,
    {
      access_token: "grant-secret-access-token",
      refresh_token: "grant-secret-refresh-token",
    },
  )
  a.equal(r.status, 302)
  a.equal(r.headers.get("location"), "https://app.test/ok")
  a.ok(pair(r))

  const user = await rawUser(f)
  a.equal(user.avatar, avatarUrl)
  a.equal(user.name, "Ada")
  a.equal(user.bio ?? null, null)

  const [account] = await accounts(f)
  a.equal(account.picture, avatarUrl)
  a.equal(account.name, "Ada")
  a.equal(account.access_token, "grant-secret-access-token")
  a.equal(account.refresh_token, "grant-secret-refresh-token")

  a.equal(seen.length, 1)
  a.deepEqual(Object.keys(seen[0]).sort(), providerInputKeys)
  a.equal(seen[0].provider, "github")
  a.equal(seen[0].issuer, "https://github.com")
  a.equal(seen[0].sub, "42")
  a.equal(seen[0].name, "Ada")
  a.equal(seen[0].picture, avatarUrl)
  a.deepEqual(seen[0].claims, {})
  a.equal(seen[0].userInfo.avatar_url, avatarUrl)
  a.equal(seen[0].userInfo.injected, undefined)
  a.equal(user.claims ?? null, null)
  const serialized = JSON.stringify(seen[0])
  a.doesNotMatch(serialized, /grant-secret-access-token|grant-secret-refresh-token/)

  a.equal(createHookData.length, 1)
  a.equal(createHookData[0].avatar, avatarUrl)
  a.equal(createHookData[0].email, email)
})

test("GitHub avatar is saved during pending creation", async (t) => {
  const seen: any[] = []
  const avatarUrl = "https://avatars.test/pending.png"
  const f = await boot(t, {
    auth: verifyAuth(),
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "avatar", type: "text", required: true },
      ],
    },
    plugin: {
      oauthProfile: {
        fields: ["avatar"],
        map: (input: any) => {
          seen.push(input)
          return { avatar: input.userInfo.avatar_url ?? null }
        },
      },
    },
  })
  const r = await flow(t, f, "github", {
    id: 42,
    email,
    name: "Ada",
    avatar_url: avatarUrl,
  })
  assertOAuthFailure(
    r,
    "email_unverified",
    "Verify your email before signing in.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal(f.mail.length, 1)
  a.equal(seen.length, 1)
  const user = await rawUser(f)
  a.equal(user.avatar, avatarUrl)
  a.equal(user._verified, false)
  const [account] = await accounts(f)
  a.equal(account.access_token ?? null, null)
  a.equal(account.refresh_token ?? null, null)
})

test("Keycloak department and Entra custom claim", async (t) => {
  const seen: any[] = []
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "department", type: "text" },
        { name: "costCenter", type: "text" },
      ],
    },
    extra: [keycloak(), entra()],
    plugin: {
      oauthProfile: {
        fields: ["department", "costCenter"],
        map: (input: any) => {
          seen.push({
            provider: input.provider,
            issuer: input.issuer,
            sub: input.sub,
            name: input.name,
            picture: input.picture,
            keys: Object.keys(input).sort(),
            claims: structuredClone(input.claims),
            userInfo: structuredClone(input.userInfo),
          })
          const department = input.claims.department
          const costCenter = input.claims.costCenter
          input.claims.department = "mutated"
          input.claims.costCenter = "mutated"
          input.userInfo.name = "Mutated"
          input.userInfo.picture = "https://mutated.test/pic.png"
          return {
            department:
              typeof department === "string" ? department : undefined,
            costCenter:
              typeof costCenter === "string" ? costCenter : undefined,
          }
        },
      },
    },
  })

  const kcRaw = {
    sub: "kc-1",
    email,
    name: "Ada Keycloak",
    picture: "https://keycloak.test/ada.png",
    email_verified: true,
  }
  const kc = await oidcFlow(t, f, "keycloak", keycloakIssuer, kcRaw, {
    email,
    email_verified: true,
    department: "engineering",
  })
  a.equal(kc.status, 302)
  a.equal(kc.headers.get("location"), "https://app.test/ok")
  a.ok(pair(kc))

  const kcUser = await rawUser(f)
  a.equal(kcUser.department, "engineering")
  a.equal(kcUser.costCenter ?? null, null)
  a.equal(kcUser.claims.department, "engineering")
  const kcAccount = (await accounts(f)).find((x) => x.sub === "kc-1")
  a.equal(kcAccount.name, "Ada Keycloak")
  a.equal(kcAccount.picture, "https://keycloak.test/ada.png")

  const entraRaw = {
    sub: "entra-1",
    email: "entra@example.org",
    name: "Ada Entra",
    picture: "https://entra.test/ada.png",
    email_verified: true,
  }
  const ent = await oidcFlow(t, f, "msft-entra", entraIssuer, entraRaw, {
    email: "entra@example.org",
    email_verified: true,
    costCenter: "cc-42",
  })
  a.equal(ent.status, 302)
  a.equal(ent.headers.get("location"), "https://app.test/ok")
  a.ok(pair(ent))

  const entUser = await rawUser(f, (await f.p.db.findOne({
    collection: "members",
    where: { email: { equals: "entra@example.org" } },
  }) as any)?.id)
  a.equal(entUser.costCenter, "cc-42")
  a.equal(entUser.department ?? null, null)
  a.equal(entUser.claims.costCenter, "cc-42")
  const entAccount = (await accounts(f)).find((x) => x.sub === "entra-1")
  a.equal(entAccount.name, "Ada Entra")
  a.equal(entAccount.picture, "https://entra.test/ada.png")

  a.equal(seen.length, 2)
  for (const input of seen) {
    a.deepEqual(input.keys, providerInputKeys)
    a.doesNotMatch(
      JSON.stringify(input),
      /grant-secret-access-token|grant-secret-refresh-token/,
    )
  }
  a.equal(seen[0].provider, "keycloak")
  a.equal(seen[0].issuer, keycloakIssuer)
  a.equal(seen[0].sub, "kc-1")
  a.equal(seen[1].provider, "msft-entra")
  a.equal(seen[1].issuer, entraIssuer)
  a.equal(seen[1].sub, "entra-1")
})

test("default preserves edits; opt-in updates hooks/JWT", async (t) => {
  // Default: later sign-ins do not map or update.
  const defaultCalls: string[] = []
  const defaultUpdates: any[] = []
  const defaultLogins: any[] = []
  const defaultPlugin = {
    oauthProfile: {
      fields: ["department"],
      map: (input: any) => {
        defaultCalls.push(input.userInfo.department)
        return {
          department:
            typeof input.userInfo.department === "string"
              ? input.userInfo.department
              : null,
        }
      },
    },
  }
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "department", type: "text", saveToJWT: true },
      ],
      hooks: {
        afterChange: [
          ({ doc, operation }: any) => {
            if (operation === "update") defaultUpdates.push(doc.department)
          },
        ],
        beforeLogin: [
          ({ user }: any) => {
            defaultLogins.push(user.department)
          },
        ],
      },
    },
    plugin: defaultPlugin,
  })
  const first = await flow(t, f, "github", {
    id: 42,
    email,
    name: "Ada",
    department: "engineering",
  })
  a.equal(first.status, 302)
  a.equal(jwt(first).department, "engineering")
  a.deepEqual(defaultCalls, ["engineering"])
  const seeded = await rawUser(f)
  await f.p.update({
    collection: "members",
    id: seeded.id,
    data: { department: "edited" },
    overrideAccess: true,
  })
  defaultUpdates.length = 0
  defaultLogins.length = 0

  const second = await flow(t, f, "github", {
    id: 42,
    email,
    name: "Ada",
    department: "from-provider",
  })
  a.equal(second.status, 302)
  a.equal(second.headers.get("location"), "https://app.test/ok")
  a.deepEqual(defaultCalls, ["engineering"])
  a.deepEqual(defaultUpdates, [])
  a.deepEqual(defaultLogins, ["edited"])
  a.equal(jwt(second).department, "edited")
  a.equal((await rawUser(f)).department, "edited")

  // Opt-in: sign-ins map and update before hooks and JWT, with null clearing and
  // omitted keys keeping their current value.
  const optInCalls: string[] = []
  const optInUpdates: any[] = []
  const optInLogins: any[] = []
  const g = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "department", type: "text", saveToJWT: true },
        { name: "bio", type: "text" },
      ],
      hooks: {
        afterChange: [
          ({ doc, operation }: any) => {
            if (operation === "update") {
              optInUpdates.push({
                department: doc.department,
                bio: doc.bio,
              })
            }
          },
        ],
        beforeLogin: [
          ({ user }: any) => {
            optInLogins.push({
              department: user.department,
              bio: user.bio,
            })
          },
        ],
        afterLogin: [
          ({ user }: any) => {
            optInLogins.push({
              department: user.department,
              bio: user.bio,
            })
          },
        ],
      },
    },
    plugin: {
      oauthProfile: {
        fields: ["department", "bio"],
        updateOnSignIn: true,
        map: (input: any) => {
          optInCalls.push(String(input.userInfo.department))
          const patch: Record<string, string | null> = {}
          if (input.userInfo.department !== undefined) {
            patch.department =
              typeof input.userInfo.department === "string"
                ? input.userInfo.department
                : null
          }
          if (typeof input.userInfo.bio === "string") {
            patch.bio = input.userInfo.bio
          }
          return patch
        },
      },
    },
  })
  const gFirst = await flow(t, g, "github", {
    id: 42,
    email,
    name: "Ada",
    department: "engineering",
    bio: "initial",
  })
  a.equal(gFirst.status, 302)
  a.equal(jwt(gFirst).department, "engineering")
  const gUser = await rawUser(g)
  await g.p.update({
    collection: "members",
    id: gUser.id,
    data: { department: "edited", bio: "edited bio" },
    overrideAccess: true,
  })
  optInUpdates.length = 0
  optInLogins.length = 0

  const gSecond = await flow(t, g, "github", {
    id: 42,
    email,
    name: "Ada",
    department: "finance",
  })
  a.equal(gSecond.status, 302)
  a.equal(gSecond.headers.get("location"), "https://app.test/ok")
  a.deepEqual(optInCalls, ["engineering", "finance"])
  a.deepEqual(optInUpdates, [{ department: "finance", bio: "edited bio" }])
  a.deepEqual(optInLogins, [
    { department: "finance", bio: "edited bio" },
    { department: "finance", bio: "edited bio" },
  ])
  a.equal(jwt(gSecond).department, "finance")
  a.equal((await rawUser(g)).bio, "edited bio")

  const gThird = await flow(t, g, "github", {
    id: 42,
    email,
    name: "Ada",
    department: null,
  })
  a.equal(gThird.status, 302)
  a.equal((await rawUser(g)).department, null)
  a.equal((await rawUser(g)).bio, "edited bio")
  a.equal(jwt(gThird).department, null)
})

test("mapping updates linked users only when opted in and never on refused sign-in", async (t) => {
  const calls: any[] = []
  const mapping = {
    fields: ["department"],
    updateOnSignIn: true,
    map: (input: any) => {
      calls.push(input.userInfo.department)
      return { department: input.userInfo.department ?? null }
    },
  }
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "department", type: "text" },
      ],
    },
    extra: [DiscordAuthProvider({ client_id: "x", client_secret: "y" })],
    plugin: { allowVerifiedLink: true, oauthProfile: mapping },
  })
  await f.signup()
  const linked = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    username: "ada",
    avatar: null,
    department: "linked",
  })
  a.equal(linked.status, 302)
  a.equal(linked.headers.get("location"), "https://app.test/ok")
  a.deepEqual(calls, ["linked"])
  a.equal((await rawUser(f)).department, "linked")

  const deniedCalls: any[] = []
  const g = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "department", type: "text" },
      ],
    },
    extra: [DiscordAuthProvider({ client_id: "x", client_secret: "y" })],
    plugin: {
      allowVerifiedLink: false,
      oauthProfile: {
        ...mapping,
        map: (input: any) => {
          deniedCalls.push(input.userInfo.department)
          return { department: input.userInfo.department ?? null }
        },
      },
    },
  })
  await g.signup()
  const denied = await flow(t, g, "discord", {
    id: "9",
    email,
    verified: true,
    username: "ada",
    avatar: null,
    department: "denied",
  })
  assertOAuthFailure(
    denied,
    "sign_in_denied",
    "Sign-in was not allowed.",
    "/err",
    { instance: "app", provider: "discord" },
  )
  a.deepEqual(deniedCalls, [])
  a.equal((await rawUser(g)).department ?? null, null)
  a.equal((await accounts(g)).length, 0)
})

test("missing required/throw rolls back", async (t) => {
  // Missing required field on creation: mapper output is in the create hook,
  // but the row and account are rolled back and no auth cookie is issued.
  const createHookData: any[] = []
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "department", type: "text" },
        { name: "avatar", type: "text", required: true },
      ],
      hooks: {
        beforeChange: [
          ({ data, operation }: any) => {
            if (operation === "create") createHookData.push(data)
            return data
          },
        ],
      },
    },
    plugin: {
      oauthProfile: {
        fields: ["department"],
        map: (input: any) => ({ department: input.userInfo.department ?? null }),
      },
    },
  })
  const errorLog = t.mock.method(f.p.logger, "error", () => {})
  const missing = await flow(
    t,
    f,
    "github",
    {
      id: 42,
      email,
      name: "Ada",
      department: "engineering",
    },
    undefined,
    { access_token: "grant-secret-token" },
  )
  assertOAuthFailure(
    missing,
    "sign_in_failed",
    "Sign-in failed. Please try again.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal(createHookData.length, 1)
  a.equal(createHookData[0].department, "engineering")
  a.equal(createHookData[0].avatar, undefined)
  a.equal(await f.row(), undefined)
  a.equal((await accounts(f)).length, 0)
  a.doesNotMatch(
    missing.headers.get("location")!,
    /grant-secret-token|avatar|department/,
  )

  // Mapper exception on creation: generic redirected failure, no partial rows.
  const secret = "mapper-secret-provider-value"
  const g = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "department", type: "text" },
      ],
    },
    plugin: {
      oauthProfile: {
        fields: ["department"],
        map: () => {
          throw new Error(secret)
        },
      },
    },
  })
  const throwLog = t.mock.method(g.p.logger, "error", () => {})
  const thrown = await flow(
    t,
    g,
    "github",
    { id: 42, email, name: "Ada" },
    undefined,
    { access_token: "grant-secret-token" },
  )
  assertOAuthFailure(
    thrown,
    "sign_in_failed",
    "Sign-in failed. Please try again.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.equal(await g.row(), undefined)
  a.equal((await accounts(g)).length, 0)
  const throwLogText = errorLogText(throwLog)
  a.match(throwLogText, /oauthProfile\.map threw an error/)
  a.doesNotMatch(throwLogText, new RegExp(secret))
  a.doesNotMatch(throwLogText, /grant-secret-token/)
  a.doesNotMatch(
    thrown.headers.get("location")!,
    new RegExp(secret),
  )

  // Mapper exception on an existing opt-in user: the account update is rolled
  // back, no update hook runs, and no auth cookie is issued.
  let throwUpdate = false
  const updates: any[] = []
  const h = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "department", type: "text" },
      ],
      hooks: {
        afterChange: [
          ({ doc, operation }: any) => {
            if (operation === "update") updates.push(doc.department)
          },
        ],
      },
    },
    plugin: {
      oauthProfile: {
        fields: ["department"],
        updateOnSignIn: true,
        map: (input: any) => {
          if (throwUpdate) throw new Error(secret)
          return { department: input.userInfo.department ?? null }
        },
      },
    },
  })
  const seed = await flow(t, h, "github", {
    id: 42,
    email,
    name: "Ada",
    department: "engineering",
  })
  a.equal(seed.status, 302)
  const before = await rawUser(h)
  const beforeAccount = (await accounts(h))[0]
  updates.length = 0
  throwUpdate = true

  const failedUpdate = await flow(t, h, "github", {
    id: 42,
    email,
    name: "Changed",
    department: "finance",
    avatar_url: "https://changed.test/avatar.png",
  })
  assertOAuthFailure(
    failedUpdate,
    "sign_in_failed",
    "Sign-in failed. Please try again.",
    "/err",
    { instance: "app", provider: "github" },
  )
  a.deepEqual(updates, [])
  const after = await rawUser(h)
  const afterAccount = (await accounts(h))[0]
  a.equal(after.department, "engineering")
  a.equal(after.department, before.department)
  a.equal(afterAccount.name, beforeAccount.name)
  a.equal(afterAccount.picture, beforeAccount.picture)
})
