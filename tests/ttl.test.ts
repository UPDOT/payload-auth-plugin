import { test, a, boot, pair, jwt, email, password } from "./h.js"
import { SignJWT } from "jose"

test("duration in seconds", async (t) => {
  for (const auth of [false, { tokenExpiration: 321, useSessions: false }]) {
    const f = await boot(t, { auth })
    const r = await f.signup({ allowAutoSignin: true })
    for (const res of [r, await f.session("refresh", pair(r))]) {
      const j = jwt(res)
      a.equal(j.exp! - j.iat!, auth ? 321 : 7200)
      a.ok(
        res.headers
          .getSetCookie()
          .some((x) =>
            x.includes(new Date(j.exp! * 1000).toUTCString()),
          ),
      )
    }
    const huge = await new SignJWT({ ...jwt(r) })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(2e12)
      .sign(new TextEncoder().encode(f.p.secret))
    for (const k of ["user", "refresh"])
      a.equal((await f.session(k, "__app-session-token=" + huge)).status, 401)
  }
})

test("cookie attributes and safe defaults", async (t) => {
  const configured = await boot(t, {
    auth: {
      tokenExpiration: 321,
      useSessions: false,
      cookies: { domain: "app.test", secure: true, sameSite: "None" },
    },
  })
  const r = await configured.signup({ allowAutoSignin: true })
  for (const res of [r, await configured.session("refresh", pair(r))]) {
    const cookie = res.headers
      .getSetCookie()
      .find((x) => x.startsWith("__app-session-token="))!
    for (const part of [
      "Domain=app.test",
      "Secure",
      "SameSite=None",
      "HttpOnly",
      "Path=/",
    ])
      a.ok(cookie.includes(part), part)
    a.ok(cookie.includes(new Date(jwt(res).exp! * 1000).toUTCString()))
  }

  const noAuth = await boot(t, { auth: false })
  const open = await noAuth.signup({ allowAutoSignin: true })
  for (const res of [open, await noAuth.session("refresh", pair(open))]) {
    const cookie = res.headers
      .getSetCookie()
      .find((x) => x.startsWith("__app-session-token="))!
    for (const part of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/"])
      a.ok(cookie.includes(part), part)
    a.ok(!/SameSite=None/i.test(cookie))
  }

  const http = await boot(t, { auth: false, serverURL: "http://app.test" })
  const plain = await http.signup({ allowAutoSignin: true })
  const cookie = plain.headers
    .getSetCookie()
    .find((x) => x.startsWith("__app-session-token="))!
  a.ok(!/(?:^|;\s*)Secure(?:=|;|$)/i.test(cookie))
})

test("session verifier claims and password change", async (t) => {
  const f = await boot(t, {
    auth: { tokenExpiration: 321, useSessions: false },
  })
  const r = await f.signup({ allowAutoSignin: true })
  const base = { ...jwt(r) }
  const now = Math.floor(Date.now() / 1000)
  const sign = (claims: Record<string, unknown>, alg = "HS256") =>
    new SignJWT(claims)
      .setProtectedHeader({ alg })
      .sign(new TextEncoder().encode(f.p.secret))

  const { id: _id, ...withoutId } = base
  const { iat: _iat, ...withoutIat } = base
  const invalid: Record<string, string> = {
    algorithm: await sign(base, "HS384"),
    collection: await sign({ ...base, collection: "admins" }),
    missingId: await sign(withoutId),
    emptyId: await sign({ ...base, id: "" }),
    missingIat: await sign(withoutIat),
    reversedTimes: await sign({ ...base, iat: base.exp, exp: base.exp }),
    tooLong: await sign({ ...base, iat: now, exp: now + 322 }),
  }
  for (const [name, token] of Object.entries(invalid)) {
    for (const kind of ["user", "refresh"]) {
      const res = await f.session(kind, "__app-session-token=" + token)
      a.equal(res.status, 401, `${name} ${kind}`)
      a.deepEqual(res.headers.getSetCookie(), [], `${name} ${kind} cookies`)
    }
  }

  const exact = await sign({ ...base, iat: now, exp: now + 321 })
  a.equal(
    (await f.session("refresh", "__app-session-token=" + exact)).status,
    201,
  )

  const rejected = await f.post(
    "reset-password",
    {
      email,
      currentPassword: password,
      newPassword: "changed-123",
    },
    "__app-session-token=" + invalid.tooLong,
  )
  a.equal(rejected.status, 401)
  a.deepEqual(rejected.headers.getSetCookie(), [])
})
