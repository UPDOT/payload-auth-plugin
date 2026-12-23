import { test, a, boot, jwt, pair } from "./h.js"

test("claims reach req.user and nobody else", async (t) => {
  for (const useSessions of [true, false]) {
    const f = await boot(t, {
      auth: { useSessions },
      users: { access: { read: () => true } },
    })
    for (const department of ["legal", "finance"]) {
      await f.oauth({
        claims: { iss: "https://a.test", sub: "42", department },
      })
      a.equal((await f.row()).claims.department, department)
    }
    const r = await f.oauth({ claims: undefined })
    a.equal((await f.row()).claims.department, "finance")
    const token = pair(r).split("=")[1]
    const auth = await f.p.auth({
      headers: new Headers({
        Authorization: "JWT " + token,
        DisableAutologin: "true",
      }),
    })
    a.equal(auth.user.claims.department, "finance")
    const data = { email: "b@example.org", password: "plain-pass-123" }
    await f.p.create({ collection: "members", data })
    const other = await f.p.login({ collection: "members", data })
    for (const s of [
      JSON.stringify(jwt(r)),
      await (await f.call("GET", "/members")).text(),
      await (
        await f.call(
          "GET",
          "/members?where[email][equals]=ada@example.org",
          undefined,
          "",
          other.token,
        )
      ).text(),
    ])
      a.doesNotMatch(s, /finance/)
  }
})

test("afterLogin receives the stored session and claims", async (t) => {
  const seen: any[] = []
  const f = await boot(t, {
    auth: { useSessions: true },
    users: {
      hooks: {
        afterLogin: [({ user }: any) => void seen.push(structuredClone(user))],
      },
    },
  })
  const claims = { iss: "https://a.test", sub: "42", department: "legal" }
  const r = await f.oauth({ claims })
  a.equal(seen.length, 1)
  a.equal(seen[0].claims.department, "legal")
  a.equal(seen[0].collection, "members")
  a.deepEqual(
    seen[0].sessions.map((s: any) => s.id),
    [jwt(r).sid],
  )
})
