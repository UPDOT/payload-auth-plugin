import { test, a, boot, pair, jwt } from "./h.js"

test("OAuth cookie works on both routes", async (t) => {
  for (const [auth, useAdmin] of [
    [false, false],
    [true, true],
    [true, false],
  ] as const) {
    const f = await boot(t, { auth, plugin: { name: "admin", useAdmin } })
    const key = useAdmin ? "custom-token" : "__admin-session-token"
    const r = await f.oauth()
    const c = pair(r, key)
    const j = jwt(r, key)
    a.equal(j.exp! - j.iat!, 7200)
    a.equal((await f.session("user", c)).status, 200)
    a.equal((await f.session("refresh", c)).status, 201)
    const s = await f.signup({
      email: "b@example.org",
      allowAutoSignin: true,
    })
    a.equal((await f.session("user", pair(s, key))).status, 200)
  }
})
