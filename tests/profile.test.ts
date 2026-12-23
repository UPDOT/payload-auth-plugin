import { test, a, boot, email, pair, jwt } from "./h.js"
import { flow, assertOAuthFailure } from "./flow.js"
import {
  DiscordAuthProvider,
  JumpCloudAuthProvider,
} from "../src/providers/index.js"

test("provider subjects", async (t) => {
  const cfg = { client_id: "x", client_secret: "y" }
  const f = await boot(t, {
    extra: [DiscordAuthProvider(cfg), JumpCloudAuthProvider(cfg)],
  })
  const first = await flow(t, f, "github", { id: 42, email })
  a.equal(first.status, 302)
  a.equal(first.headers.get("location"), "https://app.test/ok")
  a.ok(pair(first))
  const gh = jwt(first)
  const again = await flow(t, f, "github", { id: 42, email: null })
  a.equal(again.status, 302)
  a.equal(again.headers.get("location"), "https://app.test/ok")
  a.ok(pair(again))
  a.equal(jwt(again).id, gh.id)
  assertOAuthFailure(
    await flow(t, f, "github", { id: 43, email: null }),
    "email_missing",
    "An email address is required.",
  )
  const discord = await flow(t, f, "discord", {
    id: "7",
    avatar: null,
    email: "d@example.org",
  })
  a.equal(discord.status, 302)
  a.equal(discord.headers.get("location"), "https://app.test/ok")
  a.ok(pair(discord))
  const jumpcloud = await flow(t, f, "jumpcloud", {
    sub: "stable",
    email: "j@example.org",
  })
  a.equal(jumpcloud.status, 302)
  a.equal(jumpcloud.headers.get("location"), "https://app.test/ok")
  a.ok(pair(jumpcloud))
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
    assertOAuthFailure(
      await flow(t, f, "github", raw),
      "provider_error",
      "The provider could not complete sign-in.",
    )
  }
  a.equal((await f.p.count({ collection: "accts" })).totalDocs, 0)
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 0)

  const avatar_url = "https://avatars.test/42.png"
  const avatar = await flow(t, f, "github", {
    id: 42,
    email,
    name: null,
    avatar_url,
  })
  a.equal(avatar.status, 302)
  a.equal(avatar.headers.get("location"), "https://app.test/ok")
  a.ok(pair(avatar))
  const { docs } = await f.p.db.find<any>({ collection: "accts" })
  a.equal(docs[0].picture, avatar_url)
})
