import { test, a, boot, email, jwt } from "./h.js"
import { flow } from "./flow.js"
import {
  DiscordAuthProvider,
  JumpCloudAuthProvider,
} from "../src/providers/index.js"

test("provider subjects", async (t) => {
  const cfg = { client_id: "x", client_secret: "y" }
  const f = await boot(t, {
    extra: [DiscordAuthProvider(cfg), JumpCloudAuthProvider(cfg)],
  })
  const gh = jwt(await flow(t, f, "github", { id: 42, email }))
  a.equal(jwt(await flow(t, f, "github", { id: 42, email: null })).id, gh.id)
  a.ok((await flow(t, f, "github", { id: 43, email: null })).status >= 400)
  a.equal(
    (
      await flow(t, f, "discord", {
        id: "7",
        avatar: null,
        email: "d@example.org",
      })
    ).status,
    302,
  )
  await flow(t, f, "jumpcloud", { sub: "stable", email: "j@example.org" })
  const rows = await f.p.find({ collection: "accts" })
  a.deepEqual(
    rows.docs.map((x) => x.sub).sort(),
    ["42", "7", "stable"],
  )
})

test("bad provider data is refused without writes", async (t) => {
  const f = await boot(t)
  for (const raw of [
    null,
    [],
    "text",
    { email },
    { id: null, email },
    { id: " ", email },
    { id: 1.5, email },
    { id: 2 ** 60, email },
  ]) {
    const status = (await flow(t, f, "github", raw)).status
    a.ok(status >= 400 && status < 500, `${JSON.stringify(raw)}: ${status}`)
  }
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)

  const avatar_url = "https://avatars.test/42.png"
  a.equal(
    (await flow(t, f, "github", { id: 42, email, name: null, avatar_url }))
      .status,
    302,
  )
  const { docs } = await f.p.db.find<any>({ collection: "accts" })
  a.equal(docs[0].picture, avatar_url)
})
