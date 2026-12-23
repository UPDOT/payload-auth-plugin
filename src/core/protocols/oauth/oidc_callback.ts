import * as oauth from "oauth4webapi"
import { parseCookies, type PayloadRequest } from "payload"
import { generateProviderCustomEmail } from "../../../providers/utils.js"
import type {
  OAuthProfileMapping,
  OIDCProviderConfig,
} from "../../../types.js"
import {
  InternalServerError,
  MissingEmailAPIError,
  UnVerifiedAccountAPIError
} from "../../errors/apiErrors.js"
import { MissingOrInvalidSession } from "../../errors/consoleErrors.js"
import { flowCookieNames } from "../../../flowCookie.js"
import { getCallbackURL } from "../../utils/cb.js"
import { verifiedOIDC } from "./evidence.js"
import { OAuthAuthentication } from "./oauth_authentication.js"

export async function OIDCCallback(
  pluginType: string,
  request: PayloadRequest,
  providerConfig: OIDCProviderConfig,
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
  const nonce = parsedCookies.get(names.nonce)

  if (!code_verifier || !state || !nonce) {
    throw new MissingOrInvalidSession()
  }

  const { client_id, client_secret, issuer, algorithm, profile } =
    providerConfig
  const client: oauth.Client = {
    client_id,
  }

  const clientAuth = oauth.ClientSecretPost(client_secret ?? "")

  const current_url = new URL(request.url as string) as URL
  const callback_url = getCallbackURL(
    request.payload.config.serverURL,
    pluginType,
    providerConfig.id,
  )
  const issuer_url = new URL(issuer) as URL

  const returnedStates = current_url.searchParams.getAll("state")
  if (returnedStates.length !== 1 || returnedStates[0] !== state) {
    throw new MissingOrInvalidSession()
  }

  const as = await oauth
    .discoveryRequest(issuer_url, { algorithm })
    .then((response) => oauth.processDiscoveryResponse(issuer_url, response))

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
    {
      expectedNonce: nonce,
      requireIdToken: true,
    },
  )

  const claims = oauth.getValidatedIdTokenClaims(token_result)
  if (!claims?.sub) {
    return new InternalServerError()
  }

  const userInfoResponse = await oauth.userInfoRequest(
    as,
    client,
    token_result.access_token,
  )

  const result = await oauth.processUserInfoResponse(
    as,
    client,
    claims?.sub,
    userInfoResponse,
  )
  const hasSyntheticEmail = Boolean(providerConfig.emailDomain && !result.email)
  const email = hasSyntheticEmail && providerConfig.emailDomain ? generateProviderCustomEmail(providerConfig.name.toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-"), providerConfig.emailDomain) : result.email


  if (!email) {
    return new MissingEmailAPIError()
  }

  const allowVerifiedLink = (
    providerConfig as OIDCProviderConfig & {
      allowVerifiedLink?: boolean
    }
  ).allowVerifiedLink === true
  const oidcVerified = verifiedOIDC(claims, result, email, hasSyntheticEmail)

  if (
    !providerConfig.skip_email_verification &&
    !result.email_verified &&
    !oidcVerified
  ) {
    return new UnVerifiedAccountAPIError()
  }
  const canLink = allowVerifiedLink && oidcVerified
  const verifiedEmail = oidcVerified && !hasSyntheticEmail ? email : undefined

  const oauthProfile = (
    providerConfig as OIDCProviderConfig & {
      oauthProfile?: OAuthProfileMapping | undefined
    }
  ).oauthProfile
  const userData = {
    email,
    name: result.name ?? "",
    sub: result.sub,
    scope:
      providerConfig.scope + (additionalScope ? ` ${additionalScope}` : ""),
    issuer: providerConfig.issuer,
    picture: result.picture ?? "",
    access_token: token_result.access_token,
    refresh_token: token_result.refresh_token ?? "",
    expires_in:
      typeof token_result.expires_in === "number"
        ? token_result.expires_in
        : undefined,
    ...(Object.keys(claims).length > 0 ? { claims } : {}),
    ...(canLink ? { canLink: true } : {}),
    ...(verifiedEmail ? { verifiedEmail } : {}),
    ...(hasSyntheticEmail ? { syntheticEmail: true } : {}),
    provider: providerConfig.id,
    userInfo: result,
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
