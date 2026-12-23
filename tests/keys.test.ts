import { test, a, boot } from "./h.js"
import { buildConfig, getPayload } from "payload"
import { sqliteAdapter } from "@payloadcms/db-sqlite"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { authPlugin } from "../src/index.js"
import {
  withAccountCollection,
  withUsersCollection,
} from "../src/collection/index.js"

const basePlugin = {
  name: "app",
  usersCollectionSlug: "members",
  accountsCollectionSlug: "accts",
  allowOAuthAutoSignUp: true,
  successRedirectPath: "/ok",
  errorRedirectPath: "/err",
  providers: [],
}

test("no generated keys", async (t) => {
  const f = await boot(t, { two: true })
  a.equal(f.p.collections.apiKeys, undefined)
  a.equal((await f.call("POST", "/apiKeys", { collections: [] })).status, 404)
})

test("caller apiKeys survives", async (t) => {
  const fields = [{ name: "label", type: "text" as const }]
  const access = {
    read: () => true,
    create: () => false,
    update: () => false,
    delete: () => false,
  }
  const apiKeys = {
    slug: "apiKeys",
    fields,
    access,
  }

  const localConfig = {
    serverURL: "https://app.test",
    admin: { user: "admins" },
    collections: [
      withUsersCollection({ slug: "members", auth: true, fields: [] }),
      withAccountCollection({ slug: "accts" }, "members"),
      { slug: "admins", auth: true, fields: [] },
      apiKeys,
    ],
  }
  const transformed = authPlugin({ ...basePlugin, name: "second" })(
    authPlugin(basePlugin)(localConfig),
  )
  const preserved = (transformed.collections ?? []).filter(
    (collection) => collection.slug === "apiKeys",
  )
  a.equal(preserved.length, 1)
  a.equal(preserved[0].fields, fields)
  a.equal(preserved[0].access, access)

  const dir = await mkdtemp(join(tmpdir(), "payload-auth-"))
  let p: any
  t.after(async () => {
    try {
      await p?.destroy()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
  const config = buildConfig({
    secret: "s3cret",
    serverURL: "https://app.test",
    telemetry: false,
    logger: { options: { level: "silent" } } as any,
    admin: { user: "admins" },
    db: sqliteAdapter({
      client: { url: `file:${join(dir, "test.db")}` },
      push: true,
      transactionOptions: {},
    } as any),
    collections: [
      withUsersCollection({ slug: "members", auth: true, fields: [] }),
      withAccountCollection({ slug: "accts" }, "members"),
      { slug: "admins", auth: true, fields: [] },
      apiKeys,
    ],
    plugins: [
      authPlugin(basePlugin),
      authPlugin({ ...basePlugin, name: "second" }),
    ],
  })
  p = await getPayload({ key: randomUUID(), config })

  a.equal(
    p.config.collections.filter((collection: any) => collection.slug === "apiKeys")
      .length,
    1,
  )
  const booted = p.collections.apiKeys.config
  a.ok(booted.fields.some((field: any) => field.name === "label"))
  a.equal(
    booted.fields.some((field: any) => field.name === "collections"),
    false,
  )
  a.equal(booted.access.read({} as any), true)
  a.equal(booted.access.create({} as any), false)
})
