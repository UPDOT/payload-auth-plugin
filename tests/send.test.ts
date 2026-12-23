import { test, a, boot } from "./h.js"
import { createHmac } from "node:crypto"

test("one email per minute", async (t) => {
  const f = await boot(t)
  await f.signup()

  const known = await f.init()
  const unknown = await f.init("missing@example.org")
  a.equal(known.status, 201)
  a.equal(unknown.status, 201)
  a.deepEqual(await known.json(), await unknown.json())

  await f.init()
  a.equal(f.mail.length, 1)

  const [code] = f.mail
  const u = await f.row()
  const now = Math.floor(Date.now() / 1000)
  a.match(code, /^[\w-]{43}$/)
  a.ok(!JSON.stringify(u).includes(code))
  a.equal(
    u.verificationHash,
    createHmac("sha256", f.p.secret)
      .update(JSON.stringify(["restore-v2", "members", code]))
      .digest("base64url"),
  )
  a.ok(
    u.verificationTokenExpire - now <= 900 &&
      u.verificationTokenExpire - now >= 895,
  )

  await f.set({ verificationTokenExpire: now + 839 })
  await f.init()
  a.equal(f.mail.length, 2)
})

test("concurrent requests send one email", async (t) => {
  const f = await boot(t)
  await f.signup()

  const responses = await Promise.all([f.init(), f.init(), f.init()])
  const bodies = await Promise.all(responses.map((response) => response.json()))
  for (const response of responses) {
    a.equal(response.status, 201)
  }
  for (const body of bodies) {
    a.deepEqual(body, bodies[0])
  }
  a.equal(f.mail.length, 1)
})

test("recovery never writes the removed verificationCode field", async (t) => {
  const f = await boot(t)
  await f.signup()
  const names = f.p.collections.members.config.flattenedFields.map(
    (field: { name?: string }) => field.name,
  )
  a.ok(!names.includes("verificationCode"))
  const writes: Record<string, unknown>[] = []
  const updateOne = f.p.db.updateOne
  f.p.db.updateOne = async function (this: unknown, args) {
    writes.push({ ...(args.data as Record<string, unknown>) })
    return updateOne.call(this as never, args)
  } as typeof updateOne
  await f.init()
  a.equal(f.mail.length, 1)
  a.equal(writes.length, 1)
  a.ok("verificationHash" in writes[0])
  a.ok(!("verificationCode" in writes[0]))
})
