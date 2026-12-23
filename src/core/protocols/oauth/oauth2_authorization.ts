import * as oauth from "oauth4webapi"
import type { PayloadRequest } from "payload"
import type { OAuth2ProviderConfig } from "../../../types.js"
import { flowCookieNames } from "../../../flowCookie.js"
import { getCallbackURL } from "../../utils/cb.js"
import { createFlowCookie } from "../../utils/cookies.js"

export async function OAuth2Authorization(
  pluginType: string,
  request: PayloadRequest,
  providerConfig: OAuth2ProviderConfig,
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
  const { authorization_server, client_id, scope, params } = providerConfig

  const client: oauth.Client = {
    client_id,
  }

  const as = authorization_server

  const names = flowCookieNames(pluginType, providerConfig.id)
  const cookies: string[] = []
  const serverURL = request.payload.config.serverURL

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
  authorizationURL.searchParams.set(
    "scope",
    additionalScope ? `${baseScope} ${additionalScope}` : baseScope,
  )

  cookies.push(createFlowCookie(names.verifier, code_verifier, serverURL))
  cookies.push(createFlowCookie(names.state, state, serverURL))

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
