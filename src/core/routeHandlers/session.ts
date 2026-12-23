import type { PayloadRequest } from "payload"
import { InvalidAPIRequest } from "../errors/apiErrors.js"
import {
  SessionRefresh,
  SessionSignout,
  SessionUser,
} from "../protocols/session.js"
import { APP_COOKIE_SUFFIX } from "../../constants.js"

export function SessionHandlers(
  request: PayloadRequest,
  pluginType: string,
  internals: {
    usersCollectionSlug: string
  },
  useAdmin: boolean,
) {
  const kind = request.routeParams?.kind as string
  const cookieName = useAdmin
    ? `${request.payload.config.cookiePrefix}-token`
    : `__${pluginType}-${APP_COOKIE_SUFFIX}`

  switch (kind) {
    case "refresh":
      return SessionRefresh(
        cookieName,
        request,
        internals.usersCollectionSlug,
      )
    case "user":
      return SessionUser(
        cookieName,
        request,
        internals,
      )
    case "signout":
      return SessionSignout(
        cookieName,
        request,
        internals.usersCollectionSlug,
      )
    default:
      throw new InvalidAPIRequest()
  }
}
