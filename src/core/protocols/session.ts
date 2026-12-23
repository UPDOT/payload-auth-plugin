import {
  getFieldsToSign,
  parseCookies,
  type PayloadRequest,
  type TypedUser,
} from "payload"
import { UnauthorizedAPIRequest } from "../errors/apiErrors.js"
import {
  createAuthCookie,
  createSessionCookies,
  getTokenExpiration,
} from "../utils/cookies.js"
import { extendSession, liveSession, revokeSession } from "../utils/session.js"
import { ErrorKind, SuccessKind } from "../../types.js"

const invalidSessionResponse = () =>
  new Response(
    JSON.stringify({
      message: "Invalid user session",
      kind: ErrorKind.NotAuthenticated,
      data: {},
      isSuccess: false,
      isError: true,
    }),
    {
      status: 401,
    },
  )

export const SessionRefresh = async (
  cookieName: string,
  request: PayloadRequest,
  usersCollectionSlug: string,
) => {
  const { payload } = request
  const cookies = parseCookies(request.headers)
  if (!cookies.get(cookieName)) {
    return new UnauthorizedAPIRequest()
  }

  const live = await liveSession(request, usersCollectionSlug, cookieName)
  if (!live) {
    return invalidSessionResponse()
  }
  const { user, collectionConfig, session } = live
  const tokenExpiration = getTokenExpiration(
    collectionConfig.auth ? collectionConfig.auth.tokenExpiration : undefined,
  )
  if (
    session &&
    !(await extendSession(
      request,
      usersCollectionSlug,
      user.id,
      session.id,
      tokenExpiration,
    ))
  ) {
    return invalidSessionResponse()
  }

  // Sign the stored values, never the claims of the presented token.
  const fieldsToSign = getFieldsToSign({
    user: { ...user, collection: usersCollectionSlug } as unknown as TypedUser,
    email: user.email,
    sid: session?.id,
    collectionConfig,
  })

  let refreshCookies: string[] = []
  refreshCookies = [
    ...(await createSessionCookies(
      cookieName,
      payload.secret,
      fieldsToSign,
      tokenExpiration,
      collectionConfig.auth || false,
      payload.config.serverURL,
    )),
  ]

  const res = new Response(
    JSON.stringify({
      message: "Session refreshed",
      kind: SuccessKind.Updated,
      isSuccess: true,
      isError: false,
    }),
    {
      status: 201,
    },
  )
  for (const cookie of refreshCookies) {
    res.headers.append("Set-Cookie", cookie)
  }

  return res
}

export const SessionUser = async (
  cookieName: string,
  request: PayloadRequest,
  internal: {
    usersCollectionSlug: string
  },
) => {
  const { payload } = request

  const cookies = parseCookies(request.headers)
  const token = cookies.get(cookieName)

  if (!token) {
    return new Response(
      JSON.stringify({
        message: "Missing user session",
        kind: ErrorKind.NotAuthenticated,
        data: {},
        isSuccess: false,
        isError: true,
      }),
      {
        status: 403,
      },
    )
  }

  const live = await liveSession(
    request,
    internal.usersCollectionSlug,
    cookieName,
  )
  if (!live) {
    return invalidSessionResponse()
  }

  return new Response(
    JSON.stringify({
      message: "Fetched user session",
      kind: SuccessKind.Retrieved,
      data: {
        isAuthenticated: true,
        user: {
          id: live.user.id,
          email: live.user.email,
        },
      },
      isSuccess: true,
      isError: false,
    }),
    {
      status: 200,
    },
  )
}

export const SessionSignout = async (
  cookieName: string,
  request: PayloadRequest,
  usersCollectionSlug: string,
) => {
  const { payload } = request
  const searchParams = request.query
  const live = await liveSession(request, usersCollectionSlug, cookieName)
  if (live?.session) {
    await revokeSession(
      request,
      usersCollectionSlug,
      live.user.id,
      live.session.id,
    )
  }

  const collectionConfig = payload.config.collections.find(
    (collection) => collection.slug === usersCollectionSlug,
  )
  const cookies: string[] = [
    createAuthCookie({
      name: cookieName,
      value: "",
      exp: 0,
      collectionAuthConfig: collectionConfig?.auth || false,
      serverURL: payload.config.serverURL,
    }),
  ]

  let res = new Response(
    JSON.stringify({
      message: "Signed Out",
      kind: SuccessKind.Deleted,
      isSuccess: true,
      isError: false,
    }),
    {
      status: 200,
    },
  )

  if (searchParams.returnTo) {
    const returnToURL = new URL(`${request.origin}/${searchParams.returnTo}`)
    res = new Response(null, {
      status: 302,
      headers: {
        Location: returnToURL.href,
      },
    })
  }

  for (const cookie of cookies) {
    res.headers.append("Set-Cookie", cookie)
  }

  return res
}
