import { test, a, boot, email, password } from "./h.js"

test("self, foreign same id, admin and overrides", async (t) => {
  const f = await boot(t)
  a.ok(
    (await f.call("POST", "/members/first-register", { email, password }))
      .status >= 400,
  )
  a.equal(await f.row(), undefined)

  const seed = async (
    g: typeof f,
    collection: string,
    address = email,
  ) => {
    const data = { email: address, password }
    const u = await g.p.create({ collection, data })
    const { token } = await g.p.login({ collection, data })
    a.ok(token)
    return { id: u.id, token }
  }

  const m = await seed(f, "members")
  const other = await seed(f, "members", "b@example.org")
  const admin = await seed(f, "admins")
  a.equal(m.id, admin.id)

  const list = await f.call("GET", "/members", undefined, "", m.token)
  a.deepEqual(
    (await list.json()).docs.map((d) => d.id),
    [m.id],
  )
  a.equal(
    (await f.call("GET", "/members/" + m.id, undefined, "", admin.token))
      .status,
    200,
  )
  for (const id of [m.id, other.id])
    a.ok(
      (await f.call("PATCH", "/members/" + id, { role: "admin" }, "", m.token))
        .status >= 400,
    )

  const k = await f.p.db.create({
    collection: "accts",
    data: {
      user: m.id,
      issuerName: "A",
      sub: "1",
      access_token: "secret",
    },
    returning: true,
  })
  a.ok((await f.call("GET", "/accts", undefined, "", m.token)).status >= 400)
  a.ok((await f.call("DELETE", "/accts/" + k.id)).status >= 400)

  const g = await boot(t, { admin: true })
  const owner = await seed(g, "members")
  const b = await seed(g, "members", "b@example.org")
  a.equal(
    (await g.call("PATCH", "/members/" + b.id, { name: "OK" }, "", owner.token))
      .status,
    200,
  )

  // Not the admin panel's collection here, and the id matches a member's.
  const foreign = await seed(g, "admins")
  a.equal(foreign.id, owner.id)
  a.ok(
    (await g.call("GET", "/members/" + owner.id, undefined, "", foreign.token))
      .status >= 400,
  )

  const h = await boot(t, { users: { access: { read: () => true } } })
  a.equal((await h.call("GET", "/members")).status, 200)
  a.ok(
    (await h.call("POST", "/members", { email, password })).status >= 400,
  )
})
