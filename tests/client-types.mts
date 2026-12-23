import { AuthClient } from "../src/client/index.js"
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

export { selected }
