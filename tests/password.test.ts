import { test, a, boot, pair, email, password, jwt } from "./h.js"
import { createLocalReq } from "payload"
import { resetPassword } from "../src/client/password.js"
import { saveSessions } from "../src/core/utils/session.js"

test("real client changes password", async (t) => {
  const f = await boot(t)
  await f.signup()
  const r = await f.login()
  a.equal(r.status, 302)
  a.equal(jwt(r).exp! - jwt(r).iat!, 7200)
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (url, opts) =>
      f.call(
        opts.method,
        new URL(String(url)).pathname.slice(4),
        JSON.parse(opts.body as string),
        pair(r),
      ),
  )
  const result = await resetPassword(
    { name: "app", baseURL: "https://app.test" },
    { email, currentPassword: password, newPassword: "another-123" },
  )
  fetch.mock.restore()
  a.ok(result.isSuccess)
  a.equal((await f.login()).status, 400)
  a.equal((await f.login({ password: "another-123" })).status, 302)
  await f.init()
  a.equal((await f.verify(f.mail[0])).status, 201)
  a.equal((await f.login({ password: "changed-123" })).status, 302)
})

test("admin mode changes password with the prefixed cookie", async (t) => {
  const f = await boot(t, { plugin: { useAdmin: true } })
  a.equal((await f.signup()).status, 201)
  const r = await f.login()
  a.equal(r.status, 302)
  const cookie = pair(r, "custom-token")
  const res = await f.post(
    "reset-password",
    { email, currentPassword: password, newPassword: "another-123" },
    cookie,
  )
  a.equal(res.status, 201)
  a.equal((await f.login()).status, 400)
  a.equal((await f.login({ password: "another-123" })).status, 302)
})

test("generic credentials and session-only updates", async (t) => {
  const f = await boot(t)
  await f.signup()
  const unknown = await f.login({ email: "missing@example.org" })
  const wrong = await f.login({ password: "wrong-pass-123" })
  a.equal(unknown.status, 400)
  a.equal(wrong.status, 400)
  a.deepEqual(await unknown.json(), await wrong.json())

  const r = await f.login()
  a.equal(r.status, 302)
  const cookie = pair(r)
  const resetUnknown = await f.post(
    "reset-password",
    {
      email: "missing@example.org",
      currentPassword: password,
      newPassword: "another-123",
    },
    cookie,
  )
  const resetWrong = await f.post(
    "reset-password",
    {
      email,
      currentPassword: "wrong-pass-123",
      newPassword: "another-123",
    },
    cookie,
  )
  a.equal(resetUnknown.status, 400)
  a.equal(resetWrong.status, 400)
  a.deepEqual(await resetUnknown.json(), await resetWrong.json())

  const writes: Record<string, unknown>[] = []
  const updateOne = f.p.db.updateOne
  f.p.db.updateOne = async function (this: unknown, args) {
    if (args.collection === "members") {
      writes.push({ ...(args.data as Record<string, unknown>) })
    }
    return updateOne.call(this as never, args)
  } as typeof updateOne
  const again = await f.login()
  f.p.db.updateOne = updateOne
  a.equal(again.status, 302)
  // The attempt counter writes on its own; only one write may carry sessions.
  const sessionWrites = writes.filter((write) => "sessions" in write)
  a.equal(sessionWrites.length, 1)
  a.deepEqual(Object.keys(sessionWrites[0]).sort(), ["sessions"])
  a.equal((sessionWrites[0].sessions as unknown[]).length, 2)
  for (const write of writes)
    if (write !== sessionWrites[0])
      a.deepEqual(Object.keys(write).sort(), ["lockUntil", "loginAttempts"])
  for (const name of ["loginAttempts", "lockUntil"])
    a.ok(!(name in sessionWrites[0]), name)
  for (const name of [
    "hashedPassword",
    "hashSalt",
    "hashIterations",
    "verificationHash",
    "verificationKind",
    "verificationTokenExpire",
    "verificationCode",
  ])
    a.ok(!(name in sessionWrites[0]), name)
})

test("existing plugin hashes use legacy salt and default iterations", async (t) => {
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "salt", type: "text", hidden: true },
      ],
    },
  })
  a.equal((await f.signup()).status, 201)
  const u = await f.row()
  const salt = u.hashSalt
  await f.set({ salt, hashSalt: null, hashIterations: null })
  a.equal((await f.login()).status, 302)
  await f.set({ salt: null, hashSalt: salt, hashIterations: null })
  a.equal((await f.login()).status, 302)
})

test("sign-in keeps required fields and ignores read hooks", async (t) => {
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        {
          name: "plan",
          type: "text",
          required: true,
          defaultValue: "basic",
          hooks: { afterRead: [() => "masked"] },
        },
      ],
    },
  })
  a.equal((await f.signup()).status, 201)
  const { hashedPassword } = await f.row()
  a.equal((await f.login()).status, 302)
  a.equal((await f.login()).status, 302)
  const raw = await f.p.db.findOne<any>({
    collection: "members",
    where: { email: { equals: email } },
  })
  a.equal(raw.plan, "basic")
  a.equal(raw.hashedPassword, hashedPassword)
  a.equal(raw.sessions.length, 2)
})

test("stale save preserves changed email and plan", async (t) => {
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        {
          name: "plan",
          type: "text",
          required: true,
          defaultValue: "basic",
          hooks: { afterRead: [() => "masked"] },
        },
      ],
    },
  })
  a.equal((await f.signup()).status, 201)
  const stale = await f.p.db.findOne<any>({
    collection: "members",
    where: { email: { equals: email } },
  })
  const changedEmail = "changed@example.org"
  await f.set({ email: changedEmail, plan: "pro" })
  const req = await createLocalReq({}, f.p)
  await saveSessions(req, "members", stale, [])
  const raw = await f.p.db.findOne<any>({
    collection: "members",
    where: { id: { equals: stale.id } },
  })
  a.equal(raw.email, changedEmail)
  a.equal(raw.plan, "pro")
})
