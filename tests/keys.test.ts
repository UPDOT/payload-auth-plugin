import { test, a, boot } from "./h.js"

test("two instances", async (t) => {
  const f = await boot(t, { two: true })
  a.equal(
    f.p.config.collections.filter((c) => c.slug === "apiKeys").length,
    1,
  )
  const k = await f.p.create({
    collection: "apiKeys",
    data: { collections: [] },
  })
  for (const [m, path] of [
    ["POST", ""],
    ["GET", ""],
    ["PATCH", "/" + k.id],
    ["DELETE", "/" + k.id],
  ])
    a.ok(
      [401, 403].includes(
        (
          await f.call(
            m,
            "/apiKeys" + path,
            ["PATCH", "POST"].includes(m) ? { collections: [] } : undefined,
          )
        ).status,
      ),
    )
})
