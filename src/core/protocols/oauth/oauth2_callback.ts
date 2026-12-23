import * as oauth from "oauth4webapi"
import { parseCookies, type PayloadRequest } from "payload"
import { generateProviderCustomEmail } from "../../../providers/utils.js"
import type {
  AccountInfo,
  OAuth2ProviderConfig,
  OAuthProfileMapping,
} from "../../../types.js"
import {
  AuthenticationFailed,
  InvalidAPIRequest,
} from "../../errors/apiErrors.js"
import { MissingOrInvalidSession } from "../../errors/consoleErrors.js"
import { flowCookieNames } from "../../../flowCookie.js"
import { getCallbackURL } from "../../utils/cb.js"
import { verified } from "./evidence.js"
import { OAuthAuthentication } from "./oauth_authentication.js"

const normalizeSubject = (value: unknown): string | null => {
  if (typeof value === "string") {
    return value.trim() === "" ? null : value
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return String(value)
  }
  return null
}

export async function OAuth2Callback(
  pluginType: string,
  request: PayloadRequest,
  providerConfig: OAuth2ProviderConfig,
  collections: {
    usersCollection: string
    accountsCollection: string
  },
  allowOAuthAutoSignUp: boolean,
  useAdmin: boolean,
  secret: string,
  successRedirectPath: string,
  errorRedirectPath: string,
  additionalScope?: string,
): Promise<Response> {
  const parsedCookies = parseCookies(request.headers)
  const names = flowCookieNames(pluginType, providerConfig.id)

  const code_verifier = parsedCookies.get(names.verifier)
  const state = parsedCookies.get(names.state)

  if (!code_verifier || !state) {
    throw new MissingOrInvalidSession()
  }

  const { client_id, client_secret, authorization_server, client_auth_type } =
    providerConfig

  const client: oauth.Client = {
    client_id,
  }

  const clientAuth =
    client_auth_type === "client_secret_basic"
      ? oauth.ClientSecretBasic(client_secret ?? "")
      : oauth.ClientSecretPost(client_secret ?? "")

  const current_url = new URL(request.url as string) as URL
  const callback_url = getCallbackURL(
    request.payload.config.serverURL,
    pluginType,
    providerConfig.id,
  )
  const as = authorization_server

  const returnedStates = current_url.searchParams.getAll("state")
  if (returnedStates.length !== 1 || returnedStates[0] !== state) {
    throw new MissingOrInvalidSession()
  }

  const params = oauth.validateAuthResponse(as, client, current_url, state)

  const grantResponse = await oauth.authorizationCodeGrantRequest(
    as,
    client,
    clientAuth,
    params,
    callback_url.toString(),
    code_verifier,
  )
  const body = (await grantResponse.json()) as { scope: string | string[] }
  let response = new Response(JSON.stringify(body), grantResponse)
  if (Array.isArray(body.scope)) {
    body.scope = body.scope.join(" ")
    response = new Response(JSON.stringify(body), grantResponse)
  }

  const token_result = await oauth.processAuthorizationCodeResponse(
    as,
    client,
    response,
  )

  const userInfoResponse = await oauth.userInfoRequest(
    as,
    client,
    token_result.access_token,
  )
  if (!userInfoResponse.ok) {
    return new AuthenticationFailed()
  }
  let userInfo: Record<string, unknown>
  let mapped: AccountInfo
  try {
    const body = await userInfoResponse.json()
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return new InvalidAPIRequest()
    }
    userInfo = body as Record<string, unknown>
    // The provider profile callback may mutate what it receives; evidence must
    // be read from the untouched response, so pass it a copy.
    const profileInput = JSON.parse(JSON.stringify(userInfo)) as Record<
      string,
      string | number | boolean | object
    >
    mapped = providerConfig.profile(profileInput)
    if (!mapped || typeof mapped !== "object" || Array.isArray(mapped)) {
      return new InvalidAPIRequest()
    }
  } catch {
    return new InvalidAPIRequest()
  }
  const sub = normalizeSubject(userInfo.sub ?? mapped.sub)
  if (sub === null) {
    return new InvalidAPIRequest()
  }
  const hasSyntheticEmail = Boolean(providerConfig.emailDomain)
  const email = hasSyntheticEmail ? generateProviderCustomEmail(providerConfig.name.toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-"), providerConfig.emailDomain!) : typeof mapped.email === "string" ? mapped.email : ""
  const hasVerifiedEmail =
    !hasSyntheticEmail && verified(providerConfig.id, userInfo, email)
  const allowVerifiedLink = (
    providerConfig as OAuth2ProviderConfig & {
      allowVerifiedLink?: boolean
    }
  ).allowVerifiedLink === true
  const canLink = allowVerifiedLink && hasVerifiedEmail
  const oauthProfile = (
    providerConfig as OAuth2ProviderConfig & {
      oauthProfile?: OAuthProfileMapping | undefined
    }
  ).oauthProfile
  const userData = {
    email,
    name: typeof mapped.name === "string" ? mapped.name : "",
    sub,
    scope:
      providerConfig.scope + (additionalScope ? ` ${additionalScope}` : ""),
    issuer: providerConfig.authorization_server.issuer,
    picture: typeof mapped.picture === "string" ? mapped.picture : "",
    access_token: token_result.access_token,
    refresh_token: token_result.refresh_token ?? "",
    expires_in:
      typeof token_result.expires_in === "number"
        ? token_result.expires_in
        : undefined,
    ...(canLink ? { canLink: true } : {}),
    ...(hasVerifiedEmail ? { verifiedEmail: email } : {}),
    ...(hasSyntheticEmail ? { syntheticEmail: true } : {}),
    provider: providerConfig.id,
    userInfo,
    ...(oauthProfile ? { oauthProfile } : {}),
  }

  return await OAuthAuthentication(
    pluginType,
    collections,
    allowOAuthAutoSignUp,
    useAdmin,
    secret,
    request,
    successRedirectPath,
    errorRedirectPath,
    userData,
  )
}
