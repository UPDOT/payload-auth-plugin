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
  UserNotFoundAPIError,
} from "../../errors/apiErrors.js"
import { APP_COOKIE_SUFFIX } from "../../../constants.js"

import {
  createAuthCookie,
  getTokenExpiration,
} from "../../utils/cookies.js"
import { addSession } from "../../utils/session.js"
import { runInTransaction } from "../../utils/transaction.js"
import {
  findNormalizedEmailMatches,
  linkVerifiedLocalAccount,
} from "./link.js"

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

async function _createUser({
  email,
  name,
  collections,
  request,
  allowOAuthAutoSignUp,
}: {
  email: string
  name: string
  collections: {
    usersCollection: string
    accountsCollection: string
  }
  request: PayloadRequest
  allowOAuthAutoSignUp: boolean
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

  const data: Record<string, unknown> = {
    email,
    name,
  }
  const hasAuthEnabled = Boolean(
    payload.collections[collections.usersCollection].config.auth,
  )
  if (hasAuthEnabled) {
    data.password = jose.base64url.encode(
      crypto.getRandomValues(new Uint8Array(16)),
    )
  }
  return await payload.create({
    collection: collections.usersCollection,
    data,
    req: request,
    overrideAccess: true,
  })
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
  } = account
  const { payload } = request
  const outcome = await runInTransaction(request, async () => {
    const sub = normalizeSubject(account.sub)
    if (isBlankIdentifier(issuer) || sub === null) {
      throw new InvalidAPIRequest()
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
      const owner = await payload.db.findOne({
        collection: collections.usersCollection,
        where: {
          id: { equals: ownerId },
        },
        req: request,
      })
      if (!owner) {
        throw new AuthenticationFailed()
      }
      userRecord = owner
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
        } else {
          payload.logger.warn(
            "[payload-auth-plugin] OAuth sign-in refused because an existing user matches this email and account linking is disabled. Set allowVerifiedLink: true and ensure the provider supplies verified email evidence to link an existing account.",
          )
          userRecord = null
        }
      } else {
        userRecord = await _createUser({
          email: normalizedEmail,
          name: name ?? "",
          request,
          collections,
          allowOAuthAutoSignUp,
        })
        if (userRecord) {
          await payload.db.create({
            collection: collections.accountsCollection,
            data: {
              scope,
              name: name ?? "",
              picture: picture ?? "",
              issuerName: issuer,
              access_token,
              refresh_token,
              expires_in,
              sub,
              user: userRecord.id,
            },
            req: request,
          })
        }
      }
    }
    if (!userRecord) {
      throw new UserNotFoundAPIError()
    }

    const collectionConfig = payload.config.collections.find(
      (collection) => collection.slug === collections.usersCollection,
    )
    if (!collectionConfig) {
      throw new MissingCollection()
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

    // const args: Arguments<any> = {
    //   collection: payload.collections[collections.usersCollection],
    //   data: {
    //     email: _email.toLowerCase(),
    //     password: userRecord?.password,
    //     // username: userRecord?.username,
    //   },
    //   depth: 0,
    //   req: isolateObjectProperty(request, 'transactionID'),
    // }
    // result = await buildAfterOperation({
    //   args,
    //   collection: collectionConfig,
    //   operation: 'login',
    //   result,
    // })

    return { collectionConfig, result }
  }).catch((error: unknown) => {
    // API errors are thrown to roll back, but callers expect them as responses.
    if (error instanceof Response) return error
    throw error
  })
  if (outcome instanceof Response) return outcome
  const { collectionConfig, result } = outcome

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
