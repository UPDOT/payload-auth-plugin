import {
  parseCookies,
  type PayloadRequest,
  type SanitizedCollectionConfig,
} from "payload"
import { v4 as uuid } from "uuid"
import { UserSession } from "../../types.js"
import { getTokenExpiration, verifySessionCookie } from "./cookies.js"

/**
 * Payload's own login treats only an explicit false as unverified. Older rows
 * without `_verified` remain usable when `auth.verify` is turned on.
 */
export const isUnverifiedAccount = (user: unknown): boolean =>
  Boolean(
    user &&
      typeof user === "object" &&
      (user as { _verified?: unknown })._verified === false,
  )

export const removeExpiredSessions = (sessions: UserSession[]) => {
  const now = new Date()

  return sessions.filter(({ expiresAt }) => {
    const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt)
    return expiry > now
  })
}

/**
 * Stores the sessions of a user without touching their credentials or other
 * fields. Callers read the fresh row first for session-list updates.
 */
export const saveSessions = async (
  req: PayloadRequest,
  slug: string,
  user: Record<string, any>,
  sessions: UserSession[],
) => {
  await req.payload.db.updateOne({
    id: user.id,
    collection: slug,
    data: { sessions },
    req,
    returning: false,
  })
}

/** Adds a session to the user, drops expired ones and returns the new id. */
export const addSession = async (
  req: PayloadRequest,
  slug: string,
  id: string | number,
  tokenExpiration: number,
): Promise<string> => {
  // Read the raw record: find() runs read hooks, whose output must not be saved.
  const user = await req.payload.db.findOne<Record<string, any> & { id: any }>({
    collection: slug,
    where: { id: { equals: id } },
    req,
  })
  if (!user) {
    throw new Error("User not found while creating a session")
  }
  const now = new Date()
  const session: UserSession = {
    id: uuid(),
    createdAt: now,
    expiresAt: new Date(now.getTime() + tokenExpiration * 1000),
  }
  await saveSessions(req, slug, user, [
    ...removeExpiredSessions(user.sessions ?? []),
    session,
  ])
  return session.id
}

/**
 * Removes one verified session id from the user's freshest row. Other sessions,
 * including ones created after the caller checked the token, are left alone.
 */
export const revokeSession = async (
  req: PayloadRequest,
  slug: string,
  id: string | number,
  sid: string,
): Promise<boolean> => {
  const user = await req.payload.db.findOne<Record<string, any> & { id: any }>({
    collection: slug,
    where: { id: { equals: id } },
    req,
  })
  if (!user) return false
  const sessions = Array.isArray(user.sessions)
    ? (user.sessions as UserSession[])
    : []
  const remaining = sessions.filter((session) => session?.id !== sid)
  if (remaining.length === sessions.length) return false
  await saveSessions(req, slug, user, remaining)
  return true
}

/** Clears every session on the user's freshest row, if sessions are stored. */
export const clearSessions = async (
  req: PayloadRequest,
  slug: string,
  id: string | number,
): Promise<boolean> => {
  const { auth } = req.payload.collections[slug].config
  if (!auth || !auth.useSessions) return false
  const user = await req.payload.db.findOne<Record<string, any> & { id: any }>({
    collection: slug,
    where: { id: { equals: id } },
    req,
  })
  if (!user) return false
  await saveSessions(req, slug, user, [])
  return true
}

/**
 * Extends a session on refresh, as Payload does. Returns false when the session
 * was revoked or expired in the meantime, so a refresh cannot bring it back.
 */
export const extendSession = async (
  req: PayloadRequest,
  slug: string,
  id: string | number,
  sid: string,
  tokenExpiration: number,
): Promise<boolean> => {
  const user = await req.payload.db.findOne<Record<string, any> & { id: any }>({
    collection: slug,
    where: { id: { equals: id } },
    req,
  })
  const sessions = removeExpiredSessions(user?.sessions ?? [])
  if (!user || !sessions.some((session) => session.id === sid)) {
    return false
  }
  const expiresAt = new Date(Date.now() + tokenExpiration * 1000)
  await saveSessions(
    req,
    slug,
    user,
    sessions.map((session) =>
      session.id === sid ? { ...session, expiresAt } : session,
    ),
  )
  return true
}

export type LiveSession = {
  user: Record<string, any> & { id: string | number }
  payload: {
    id: string | number
    email?: string
    collection: string
    sid?: string
    [key: string]: unknown
  }
  collectionConfig: SanitizedCollectionConfig
  session?: UserSession
}

/**
 * Verifies the cookie and reloads the user from the database. A live row is
 * required, and when sessions are stateful the token's sid must match an
 * unexpired session on that row.
 */
export const liveSession = async (
  req: PayloadRequest,
  slug: string,
  cookieName: string,
): Promise<LiveSession | null> => {
  const { payload } = req
  const token = parseCookies(req.headers).get(cookieName)
  if (!token) return null

  const collectionConfig = payload.config.collections.find(
    (collection) => collection.slug === slug,
  )
  if (!collectionConfig) return null

  const tokenExpiration = getTokenExpiration(
    collectionConfig.auth ? collectionConfig.auth.tokenExpiration : undefined,
  )
  let verified
  try {
    verified = await verifySessionCookie(
      token,
      payload.secret,
      slug,
      tokenExpiration,
    )
  } catch {
    return null
  }
  const tokenPayload = verified.payload as LiveSession["payload"] | undefined
  if (!tokenPayload || tokenPayload.collection !== slug) return null

  const user = await payload.db.findOne<
    Record<string, any> & { id: string | number }
  >({
    collection: slug,
    where: { id: { equals: tokenPayload.id } },
    req,
  })
  if (!user || user.id === undefined || user.id === null) return null
  if (
    collectionConfig.auth &&
    collectionConfig.auth.verify &&
    isUnverifiedAccount(user)
  ) {
    return null
  }

  let session: UserSession | undefined
  if (collectionConfig.auth && collectionConfig.auth.useSessions) {
    if (typeof tokenPayload.sid !== "string" || tokenPayload.sid.length === 0) {
      return null
    }
    const sessions = Array.isArray(user.sessions)
      ? (user.sessions as UserSession[])
      : []
    session = sessions.find(
      (candidate) =>
        candidate &&
        typeof candidate === "object" &&
        candidate.id === tokenPayload.sid,
    )
    if (!session) return null
    const expiresAt =
      session.expiresAt instanceof Date
        ? session.expiresAt
        : new Date(session.expiresAt)
    const expiry = expiresAt.getTime()
    if (!Number.isFinite(expiry) || expiry <= Date.now()) return null
  }

  return {
    user,
    payload: tokenPayload,
    collectionConfig,
    ...(session ? { session } : {}),
  }
}
