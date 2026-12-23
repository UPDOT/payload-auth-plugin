import { test, a, boot, pair, jwt, email } from "./h.js"
import { SignJWT } from "jose"
import { extendSession } from "../src/core/utils/session.js"

test("wiped or expired session", async (t) => {
  const f = await boot(t)
  await f.signup()
  const r = await f.login()
  const c = pair(r)
  a.equal(jwt(await f.session("refresh", c)).sid, jwt(r).sid)
  for (const sessions of [
    [{ ...(await f.row()).sessions[0], expiresAt: new Date(1) }],
    [],
  ]) {
    await f.set({ sessions })
    for (const kind of ["user", "refresh"]) {
      const res = await f.session(kind, c)
      a.ok([401, 403].includes(res.status))
      a.ok(!res.headers.has("set-cookie"))
    }
  }
})

test("missing user and foreign collection are rejected", async (t) => {
  const f = await boot(t)
  await f.signup()
  const r = await f.login()
  const c = pair(r)
  const claims = jwt(r)

  const now = Math.floor(Date.now() / 1000)
  const foreign = await new SignJWT({
    id: claims.id,
    email: claims.email,
    collection: "admins",
    sid: claims.sid,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt(now)
    .setExpirationTime(now + 600)
    .sign(new TextEncoder().encode(f.p.secret))
  for (const kind of ["user", "refresh"]) {
    const res = await f.session(kind, "__app-session-token=" + foreign)
    a.ok([401, 403].includes(res.status), kind)
    a.ok(!res.headers.has("set-cookie"), kind)
  }

  const current = await f.row()
  await f.p.delete({ collection: "members", id: current.id })
  for (const kind of ["user", "refresh"]) {
    const res = await f.session(kind, c)
    a.ok([401, 403].includes(res.status), kind)
    a.ok(!res.headers.has("set-cookie"), kind)
  }
})

test("stateless tokens keep their configured lifetime", async (t) => {
  const f = await boot(t, {
    auth: { tokenExpiration: 321, useSessions: false },
  })
  const r = await f.signup({ allowAutoSignin: true })
  const c = pair(r)
  const refreshed = await f.session("refresh", c)
  a.equal(refreshed.status, 201)
  const j = jwt(refreshed)
  a.equal(j.exp! - j.iat!, 321)
  a.equal("sid" in j, false)
  a.equal((await f.session("user", c)).status, 200)
})

test("refresh extends only its own live session", async (t) => {
  const f = await boot(t)
  await f.signup()
  const r = await f.login()
  await f.login()
  const sid = jwt(r).sid as string
  const soon = new Date(Date.now() + 60_000)
  await f.set({
    sessions: (await f.row()).sessions.map((s: any) => ({
      ...s,
      expiresAt: soon,
    })),
  })
  const res = await f.session("refresh", pair(r))
  a.equal(res.status, 201)
  a.equal(jwt(res).sid, sid)
  a.equal(jwt(res).exp! - jwt(res).iat!, 7200)
  const row = await f.row()
  a.equal(row.sessions.length, 2)
  for (const s of row.sessions) {
    const left = new Date(s.expiresAt).getTime() - Date.now()
    a.ok(s.id === sid ? left > 7_100_000 : left <= 60_000, s.id)
  }

  // Revoked between the check and the write: it must not come back.
  await f.set({ sessions: row.sessions.filter((s: any) => s.id !== sid) })
  const req = { payload: f.p } as any
  a.equal(await extendSession(req, "members", row.id, sid, 7200), false)
  a.ok(!(await f.row()).sessions.some((s: any) => s.id === sid))
})

test("refresh keeps saveToJWT fields at their stored value", async (t) => {
  const f = await boot(t, {
    users: {
      fields: [
        { name: "name", type: "text" },
        { name: "tier", type: "text", saveToJWT: true, defaultValue: "free" },
      ],
    },
  })
  const r = await f.oauth()
  a.equal(jwt(r).tier, "free")
  await f.set({ tier: "gold" })
  a.equal(jwt(await f.session("refresh", pair(r))).tier, "gold")
})

test("refresh signs current identity fields and current sid only", async (t) => {
  const f = await boot(t)
  await f.signup()
  const r = await f.login()
  const claims = jwt(r)
  const now = Math.floor(Date.now() / 1000)
  const stale = await new SignJWT({
    ...claims,
    email: "stale@example.org",
    role: "admin",
    name: "stale",
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt(now)
    .setExpirationTime(now + 600)
    .sign(new TextEncoder().encode(f.p.secret))

  const current = await f.row()
  await f.set({ email: "new@example.org", name: "Ada" })
  const res = await f.session(
    "refresh",
    "__app-session-token=" + stale,
  )
  a.equal(res.status, 201)
  const j = jwt(res)
  a.equal(j.id, current.id)
  a.equal(j.email, "new@example.org")
  a.equal(j.collection, "members")
  a.equal(j.sid, claims.sid)
  a.equal("role" in j, false)
  a.equal("name" in j, false)
})

test("session user returns only id and email", async (t) => {
  const f = await boot(t)
  await f.signup()
  const c = pair(await f.login())
  const row = await f.row()
  await f.set({ name: "Ada", bio: "hi" })
  const { data } = await (await f.session("user", c)).json()
  a.deepEqual(data, { isAuthenticated: true, user: { id: row.id, email } })
})

test("verification withdrawn blocks stateful and stateless sessions", async (t) => {
  for (const useSessions of [true, false]) {
    const f = await boot(t, {
      auth: { verify: true, useSessions },
    })
    await f.signup()
    await f.set({ _verified: true })
    const r = await f.login()
    a.equal(r.status, 302)
    const c = pair(r)
    a.equal((await f.session("user", c)).status, 200)
    const before = await f.row()
    const oldExpiry = useSessions ? before.sessions[0].expiresAt : null

    await f.set({ _verified: false })
    for (const kind of ["user", "refresh"]) {
      const res = await f.session(kind, c)
      a.ok([401, 403].includes(res.status), `${kind} ${useSessions}`)
      a.ok(!res.headers.has("set-cookie"), `${kind} ${useSessions}`)
    }
    if (useSessions) {
      const after = await f.row()
      a.equal(after.sessions[0].expiresAt, oldExpiry)
    }

    await f.set({ _verified: null })
    a.equal((await f.session("user", c)).status, 200)
  }
})
