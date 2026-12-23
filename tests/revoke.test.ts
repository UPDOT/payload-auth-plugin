import { test, a, boot, pair, email, password, jwt } from "./h.js"

test("one logout, all on credential mutation", async (t) => {
  const f = await boot(t)
  await f.signup()
  const one = pair(await f.login())
  const two = pair(await f.login())
  a.equal((await f.session("signout", one)).status, 200)
  a.ok((await f.session("user", one)).status >= 400)
  a.equal((await f.session("user", two)).status, 200)
  a.equal(
    (
      await f.post(
        "reset-password",
        { email, currentPassword: password, newPassword: "other-123" },
        two,
      )
    ).status,
    201,
  )
  a.ok((await f.session("refresh", two)).status >= 400)
  const three = pair(await f.login({ password: "other-123" }))
  await f.init()
  a.equal((await f.verify(f.mail[0])).status, 201)
  a.ok((await f.session("user", three)).status >= 400)
})

test("signout expires the selected cookie with its configured attributes even when repeated", async (t) => {
  const f = await boot(t, {
    auth: {
      cookies: { domain: "app.test", secure: true, sameSite: "None" },
    },
  })
  await f.signup()
  const one = pair(await f.login())
  const two = pair(await f.login())
  for (let i = 0; i < 2; i++) {
    const res = await f.session("signout", one)
    a.equal(res.status, 200)
    const cookie = res.headers
      .getSetCookie()
      .find((value) => value.startsWith("__app-session-token="))
    a.ok(cookie)
    a.ok(cookie.includes("Domain=app.test"))
    a.ok(cookie.includes("Path=/"))
    a.ok(cookie.includes("SameSite=None"))
    a.ok(cookie.includes("Expires=Thu, 01 Jan 1970 00:00:00 GMT"))
  }
  a.ok((await f.session("user", one)).status >= 400)
  a.equal((await f.session("user", two)).status, 200)
})

test("stateless signout only expires the cookie", async (t) => {
  const f = await boot(t, { auth: { useSessions: false } })
  await f.signup()
  const cookie = pair(await f.login())
  const before = await f.row()
  const res = await f.session("signout", cookie)
  a.equal(res.status, 200)
  a.ok(
    res.headers
      .getSetCookie()
      .some((value) => value.startsWith("__app-session-token=")),
  )
  a.equal((await f.session("user", cookie)).status, 200)
  const after = await f.row()
  a.deepEqual(after.sessions ?? [], before.sessions ?? [])
})

test("password change invalidates outstanding recovery state", async (t) => {
  const f = await boot(t)
  await f.signup()
  const cookie = pair(await f.login())
  await f.init()
  const code = f.mail[0]
  const changed = await f.post(
    "reset-password",
    { email, currentPassword: password, newPassword: "other-123" },
    cookie,
  )
  a.equal(changed.status, 201)
  a.equal((await f.verify(code)).status, 400)
  const user = await f.row()
  a.equal(user.verificationHash, null)
  a.equal(user.verificationKind, null)
  a.equal(user.verificationTokenExpire, null)
})

test("recovery rolls back the code when clearing sessions fails", async (t) => {
  const f = await boot(t)
  await f.signup()
  const login = await f.login()
  const cookie = pair(login)
  await f.init()
  const code = f.mail[0]
  const before = await f.row()
  const sid = jwt(login).sid
  const updateOne = f.p.db.updateOne
  let failed = false
  f.p.db.updateOne = async function (this: unknown, args: any) {
    if (!failed && args.collection === "members" && args.data?.sessions) {
      failed = true
      throw new Error("session write failed")
    }
    return updateOne.call(this as never, args)
  } as typeof updateOne
  let status = 500
  try {
    status = (await f.verify(code)).status
  } catch {
    status = 500
  }
  f.p.db.updateOne = updateOne
  a.equal(failed, true)
  a.ok(status >= 500)
  const after = await f.row()
  a.equal(after.verificationHash, before.verificationHash)
  a.equal(after.hashedPassword, before.hashedPassword)
  a.ok(after.sessions.some((session: any) => session.id === sid))
  a.equal((await f.verify(code)).status, 201)
  a.equal((await f.row()).sessions.length, 0)
})

test("a session cannot change another user's password", async (t) => {
  const f = await boot(t)
  await f.signup()
  await f.signup({ email: "b@example.org" })
  const other = pair(await f.login({ email: "b@example.org" }))
  const before = await f.row()
  const res = await f.post(
    "reset-password",
    { email, currentPassword: password, newPassword: "other-123" },
    other,
  )
  a.equal(res.status, 400)
  a.equal((await f.row()).hashedPassword, before.hashedPassword)
})

test("password change and recovery work without stored sessions", async (t) => {
  for (const auth of [false, { useSessions: false }]) {
    const f = await boot(t, { auth })
    await f.signup()
    const cookie = pair(await f.login())
    const changed = await f.post(
      "reset-password",
      { email, currentPassword: password, newPassword: "other-123" },
      cookie,
    )
    a.equal(changed.status, 201)
    a.equal((await f.login({ password: "other-123" })).status, 302)
    await f.init()
    a.equal((await f.verify(f.mail[0])).status, 201)
    a.equal((await f.login({ password: "changed-123" })).status, 302)
  }
})

test("session writes keep required fields nested in groups", async (t) => {
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        {
          name: "address",
          type: "group",
          fields: [
            { name: "city", type: "text", required: true, defaultValue: "Pune" },
          ],
        },
      ],
    },
  })
  a.equal((await f.signup()).status, 201)
  const one = pair(await f.login())
  const two = pair(await f.login())
  a.equal((await f.session("refresh", one)).status, 201)
  a.equal((await f.session("signout", one)).status, 200)
  a.equal((await f.session("user", two)).status, 200)
  const user = await f.row()
  a.equal(user.address.city, "Pune")
  a.equal(user.sessions.length, 1)
})
