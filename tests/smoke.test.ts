import { test, a, boot, email, password } from "./h.js"

test("isolated endpoints", async (t) => {
  const f = await boot(t)
  const g = await boot(t)
  await f.p.create({ collection: "members", data: { email, password } })
  a.ok(await f.row())
  a.equal(await g.row(), undefined)
  a.equal((await f.session("user", "")).status, 403)
})
