import type {
  PayloadRequest,
  SanitizedCollectionConfig,
  Where,
} from "payload"
import { replace } from "./recovery.js"

export type LockPolicy = {
  limit: number
  lockMs: number
}

const hasAttemptFields = (config: SanitizedCollectionConfig): boolean => {
  const names = new Set<string>()
  for (const field of config.flattenedFields ?? []) {
    if ("name" in field && typeof field.name === "string") {
      names.add(field.name)
    }
  }
  return names.has("loginAttempts") && names.has("lockUntil")
}

export const lockPolicy = (
  config: SanitizedCollectionConfig,
): LockPolicy | null => {
  const auth = config.auth
  if (!auth) return null
  const limit = auth.maxLoginAttempts
  if (typeof limit !== "number" || !(limit > 0)) return null
  if (!hasAttemptFields(config)) return null
  const lockTime = auth.lockTime
  return {
    limit,
    lockMs: typeof lockTime === "number" ? lockTime : 600000,
  }
}

// Payload 3.48 ignores updateOne's options.atomic: it selects an id by the
// predicate and then updates that id unconditionally. Serialising the read and
// write in this process keeps one process from losing concurrent increments;
// several server processes on old Payload versions can still overshoot slightly.
const queues = new Map<string, Promise<void>>()

const enqueue = <T>(key: string, task: () => Promise<T>): Promise<T> => {
  const previous = queues.get(key) ?? Promise.resolve()
  const run = previous.then(task)
  const settled = run.then(
    () => undefined,
    () => undefined,
  )
  queues.set(key, settled)
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key)
  })
  return run
}

/**
 * Counts one password attempt before the password is compared.
 * Returns false when the user is already locked, the row is gone, or the
 * compare-and-swap could not claim a slot.
 */
export const reserveAttempt = async (
  req: PayloadRequest,
  slug: string,
  id: string | number,
  policy: LockPolicy,
): Promise<boolean> => {
  const key = `${slug}:${String(id)}`
  return enqueue(key, async () => {
    const maxTries = Math.max(1, Math.floor(policy.limit) + 1)
    for (let attempt = 0; attempt < maxTries; attempt++) {
      const row = await req.payload.db.findOne<
        Record<string, any> & { id: any }
      >({
        collection: slug,
        where: { id: { equals: id } },
        req,
      })
      if (!row || row.id === undefined || row.id === null) return false

      const now = Date.now()
      const rawLockUntil = row.lockUntil
      const lockedUntil =
        rawLockUntil === null || rawLockUntil === undefined
          ? Number.NaN
          : new Date(rawLockUntil).getTime()
      if (Number.isFinite(lockedUntil) && lockedUntil > now) {
        return false
      }

      const rawCount = row.loginAttempts
      const storedCount =
        typeof rawCount === "number" && Number.isFinite(rawCount)
          ? rawCount
          : null
      const expiredLock =
        rawLockUntil !== null &&
        rawLockUntil !== undefined &&
        Number.isFinite(lockedUntil) &&
        lockedUntil <= now
      const baseCount = expiredLock ? 0 : (storedCount ?? 0)
      const nextCount = baseCount + 1
      const lockUntil =
        nextCount >= policy.limit
          ? new Date(now + policy.lockMs).toISOString()
          : null
      const countCondition: Where =
        storedCount === null
          ? { loginAttempts: { exists: false } }
          : { loginAttempts: { equals: storedCount } }

      const updated = await replace(
        req,
        slug,
        {
          and: [{ id: { equals: id } }, countCondition],
        },
        { loginAttempts: nextCount, lockUntil },
      )
      if (updated) return true
    }
    return false
  })
}

/** Clears the attempt count and lock for a successful credential proof. */
export const clearAttempts = async (
  req: PayloadRequest,
  slug: string,
  id: string | number,
): Promise<void> => {
  const collection = req.payload.collections[slug]
  if (!collection || !hasAttemptFields(collection.config)) return
  await req.payload.db.updateOne({
    collection: slug,
    id,
    data: { loginAttempts: 0, lockUntil: null },
    req,
    returning: false,
  })
}
