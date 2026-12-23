import { randomBytes } from "node:crypto"
import { createLocalReq } from "payload"
import { test, a, boot, pair, jwt, email, password } from "./h.js"
import { saveSessions } from "../src/core/utils/session.js"

const raw = (f: any, address = email) =>
  f.p.db.findOne<any>({
    collection: "members",
    where: { email: { equals: address } },
  })

const generic = async (res: Response, status = 400) => {
  a.equal(res.status, status)
  a.equal(res.headers.has("set-cookie"), false)
  return res.text()
}

const errorName = async (promise: Promise<unknown>) => {
  try {
    await promise
    return null
  } catch (error) {
    return (error as { name?: string }).name ?? "Error"
  }
}

// Re-hash the signup password with fewer PBKDF2 iterations so real password
// checks stay quick. Dummy work and recovery still exercise 600000 iterations.
const fastHash = async (f: any) => {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const iterations = 1000
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  )
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256,
  )
  await f.set({
    hashedPassword: Buffer.from(bits).toString("base64url"),
    hashSalt: Buffer.from(salt).toString("base64url"),
    hashIterations: iterations,
  })
}

test(
  "limit 2 generic denial and shared lock",
  async (t) => {
    const f = await boot(t, {
      auth: { maxLoginAttempts: 2, lockTime: 60_000 },
    })
    await f.signup()
    await fastHash(f)

    const unknown = await f.login({ email: "missing@example.org" })
    const unknownBody = await generic(unknown)

    const first = await f.login({ password: "wrong-pass-123" })
    a.equal(await generic(first), unknownBody)
    let r = await raw(f)
    a.equal(r.loginAttempts, 1)
    a.equal(r.lockUntil, null)

    const before = Date.now()
    const second = await f.login({ password: "wrong-pass-123" })
    const after = Date.now()
    a.equal(await generic(second), unknownBody)
    r = await raw(f)
    a.equal(r.loginAttempts, 2)
    const lockedAt = new Date(r.lockUntil).getTime()
    const lockedValue = r.lockUntil
    a.ok(lockedAt > after, "lock is in the future")
    a.ok(lockedAt >= before + 60_000, "lock deadline respects lockTime")
    a.ok(lockedAt <= after + 60_000, "lock deadline is bounded")

    const lockedRight = await f.login()
    a.equal(await generic(lockedRight), unknownBody)
    r = await raw(f)
    a.equal(r.loginAttempts, 2)
    a.equal(r.lockUntil, lockedValue)

    a.equal(
      await errorName(
        f.p.login({ collection: "members", data: { email, password } }),
      ),
      "LockedAuth",
    )
    r = await raw(f)
    a.equal(r.loginAttempts, 2)
    a.equal(r.lockUntil, lockedValue)

    const other = "other@example.org"
    await f.p.create({
      collection: "members",
      data: { email: other, password: "native-pass-123" },
    })
    const missingPluginPassword = await f.login({
      email: other,
      password: "native-pass-123",
    })
    a.equal(await generic(missingPluginPassword), unknownBody)
    r = await raw(f, other)
    a.equal(r.loginAttempts, 0)
    a.equal(r.lockUntil, null)
  },
)

test(
  "expired lock restarts and signs in",
  async (t) => {
    const f = await boot(t, {
      auth: { maxLoginAttempts: 2, lockTime: 60_000 },
    })
    await f.signup()
    await fastHash(f)
    const past = () => new Date(Date.now() - 60_000).toISOString()

    await f.set({ loginAttempts: 2, lockUntil: past() })
    const ok = await f.login()
    a.equal(ok.status, 302)
    a.ok(pair(ok))
    let r = await raw(f)
    a.equal(r.loginAttempts, 0)
    a.equal(r.lockUntil, null)

    await f.set({ loginAttempts: 2, lockUntil: past() })
    const wrong = await f.login({ password: "wrong-pass-123" })
    a.equal(wrong.status, 400)
    r = await raw(f)
    a.equal(r.loginAttempts, 1)
    a.equal(r.lockUntil, null)
  },
)

test(
  "correct sign-in clears attempts below the limit",
  async (t) => {
    const f = await boot(t, {
      auth: { maxLoginAttempts: 2, lockTime: 60_000 },
    })
    await f.signup()
    await fastHash(f)
    const wrong = await f.login({ password: "wrong-pass-123" })
    a.equal(wrong.status, 400)
    let r = await raw(f)
    a.equal(r.loginAttempts, 1)
    a.equal(r.lockUntil, null)

    const ok = await f.login()
    a.equal(ok.status, 302)
    a.ok(pair(ok))
    r = await raw(f)
    a.equal(r.loginAttempts, 0)
    a.equal(r.lockUntil, null)
  },
)

test(
  "parallel wrong guesses stop at the limit",
  async (t) => {
    const f = await boot(t, {
      auth: { maxLoginAttempts: 3, lockTime: 60_000 },
    })
    await f.signup()
    await fastHash(f)
    const responses = await Promise.all(
      Array.from({ length: 12 }, () =>
        f.login({ password: "wrong-pass-123" }),
      ),
    )
    for (const res of responses) {
      a.equal(res.status, 400)
      a.equal(res.headers.has("set-cookie"), false)
    }
    const r = await raw(f)
    a.equal(r.loginAttempts, 3)
    a.ok(new Date(r.lockUntil).getTime() > Date.now())
    a.equal(Array.isArray(r.sessions) ? r.sessions.length : 0, 0)
  },
)

test(
  "parallel correct and wrong guesses share the limit",
  async (t) => {
    const f = await boot(t, {
      auth: { maxLoginAttempts: 3, lockTime: 60_000 },
    })
    await f.signup()
    await fastHash(f)
    const user = await raw(f)
    const realSalt = user.hashSalt
    const subtle = globalThis.crypto.subtle
    const original = subtle.deriveBits
    let calls = 0
    let realCompares = 0
    let release: (() => void) | undefined
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 2000)
      timer.unref?.()
    })
    const gate = Promise.race([barrier, timeout])

    subtle.deriveBits = async function (
      params: any,
      key: any,
      bits: any,
    ) {
      if (params?.name === "PBKDF2") {
        calls++
        if (calls >= 12) release?.()
        const salt = Buffer.from(params.salt).toString("base64url")
        if (salt === realSalt) {
          realCompares++
          await gate
        }
      }
      return original.call(this, params, key, bits)
    } as typeof subtle.deriveBits

    let responses: Response[] = []
    try {
      const pending: Promise<Response>[] = []
      for (let i = 0; i < 11; i++)
        pending.push(f.login({ password: "wrong-pass-123" }))
      pending.push(f.login())
      responses = await Promise.all(pending)
    } finally {
      subtle.deriveBits = original
      if (timer) clearTimeout(timer)
    }

    const correct = responses[11]!
    for (const res of responses.slice(0, 11)) a.equal(res.status, 400)
    a.ok(realCompares <= 3, `compared ${realCompares} passwords`)
    a.ok(realCompares >= 1, `compared ${realCompares} passwords`)

    const r = await raw(f)
    if (correct.status === 302) {
      a.ok(pair(correct))
      a.equal(r.loginAttempts, 0)
      a.equal(r.lockUntil, null)
    } else {
      a.equal(correct.status, 400)
      a.equal(r.loginAttempts, 3)
      a.ok(new Date(r.lockUntil).getTime() > Date.now())
    }
  },
)

test(
  "denied paths perform one dummy PBKDF2 comparison",
  async (t) => {
    const f = await boot(t, {
      auth: { maxLoginAttempts: 2, lockTime: 60_000 },
    })
    await f.signup()
    await fastHash(f)
    const realSalt = (await raw(f)).hashSalt
    const subtle = globalThis.crypto.subtle
    const original = subtle.deriveBits
    let hashes: { iterations: number; salt: string }[] = []
    subtle.deriveBits = async function (
      params: any,
      key: any,
      bits: any,
    ) {
      if (params?.name === "PBKDF2") {
        hashes.push({
          iterations: params.iterations,
          salt: Buffer.from(params.salt).toString("base64url"),
        })
      }
      return original.call(this, params, key, bits)
    } as typeof subtle.deriveBits

    try {
      const unknown = await f.login({ email: "missing@example.org" })
      a.equal(unknown.status, 400)
      a.deepEqual(
        hashes.map(({ iterations }) => iterations),
        [600000],
      )

      await f.login({ password: "wrong-pass-123" })
      await f.login({ password: "wrong-pass-123" })
      hashes = []
      const locked = await f.login()
      a.equal(locked.status, 400)
      a.deepEqual(
        hashes.map(({ iterations }) => iterations),
        [600000],
      )
      a.notEqual(hashes[0]!.salt, realSalt)
    } finally {
      subtle.deriveBits = original
    }
  },
)

test(
  "default auth locks after five failed attempts",
  async (t) => {
    const f = await boot(t)
    await f.signup()
    await fastHash(f)
    for (let i = 1; i <= 5; i++) {
      const res = await f.login({ password: "wrong-pass-123" })
      a.equal(res.status, 400)
      const r = await raw(f)
      a.equal(r.loginAttempts, i)
      if (i < 5) a.equal(r.lockUntil, null)
      else a.ok(new Date(r.lockUntil).getTime() > Date.now())
    }
    const last = await raw(f)
    const deadline = new Date(last.lockUntil).getTime()
    const right = await f.login()
    a.equal(right.status, 400)
    a.equal(right.headers.has("set-cookie"), false)
    const r = await raw(f)
    a.equal(r.loginAttempts, 5)
    a.equal(new Date(r.lockUntil).getTime(), deadline)
  },
)

test(
  "verify pending signup, denial and later sign-in",
  async (t) => {
    const f = await boot(t, { auth: { verify: true } })
    const signup = await f.signup({ allowAutoSignin: true })
    a.equal(signup.status, 201)
    a.equal(signup.headers.has("set-cookie"), false)
    a.ok(f.mail.length > 0, "verification email sent")
    await fastHash(f)

    let r = await raw(f)
    a.equal(r._verified, false)
    a.equal(Array.isArray(r.sessions) ? r.sessions.length : 0, 0)

    const pending = await f.login()
    a.equal(pending.status, 403)
    a.equal(pending.headers.has("set-cookie"), false)
    r = await raw(f)
    a.equal(r._verified, false)
    a.equal(r.loginAttempts, 0)
    a.equal(r.lockUntil, null)

    const wrong = await f.login({ password: "wrong-pass-123" })
    a.equal(wrong.status, 400)
    a.equal(wrong.headers.has("set-cookie"), false)
    r = await raw(f)
    a.equal(r.loginAttempts, 1)

    await f.set({ _verified: true })
    const ok = await f.login()
    a.equal(ok.status, 302)
    a.ok(pair(ok))
    r = await raw(f)
    a.equal(r.loginAttempts, 0)
    a.equal(r.lockUntil, null)
  },
)

test(
  "recovery clears the lock without verifying email",
  async (t) => {
    const f = await boot(t, {
      auth: { verify: true, maxLoginAttempts: 2, lockTime: 60_000 },
    })
    await f.signup()
    await fastHash(f)
    for (let i = 0; i < 2; i++) {
      a.equal(
        (await f.login({ password: "wrong-pass-123" })).status,
        400,
      )
    }
    let r = await raw(f)
    a.equal(r.loginAttempts, 2)
    const lockedAt = new Date(r.lockUntil).getTime()
    a.ok(lockedAt > Date.now())

    const now = new Date()
    await f.set({
      sessions: [
        {
          id: "seed-session",
          createdAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
        },
      ],
    })

    a.equal((await f.init()).status, 201)
    r = await raw(f)
    a.equal(r.loginAttempts, 2)
    a.equal(new Date(r.lockUntil).getTime(), lockedAt)

    const badCode = randomBytes(32).toString("base64url")
    a.equal((await f.verify(badCode)).status, 400)
    r = await raw(f)
    a.equal(r.loginAttempts, 2)
    a.equal(new Date(r.lockUntil).getTime(), lockedAt)

    const code = f.mail.at(-1)!
    a.equal((await f.verify(code)).status, 201)
    r = await raw(f)
    a.equal(r.loginAttempts, 0)
    a.equal(r.lockUntil, null)
    a.equal(r._verified, false)
    a.equal(Array.isArray(r.sessions) ? r.sessions.length : 0, 0)

    const pending = await f.login({ password: "changed-123" })
    a.equal(pending.status, 403)
    a.equal(pending.headers.has("set-cookie"), false)

    await f.set({ _verified: true })
    a.equal((await f.login({ password: "changed-123" })).status, 302)
  },
)

test(
  "blocked session cannot change password",
  async (t) => {
    const f = await boot(t, {
      auth: { verify: true, maxLoginAttempts: 2, lockTime: 60_000 },
    })
    await f.signup()
    await f.set({ _verified: true })
    const login = await f.login()
    a.equal(login.status, 302)
    const cookie = pair(login)
    await f.set({ _verified: false })
    await fastHash(f)

    for (let i = 0; i < 2; i++) {
      a.equal(
        (await f.login({ password: "wrong-pass-123" })).status,
        400,
      )
    }
    let r = await raw(f)
    a.equal(r.loginAttempts, 2)
    const lockedAt = new Date(r.lockUntil).getTime()
    a.ok(lockedAt > Date.now())

    const res = await f.post(
      "reset-password",
      {
        email,
        currentPassword: password,
        newPassword: "changed-123",
      },
      cookie,
    )
    a.equal(res.status, 401)
    r = await raw(f)
    a.equal(r.loginAttempts, 2)
    a.equal(new Date(r.lockUntil).getTime(), lockedAt)
    a.equal(r._verified, false)
    a.ok(r.hashedPassword)
    a.equal(Array.isArray(r.sessions) ? r.sessions.length : 0, 1)

    const pending = await f.login({ password: "changed-123" })
    a.equal(pending.status, 400)
    a.equal(pending.headers.has("set-cookie"), false)
  },
)

test(
  "password change waits for the lock, then clears it without verifying",
  async (t) => {
    const f = await boot(t, {
      auth: { verify: true, maxLoginAttempts: 2, lockTime: 60_000 },
    })
    await f.signup()
    await f.set({ _verified: null })
    const login = await f.login()
    a.equal(login.status, 302)
    const cookie = pair(login)
    await fastHash(f)

    for (let i = 0; i < 2; i++) {
      a.equal(
        (await f.login({ password: "wrong-pass-123" })).status,
        400,
      )
    }
    let r = await raw(f)
    a.equal(r.loginAttempts, 2)
    a.ok(new Date(r.lockUntil).getTime() > Date.now())

    const change = () =>
      f.post(
        "reset-password",
        {
          email,
          currentPassword: password,
          newPassword: "changed-123",
        },
        cookie,
      )
    a.equal((await change()).status, 400, "a lock also stops changes")
    r = await raw(f)
    a.equal(r.loginAttempts, 2)
    a.ok(new Date(r.lockUntil).getTime() > Date.now())

    await f.set({ lockUntil: new Date(Date.now() - 1000).toISOString() })
    a.equal((await change()).status, 201)
    r = await raw(f)
    a.equal(r.loginAttempts, 0)
    a.equal(r.lockUntil, null)
    a.equal(r._verified, null)
    a.equal(Array.isArray(r.sessions) ? r.sessions.length : 0, 0)

    const pending = await f.login({ password: "changed-123" })
    a.equal(pending.status, 302)
    a.ok(pair(pending))
  },
)

test(
  "stale saveSessions row preserves lock and verification",
  async (t) => {
    const f = await boot(t, {
      auth: { verify: true, maxLoginAttempts: 2, lockTime: 60_000 },
    })
    await f.signup()
    await fastHash(f)
    const stale = { ...(await raw(f)) }
    a.equal(stale._verified, false)
    const staleToken = stale._verificationToken

    await f.set({ _verified: true, _verificationToken: "fresh-token" })
    const req = await createLocalReq({}, f.p)
    await saveSessions(req, "members", stale, stale.sessions ?? [])
    let r = await raw(f)
    a.equal(r._verified, true)
    a.equal(r._verificationToken, "fresh-token")
    a.notEqual(r._verificationToken, staleToken)

    for (let i = 0; i < 2; i++) {
      a.equal(
        (await f.login({ password: "wrong-pass-123" })).status,
        400,
      )
    }
    r = await raw(f)
    a.equal(r.loginAttempts, 2)
    const lockedAt = new Date(r.lockUntil).getTime()
    a.ok(lockedAt > Date.now())

    await saveSessions(req, "members", stale, stale.sessions ?? [])
    r = await raw(f)
    a.equal(r.loginAttempts, 2)
    a.equal(new Date(r.lockUntil).getTime(), lockedAt)
    a.equal(r._verified, true)
    a.equal(r._verificationToken, "fresh-token")
  },
)

test(
  "control: maxLoginAttempts zero leaves counters untouched",
  async (t) => {
    const f = await boot(t, { auth: { maxLoginAttempts: 0 } })
    await f.signup()
    await fastHash(f)
    const writes: Record<string, unknown>[] = []
    const updateOne = f.p.db.updateOne
    f.p.db.updateOne = async function (this: any, args: any) {
      if (args.collection === "members" && args.data) {
        writes.push({ ...(args.data as Record<string, unknown>) })
      }
      return updateOne.call(this, args)
    } as typeof updateOne
    try {
      a.equal(
        (await f.login({ password: "wrong-pass-123" })).status,
        400,
      )
      a.equal(
        (await f.login({ password: "wrong-pass-123" })).status,
        400,
      )
      const ok = await f.login()
      a.equal(ok.status, 302)
      a.ok(pair(ok))
    } finally {
      f.p.db.updateOne = updateOne
    }
    const r = await raw(f)
    a.equal(r.loginAttempts, undefined)
    a.equal(r.lockUntil, undefined)
    for (const data of writes) {
      a.ok(!("loginAttempts" in data), "no loginAttempts write")
      a.ok(!("lockUntil" in data), "no lockUntil write")
    }
  },
)

test(
  "control: auth false behaves as before",
  async (t) => {
    const f = await boot(t, { auth: false })
    a.equal((await f.signup()).status, 201)
    await fastHash(f)
    a.equal(
      (await f.login({ password: "wrong-pass-123" })).status,
      400,
    )
    const ok = await f.login()
    a.equal(ok.status, 302)
    a.ok(pair(ok))
    const r = await raw(f)
    a.equal(r.loginAttempts, undefined)
    a.equal(r.lockUntil, undefined)
    a.equal(Array.isArray(r.sessions) ? r.sessions.length : 0, 0)
  },
)

test(
  "control: disabled local strategy without sessions behaves as before",
  async (t) => {
    const f = await boot(t, {
      auth: { disableLocalStrategy: true, useSessions: false },
    })
    a.equal((await f.signup()).status, 201)
    await fastHash(f)
    a.equal(
      (await f.login({ password: "wrong-pass-123" })).status,
      400,
    )
    const ok = await f.login()
    a.equal(ok.status, 302)
    const claims = jwt(ok)
    a.equal(claims.sid ?? null, null)
    const r = await raw(f)
    a.equal(r.loginAttempts, undefined)
    a.equal(r.lockUntil, undefined)
    a.equal(Array.isArray(r.sessions) ? r.sessions.length : 0, 0)
  },
)

test("null and missing verification rows are not locked out", async (t) => {
  const f = await boot(t, { auth: { verify: true } })
  await f.signup()
  await fastHash(f)
  await f.set({ _verified: null })
  const ok = await f.login()
  a.equal(ok.status, 302)
  a.ok(pair(ok))
  a.equal((await raw(f))._verified, null)

  await f.set({ _verified: false })
  const blocked = await f.login()
  a.equal(blocked.status, 403)
  a.equal(blocked.headers.has("set-cookie"), false)
})
