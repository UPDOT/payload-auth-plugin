import { test, a, boot, jwt } from "./h.js"

test("same sub, two issuers", async (t) => {
  const f = await boot(t)
  const x = jwt(await f.oauth())
  const y = jwt(
    await f.oauth({
      issuer: "https://b.test",
      email: "b@example.org",
    }),
  )
  a.notEqual(x.id, y.id)

  const again = jwt(await f.oauth({ email: "b@example.org" }))
  a.equal(again.id, x.id)
  a.equal(again.email, x.email)
  a.ok((await f.oauth({ issuer: "https://old.test" })).status >= 400)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 2)
})

test("blank issuer and sub are rejected without writes", async (t) => {
  const f = await boot(t)
  for (const over of [
    { issuer: "" },
    { issuer: "   " },
    { sub: "" },
    { sub: "   " },
  ]) {
    a.ok((await f.oauth(over)).status >= 400)
  }
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)
})

test("multiple accounts for one issuer and sub are rejected", async (t) => {
  const f = await boot(t)
  const x = jwt(await f.oauth())
  await f.oauth({
    issuer: "https://a.test",
    sub: "99",
    email: "b@example.org",
  })

  const originalFind = f.p.db.find
  const query = {
    collection: "accts",
    where: {
      and: [
        { issuerName: { equals: "https://a.test" } },
        { sub: { equals: "42" } },
      ],
    },
  }
  const { docs } = await originalFind.call(f.p.db, query)
  a.equal(docs.length, 1)
  f.p.db.find = async (args: any) =>
    args?.collection === "accts"
      ? { docs: [...docs, { ...docs[0], id: "duplicate" }] }
      : originalFind.call(f.p.db, args)

  try {
    a.ok((await f.oauth()).status >= 400)
  } finally {
    f.p.db.find = originalFind
  }
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 2)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 2)
  // The original account was not reassigned or mutated.
  const original = await f.p.db.findOne({
    collection: "accts",
    where: {
      and: [
        { issuerName: { equals: "https://a.test" } },
        { sub: { equals: "42" } },
        { user: { equals: x.id } },
      ],
    },
  })
  a.equal(original?.access_token, "private-at")
})

test("dangling account owner is rejected", async (t) => {
  const f = await boot(t)
  const x = jwt(await f.oauth())
  const client = (f.p.db as any).client
  await client.execute("PRAGMA foreign_keys = OFF")
  await client.execute({
    sql: "DELETE FROM members WHERE id = ?",
    args: [x.id],
  })
  await client.execute("PRAGMA foreign_keys = ON")

  a.ok((await f.oauth()).status >= 400)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)
})

test("hit retains owner, stored email and issuer across updates", async (t) => {
  const f = await boot(t)
  const x = jwt(await f.oauth())
  const again = jwt(
    await f.oauth({
      email: "other@example.org",
      sub: "42",
      issuer: "https://a.test",
      access_token: "updated-at",
    }),
  )

  a.equal(again.id, x.id)
  a.equal(again.email, x.email)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
  const { docs } = await f.p.db.find({
    collection: "accts",
    where: { sub: { equals: "42" } },
  })
  a.equal(docs[0].issuerName, "https://a.test")
  a.equal(docs[0].user, x.id)
  a.equal(docs[0].access_token, "updated-at")
})

test("a miss with an existing email is denied without writes", async (t) => {
  const f = await boot(t)
  const x = jwt(await f.oauth())
  const res = await f.oauth({
    issuer: "https://other.test",
    sub: "7",
    email: x.email,
  })
  a.ok(res.status >= 400)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
})
