import {
  parseCookies,
  type PayloadRequest,
  type SanitizedCollectionConfig,
  type Where,
} from "payload"
import * as jose from "jose"
import { v4 as uuid } from "uuid"
import { APP_COOKIE_SUFFIX } from "../../constants.js"
import {
  ErrorKind,
  SuccessKind,
  type PasswordProviderConfig,
} from "../../types.js"
import {
  AuthAPIError,
  EmailAlreadyExistError,
  InvalidCredentials,
  InvalidRequestBodyError,
  MissingCollection,
  MissingOrInvalidVerification,
  UnauthorizedAPIRequest,
  UserNotFoundAPIError,
} from "../errors/apiErrors.js"
import {
  createSessionCookies,
  getTokenExpiration,
  invalidateOAuthCookies,
  verifySessionCookie,
} from "../utils/cookies.js"
import { hashPassword, verifyPassword } from "../utils/password.js"
import {
  RECOVERY_COOLDOWN_SECONDS,
  RECOVERY_KIND,
  RECOVERY_TTL_SECONDS,
  digest,
  generateRecoveryCode,
  isCanonicalRecoveryCode,
  replace,
} from "../utils/recovery.js"
import { removeExpiredSessions } from "../utils/session.js"
import { validateSignupUserInfo } from "../utils/signup.js"

const redirectWithSession = async (
  cookieName: string,
  path: string,
  secret: string,
  fields: Record<string, string | number | null>,
  request: PayloadRequest,
  tokenExpiration: number,
  collectionAuthConfig?: SanitizedCollectionConfig["auth"] | false,
) => {
  let cookies = []

  cookies = [
    ...(await createSessionCookies(
      cookieName,
      secret,
      fields,
      tokenExpiration,
      collectionAuthConfig,
      request.payload.config.serverURL,
    )),
  ]
  cookies = invalidateOAuthCookies(cookies)
  const successRedirectionURL = new URL(`${request.origin}${path}`)
  const res = new Response(null, {
    status: 302,
    headers: {
      Location: successRedirectionURL.href,
    },
  })

  for (const c of cookies) {
    res.headers.append("Set-Cookie", c)
  }

  return res
}

export const PasswordSignin = async (
  pluginType: string,
  request: PayloadRequest,
  internal: {
    usersCollectionSlug: string
  },
  useAdmin: boolean,
  secret: string,
  successRedirectPath: string,
  errorRedirectPath: string,
) => {
  const body =
    request.json &&
    ((await request.json()) as { email: string; password: string })

  if (!body?.email || !body.password) {
    return new InvalidRequestBodyError()
  }

  const email = body.email.toLowerCase()

  const { payload } = request
  const { docs } = await payload.find({
    collection: internal.usersCollectionSlug,
    where: {
      email: { equals: email },
    },
    limit: 1,
  })

  if (docs.length !== 1) {
    return new UserNotFoundAPIError()
  }
  const userRecord = docs[0]
  if (!userRecord.hashedPassword) {
    return new InvalidCredentials()
  }

  const isVerified = await verifyPassword(
    body.password,
    userRecord.hashedPassword,
    userRecord.hashSalt,
    userRecord.hashIterations,
  )
  if (!isVerified) {
    return new InvalidCredentials()
  }

  const collectionConfig = payload.config.collections.find(
    (collection) => collection.slug === internal.usersCollectionSlug,
  )
  if (!collectionConfig) {
    return new MissingCollection()
  }

  const tokenExpiration = getTokenExpiration(
    collectionConfig.auth ? collectionConfig.auth.tokenExpiration : undefined,
  )
  const sessionID =
    collectionConfig.auth && collectionConfig.auth.useSessions ? uuid() : null

  if (collectionConfig.auth && collectionConfig.auth.useSessions) {
    const now = new Date()
    const tokenExpInMs = tokenExpiration * 1000
    const expiresAt = new Date(now.getTime() + tokenExpInMs)
    const session = { id: sessionID, createdAt: now, expiresAt }
    if (!userRecord["sessions"]?.length) {
      userRecord["sessions"] = [session]
    } else {
      userRecord.sessions = removeExpiredSessions(userRecord.sessions)
      userRecord.sessions.push(session)
    }
    await payload.db.updateOne({
      id: userRecord.id,
      collection: internal.usersCollectionSlug,
      data: userRecord,
      req: request,
      returning: false,
    })
  }

  const cookieName = useAdmin
    ? `${payload.config.cookiePrefix}-token`
    : `__${pluginType}-${APP_COOKIE_SUFFIX}`
  const signinFields = {
    id: userRecord.id,
    email,
    sid: sessionID,
    collection: internal.usersCollectionSlug,
  }
  return await redirectWithSession(
    cookieName,
    successRedirectPath,
    secret,
    signinFields,
    request,
    tokenExpiration,
    collectionConfig.auth || false,
  )
}

export const PasswordSignup = async (
  pluginType: string,
  request: PayloadRequest,
  internal: {
    usersCollectionSlug: string
  },
  useAdmin: boolean,
  secret: string,
  successRedirectPath: string,
  errorRedirectPath: string,
  providerConfig: PasswordProviderConfig,
) => {
  const body =
    request.json &&
    ((await request.json()) as {
      email: string
      password: string
      allowAutoSignin?: boolean
      userInfo?: Record<string, unknown>
    })

  if (!body?.email || !body.password) {
    return new InvalidRequestBodyError()
  }

  const email = body.email.toLowerCase()
  const { payload } = request
  const collectionConfig = payload.config.collections.find(
    (collection) => collection.slug === internal.usersCollectionSlug,
  )
  if (!collectionConfig) {
    return new MissingCollection()
  }

  if (
    payload.config.admin?.user === internal.usersCollectionSlug &&
    !providerConfig.allowAdminSignup
  ) {
    return new AuthAPIError(
      "Signup is disabled for the Payload admin user collection. Enable allowAdminSignup on the password provider only with a restricted access policy.",
      ErrorKind.NotAuthorized,
    )
  }

  const profile = validateSignupUserInfo({
    rawUserInfo: body.userInfo,
    collectionConfig,
    providerConfig,
  })
  if (!profile.ok) {
    return new AuthAPIError(profile.message, ErrorKind.BadRequest)
  }

  const { docs } = await payload.find({
    collection: internal.usersCollectionSlug,
    where: {
      email: { equals: email },
    },
    limit: 1,
  })

  if (docs.length > 0) {
    return new EmailAlreadyExistError()
  }

  const {
    hash: hashedPassword,
    salt: hashSalt,
    iterations,
  } = await hashPassword(body.password)

  const createData: Record<string, unknown> = { ...profile.data }
  if (collectionConfig.auth) {
    createData.password = jose.base64url.encode(
      crypto.getRandomValues(new Uint8Array(32)),
    )
  }
  createData.email = email
  createData.hashedPassword = hashedPassword
  createData.hashSalt = hashSalt
  createData.hashIterations = iterations

  const userRecord = await payload.create({
    collection: internal.usersCollectionSlug,
    data: createData,
  })

  if (body.allowAutoSignin) {
    const tokenExpiration = getTokenExpiration(
      collectionConfig.auth ? collectionConfig.auth.tokenExpiration : undefined,
    )
    const sessionID =
      collectionConfig.auth && collectionConfig.auth.useSessions ? uuid() : null

    if (collectionConfig.auth && collectionConfig.auth.useSessions) {
      const now = new Date()
      const tokenExpInMs = tokenExpiration * 1000
      const expiresAt = new Date(now.getTime() + tokenExpInMs)
      const session = { id: sessionID, createdAt: now, expiresAt }
      if (!userRecord["sessions"]?.length) {
        userRecord["sessions"] = [session]
      } else {
        userRecord.sessions = removeExpiredSessions(userRecord.sessions)
        userRecord.sessions.push(session)
      }
      await payload.db.updateOne({
        id: userRecord.id,
        collection: internal.usersCollectionSlug,
        data: userRecord,
        req: request,
        returning: false,
      })
    }

    const cookieName = useAdmin
      ? `${payload.config.cookiePrefix}-token`
      : `__${pluginType}-${APP_COOKIE_SUFFIX}`
    const signinFields = {
      id: userRecord.id,
      email,
      sid: sessionID,
      collection: internal.usersCollectionSlug,
    }
    return await redirectWithSession(
      cookieName,
      successRedirectPath,
      secret,
      signinFields,
      request,
      tokenExpiration,
      collectionConfig.auth || false,
    )
  }

  return Response.json(
    {
      message: "Signed up successfully",
      kind: SuccessKind.Created,
      isSuccess: true,
      isError: false,
    },
    { status: 201 },
  )
}

export const ForgotPasswordInit = async (
  request: PayloadRequest,
  internal: {
    usersCollectionSlug: string
  },
  emailTemplate: any,
) => {
  const { payload } = request

  const body =
    request.json &&
    ((await request.json()) as {
      email: string
    })

  if (!body?.email) {
    return new InvalidRequestBodyError()
  }
  const email = body.email.toLowerCase()
  const { docs } = await payload.find({
    collection: internal.usersCollectionSlug,
    where: {
      email: { equals: email },
    },
    limit: 1,
    depth: 0,
    showHiddenFields: true,
    overrideAccess: true,
  })

  const user = docs[0]
  const now = Math.floor(Date.now() / 1000)

  if (user) {
    const oldHash = user.verificationHash ?? null
    const oldExpiry = user.verificationTokenExpire ?? null
    const elapsedSinceIssued =
      typeof oldExpiry === "number"
        ? now - (oldExpiry - RECOVERY_TTL_SECONDS)
        : Number.POSITIVE_INFINITY
    const coolingDown =
      user.verificationKind === RECOVERY_KIND &&
      elapsedSinceIssued < RECOVERY_COOLDOWN_SECONDS

    if (!coolingDown) {
      const code = generateRecoveryCode()
      const hash = digest(
        payload.secret,
        internal.usersCollectionSlug,
        code,
      )
      const expiry = now + RECOVERY_TTL_SECONDS
      const where: Where = {
        and: [
          { id: { equals: user.id } },
          { verificationHash: { equals: oldHash } },
          { verificationTokenExpire: { equals: oldExpiry } },
        ],
      }
      const updated = await replace(
        request,
        internal.usersCollectionSlug,
        where,
        {
          verificationHash: hash,
          verificationKind: RECOVERY_KIND,
          verificationTokenExpire: expiry,
          // Leave the obsolete verificationCode alone: it is unique, and a
          // MongoDB sparse index still rejects a second explicit null.
        },
      )

      if (updated) {
        try {
          const html = await emailTemplate({
            verificationCode: code,
          })
          await payload.sendEmail({
            to: email,
            subject: "Password recovery",
            html,
          })
        } catch {
          // Keep the response generic and never log or return the token.
        }
      }
    }
  }

  return Response.json(
    {
      message: "Verification email sent",
      kind: SuccessKind.Created,
      isSuccess: true,
      isError: false,
    },
    { status: 201 },
  )
}

export const ForgotPasswordVerify = async (
  request: PayloadRequest,
  internal: {
    usersCollectionSlug: string
  },
) => {
  const { payload } = request

  const body =
    request.json &&
    ((await request.json()) as {
      password: string
      code: string
    })

  if (!body?.password || !body.code) {
    return new InvalidRequestBodyError()
  }
  if (!isCanonicalRecoveryCode(body.code)) {
    return new MissingOrInvalidVerification()
  }

  const now = Math.floor(Date.now() / 1000)
  const hash = digest(payload.secret, internal.usersCollectionSlug, body.code)
  const { docs } = await payload.find({
    collection: internal.usersCollectionSlug,
    where: {
      and: [
        { verificationHash: { equals: hash } },
        { verificationKind: { equals: RECOVERY_KIND } },
        { verificationTokenExpire: { greater_than: now } },
      ],
    },
    limit: 2,
    depth: 0,
    showHiddenFields: true,
    overrideAccess: true,
  })

  if (
    docs.length !== 1 ||
    docs[0].verificationHash !== hash ||
    docs[0].verificationKind !== RECOVERY_KIND ||
    typeof docs[0].verificationTokenExpire !== "number" ||
    docs[0].verificationTokenExpire <= now
  ) {
    return new MissingOrInvalidVerification()
  }

  const user = docs[0]
  const {
    hash: hashedPassword,
    salt: hashSalt,
    iterations,
  } = await hashPassword(body.password)

  const updated = await replace(
    request,
    internal.usersCollectionSlug,
    {
      and: [
        { id: { equals: user.id } },
        { verificationHash: { equals: hash } },
        { verificationKind: { equals: RECOVERY_KIND } },
        { verificationTokenExpire: { greater_than: now } },
      ],
    },
    {
      hashedPassword,
      hashSalt,
      hashIterations: iterations,
      verificationHash: null,
      verificationKind: null,
      verificationTokenExpire: null,
      // Leave verificationCode alone: it is unique, and a MongoDB sparse
      // index still rejects a second explicit null.
    },
  )

  if (!updated) {
    return new MissingOrInvalidVerification()
  }

  const res = new Response(
    JSON.stringify({
      message: "Password recovered successfully",
      kind: SuccessKind.Updated,
      isSuccess: true,
      isError: false,
    }),
    { status: 201 },
  )
  return res
}

export const ResetPassword = async (
  cookieName: string,
  secret: string,
  internal: {
    usersCollectionSlug: string
  },
  request: PayloadRequest,
) => {
  const { payload } = request
  const cookies = parseCookies(request.headers)
  const token = cookies.get(cookieName)
  if (!token) {
    return new UnauthorizedAPIRequest()
  }

  const collectionConfig = payload.config.collections.find(
    (collection) => collection.slug === internal.usersCollectionSlug,
  )
  const tokenExpiration = getTokenExpiration(
    collectionConfig?.auth ? collectionConfig.auth.tokenExpiration : undefined,
  )
  let jwtResponse
  try {
    jwtResponse = await verifySessionCookie(
      token,
      secret,
      internal.usersCollectionSlug,
      tokenExpiration,
    )
  } catch {
    return new AuthAPIError("Invalid user session", ErrorKind.NotAuthenticated)
  }
  if (!jwtResponse.payload) {
    return new AuthAPIError("Invalid user session", ErrorKind.NotAuthenticated)
  }

  const body =
    request.json &&
    ((await request.json()) as {
      email: string
      currentPassword: string
      newPassword: string
      signoutOnUpdate?: boolean | undefined
    })

  if (!body?.email || !body?.currentPassword || !body?.newPassword) {
    return new InvalidRequestBodyError()
  }

  const email = body.email.toLowerCase()

  const { docs } = await payload.find({
    collection: internal.usersCollectionSlug,
    where: {
      email: { equals: email },
    },
    limit: 1,
  })

  if (docs.length !== 1) {
    return new UserNotFoundAPIError()
  }

  const user = docs[0]
  const isVerified = await verifyPassword(
    body.currentPassword,
    user.hashedPassword,
    user.hashSalt,
    user.hashIterations,
  )
  if (!isVerified) {
    return new InvalidCredentials()
  }

  const {
    hash: hashedPassword,
    salt: hashSalt,
    iterations,
  } = await hashPassword(body.newPassword)

  await payload.update({
    collection: internal.usersCollectionSlug,
    id: user.id,
    data: {
      hashedPassword,
      hashSalt,
      hashIterations: iterations,
    },
  })

  // if (body.signoutOnUpdate) {
  //   let cookies: string[] = []
  //   cookies = [...invalidateSessionCookies(cookieName, cookies)]
  //   return
  // }

  const res = new Response(
    JSON.stringify({
      message: "Password reset complete",
      kind: SuccessKind.Updated,
      isSuccess: true,
      isError: false,
    }),
    {
      status: 201,
    },
  )
  return res
}
