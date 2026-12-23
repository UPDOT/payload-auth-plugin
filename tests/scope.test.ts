import { test, a, boot } from "./h.js"
import { DiscordAuthProvider } from "../src/providers/index.js"

test("scope", async (t) => {
  const f = await boot(t)
  const r = await f.call(
    "GET",
    "/app/oauth/authorization/github",
    undefined,
    "oauth_scope=repo",
  )
  a.ok(
    new URL(r.headers.get("location")!)
      .searchParams.get("scope")!
      .split(" ")
      .includes("repo"),
  )
  a.doesNotMatch(r.headers.getSetCookie().join(" "), /client-origin/)
})

test("scope from provider params is kept and extended", async (t) => {
  const f = await boot(t, {
    extra: [
      DiscordAuthProvider({
        client_id: "x",
        client_secret: "y",
        params: { scope: "identify" },
      }),
    ],
  })
  for (const [cookie, expected] of [
    ["", "identify"],
    ["oauth_scope=guilds", "identify guilds"],
  ]) {
    const r = await f.call(
      "GET",
      "/app/oauth/authorization/discord",
      undefined,
      cookie,
    )
    const url = new URL(r.headers.get("location")!)
    a.equal(url.searchParams.get("scope"), expected)
  }
})
