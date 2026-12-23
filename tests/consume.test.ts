import { test, a, boot, password } from "./h.js"
import { verifyPassword } from "../src/core/utils/password.js"

test("legacy, expiry, concurrency, replay", async (t) => {
  const f = await boot(t)
  await f.signup()
  const now = Math.floor(Date.now() / 1000)
  await f.set({
    verificationKind: "PASSWORD_RESTORE",
    verificationHash: "legacy",
    verificationTokenExpire: now + 604800,
  })
  const names = f.p.collections.members.config.flattenedFields.map(
    (field: { name?: string }) => field.name,
  )
  a.ok(!names.includes("verificationCode"))
  a.ok(names.includes("verificationKind"))
  a.equal((await f.verify("123456")).status, 400)

  await f.init()
  await f.set({ verificationTokenExpire: now - 1 })
  a.equal((await f.verify(f.mail[0])).status, 400)

  await f.init()
  const code = f.mail[1]
  for (let i = 0; i < 5; i++) {
    a.equal((await f.verify("00000" + i)).status, 400)
  }

  const results = await Promise.all([f.verify(code), f.verify(code)])
  a.deepEqual(
    results.map((r) => r.status).sort(),
    [201, 400],
  )

  a.equal((await f.verify(code)).status, 400)
  a.equal((await f.row()).verificationHash, null)
})

test("a token works only for its own kind and stores the new password", async (t) => {
  const f = await boot(t)
  await f.signup()
  const before = await f.row()
  await f.init()
  const [code] = f.mail

  await f.set({ verificationKind: "OTHER" })
  a.equal((await f.verify(code)).status, 400)
  a.equal((await f.row()).hashedPassword, before.hashedPassword)

  await f.set({ verificationKind: "PASSWORD_RESTORE_V2" })
  const verified = await f.verify(code)
  a.equal(verified.status, 201)
  const u = await f.row()
  const matches = (p: string) =>
    verifyPassword(p, u.hashedPassword, u.hashSalt, u.hashIterations)
  a.equal(await matches("changed-123"), true)
  a.equal(await matches(password), false)
  a.equal(u.verificationKind, null)
  a.equal(u.verificationTokenExpire, null)
})
