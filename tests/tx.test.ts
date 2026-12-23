import { test, a, boot } from "./h.js"
import { createLocalReq, initTransaction, killTransaction } from "payload"

test("rollback and reuse", { timeout: 15000 }, async (t) => {
  let fail = true
  const f = await boot(t, {
    users: {
      hooks: {
        afterLogin: [
          () => {
            if (fail) throw Error("stop")
          },
        ],
      },
    },
  })

  await a.rejects(f.oauth(), /stop/)
  a.equal(await f.row(), undefined)
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)

  fail = false
  const req = await createLocalReq({}, f.p)
  await initTransaction(req)
  const id = req.transactionID
  a.equal((await f.oauth({}, req)).status, 302)
  a.equal(req.transactionID, id)
  await killTransaction(req)
  a.equal(await f.row(), undefined)
  a.equal((await f.oauth()).status, 302)
})

test(
  "nested failure is left to the outer owner",
  { timeout: 15000 },
  async (t) => {
    let fail = true
    const f = await boot(t, {
      users: {
        hooks: {
          afterLogin: [
            () => {
              if (fail) throw Error("stop")
            },
          ],
        },
      },
    })

    const req = await createLocalReq({}, f.p)
    await initTransaction(req)
    const id = req.transactionID

    await a.rejects(f.oauth({}, req), /stop/)
    a.equal(req.transactionID, id)

    await killTransaction(req)
    a.equal(await f.row(), undefined)
    a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  },
)

test(
  "early error responses are returned after rollback",
  { timeout: 15000 },
  async (t) => {
    const f = await boot(t, { plugin: { allowOAuthAutoSignUp: false } })

    const req = await createLocalReq({}, f.p)
    a.equal((await f.oauth({}, req)).status, 404)
    a.equal(req.transactionID, undefined)
    a.equal(await f.row(), undefined)
    a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  },
)

test(
  "adapter without transactions still authenticates",
  { timeout: 15000 },
  async (t) => {
    const f = await boot(t, { tx: false })

    const res = await f.oauth()
    a.equal(res.status, 302)
    a.ok(await f.row())
    a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
  },
)
