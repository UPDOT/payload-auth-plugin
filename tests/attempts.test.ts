import { createLocalReq } from "payload"
import { test, a, boot } from "./h.js"
import { reserveAttempt } from "../src/core/utils/loginAttempts.js"

const past = () => new Date(Date.now() - 60_000).toISOString()

const barrierReads = (f: any, reach: number) => {
  let arrivals = 0
  let reads = 0
  let timedOut = false
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true
      resolve()
    }, 30_000)
  })
  const barrier = Promise.race([gate, timeout])
  const original = f.p.db.findOne
  f.p.db.findOne = async function (this: any, args: any) {
    const result = await original.call(this, args)
    if (args.collection === "members" && args.where?.id) {
      reads++
      arrivals++
      if (arrivals === reach) release?.()
      await barrier
    }
    return result
  }
  return {
    reads: () => reads,
    timedOut: () => timedOut,
    restore: () => {
      if (timer) clearTimeout(timer)
      f.p.db.findOne = original
    },
  }
}

test("two reservations reach the same snapshot", async (t) => {
  const f = await boot(t, {
    auth: { maxLoginAttempts: 3, lockTime: 60_000 },
  })
  await f.signup()
  const { id } = await f.row()
  await f.set({ loginAttempts: 0, lockUntil: null })
  const reqs = [
    await createLocalReq({}, f.p),
    await createLocalReq({}, f.p),
  ]
  const barrier = barrierReads(f, 2)
  let results: boolean[]
  try {
    results = await Promise.all(
      reqs.map((req) =>
        reserveAttempt(req, "members", id, { limit: 3, lockMs: 60_000 }),
      ),
    )
  } finally {
    barrier.restore()
  }
  a.equal(barrier.timedOut(), false, "both reservations read concurrently")
  a.deepEqual(results, [true, true])
  a.equal(barrier.reads(), 3, "one conditional miss retries")
  const raw = await f.p.db.findOne<any>({
    collection: "members",
    where: { id: { equals: id } },
  })
  a.equal(raw.loginAttempts, 2)
  a.equal(raw.lockUntil, null)
})

test("expired lock at limit one has exactly one winner", async (t) => {
  const f = await boot(t, {
    auth: { maxLoginAttempts: 1, lockTime: 60_000 },
  })
  await f.signup()
  const { id } = await f.row()
  await f.set({ loginAttempts: 1, lockUntil: past() })
  const reqs = [
    await createLocalReq({}, f.p),
    await createLocalReq({}, f.p),
  ]
  const barrier = barrierReads(f, 2)
  let results: boolean[]
  try {
    results = await Promise.all(
      reqs.map((req) =>
        reserveAttempt(req, "members", id, { limit: 1, lockMs: 60_000 }),
      ),
    )
  } finally {
    barrier.restore()
  }
  a.equal(barrier.timedOut(), false, "both reservations read concurrently")
  a.deepEqual(results.slice().sort(), [false, true])
  a.equal(barrier.reads(), 3, "the losing reservation retries")
  const raw = await f.p.db.findOne<any>({
    collection: "members",
    where: { id: { equals: id } },
  })
  a.equal(raw.loginAttempts, 1)
  a.ok(new Date(raw.lockUntil).getTime() > Date.now())
})
