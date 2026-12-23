/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import Cookies from "js-cookie"
import { InvalidProvider } from "../core/errors/consoleErrors.js"
import { flowCookieName } from "../flowCookie.js"

type BaseOptions = {
  name: string
  baseURL: string
  additionalScope?: string
}

export type OauthProvider =
  | "google"
  | "github"
  | "apple"
  | "cognito"
  | "gitlab"
  | "msft-entra"
  | "slack"
  | "atlassian"
  | "auth0"
  | "discord"
  | "facebook"
  | "jumpcloud"
  | "twitch"
  | "okta"
  | "roblox"
  | (string & {})

const isSafeProvider = (provider: OauthProvider): boolean =>
  typeof provider === "string" &&
  provider !== "." &&
  provider !== ".." &&
  /^[A-Za-z0-9._~-]+$/.test(provider)

export const oauth = (options: BaseOptions, provider: OauthProvider): void => {
  if (!isSafeProvider(provider)) {
    throw new InvalidProvider()
  }

  const additionalScope = options.additionalScope || ""
  Cookies.set(
    flowCookieName(options.name, provider, "scope"),
    additionalScope,
    { expires: 1 / 288, path: "/" },
  )

  const baseURL = options.baseURL.replace(/\/+$/, "")
  const oauthURL = `${baseURL}/api/${options.name}/oauth/authorization/${provider}`
  window.location.href = oauthURL
}
