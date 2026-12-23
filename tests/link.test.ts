import { test, a, boot, email, password, pair, jwt } from "./h.js"
import { flow, assertOAuthFailure } from "./flow.js"
import { DiscordAuthProvider } from "../src/providers/index.js"

const discord = () =>
  DiscordAuthProvider({ client_id: "x", client_secret: "y" })

test("pre-registration", async (t) => {
  for (const allowVerifiedLink of [undefined, true]) {
    const f = await boot(t, {
      plugin: { allowVerifiedLink, allowOAuthAutoSignUp: false },
      extra: [discord()],
    })
    await f.signup()
    const id = (await f.row()).id
    const data = { email, password }
    await f.p.update({ collection: "members", id, data: { password } })
    const old = pair(await f.login())
    const enter = (verified) =>
      flow(t, f, "discord", { id: "9", email, verified, avatar: null })
    for (const flag of [false, undefined, "true"])
      assertOAuthFailure(
        await enter(flag),
        "sign_in_denied",
        "Sign-in was not allowed.",
      )
    a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
    const r = await enter(true)
    if (!allowVerifiedLink) {
      assertOAuthFailure(r, "sign_in_denied", "Sign-in was not allowed.")
      a.ok((await f.row()).hashedPassword)
      continue
    }
    a.equal(r.status, 302)
    a.equal(r.headers.get("location"), "https://app.test/ok")
    a.ok(pair(r))
    a.equal(jwt(r).id, id)
    a.equal((await f.row()).hashedPassword, null)
    a.equal((await f.login()).status, 400)
    await a.rejects(f.p.login({ collection: "members", data }))
    a.ok((await f.session("user", old)).status >= 400)
    a.equal((await f.session("user", pair(r))).status, 200)
    a.equal(jwt(await enter(true)).id, id)
    a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
  }
})

test("linking requires server-derived canLink and a unique normalized email", async (t) => {
  const f = await boot(t, {
    plugin: { allowOAuthAutoSignUp: true },
  })
  await f.signup()
  const existing = await f.row()
  for (const canLink of [undefined, false, "true"]) {
    const r = await f.oauth({
      issuer: "https://other.test",
      sub: "7",
      email: "ADA@Example.org",
      canLink: canLink as any,
    })
    a.ok(r.status >= 400)
  }
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)

  const linked = await f.oauth({
    issuer: "https://other.test",
    sub: "7",
    email: "ADA@Example.org",
    canLink: true,
  })
  a.equal(linked.status, 302)
  a.equal(jwt(linked).id, existing.id)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
})

test("ambiguous normalized email matches fail closed", async (t) => {
  const f = await boot(t, {
    plugin: { allowVerifiedLink: true, allowOAuthAutoSignUp: false },
    extra: [discord()],
  })
  await f.signup()
  await f.p.db.create({
    collection: "members",
    data: { email: "ADA@EXAMPLE.ORG" },
  })
  const before = await f.row()
  const r = await flow(t, f, "discord", {
    id: "9",
    email: "Ada@Example.org",
    verified: true,
    avatar: null,
  })
  assertOAuthFailure(r, "sign_in_denied", "Sign-in was not allowed.")
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  a.equal((await f.row()).hashedPassword, before.hashedPassword)
})

test("linking without transaction support fails closed", async (t) => {
  const f = await boot(t, {
    tx: false,
    plugin: { allowVerifiedLink: true, allowOAuthAutoSignUp: false },
    extra: [discord()],
  })
  await f.signup()
  const before = await f.row()
  const warn = t.mock.method(f.p.logger, "warn", () => {})
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    avatar: null,
  })
  assertOAuthFailure(r, "sign_in_denied", "Sign-in was not allowed.")
  const warnings = warn.mock.calls
    .map((call: any) => call.arguments.join(" "))
    .join(" ")
  a.match(warnings, /transactionOptions/)
  a.doesNotMatch(warnings, new RegExp(email))
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  a.equal((await f.row()).hashedPassword, before.hashedPassword)
})

test("unverified owner with another binding is rejected before cleanup", async (t) => {
  const f = await boot(t, {
    plugin: { allowVerifiedLink: true, allowOAuthAutoSignUp: false },
    extra: [discord()],
  })
  await f.signup()
  const before = await f.row()
  await f.p.db.create({
    collection: "accts",
    data: {
      user: before.id,
      issuerName: "https://other.test",
      sub: "1",
      access_token: "other",
    },
  })
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    avatar: null,
  })
  assertOAuthFailure(r, "sign_in_denied", "Sign-in was not allowed.")
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
  const after = await f.row()
  a.equal(after.hashedPassword, before.hashedPassword)
  a.equal(after.hashSalt, before.hashSalt)
})

test("linking clears unverified credentials, recovery and reset state", async (t) => {
  const f = await boot(t, {
    plugin: { allowVerifiedLink: true, allowOAuthAutoSignUp: false },
    extra: [discord()],
  })
  await f.signup()
  const before = await f.row()
  const data = { email, password }
  await f.p.update({
    collection: "members",
    id: before.id,
    data: { password },
  })
  const oldToken = jwt(await f.login())
  await f.set({
    verificationHash: "recovery-hash",
    verificationKind: "PASSWORD_RESTORE_V2",
    verificationTokenExpire: Math.floor(Date.now() / 1000) + 600,
    resetPasswordToken: "native-reset",
    resetPasswordExpiration: new Date(Date.now() + 600000).toISOString(),
    resetPasswordRequestedAt: new Date().toISOString(),
  })
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    avatar: null,
  })
  a.equal(r.status, 302)
  a.equal(r.headers.get("location"), "https://app.test/ok")
  a.ok(pair(r))
  const after = await f.row()
  for (const field of [
    "hashedPassword",
    "hashSalt",
    "hashIterations",
    "verificationHash",
    "verificationKind",
    "verificationTokenExpire",
    "resetPasswordToken",
    "resetPasswordExpiration",
    "resetPasswordRequestedAt", // absent on Payload 3.48
  ])
    a.equal(after[field] ?? null, null, field)
  a.notEqual(after.hash, before.hash)
  await a.rejects(f.p.login({ collection: "members", data }))
  const token = jwt(r)
  a.deepEqual(
    after.sessions.map((s: any) => s.id),
    [token.sid],
  )
  a.ok(!after.sessions.some((s: any) => s.id === oldToken.sid))
  a.equal((await f.login()).status, 400)
})

test("verified local owners keep credentials when linking", async (t) => {
  const f = await boot(t, {
    auth: { verify: true, useSessions: true },
    plugin: { allowVerifiedLink: true, allowOAuthAutoSignUp: false },
    extra: [discord()],
  })
  await f.signup()
  const id = (await f.row()).id
  const data = { email, password }
  await f.p.update({
    collection: "members",
    id,
    data: { password, _verified: true },
  })
  const oldToken = jwt(await f.login())
  const before = await f.row()
  a.equal(before._verified, true)
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    avatar: null,
  })
  a.equal(r.status, 302)
  a.equal(r.headers.get("location"), "https://app.test/ok")
  a.ok(pair(r))
  a.equal(jwt(r).id, id)
  const after = await f.row()
  for (const field of [
    "hashedPassword",
    "hashSalt",
    "hashIterations",
    "hash",
    "salt",
  ])
    a.equal(after[field], before[field], field)
  a.equal((await f.login()).status, 302)
  a.equal((await f.p.login({ collection: "members", data })).user.id, id)
  a.deepEqual(
    after.sessions.map((s: any) => s.id),
    [jwt(r).sid],
  )
  a.ok(!after.sessions.some((s: any) => s.id === oldToken.sid))
})

test("linking clears plugin credentials when collection auth is disabled", async (t) => {
  const f = await boot(t, {
    auth: false,
    plugin: { allowVerifiedLink: true, allowOAuthAutoSignUp: false },
    extra: [discord()],
  })
  await f.signup()
  const id = (await f.row()).id
  a.ok((await f.row()).hashedPassword)
  const r = await flow(t, f, "discord", {
    id: "9",
    email,
    verified: true,
    avatar: null,
  })
  a.equal(r.status, 302)
  a.equal(r.headers.get("location"), "https://app.test/ok")
  a.ok(pair(r))
  a.equal(jwt(r).id, id)
  const after = await f.row()
  a.equal(after.hashedPassword, null)
  a.equal(after.hashSalt, null)
  a.equal(after.hashIterations, null)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
})

test("local ownership counts as unverified unless verification is enabled", async (t) => {
  for (const verifyEnabled of [false, true]) {
    const f = await boot(t, {
      auth: verifyEnabled ? { verify: true } : true,
      plugin: { allowVerifiedLink: true, allowOAuthAutoSignUp: false },
      extra: [discord()],
    })
    await f.signup()
    const id = (await f.row()).id
    await f.p.update({
      collection: "members",
      id,
      data: { password, _verified: verifyEnabled ? false : true },
    })
    const before = await f.row()
    a.ok(before.hashedPassword)
    const r = await flow(t, f, "discord", {
      id: "9",
      email,
      verified: true,
      avatar: null,
    })
    a.equal(r.status, 302)
    a.equal(r.headers.get("location"), "https://app.test/ok")
    a.ok(pair(r))
    const after = await f.row()
    a.equal(after.hashedPassword, null, `verify=${verifyEnabled}`)
    a.equal(after.hashSalt, null, `verify=${verifyEnabled}`)
    a.equal(after.hashIterations, null, `verify=${verifyEnabled}`)
  }
})

test("linking never writes the unique verificationCode or matches substrings", async (t) => {
  const f = await boot(t, {
    plugin: { allowVerifiedLink: true, allowOAuthAutoSignUp: false },
    extra: [discord()],
  })
  await f.signup()
  // Payload writes the merged record back, so a stored value must survive.
  await f.set({ verificationCode: "obsolete-code" })
  const enter = (address: string) =>
    flow(t, f, "discord", {
      id: "9",
      email: address,
      verified: true,
      avatar: null,
    })
  for (const near of [email.slice(1), email.slice(0, -1), "%", "ada_example.org"])
    assertOAuthFailure(
      await enter(near),
      "sign_in_denied",
      "Sign-in was not allowed.",
    )
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)

  const writes: Record<string, unknown>[] = []
  const updateOne = f.p.db.updateOne
  f.p.db.updateOne = async function (this: unknown, args) {
    if (args.collection === "members")
      writes.push({ ...(args.data as Record<string, unknown>) })
    return updateOne.call(this as never, args)
  } as typeof updateOne
  const linked = await enter(email)
  a.equal(linked.status, 302)
  a.equal(linked.headers.get("location"), "https://app.test/ok")
  a.ok(pair(linked))
  a.ok(writes.length > 0)
  a.ok(writes.every((write) => write.verificationCode !== null))
  a.equal((await f.row()).verificationCode, "obsolete-code")
})
