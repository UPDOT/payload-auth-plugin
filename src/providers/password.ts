import type { PasswordProviderConfig } from "../types.js"

type PasswordProviderOptions = {
  /**
   * Email templates
   */
  emailTemplates: {
    forgotPassword: any
  }
  /**
   * Profile fields accepted from signup userInfo. Defaults to common name fields.
   */
  signupFields?: readonly string[] | undefined
  /**
   * Allow signup into the Payload admin user collection.
   */
  allowAdminSignup?: boolean | undefined
}

function PasswordProvider(
  options: PasswordProviderOptions,
): PasswordProviderConfig {
  return {
    id: "password",
    kind: "password",
    ...options,
  }
}
export default PasswordProvider
