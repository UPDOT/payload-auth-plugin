import { test, a, boot, email, password } from "./h.js"

const past = () => new Date(Date.now() - 60_000).toISOString()

const limited = async (t: any, opts: any = {}) => {
  const f = await boot(t, {
    auth: { maxLoginAttempts: 3, lockTime: 60_000 },
    ...opts,
  })
  await f.signup()
  const res = await f.login()
  a.equal(res.status, 302)
  const cookie = res.headers.getSetCookie()[0]!.split(";")[0]!
  const change = (currentPassword: string, over = {}) =>
    f.post(
      "reset-password",
      { email, currentPassword, newPassword: "another-123", ...over },
      cookie,
    )
  return { ...f, change }
}

test("wrong current passwords lock the account", async (t) => {
  const f = await limited(t)
  const before = await f.row()
  let wrong: unknown
  for (let i = 0; i < 3; i++) {
    const res = await f.change(`wrong-${i}`)
    a.equal(res.status, 400)
    wrong = await res.json()
  }

  const locked = await f.change(password)
  a.equal(locked.status, 400, "the right password is refused while locked")
  a.deepEqual(await locked.json(), wrong, "a lock looks like a wrong password")
  const after = await f.row()
  a.equal(after.hashedPassword, before.hashedPassword)
  a.equal((await f.login()).status, 400, "sign-in is locked too")
})

test("sign-in and password change share one count", async (t) => {
  const f = await limited(t)
  a.equal((await f.login({ password: "wrong-1" })).status, 400)
  a.equal((await f.login({ password: "wrong-2" })).status, 400)
  a.equal((await f.change("wrong-3")).status, 400)
  a.equal((await f.change(password)).status, 400)
})

test("parallel guesses cannot pass the limit", async (t) => {
  const f = await limited(t)
  await Promise.all(
    Array.from({ length: 8 }, (_, i) => f.change(`wrong-${i}`)),
  )
  const row = await f.row()
  a.equal(row.loginAttempts, 3)
  a.ok(new Date(row.lockUntil).getTime() > Date.now())
})

test("a correct change below the limit clears the count", async (t) => {
  const f = await limited(t)
  await f.change("wrong-1")
  await f.change("wrong-2")
  a.equal((await f.row()).loginAttempts, 2)
  a.equal((await f.change(password)).status, 201)
  const row = await f.row()
  a.equal(row.loginAttempts, 0)
  a.equal(row.lockUntil ?? null, null)
  a.equal((await f.login({ password: "another-123" })).status, 302)
})

test("an expired lock allows a password change again", async (t) => {
  const f = await limited(t)
  await f.set({ loginAttempts: 3, lockUntil: past() })
  a.equal((await f.change("wrong-1")).status, 400)
  a.equal((await f.row()).loginAttempts, 1, "the count starts over")
  a.equal((await f.change(password)).status, 201)
})

test("a session cannot use up another user's attempts", async (t) => {
  const f = await limited(t)
  const other = "grace@example.org"
  a.equal((await f.signup({ email: other })).status, 201)
  for (let i = 0; i < 4; i++) {
    a.equal((await f.change(`wrong-${i}`, { email: other })).status, 400)
  }
  a.equal((await f.row(other)).loginAttempts ?? 0, 0)
  a.equal((await f.login({ email: other })).status, 302)
})

test("a user without a password is not locked by change attempts", async (t) => {
  const f = await limited(t)
  await f.set({ hashedPassword: null, hashSalt: null, hashIterations: null })
  for (let i = 0; i < 4; i++) {
    a.equal((await f.change(`wrong-${i}`)).status, 400)
  }
  const row = await f.row()
  a.equal(row.loginAttempts ?? 0, 0)
  a.equal(row.lockUntil ?? null, null)
})

test("no limit applies when maxLoginAttempts is 0", async (t) => {
  const f = await limited(t, { auth: { maxLoginAttempts: 0 } })
  for (let i = 0; i < 6; i++) await f.change(`wrong-${i}`)
  a.equal((await f.change(password)).status, 201)
})
