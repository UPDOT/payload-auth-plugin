import type { PayloadRequest } from "payload"
import { v4 as uuid } from "uuid"
import { UserSession } from "../../types.js"

export const removeExpiredSessions = (sessions: UserSession[]) => {
  const now = new Date()

  return sessions.filter(({ expiresAt }) => {
    const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt)
    return expiry > now
  })
}

const CREDENTIAL_FIELDS = [
  "hashedPassword",
  "hashSalt",
  "hashIterations",
  "verificationCode",
  "verificationHash",
  "verificationTokenExpire",
  "verificationKind",
  "hash",
  "salt",
  "resetPasswordToken",
  "resetPasswordExpiration",
]

/**
 * Stores the sessions of a user without touching their credentials.
 *
 * Older Payload SQL adapters save array fields through an insert that falls
 * back to an update, so every required column has to be present. Write the raw
 * record back, as Payload's own login does, but leave out credential and
 * recovery fields so a sign-in cannot undo a concurrent password change.
 */
export const saveSessions = async (
  req: PayloadRequest,
  slug: string,
  user: Record<string, any>,
  sessions: UserSession[],
) => {
  const { payload } = req
  const fields = payload.collections[slug].config.flattenedFields
  const data: Record<string, unknown> = { ...user, sessions }
  for (const name of CREDENTIAL_FIELDS) {
    const field = fields.find((f) => "name" in f && f.name === name)
    if (!(field && "required" in field && field.required)) {
      delete data[name]
    }
  }
  await payload.db.updateOne({
    id: user.id,
    collection: slug,
    data,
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
