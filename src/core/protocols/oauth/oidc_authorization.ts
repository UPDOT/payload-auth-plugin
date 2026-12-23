import * as oauth from "oauth4webapi"
import type { PayloadRequest } from "payload"
import type { OIDCProviderConfig } from "../../../types.js"
import { flowCookieNames } from "../../../flowCookie.js"
import { getCallbackURL } from "../../utils/cb.js"
import { createFlowCookie } from "../../utils/cookies.js"

export async function OIDCAuthorization(
  pluginType: string,
  request: PayloadRequest,
  providerConfig: OIDCProviderConfig,
  additionalScope?: string,
): Promise<Response> {
  const callback_url = getCallbackURL(
    request.payload.config.serverURL,
    pluginType,
    providerConfig.id,
  )
  const code_verifier = oauth.generateRandomCodeVerifier()
  const code_challenge = await oauth.calculatePKCECodeChallenge(code_verifier)
  const code_challenge_method = "S256"
  const state = oauth.generateRandomState()
  const nonce = oauth.generateRandomNonce()
  const { client_id, issuer, algorithm, scope, params } = providerConfig

  const client: oauth.Client = {
    client_id,
  }
  const issuer_url = new URL(issuer) as URL
  const as = await oauth
    .discoveryRequest(issuer_url, { algorithm })
    .then((response) => oauth.processDiscoveryResponse(issuer_url, response))

  const names = flowCookieNames(pluginType, providerConfig.id)
  const serverURL = request.payload.config.serverURL
  const cookies: string[] = []

  const authorizationURL = new URL(as.authorization_endpoint as string)

  if (params) {
    Object.entries(params).map(([key, value]) => {
      authorizationURL.searchParams.set(key, value)
    })
  }

  // A scope configured through `params` replaces the provider default.
  const baseScope = params?.scope ?? scope
  authorizationURL.searchParams.set("client_id", client.client_id)
  authorizationURL.searchParams.set("redirect_uri", callback_url.toString())
  authorizationURL.searchParams.set("response_type", "code")
  authorizationURL.searchParams.set("code_challenge", code_challenge)
  authorizationURL.searchParams.set(
    "code_challenge_method",
    code_challenge_method,
  )
  authorizationURL.searchParams.set("state", state)
  authorizationURL.searchParams.set("nonce", nonce)
  authorizationURL.searchParams.set(
    "scope",
    additionalScope ? `${baseScope} ${additionalScope}` : baseScope,
  )

  cookies.push(createFlowCookie(names.verifier, code_verifier, serverURL))
  cookies.push(createFlowCookie(names.state, state, serverURL))
  cookies.push(createFlowCookie(names.nonce, nonce, serverURL))

  const res = new Response(null, {
    status: 302,
    headers: {
      Location: authorizationURL.href,
    },
  })

  for (const c of cookies) {
    res.headers.append("Set-Cookie", c)
  }
  return res
}
