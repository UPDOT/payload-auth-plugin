import { test } from "node:test"
import a from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { decodeJwt } from "jose"
import {
  buildConfig,
  createLocalReq,
  getPayload,
  handleEndpoints,
  type PayloadRequest,
} from "payload"
import * as payloadExports from "payload"
import { sqliteAdapter } from "@payloadcms/db-sqlite"
import { authPlugin } from "../src/index.js"
import {
  GitHubAuthProvider,
  PasswordProvider,
} from "../src/providers/index.js"
import {
  withAccountCollection,
  withUsersCollection,
} from "../src/collection/index.js"
import { OAuthAuthentication } from "../src/core/protocols/oauth/oauth_authentication.js"

// Payload before 3.90 has no instance keys: it caches a single global instance.
// Point that cache at the instance under test so that boots stay isolated.
export const legacyPayload = !("JWT_AUTH_VERSION" in payloadExports)
const selectInstance = (instance: any) => {
  if (!legacyPayload) return
  const cache = (globalThis as any)._payload
  cache.payload = instance
  cache.promise = null
}

process.env.PAYLOAD_FORCE_DRIZZLE_PUSH = "true"

export { test, a }

export const email = "ada@example.org"
export const password = "plain-pass-123"

export async function boot(t: any, opts: any = {}) {
  const dir = await mkdtemp(join(tmpdir(), "payload-auth-"))
  let p: any
  t.after(async () => {
    try {
      await p?.destroy()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  const mail: string[] = []
  const key = randomUUID()
  const base = {
    name: "app",
    usersCollectionSlug: "members",
    accountsCollectionSlug: "accts",
    allowOAuthAutoSignUp: true,
    successRedirectPath: "/ok",
    errorRedirectPath: "/err",
    providers: [
      PasswordProvider({
        emailTemplates: {
          forgotPassword: async ({ verificationCode }: any) => verificationCode,
        },
        ...opts.password,
      }),
      GitHubAuthProvider({ client_id: "x", client_secret: "y" }),
      ...(opts.extra ?? []),
    ],
  }
  const plugin = { ...base, ...opts.plugin }

  const config = buildConfig({
    secret: "s3cret",
    serverURL: opts.serverURL ?? "https://app.test",
    cookiePrefix: opts.cookiePrefix ?? "custom",
    telemetry: false,
    logger: { options: { level: "silent" } } as any,
    admin: { user: opts.admin ? "members" : "admins" },
    db: sqliteAdapter({
      client: { url: `file:${join(dir, "test.db")}` },
      push: true,
      ...(opts.tx === false ? {} : { transactionOptions: {} }),
    } as any),
    email: () =>
      ({
        name: "t",
        defaultFromAddress: "a@b.c",
        defaultFromName: "x",
        sendEmail: async (message: any) => {
          mail.push(String(message?.html ?? ""))
        },
      }) as any,
    collections: [
      withUsersCollection({
        slug: "members",
        auth: opts.auth ?? true,
        fields: [
          { name: "name", type: "text" },
          { name: "first_name", type: "text" },
          { name: "bio", type: "text" },
          { name: "role", type: "text", defaultValue: "user" },
        ],
        ...opts.users,
      }),
      withAccountCollection({ slug: "accts" }, "members"),
      {
        slug: "admins",
        auth: true,
        fields: [],
      },
    ],
    plugins: [
      authPlugin(plugin),
      ...(opts.two ? [authPlugin({ ...base, name: "second" })] : []),
    ],
  })

  selectInstance(null)
  p = await getPayload({ key, config })

  const call = (
    method: string,
    path: string,
    data?: unknown,
    cookie = "",
    token = "",
  ) => {
    selectInstance(p)
    return handleEndpoints({
      config,
      payloadInstanceCacheKey: key,
      request: new Request("https://app.test/api" + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          cookie,
          DisableAutologin: "true",
          ...(token ? { Authorization: "JWT " + token } : {}),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      }),
    })
  }

  const post = (kind: string, data: unknown, c = "") =>
    call("POST", `/${plugin.name}/auth/${kind}`, data, c)
  const signup = (over = {}) => post("signup", { email, password, ...over })
  const login = (over = {}) => post("signin", { email, password, ...over })
  const session = (kind: string, c: string) =>
    call("GET", `/${plugin.name}/session/${kind}`, undefined, c)
  const init = (address = email) =>
    post("forgot-password?stage=init", { email: address })
  const verify = (code: string) =>
    post("forgot-password?stage=verify", { code, password: "changed-123" })

  const row = async (address = email) =>
    (
      await p.find({
        collection: "members",
        where: { email: { equals: address } },
        depth: 0,
        showHiddenFields: true,
      })
    ).docs[0]
  // Payload 3.48 needs every required column when an array field is written.
  const set = async (data: Record<string, unknown>) => {
    const { id, email } = await row()
    return p.db.updateOne({
      collection: "members",
      id,
      data: { email, ...data },
    })
  }

  const oauth = async (over = {}, req?: PayloadRequest) =>
    OAuthAuthentication(
      plugin.name,
      {
        usersCollection: "members",
        accountsCollection: "accts",
      },
      plugin.allowOAuthAutoSignUp,
      !!plugin.useAdmin,
      p.secret,
      req ?? (await createLocalReq({}, p)),
      "/ok",
      "/err",
      {
        issuer: "https://a.test",
        sub: "42",
        email,
        name: "Ada",
        scope: "email",
        access_token: "private-at",
        claims: {},
        ...over,
      },
    )

  return {
    p,
    mail,
    call,
    post,
    signup,
    login,
    session,
    init,
    verify,
    row,
    set,
    oauth,
  }
}

export function pair(r: Response, key = "__app-session-token") {
  const value = r.headers
    .getSetCookie()
    .find((v) => v.startsWith(key + "="))
  a.ok(value, `missing ${key} on ${r.status}`)
  return value.split(";")[0]
}

export const jwt = (r: Response, key?: string) =>
  decodeJwt(pair(r, key).split("=")[1])
