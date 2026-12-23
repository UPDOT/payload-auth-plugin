import { test, a, boot, pair } from "./h.js"
import { PasskeyAuthProvider } from "../src/providers/index.js"

test("warnings allow boot", async (t) => {
  const warn = t.mock.method(console, "warn", () => {})
  const f = await boot(t, {
    plugin: { name: "frontend" },
    extra: [PasskeyAuthProvider()],
  })
  a.equal(
    (
      await f.call("POST", "/frontend/passkey/init", {
        data: { email: "x@example.org" },
      })
    ).status,
    404,
  )
  a.ok(!f.p.config.endpoints.some((e) => e.path.includes("/passkey/")))
  const text = warn.mock.calls.map((x) => x.arguments.join(" ")).join(" ")
  a.match(text, /passkey/i)
  a.match(text, /frontend/i)
  await boot(t, { plugin: { name: "storefront" } })
})

test("working setups without auth still start", async (t) => {
  for (const opts of [
    { auth: false },
    { users: { auth: undefined } },
    { auth: { disableLocalStrategy: true, useSessions: false } },
    { auth: { disableLocalStrategy: { enableFields: true } } },
  ]) {
    const f = await boot(t, opts)
    const signup = await f.signup()
    a.equal(signup.status, 201)
    const login = await f.login()
    a.equal(login.status, 302)
    a.equal((await f.session("user", pair(login))).status, 200)
  }
})
