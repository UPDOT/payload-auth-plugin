import { randomBytes } from "node:crypto"
import type {
  JsonObject,
  PayloadRequest,
  SanitizedCollectionConfig,
  TypeWithID,
} from "payload"
import { formatAdminURL } from "payload/shared"
import { AuthenticationFailed } from "../../errors/apiErrors.js"
import { replace } from "../../utils/recovery.js"
import { clearSessions } from "../../utils/session.js"
import {
  buildCredentialCleanupData,
  removeCredentialsOnMongo,
} from "./link.js"

type UserRecord = JsonObject & TypeWithID

export const VERIFICATION_RESEND_INTERVAL_MS = 5 * 60 * 1000

export const normalizeVerificationEmail = (value: unknown): string | null => {
  if (typeof value !== "string") return null
  const normalized = value.trim().toLowerCase()
  return normalized === "" ? null : normalized
}

/**
 * Sends the verification email again to the stored address, at most once per
 * interval. `updatedAt` is the timer: only the request that still sees the old
 * value wins the update and sends the email.
 */
export const resendVerificationEmail = async ({
  request,
  collectionConfig,
  owner,
}: {
  request: PayloadRequest
  collectionConfig: SanitizedCollectionConfig
  owner: UserRecord
}): Promise<void> => {
  const age = Date.now() - new Date(owner.updatedAt as string).getTime()
  if (!(age > VERIFICATION_RESEND_INTERVAL_MS)) return
  try {
    const token =
      typeof owner._verificationToken === "string" && owner._verificationToken
        ? owner._verificationToken
        : randomBytes(20).toString("hex")
    const claimed = await replace(
      request,
      collectionConfig.slug,
      {
        and: [
          { id: { equals: owner.id } },
          { _verified: { equals: false } },
          { updatedAt: { equals: owner.updatedAt } },
        ],
      },
      { updatedAt: new Date().toISOString(), _verificationToken: token },
    )
    if (claimed) {
      await sendVerificationEmail(request, collectionConfig, owner, token)
    }
  } catch (error) {
    // Mail errors can contain the address or the token, so log only the type.
    request.payload.logger.error(
      `[payload-auth-plugin] Could not send the verification email again (${error instanceof Error ? error.name : "unknown error"}). Check your email adapter and auth.verify.`,
    )
  }
}

/**
 * Verifies an existing provider-linked owner with fresh provider evidence.
 * Runs without requiring a transaction: stored sessions are cleared first,
 * then one payload.update replaces every local credential and marks the row
 * verified.
 */
export const promoteUnverifiedOwner = async ({
  request,
  collectionConfig,
  usersCollection,
  accountsCollection,
  owner,
  currentAccountId,
  evidenceEmail,
}: {
  request: PayloadRequest
  collectionConfig: SanitizedCollectionConfig
  usersCollection: string
  accountsCollection: string
  owner: UserRecord
  currentAccountId: string | number
  evidenceEmail: string
}): Promise<UserRecord> => {
  const { payload } = request
  const evidence = normalizeVerificationEmail(evidenceEmail)
  if (evidence === null) {
    throw new AuthenticationFailed()
  }

  const ownerAccounts = (await payload.db.find({
    collection: accountsCollection,
    where: { user: { equals: owner.id } },
    limit: 0,
    pagination: false,
    req: request,
  })) as { docs?: UserRecord[] }
  if (
    (ownerAccounts.docs ?? []).some(
      (account) => account.id !== currentAccountId,
    )
  ) {
    throw new AuthenticationFailed()
  }

  const authConfig = collectionConfig.auth || false
  if (authConfig && authConfig.useSessions) {
    await clearSessions(request, usersCollection, owner.id)
  }

  const data: Record<string, unknown> = {
    ...buildCredentialCleanupData({ authConfig, clearPluginCredentials: true }),
    _verified: true,
    _verificationToken: null,
  }
  await removeCredentialsOnMongo(request, usersCollection, owner.id, data)
  await payload.update({
    collection: usersCollection,
    id: owner.id,
    data,
    req: request,
    overrideAccess: true,
    depth: 0,
  })

  const reloaded = (await payload.db.findOne({
    collection: usersCollection,
    where: { id: { equals: owner.id } },
    req: request,
  })) as UserRecord | null
  if (!reloaded) {
    throw new AuthenticationFailed()
  }
  const storedEmail = normalizeVerificationEmail(reloaded.email)
  if (storedEmail === null || storedEmail !== evidence) {
    throw new AuthenticationFailed()
  }
  if (reloaded._verified !== true) {
    throw new AuthenticationFailed()
  }
  const stillHasPluginCredentials = [
    reloaded.hashedPassword,
    reloaded.hashSalt,
    reloaded.hashIterations,
  ].some((value) => value !== null && value !== undefined)
  if (stillHasPluginCredentials) {
    throw new AuthenticationFailed()
  }
  return reloaded
}

/** Sends the same email as Payload, which does not export its own function. */
const sendVerificationEmail = async (
  req: PayloadRequest,
  collectionConfig: SanitizedCollectionConfig,
  user: UserRecord,
  token: string,
): Promise<void> => {
  const { config, email } = req.payload
  const verify = collectionConfig.auth && collectionConfig.auth.verify
  const custom = typeof verify === "object" ? verify : undefined
  const verificationURL = formatAdminURL({
    adminRoute: config.routes.admin,
    path: `/${collectionConfig.slug}/verify/${token}`,
    serverURL: config.serverURL,
  })
  const html =
    (await custom?.generateEmailHTML?.({ req, token, user })) ??
    req.t("authentication:newAccountCreated", {
      serverURL: config.serverURL,
      verificationURL,
    })
  const subject =
    (await custom?.generateEmailSubject?.({ req, token, user })) ??
    req.t("authentication:verifyYourEmail")
  await email.sendEmail({
    from: `"${email.defaultFromName}" <${email.defaultFromAddress}>`,
    html,
    subject,
    to: user.email,
  })
}
