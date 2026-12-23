import type { PayloadRequest } from "payload"
import { parseCookies } from "payload"
import type { OAuthProviderConfig } from "../../types.js"
import { flowCookieName } from "../../flowCookie.js"
import {
  InvalidOAuthAlgorithm,
  InvalidOAuthResource,
  InvalidProvider,
} from "../errors/consoleErrors.js"
import { OAuth2Authorization } from "../protocols/oauth/oauth2_authorization.js"
import { OAuth2Callback } from "../protocols/oauth/oauth2_callback.js"
import { OIDCAuthorization } from "../protocols/oauth/oidc_authorization.js"
import { OIDCCallback } from "../protocols/oauth/oidc_callback.js"
import { expireFlowCookies } from "../utils/cookies.js"

export async function OAuthHandlers(
  pluginType: string,
  collections: {
    usersCollection: string
    accountsCollection: string
  },
  allowOAuthAutoSignUp: boolean,
  secret: string,
  useAdmin: boolean,
  request: PayloadRequest,
  provider: OAuthProviderConfig,
  successRedirectPath: string,
  errorRedirectPath: string,
): Promise<Response> {
  if (!provider) {
    throw new InvalidProvider()
  }

  const resource = request.routeParams?.resource as string

  const headers = request.headers
  const cookies = parseCookies(headers)
  const additionalScope = cookies.get(
    flowCookieName(pluginType, provider.id, "scope"),
  )

  switch (resource) {
    case "authorization":
      switch (provider.algorithm) {
        case "oidc":
          return OIDCAuthorization(
            pluginType,
            request,
            provider,
            additionalScope,
          )
        case "oauth2":
          return OAuth2Authorization(
            pluginType,
            request,
            provider,
            additionalScope,
          )
        default:
          throw new InvalidOAuthAlgorithm()
      }
    case "callback": {
      let response: Response
      switch (provider.algorithm) {
        case "oidc": {
          response = await OIDCCallback(
            pluginType,
            request,
            provider,
            collections,
            allowOAuthAutoSignUp,
            useAdmin,
            secret,
            successRedirectPath,
            errorRedirectPath,
            additionalScope,
          )
          break
        }
        case "oauth2": {
          response = await OAuth2Callback(
            pluginType,
            request,
            provider,
            collections,
            allowOAuthAutoSignUp,
            useAdmin,
            secret,
            successRedirectPath,
            errorRedirectPath,
            additionalScope,
          )
          break
        }
        default:
          throw new InvalidOAuthAlgorithm()
      }
      if (response.status === 302) {
        for (const cookie of expireFlowCookies(pluginType, provider.id)) {
          response.headers.append("Set-Cookie", cookie)
        }
      }
      return response
    }
    default:
      throw new InvalidOAuthResource()
  }
}
