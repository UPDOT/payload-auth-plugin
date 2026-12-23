import { AuthClient } from "../src/client/index.js"
import { authPlugin } from "../src/index.js"
import type {
  OAuthProfileInput,
  OAuthProfileMapping,
} from "../src/index.js"
import type {
  AccountInfo,
  OAuth2ProviderConfig,
  OAuthProviderConfig,
  OIDCProviderConfig,
} from "../src/providers/index.js"

const account: AccountInfo = {
  sub: "1",
  name: "Ada",
  picture: "https://id.example/ada.png",
  email: "ada@example.org",
}

const customOIDC: OIDCProviderConfig = {
  id: "realm-a",
  name: "Realm A",
  scope: "email openid profile",
  issuer: "https://id.example/realms/realm-a",
  algorithm: "oidc",
  kind: "oauth",
  client_id: "client",
  profile: () => account,
}

const customOAuth2: OAuth2ProviderConfig = {
  id: "realm-a",
  name: "Realm A",
  scope: "email",
  authorization_server: {
    issuer: "https://id.example",
    authorization_endpoint: "https://id.example/authorize",
    token_endpoint: "https://id.example/token",
    userinfo_endpoint: "https://id.example/userinfo",
  },
  algorithm: "oauth2",
  kind: "oauth",
  client_id: "client",
  profile: () => account,
}

const providers: OAuthProviderConfig[] = [customOIDC, customOAuth2]
const selected: OAuthProviderConfig = providers[0]!

const client = new AuthClient("app", {
  payloadBaseURL: "https://api.example",
})
client.signin("profile").oauth("realm-a")
client.signin().oauth("google")

const dynamicProvider: string = "realm-a"
client.signin().oauth(dynamicProvider)

const profileMapping: OAuthProfileMapping = {
  fields: ["picture", "bio"],
  map: (input) => {
    const { provider, issuer, sub, name, picture } = input
    const info: Readonly<Record<string, unknown>> = input.userInfo
    const claims: Readonly<Record<string, unknown>> = input.claims
    const rawAvatar = info["avatar_url"]
    const avatar = typeof rawAvatar === "string" ? rawAvatar : picture
    const department = claims["department"]
    const identity = [provider, issuer, sub, name, avatar, department] as const
    if (typeof department !== "string") {
      return { picture: avatar, bio: null }
    }
    return {
      picture: avatar,
      bio: `${department}:${identity[2]}`,
    }
  },
  updateOnSignIn: true,
}

const invalidScalar = {
  fields: ["picture"],
  map: () => ({
    // @ts-expect-error profile mapping values must be scalar or null
    picture: { url: "https://id.example/ada.png" },
  }),
} satisfies OAuthProfileMapping

const asyncMapping: OAuthProfileMapping = {
  fields: ["picture"],
  // @ts-expect-error map must return the patch synchronously
  map: async () => ({ picture: "https://id.example/ada.png" }),
}

const badFields = {
  // @ts-expect-error fields must be strings
  fields: [42],
  map: () => ({}),
} satisfies OAuthProfileMapping

const narrowing = (input: OAuthProfileInput) => {
  if (typeof input.userInfo["department"] === "string") {
    return input.userInfo["department"]
  }
  return null
}

const configured = authPlugin({
  name: "app",
  usersCollectionSlug: "users",
  accountsCollectionSlug: "accounts",
  successRedirectPath: "/",
  errorRedirectPath: "/",
  providers: [],
  oauthProfile: profileMapping,
})

export {
  selected,
  profileMapping,
  invalidScalar,
  asyncMapping,
  badFields,
  narrowing,
  configured,
}
