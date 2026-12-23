import { MissingPayloadAuthBaseURL } from "../core/errors/consoleErrors.js"
import {
  forgotPassword,
  recoverPassword,
  resetPassword,
  type ForgotPasswordPayload,
  type PasswordRecoverPayload,
  type PasswordResetPayload,
} from "./password.js"
import { refresh } from "./refresh.js"
import { register } from "./register.js"
import { getClientSession, getSession } from "./session.js"
import { signin } from "./signin.js"
import { signout } from "./signout.js"
import { formatSlug } from "../core/utils/slug.js"

const configuredURL = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined

const envBaseURL = (): string | undefined => {
  try {
    return process.env.NEXT_PUBLIC_PAYLOAD_AUTH_URL
  } catch {
    return undefined
  }
}

const browserBaseURL = (): string | undefined => {
  if (typeof window === "undefined") {
    return undefined
  }
  return configuredURL(window.location?.origin)
}

class AuthClient {
  private name: string
  constructor(
    name: string,
    private options?:
      | {
          payloadBaseURL?: string | undefined
        }
      | undefined,
  ) {
    // The server registers its routes under the formatted plugin name.
    this.name = formatSlug(name)
  }

  // Resolved on use, not in the constructor: frameworks such as Next.js also
  // load client modules on the server, where there is no browser origin yet.
  private get baseURL(): string {
    const baseURL =
      configuredURL(this.options?.payloadBaseURL) ??
      configuredURL(envBaseURL()) ??
      browserBaseURL()
    if (!baseURL) {
      throw new MissingPayloadAuthBaseURL()
    }
    return baseURL.replace(/\/+$/, "")
  }

  // signin() and register() are often called while a page renders on the server,
  // so they look up the URL only when the user submits.
  private lazyOptions(): { name: string; readonly baseURL: string } {
    const baseURL = () => this.baseURL
    return {
      name: this.name,
      get baseURL() {
        return baseURL()
      },
    }
  }

  /**
   * Sign in a user
   * @param additionalScope - Additional scope to request
   * @returns The sign in response
   */
  signin(additionalScope?: string) {
    return signin(this.lazyOptions(), additionalScope)
  }
  register() {
    return register(this.lazyOptions())
  }
  async resetPassword(payload: PasswordResetPayload) {
    return await resetPassword(
      {
        name: this.name,
        baseURL: this.baseURL,
      },
      payload,
    )
  }
  async forgotPassword(payload: ForgotPasswordPayload) {
    return await forgotPassword(
      {
        name: this.name,
        baseURL: this.baseURL,
      },
      payload,
    )
  }
  async recoverPassword(payload: PasswordRecoverPayload) {
    return await recoverPassword(
      {
        name: this.name,
        baseURL: this.baseURL,
      },
      payload,
    )
  }
  async getSession({ headers }: { headers: HeadersInit }) {
    return await getSession({
      name: this.name,
      baseURL: this.baseURL,
      headers,
    })
  }
  async getClientSession() {
    return await getClientSession({
      name: this.name,
      baseURL: this.baseURL,
    })
  }
  async signout({ returnTo }: { returnTo?: string | undefined } = {}) {
    return await signout({
      name: this.name,
      baseURL: this.baseURL,
      returnTo,
    })
  }
  async refreshSession() {
    return await refresh({
      name: this.name,
      baseURL: this.baseURL,
    })
  }
}

export { AuthClient }
