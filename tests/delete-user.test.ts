import type { CollectionConfig } from "payload"
import { test, a, boot, jwt } from "./h.js"
import { deleteLinkedAccounts } from "../src/collection/hooks.js"

const hook = deleteLinkedAccounts("accts")
// Existing configs that use the hook in afterDelete must still compile.
export const both: CollectionConfig["hooks"] = {
  beforeDelete: [hook],
  afterDelete: [hook],
}

test("deleting a user deletes only their linked accounts", async (t) => {
  const f = await boot(t, { users: { hooks: { beforeDelete: [hook] } } })
  const one = jwt(await f.oauth())
  const two = jwt(await f.oauth({ sub: "43", email: "b@example.org" }))
  await f.p.delete({ collection: "members", id: one.id })
  const { docs } = await f.p.find({ collection: "accts", depth: 0 })
  a.deepEqual(docs.map((d: any) => d.user), [two.id])
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)

  // Bulk delete, as the admin panel's list view does it.
  const bulk = await f.p.delete({
    collection: "members",
    where: { id: { in: [two.id] } },
  })
  a.deepEqual(bulk.errors, [])
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
})

test("a failed user delete keeps the linked accounts", async (t) => {
  const f = await boot(t, {
    users: {
      hooks: {
        beforeDelete: [
          hook,
          () => {
            throw new Error("no")
          },
        ],
      },
    },
  })
  const { id } = jwt(await f.oauth())
  await a.rejects(f.p.delete({ collection: "members", id }))
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 1)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 1)
})
