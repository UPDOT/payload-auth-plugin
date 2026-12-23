import * as jose from "jose"
import {
  getFieldsToSign,
  jwtSign,
  TypedUser,
  type JsonObject,
  type PayloadRequest,
  type TypeWithID,
} from "payload"
import {
  AuthenticationFailed,
  InvalidAPIRequest,
  MissingCollection,
  MissingEmailAPIError,
  UnVerifiedAccountAPIError,
  UserNotFoundAPIError,
} from "../../errors/apiErrors.js"
import { APP_COOKIE_SUFFIX } from "../../../constants.js"
import type { OAuthProfileMapping } from "../../../types.js"

import {
  createAuthCookie,
  getTokenExpiration,
} from "../../utils/cookies.js"
import { mapOAuthProfile } from "../../utils/oauthProfile.js"
import {
  addSession,
  isUnverifiedAccount,
} from "../../utils/session.js"
import { runInTransaction } from "../../utils/transaction.js"
import {
  findNormalizedEmailMatches,
  linkVerifiedLocalAccount,
} from "./link.js"
import {
  normalizeVerificationEmail,
  promoteUnverifiedOwner,
  resendVerificationEmail,
} from "./verification.js"

const isBlankIdentifier = (value: unknown): boolean =>
  (typeof value !== "string" && typeof value !== "number") ||
  String(value).trim() === ""

const normalizeSubject = (value: unknown): string | null => {
  if (typeof value === "string") {
    return value.trim() === "" ? null : value
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return String(value)
  }
  return null
}

const normalizeAccountEmail = (value: unknown): string =>
  typeof value === "string" ? value.toLowerCase() : ""

const getOwnerId = (user: unknown): string | number | null => {
  if (typeof user === "string") {
    return user.trim() === "" ? null : user
  }
  if (typeof user === "number") {
    return Number.isFinite(user) ? user : null
  }
  if (user && typeof user === "object" && !Array.isArray(user)) {
    return getOwnerId((user as { id?: unknown }).id)
  }
  return null
}

type ProfilePatch = Record<string, string | number | boolean | null>

const detachRecord = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {}
  }
  try {
    const copy = JSON.parse(JSON.stringify(value))
    return copy && typeof copy === "object" && !Array.isArray(copy) ? copy : {}
  } catch {
    return {}
  }
}

async function _createUser({
  email,
  name,
  collections,
  request,
  allowOAuthAutoSignUp,
  verified = false,
  mapping,
  mapProfile,
}: {
  email: string
  name: string
  collections: {
    usersCollection: string
    accountsCollection: string
  }
  request: PayloadRequest
  allowOAuthAutoSignUp: boolean
  verified?: boolean
  mapping?: OAuthProfileMapping | undefined
  mapProfile?: (() => ProfilePatch) | undefined
}) {
  const { payload } = request
  const existingUsers = (await payload.db.find({
    collection: collections.usersCollection,
    where: {
      email: {
        equals: email,
      },
    },
    req: request,
  })) as { docs: (JsonObject & TypeWithID)[] }

  // Existing accounts must match by issuer and sub; an email-only hit is denied.
  if (existingUsers.docs && existingUsers.docs.length > 0) {
    return null
  }
  if (!allowOAuthAutoSignUp) {
    payload.logger.warn(
      "[payload-auth-plugin] OAuth sign-in denied because no user matched and OAuth auto sign-up is disabled. Set allowOAuthAutoSignUp: true to create users automatically, or pre-create the user record.",
    )
    return null
  }

  const data: Record<string, unknown> = {}
  if (mapProfile) {
    Object.assign(data, mapProfile())
    if (!mapping?.fields.includes("name")) {
      data.name = name
    }
  } else {
    data.name = name
  }
  data.email = email
  const hasAuthEnabled = Boolean(
    payload.collections[collections.usersCollection].config.auth,
  )
  if (hasAuthEnabled) {
    data.password = jose.base64url.encode(
      crypto.getRandomValues(new Uint8Array(16)),
    )
  }
  if (verified) {
    data._verified = true
  }
  const created = await payload.create({
    collection: collections.usersCollection,
    data,
    req: request,
    overrideAccess: true,
    ...(verified ? { disableVerificationEmail: true } : {}),
  })
  if (!verified) {
    return created
  }

  // Payload's create always writes a fresh _verificationToken when verify is
  // enabled, even for an already verified row. Clear it explicitly.
  await payload.update({
    collection: collections.usersCollection,
    id: created.id,
    data: { _verificationToken: null },
    req: request,
    overrideAccess: true,
    depth: 0,
  })
  const reloaded = (await payload.db.findOne({
    collection: collections.usersCollection,
    where: { id: { equals: created.id } },
    req: request,
  })) as (JsonObject & TypeWithID) | null
  const storedEmail = normalizeVerificationEmail(reloaded?.email)
  if (
    !reloaded ||
    storedEmail === null ||
    storedEmail !== email ||
    reloaded._verified !== true
  ) {
    throw new AuthenticationFailed()
  }
  return reloaded
}

export async function OAuthAuthentication(
  pluginType: string,
  collections: {
    usersCollection: string
    accountsCollection: string
  },
  allowOAuthAutoSignUp: boolean,
  useAdmin: boolean,
  secret: string,
  request: PayloadRequest,
  successRedirectPath: string,
  errorRedirectPath: string,
  account: {
    email?: string | null | undefined
    sub: string | number
    name?: string | null | undefined
    scope: string
    issuer: string
    picture?: string | null | undefined
    access_token: string
    refresh_token?: string
    expires_in?: number
    claims?: Record<string, unknown> | undefined
    canLink?: boolean | undefined
    verifiedEmail?: string | undefined
    syntheticEmail?: boolean | undefined
    provider?: string | undefined
    userInfo?: Record<string, unknown> | undefined
    oauthProfile?: OAuthProfileMapping | undefined
  },
): Promise<Response> {
  const {
    email: _email,
    name,
    scope,
    issuer,
    picture,
    access_token,
    refresh_token,
    expires_in,
    claims,
    oauthProfile,
  } = account
  const { payload } = request
  const collectionConfig = payload.config.collections.find(
    (collection) => collection.slug === collections.usersCollection,
  )
  if (!collectionConfig) {
    throw new MissingCollection()
  }
  const verifyEnabled = Boolean(
    collectionConfig.auth && collectionConfig.auth.verify,
  )
  const evidenceEmail =
    typeof account.verifiedEmail === "string"
      ? normalizeVerificationEmail(account.verifiedEmail)
      : null
  const syntheticEmail = account.syntheticEmail === true

  // Returned, not thrown, so that a pending sign-up is committed.
  const unverifiedOutcome = (blockedOwner?: JsonObject & TypeWithID) => ({
    kind: "unverified" as const,
    blockedOwner,
  })

  const outcome = await runInTransaction(request, async () => {
    const sub = normalizeSubject(account.sub)
    if (isBlankIdentifier(issuer) || sub === null) {
      throw new InvalidAPIRequest()
    }
    const mapProfile = (): ProfilePatch => {
      if (!oauthProfile) return {}
      return mapOAuthProfile(oauthProfile, collectionConfig.fields, {
        provider: account.provider ?? "",
        issuer,
        sub,
        name: name ?? "",
        picture: picture ?? "",
        userInfo: detachRecord(account.userInfo),
        claims: detachRecord(claims),
      })
    }
    const updateExistingProfile = async (
      owner: JsonObject & TypeWithID,
    ): Promise<void> => {
      if (oauthProfile?.updateOnSignIn !== true) return
      const patch = mapProfile()
      if (Object.keys(patch).length === 0) return
      await payload.update({
        collection: collections.usersCollection,
        id: owner.id,
        data: patch,
        req: request,
        overrideAccess: true,
        depth: 0,
      })
    }
    let userRecord: (JsonObject & TypeWithID) | null = null
    const accountRecords = (await payload.db.find({
      collection: collections.accountsCollection,
      where: {
        and: [
          { issuerName: { equals: issuer } },
          { sub: { equals: sub } },
        ],
      },
      req: request,
    })) as { docs: (JsonObject & TypeWithID)[] }
    const accounts = accountRecords.docs ?? []
    if (accounts.length > 1) {
      throw new AuthenticationFailed()
    }
    if (accounts.length === 1) {
      const accountRecord = accounts[0]
      const ownerId = getOwnerId(accountRecord.user)
      if (ownerId === null) {
        throw new AuthenticationFailed()
      }
      let owner = (await payload.db.findOne({
        collection: collections.usersCollection,
        where: {
          id: { equals: ownerId },
        },
        req: request,
      })) as (JsonObject & TypeWithID) | null
      if (!owner) {
        throw new AuthenticationFailed()
      }
      if (verifyEnabled) {
        const storedEmail = normalizeVerificationEmail(owner.email)
        const evidenceMatchesOwner =
          evidenceEmail !== null &&
          storedEmail !== null &&
          storedEmail === evidenceEmail
        if (isUnverifiedAccount(owner)) {
          if (!evidenceMatchesOwner) return unverifiedOutcome(owner)
          owner = await promoteUnverifiedOwner({
            request,
            collectionConfig,
            usersCollection: collections.usersCollection,
            accountsCollection: collections.accountsCollection,
            owner,
            currentAccountId: accountRecord.id,
            evidenceEmail: evidenceEmail as string,
          })
        } else if (owner._verified !== true && evidenceMatchesOwner) {
          // The row is older than `auth.verify`. It was never blocked, so its
          // password and sessions stay valid.
          await payload.db.updateOne({
            collection: collections.usersCollection,
            id: owner.id,
            data: { _verified: true },
            req: request,
            returning: false,
          })
        }
      }
      userRecord = owner
      await updateExistingProfile(owner)
      await payload.db.updateOne({
        collection: collections.accountsCollection,
        id: accountRecord.id,
        data: {
          scope,
          name: name ?? "",
          picture: picture ?? "",
          access_token,
          refresh_token,
          expires_in,
        },
        req: request,
      })
    } else {
      const normalizedEmail = normalizeAccountEmail(_email).trim()
      if (normalizedEmail === "") {
        throw new MissingEmailAPIError()
      }
      const emailMatches = await findNormalizedEmailMatches(
        request,
        collections.usersCollection,
        normalizedEmail,
      )
      if (emailMatches.length > 1) {
        throw new AuthenticationFailed()
      }
      if (emailMatches.length === 1) {
        if (account.canLink === true) {
          userRecord = await linkVerifiedLocalAccount({
            request,
            usersCollection: collections.usersCollection,
            accountsCollection: collections.accountsCollection,
            ownerId: emailMatches[0].id,
            account: {
              issuer,
              sub,
              scope,
              name: name ?? "",
              picture: picture ?? "",
              access_token,
              refresh_token,
              expires_in,
            },
          })
          await updateExistingProfile(userRecord)
        } else {
          payload.logger.warn(
            "[payload-auth-plugin] OAuth sign-in refused because an existing user matches this email and account linking is disabled. Set allowVerifiedLink: true and ensure the provider supplies verified email evidence to link an existing account.",
          )
          userRecord = null
        }
      } else {
        if (verifyEnabled && syntheticEmail) {
          payload.logger.warn(
            "[payload-auth-plugin] OAuth sign-up refused because the provider's emailDomain setting generates the address and a generated address can never be verified. Disable auth.verify, pre-create the user, or use a provider with real email addresses.",
          )
          throw new UnVerifiedAccountAPIError()
        }
        const verified = verifyEnabled && evidenceEmail !== null
        const pending = verifyEnabled && !verified
        userRecord = await _createUser({
          email: normalizedEmail,
          name: name ?? "",
          request,
          collections,
          allowOAuthAutoSignUp,
          verified,
          ...(oauthProfile ? { mapping: oauthProfile, mapProfile } : {}),
        })
        if (userRecord) {
          await payload.db.create({
            collection: collections.accountsCollection,
            data: {
              scope,
              name: name ?? "",
              picture: picture ?? "",
              issuerName: issuer,
              // Keep no provider tokens until the address is confirmed.
              ...(pending ? {} : { access_token, refresh_token, expires_in }),
              sub,
              user: userRecord.id,
            },
            req: request,
          })
          if (pending) return unverifiedOutcome()
        }
      }
    }
    if (!userRecord) {
      throw new UserNotFoundAPIError()
    }

    const tokenExpiration = getTokenExpiration(
      collectionConfig.auth ? collectionConfig.auth.tokenExpiration : undefined,
    )
    const sessionID =
      collectionConfig.auth && collectionConfig.auth.useSessions
        ? await addSession(
            request,
            collectionConfig.slug,
            userRecord.id,
            tokenExpiration,
          )
        : null

    if (
      claims &&
      typeof claims === "object" &&
      !Array.isArray(claims) &&
      Object.keys(claims).length > 0
    ) {
      await payload.db.updateOne({
        collection: collectionConfig.slug,
        id: userRecord.id,
        data: { claims },
        req: request,
      })
    }

    const claimUser = await payload.db.findOne({
      collection: collections.usersCollection,
      where: {
        id: {
          equals: userRecord.id,
        },
      },
      req: request,
    })
    if (!claimUser) {
      throw new UserNotFoundAPIError()
    }
    // Hooks must see the session and claims that were just stored.
    userRecord = {
      ...(claimUser as JsonObject & TypeWithID),
      collection: collectionConfig.slug,
      _strategy: "local-jwt",
    }
    const storedEmailValue = (claimUser as { email?: unknown } | null)?.email
    const storedEmail =
      typeof storedEmailValue === "string" && storedEmailValue.trim() !== ""
        ? storedEmailValue
        : normalizeAccountEmail(_email).trim()
    const fieldsToSign = getFieldsToSign({
      user: claimUser as TypedUser,
      email: storedEmail,
      sid: sessionID ?? undefined,
      collectionConfig,
    })

    if (collectionConfig.hooks?.beforeLogin?.length) {
      for (const hook of collectionConfig.hooks.beforeLogin) {
        userRecord =
          (await hook({
            collection: collectionConfig,
            context: request.context,
            req: request,
            user: claimUser as TypedUser,
          })) || userRecord
      }
    }

    const { exp, token } = await jwtSign({
      fieldsToSign,
      secret,
      tokenExpiration,
    })

    if (collectionConfig.hooks?.afterLogin?.length) {
      for (const hook of collectionConfig.hooks.afterLogin) {
        userRecord =
          (await hook({
            collection: collectionConfig,
            context: request.context,
            req: request,
            token,
            user: userRecord,
          })) || userRecord
      }
    }

    if (collectionConfig.hooks?.afterRead?.length) {
      for (const hook of collectionConfig.hooks.afterRead) {
        userRecord =
          (await hook({
            collection: collectionConfig,
            context: request.context,
            doc: userRecord,
            req: request,
          })) || userRecord
      }
    }

    const result = {
      exp,
      token,
      user: userRecord,
    }
    return {
      kind: "session" as const,
      collectionConfig,
      result,
    }
  }).catch((error: unknown) => {
    // API errors are thrown to roll back, but callers expect them as responses.
    if (error instanceof Response) return error
    throw error
  })
  if (outcome instanceof Response) return outcome
  if (outcome.kind === "unverified") {
    // After the transaction, so a slow mail server does not hold it open.
    if (outcome.blockedOwner) {
      await resendVerificationEmail({
        request,
        collectionConfig,
        owner: outcome.blockedOwner,
      })
    }
    return new UnVerifiedAccountAPIError()
  }
  const { result } = outcome

  const successRedirectionURL = new URL(
    `${payload.config.serverURL}${successRedirectPath}`,
  )
  const cookieName = useAdmin
    ? `${payload.config.cookiePrefix}-token`
    : `__${pluginType}-${APP_COOKIE_SUFFIX}`
  const cookie = createAuthCookie({
    name: cookieName,
    value: result.token,
    exp: result.exp,
    collectionAuthConfig: collectionConfig.auth || false,
    serverURL: payload.config.serverURL,
  })
  const res = new Response(null, {
    status: 302,
    headers: {
      Location: successRedirectionURL.href,
    },
  })

  res.headers.append("Set-Cookie", cookie)

  return res
}
