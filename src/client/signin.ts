import { oauth, type OauthProvider } from "./oauth.js"
import { passwordSignin, type PasswordSigninPayload } from "./password.js"
interface BaseOptions {
  name: string
  readonly baseURL: string
}

export const signin = (options: BaseOptions, additionalScope?: string) => {
  return {
    oauth: (provider: OauthProvider) => 
      oauth(
        { name: options.name, baseURL: options.baseURL, additionalScope },
        provider,
      ),
    // passkey: () => passkeyInit(), NEEDS IMPROVEMENT
    password: async (payload: PasswordSigninPayload) =>
      await passwordSignin(options, payload),
  }
}
