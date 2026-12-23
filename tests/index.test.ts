import { test, a, boot } from "./h.js"
import { createLocalReq } from "payload"
import { withAccountCollection } from "../src/collection/index.js"
import { withOAuthErrorRedirect } from "../src/core/routeHandlers/oauthFailure.js"

test("database enforces pairs", async (t) => {
  const f = await boot(t)
  await f.oauth()
  const id = (await f.row()).id
  const add = (issuerName: string) =>
    f.p.db.create({
      collection: "accts",
      data: { issuerName, sub: "42", user: id },
      returning: true,
    })
  await a.rejects(add("https://a.test"))
  a.ok(await add("https://b.test"))
})

test("account index is unique and keeps custom indexes", () => {
  const custom = { fields: ["scope", "name"], unique: false }
  const equivalent = { fields: ["issuerName", "sub"], unique: true }
  const nonUnique = { fields: ["issuerName", "sub"], unique: false }
  const reversed = { fields: ["sub", "issuerName"], unique: true }

  for (const incoming of [
    undefined,
    [custom],
    [custom, equivalent],
    [equivalent, custom],
    [custom, nonUnique],
    [custom, reversed],
  ]) {
    const config = withAccountCollection(
      {
        slug: "accts",
        ...(incoming ? { indexes: incoming } : {}),
      },
      "members",
    )
    const indexes = config.indexes ?? []
    const pair = indexes.filter(
      (index) =>
        index.fields.length === 2 &&
        index.fields.includes("issuerName") &&
        index.fields.includes("sub"),
    )
    a.equal(pair.length, 1)
    a.equal(pair[0].unique, true)
    if (incoming) {
      a.ok(indexes.some((index) => index.fields.join() === "scope,name"))
    } else {
      a.deepEqual(indexes, [{ fields: ["issuerName", "sub"], unique: true }])
    }
  }
})

test(
  "losing insert",
  { timeout: 60000 },
  async (t) => {
    const f = await boot(t)
    const create = f.p.db.create
    let loss = true
    f.p.db.create = async (args: any) => {
      if (loss && args?.collection === "accts") {
        loss = false
        throw new Error(
          "UNIQUE constraint failed: accts.issuerName, accts.sub",
        )
      }
      return create.call(f.p.db, args)
    }

    try {
      const req = await createLocalReq({}, f.p)
      const failed = await withOAuthErrorRedirect(req, "/err", () =>
        f.oauth({}, req),
      )
      a.equal(failed.status, 302)
      const location = new URL(failed.headers.get("location")!)
      a.equal(location.pathname, "/err")
      a.equal(location.searchParams.get("error"), "sign_in_failed")
      const cookies = failed.headers.getSetCookie()
      a.ok(
        !cookies.some(
          (cookie) =>
            cookie.startsWith("__app-session-token=") ||
            cookie.startsWith("custom-token="),
        ),
      )
      a.equal(await f.row(), undefined)
      a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)

      // Retry succeeds and creates the winning account.
      const winner = await f.oauth()
      a.equal(winner.status, 302)
      const owner = await f.row()
      a.ok(owner)
      a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)

      // A later retry for the same provider identity uses the winner.
      const hit = await f.oauth({ email: "other@example.org" })
      a.equal(hit.status, 302)
      a.equal((await f.row("other@example.org")), undefined)
      a.equal((await f.row()).id, owner.id)
      a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
      a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
    } finally {
      f.p.db.create = create
    }
  },
)
