import * as jose from "jose"
import type {
  JsonObject,
  PayloadRequest,
  SanitizedCollectionConfig,
  TypeWithID,
} from "payload"
import {
  AuthenticationFailed,
  MissingCollection,
} from "../../errors/apiErrors.js"
import { saveSessions } from "../../utils/session.js"

type UserRecord = JsonObject & TypeWithID

/**
 * Fields shared by linking and OAuth promotion: forgotten or replaced local
 * credentials must not stay usable beside the provider sign-in.
 */
export const buildCredentialCleanupData = ({
  authConfig,
  clearPluginCredentials,
}: {
  authConfig: SanitizedCollectionConfig["auth"]
  clearPluginCredentials: boolean
}): Record<string, unknown> => {
  const data: Record<string, unknown> = {}
  if (clearPluginCredentials) {
    data.hashedPassword = null
    data.hashSalt = null
    data.hashIterations = null
    data.verificationHash = null
    data.verificationKind = null
    data.verificationTokenExpire = null
  }
  if (authConfig) {
    if (clearPluginCredentials) {
      data.password = jose.base64url.encode(
        crypto.getRandomValues(new Uint8Array(32)),
      )
    }
    data.resetPasswordToken = null
    data.resetPasswordExpiration = null
    data.resetPasswordRequestedAt = null
  }
  return data
}

/**
 * MongoDB's unique indexes on these fields allow only one stored null, so there
 * the fields must be removed before the cleanup data is written.
 */
export const removeCredentialsOnMongo = async (
  request: PayloadRequest,
  usersCollection: string,
  id: string | number,
  data: Record<string, unknown>,
): Promise<void> => {
  if (request.payload.db.name !== "mongoose" || !("hashedPassword" in data)) {
    return
  }
  delete data.hashedPassword
  delete data.hashSalt
  await request.payload.db.updateOne({
    collection: usersCollection,
    id,
    data: { $unset: { hashedPassword: "", hashSalt: "" } },
    req: request,
    returning: false,
  })
}

const normalizeEmail = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null
  }
  const normalized = value.trim().toLowerCase()
  return normalized === "" ? null : normalized
}

/**
 * Finds every user whose email normalizes to the provider email. A case variant
 * counts as the same address, and more than one match must fail closed. The
 * database narrows the candidates case-insensitively; the exact comparison
 * happens here because `like` also matches substrings.
 */
export async function findNormalizedEmailMatches(
  request: PayloadRequest,
  usersCollection: string,
  normalizedEmail: string,
): Promise<UserRecord[]> {
  const result = (await request.payload.db.find({
    collection: usersCollection,
    where: { email: { like: normalizedEmail } },
    limit: 0,
    pagination: false,
    select: {
      id: true,
      email: true,
    },
    req: request,
  })) as { docs?: UserRecord[] }
  return (result.docs ?? []).filter(
    (doc) => normalizeEmail(doc.email) === normalizedEmail,
  )
}

/**
 * Links a verified provider identity to an existing local user. An unverified
 * local owner loses every credential and recovery path so the provider login is
 * not merely added beside a password that still works. Verified owners keep
 * their credentials. Native reset tokens and prior sessions are cleared for
 * both, and the cleaned user is reloaded inside the same transaction before the
 * account row is written.
 *
 * With `useSessions` off there are no stored sessions to clear, so tokens issued
 * before linking stay valid until they expire.
 */
export async function linkVerifiedLocalAccount({
  request,
  usersCollection,
  accountsCollection,
  ownerId,
  account,
}: {
  request: PayloadRequest
  usersCollection: string
  accountsCollection: string
  ownerId: string | number
  account: {
    issuer: string
    sub: string
    scope: string
    name: string
    picture: string
    access_token: string
    refresh_token?: string
    expires_in?: number
  }
}): Promise<UserRecord> {
  const { payload } = request

  // The cleanup, account write and later session write are multiple writes.
  // Refuse to link unless the adapter gave this request a real transaction.
  // Adapters without transactions leave initTransaction's unresolved Promise
  // on the request, so only an actual transaction id counts.
  const transactionID = request.transactionID
  if (
    typeof transactionID !== "string" &&
    typeof transactionID !== "number"
  ) {
    payload.logger.warn(
      "[payload-auth-plugin] Account linking requires database transaction support. Enable transactions in your database adapter (for example, configure transactionOptions for @payloadcms/db-sqlite) or leave allowVerifiedLink disabled.",
    )
    throw new AuthenticationFailed()
  }

  const collectionConfig = payload.config.collections.find(
    (collection) => collection.slug === usersCollection,
  )
  if (!collectionConfig) {
    throw new MissingCollection()
  }

  const owner = (await payload.db.findOne({
    collection: usersCollection,
    where: { id: { equals: ownerId } },
    req: request,
  })) as UserRecord | null
  if (!owner) {
    throw new AuthenticationFailed()
  }

  const authConfig = collectionConfig.auth || false
  const verifyEnabled = Boolean(authConfig && authConfig.verify)
  const isVerifiedOwner = Boolean(
    authConfig && authConfig.verify && owner._verified === true,
  )

  if (!isVerifiedOwner) {
    const existingBindings = (await payload.db.find({
      collection: accountsCollection,
      where: { user: { equals: owner.id } },
      limit: 1,
      req: request,
    })) as { docs?: unknown[] }
    if ((existingBindings.docs ?? []).length > 0) {
      throw new AuthenticationFailed()
    }
  }

  const changeData = buildCredentialCleanupData({
    authConfig,
    clearPluginCredentials: !isVerifiedOwner,
  })
  if (verifyEnabled && !isVerifiedOwner) {
    changeData._verified = true
    changeData._verificationToken = null
  }
  await removeCredentialsOnMongo(request, usersCollection, ownerId, changeData)

  await payload.update({
    collection: usersCollection,
    id: owner.id,
    data: changeData,
    req: request,
    overrideAccess: true,
    depth: 0,
  })
  const cleanedOwner = (await payload.db.findOne({
    collection: usersCollection,
    where: { id: { equals: owner.id } },
    req: request,
  })) as UserRecord | null
  if (!cleanedOwner) {
    throw new AuthenticationFailed()
  }
  if (authConfig && authConfig.useSessions) {
    // Drop every prior session before the fresh one is issued.
    await saveSessions(request, usersCollection, cleanedOwner, [])
    cleanedOwner.sessions = []
  }
  if (!isVerifiedOwner) {
    const stillHasPluginCredentials = [
      cleanedOwner.hashedPassword,
      cleanedOwner.hashSalt,
      cleanedOwner.hashIterations,
    ].some((value) => value !== null && value !== undefined)
    if (stillHasPluginCredentials || (verifyEnabled && cleanedOwner._verified !== true)) {
      throw new AuthenticationFailed()
    }
  }

  await payload.db.create({
    collection: accountsCollection,
    data: {
      scope: account.scope,
      name: account.name,
      picture: account.picture,
      issuerName: account.issuer,
      access_token: account.access_token,
      refresh_token: account.refresh_token,
      expires_in: account.expires_in,
      sub: account.sub,
      user: cleanedOwner.id,
    },
    req: request,
  })

  return cleanedOwner
}
