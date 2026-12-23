import { test, a, boot, email } from "./h.js"
import { flow } from "./flow.js"
import { flowCookieName } from "../src/flowCookie.js"
import { AuthClient } from "../src/client/index.js"
import { DiscordAuthProvider } from "../src/providers/index.js"

test("scope", async (t) => {
  const f = await boot(t)
  const r = await f.call(
    "GET",
    "/app/oauth/authorization/github",
    undefined,
    `${flowCookieName("app", "github", "scope")}=repo`,
  )
  const url = new URL(r.headers.get("location")!)
  a.ok(url.searchParams.get("scope")!.split(" ").includes("repo"))
  a.doesNotMatch(r.headers.getSetCookie().join(" "), /client-origin/)

  const legacy = await f.call(
    "GET",
    "/app/oauth/authorization/github",
    undefined,
    "oauth_scope=repo",
  )
  a.ok(
    !new URL(legacy.headers.get("location")!)
      .searchParams.get("scope")!
      .split(" ")
      .includes("repo"),
  )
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
  const scopeCookie = flowCookieName("app", "discord", "scope")
  for (const [cookie, expected] of [
    ["", "identify"],
    [`${scopeCookie}=guilds`, "identify guilds"],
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

test("sign-in without a client scope still starts and finishes", async (t) => {
  const f = await boot(t)
  const r = await f.call("GET", "/app/oauth/authorization/github")
  a.equal(r.status, 302)
  const url = new URL(r.headers.get("location")!)
  a.equal(url.searchParams.get("scope"), "openid email profile")
  const done = await flow(t, f, "github", { id: 42, email })
  a.equal(done.status, 302)
  a.equal(done.headers.get("location"), "https://app.test/ok")
})

test("client scope cookie name matches server for formatted plugin names", async (t) => {
  const f = await boot(t, { plugin: { name: "My App" } })
  const savedWindow = (globalThis as any).window
  const savedDocument = (globalThis as any).document
  const location = {
    href: "https://app.test/start",
    origin: "https://app.test",
  }
  const doc = { cookie: "" }
  ;(globalThis as any).window = { location }
  ;(globalThis as any).document = doc
  try {
    const client = new AuthClient("My App", {
      payloadBaseURL: "https://app.test",
    })
    client.signin("repo").oauth("github")
    a.equal(
      location.href,
      "https://app.test/api/my-app/oauth/authorization/github",
    )
    a.match(doc.cookie, /\.scope=repo/)
    const written = doc.cookie.split(";")[0]
    const name = written.slice(0, written.indexOf("="))
    a.equal(name, flowCookieName("My App", "github", "scope"))
    a.equal(name, "__session-oauth.my-app.github.scope")
    a.notEqual(
      flowCookieName("app", "a.b", "scope"),
      flowCookieName("app", "a~2e~b", "scope"),
    )

    const r = await f.call(
      "GET",
      "/my-app/oauth/authorization/github",
      undefined,
      written,
    )
    const url = new URL(r.headers.get("location")!)
    a.ok(url.searchParams.get("scope")!.split(" ").includes("repo"))

    doc.cookie = ""
    client.signin().oauth("github")
    const unscoped = doc.cookie.split(";")[0]
    const plain = await f.call(
      "GET",
      "/my-app/oauth/authorization/github",
      undefined,
      unscoped,
    )
    a.equal(
      new URL(plain.headers.get("location")!).searchParams.get("scope"),
      "openid email profile",
    )
  } finally {
    ;(globalThis as any).window = savedWindow
    ;(globalThis as any).document = savedDocument
  }
})
