# payload-auth-plugin

Authentication plugin for Payload CMS 3. It adds OAuth 2.0 and OpenID Connect sign-in, email and password sign-in, account recovery, cookie sessions and a browser client on top of your own Users and Accounts collections.

- OAuth 2.0 and OIDC providers for the Payload admin panel and frontend apps, each under its own endpoint namespace.
- Email and password sign-up, sign-in, forgot-password, recovery and password change through `PasswordProvider`.
- Payload-native, HTTP-only, signed JWT session cookies with stored or stateless sessions.
- `AuthClient` for starting provider flows and reading sessions from server and browser code.
- `withUsersCollection`, `withAccountCollection` and `deleteLinkedAccounts` to add the required fields, indexes, defaults and cleanup.
- Multiple `authPlugin()` instances in one app, isolated by a unique `name`.

## Requirements

- Payload `^3.90.0`.
- A Payload config with `serverURL` set.
- Payload's email adapter when `PasswordProvider` is configured, and for verification email when `auth.verify` is on.
- Tested on SQLite, PostgreSQL 17 and MongoDB 7.0 with Payload 3.90.0 and 3.97.0.

## Install

```sh
npm install payload-auth-plugin
# or
pnpm add payload-auth-plugin
# or
bun add payload-auth-plugin
```

## Quick start

Environment variables:

```sh
PAYLOAD_SECRET=replace-me
NEXT_PUBLIC_SERVER_URL=http://localhost:3000
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
```

`src/collections/Users.ts`:

```ts
import type { CollectionConfig } from 'payload'
import { withUsersCollection } from 'payload-auth-plugin/collection'
import { deleteLinkedAccounts } from 'payload-auth-plugin/collection/hooks'

export const Users: CollectionConfig = withUsersCollection({
  slug: 'users',
  auth: true,
  admin: {
    useAsTitle: 'email',
  },
  fields: [],
  hooks: {
    beforeDelete: [deleteLinkedAccounts('accounts')],
  },
})
```

`src/collections/Accounts.ts`:

```ts
import type { CollectionConfig } from 'payload'
import { withAccountCollection } from 'payload-auth-plugin/collection'

export const Accounts: CollectionConfig = withAccountCollection(
  {
    slug: 'accounts',
  },
  'users',
)
```

Pass the users slug as a string in `withAccountCollection`. Never import `Users` into `Accounts` or `Accounts` into `Users`: that is a circular import and the app fails to start.

`src/payload.config.ts`:

```ts
import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { buildConfig } from 'payload'
import { authPlugin } from 'payload-auth-plugin'
import { GoogleAuthProvider } from 'payload-auth-plugin/providers'
import { Accounts } from './collections/Accounts'
import { Users } from './collections/Users'

export default buildConfig({
  serverURL: process.env.NEXT_PUBLIC_SERVER_URL || 'http://localhost:3000',
  admin: {
    user: 'users',
    components: { afterLogin: ['@/components/GoogleSignInButton#GoogleSignInButton'] },
  },
  collections: [Users, Accounts],
  // Linking accounts needs transactions, which SQLite leaves off by default.
  db: sqliteAdapter({ client: { url: 'file:./payload.db' }, transactionOptions: {} }),
  plugins: [
    authPlugin({
      name: 'admin',
      useAdmin: true,
      usersCollectionSlug: 'users',
      accountsCollectionSlug: 'accounts',
      allowVerifiedLink: true,
      successRedirectPath: '/admin',
      errorRedirectPath: '/admin/login',
      providers: [
        GoogleAuthProvider({
          client_id: process.env.GOOGLE_CLIENT_ID!,
          client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        }),
      ],
    }),
  ],
  secret: process.env.PAYLOAD_SECRET || '',
})
```

`src/lib/auth.ts`:

```ts
import { AuthClient } from 'payload-auth-plugin/client'

export const adminAuthClient = new AuthClient('admin')
```

`src/components/GoogleSignInButton.tsx`:

```tsx
'use client'
import { adminAuthClient } from '@/lib/auth'

export function GoogleSignInButton() {
  const { oauth } = adminAuthClient.signin()

  return <button onClick={() => oauth('google')}>Sign in with Google</button>
}
```

Register this callback URL with Google Cloud Console:

- Local: `http://localhost:3000/api/admin/oauth/callback/google`
- Production: `https://your-domain.com/api/admin/oauth/callback/google`

Then run `npx payload generate:importmap` so the admin panel finds the button, and create a migration if your SQL database uses them.

Who can sign in with Google:

- **Existing users.** `allowVerifiedLink: true` links a Google account to the user with the same verified email. Create your first admin in the admin panel with your Google address, then sign in with Google.
- **New users.** They are refused by default. Set `allowOAuthAutoSignUp: true` to create them, but not for the admin panel unless anyone with a Google account may become an admin.

For password sign-in, a separate frontend login and more, see the [setup guide](docs/setup.md).

## Options

All options are passed to `authPlugin(options)`.

| Option                   | Type                                                                         | Default  | Description                                                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`                | `boolean`                                                                    | `true`   | Set to `false` to return the Payload config unchanged without registering routes or startup validation.                                       |
| `name`                   | `string`                                                                     | required | Unique, slug-safe instance name used in `/api/{name}/...` routes, session cookies and `new AuthClient(name)`. Cannot match a collection slug. |
| `useAdmin`               | `boolean`                                                                    | `false`  | Marks this instance as the Payload admin panel auth. Requires `auth` on the users collection.                                                 |
| `providers`              | `(OAuthProviderConfig \| PasskeyProviderConfig \| PasswordProviderConfig)[]` | required | Providers from `payload-auth-plugin/providers`.                                                                                               |
| `usersCollectionSlug`    | `string`                                                                     | required | Slug of the collection created with `withUsersCollection`. Must exist in `collections`.                                                       |
| `accountsCollectionSlug` | `string`                                                                     | required | Slug of the collection created with `withAccountCollection`. Must exist in `collections`.                                                     |
| `allowOAuthAutoSignUp`   | `boolean`                                                                    | `false`  | Create a new user when no matching provider account or user exists.                                                                           |
| `allowVerifiedLink`      | `boolean`                                                                    | `false`  | Link an OAuth/OIDC sign-in to an existing local user when the provider supplies verified email evidence. Requires transaction support.        |
| `oauthProfile`           | `OAuthProfileMapping`                                                        | none     | Saves provider data (`fields`, `map`, optional `updateOnSignIn`) on your own top-level user fields.                                           |
| `successRedirectPath`    | `string`                                                                     | required | Path to redirect to after successful sign-in, sign-up or OAuth callback.                                                                      |
| `errorRedirectPath`      | `string`                                                                     | required | Path used for OAuth authorization/callback failure redirects with `error` and `message` query parameters.                                     |

## Providers

Providers are imported from `payload-auth-plugin/providers`.

| Provider          | Import                       | Protocol / notes             | Docs                                                    |
| ----------------- | ---------------------------- | ---------------------------- | ------------------------------------------------------- |
| Google            | `GoogleAuthProvider`         | OIDC                         | [google.md](docs/providers/google.md)                   |
| GitHub            | `GitHubAuthProvider`         | OAuth 2.0                    | [github.md](docs/providers/github.md)                   |
| GitLab            | `GitLabAuthProvider`         | OIDC                         | [gitlab.md](docs/providers/gitlab.md)                   |
| Apple (OIDC)      | `AppleOIDCAuthProvider`      | OIDC                         | [apple.md](docs/providers/apple.md)                     |
| Apple (OAuth 2.0) | `AppleOAuth2Provider`        | OAuth 2.0                    | [apple.md](docs/providers/apple.md)                     |
| Auth0             | `Auth0AuthProvider`          | OAuth 2.0                    | [auth0.md](docs/providers/auth0.md)                     |
| AWS Cognito       | `CognitoAuthProvider`        | OIDC                         | [cognito.md](docs/providers/cognito.md)                 |
| Microsoft Entra   | `MicrosoftEntraAuthProvider` | OIDC                         | [microsoft-entra.md](docs/providers/microsoft-entra.md) |
| Atlassian         | `AtlassianAuthProvider`      | OAuth 2.0                    | [atlassian.md](docs/providers/atlassian.md)             |
| Discord           | `DiscordAuthProvider`        | OAuth 2.0                    | [discord.md](docs/providers/discord.md)                 |
| Facebook          | `FacebookAuthProvider`       | OAuth 2.0                    | [facebook.md](docs/providers/facebook.md)               |
| JumpCloud         | `JumpCloudAuthProvider`      | OAuth 2.0                    | [jumpcloud.md](docs/providers/jumpcloud.md)             |
| Slack             | `SlackAuthProvider`          | OIDC                         | [slack.md](docs/providers/slack.md)                     |
| Keycloak          | `KeyCloakAuthProvider`       | OIDC                         | [keycloak.md](docs/providers/keycloak.md)               |
| Okta              | `OktaAuthProvider`           | OIDC                         | [okta.md](docs/providers/okta.md)                       |
| Twitch            | `TwitchAuthProvider`         | OAuth 2.0                    | [twitch.md](docs/providers/twitch.md)                   |
| Roblox            | `RobloxAuthProvider`         | OIDC, requires `emailDomain` | [roblox.md](docs/providers/roblox.md)                   |
| Password          | `PasswordProvider`           | Email and password           | [password.md](docs/providers/password.md)               |
| Passkey           | `PasskeyAuthProvider`        | Disabled                     | [passkey.md](docs/providers/passkey.md)                 |

Passkey authentication is disabled: `PasskeyAuthProvider` remains exported so existing configs load, but the plugin logs a warning and registers no passkey routes.

## Password sign-in

`PasswordProvider` adds password sign-up, sign-in, forgot-password and recovery routes. It requires a Payload email adapter; without one, the plugin throws `MissingEmailAdapter` at startup. `emailTemplates.forgotPassword` receives `{ verificationCode }`. `signupFields` defaults to `name`, `firstName`, `lastName`, `first_name`, `last_name` and `displayName`; `allowAdminSignup` defaults to `false`.

Use `adminAuthClient.signin().password({ email, password })` to sign in, `register().password({ email, password, allowAutoSignin, userInfo })` to sign up, `forgotPassword({ email })` and `recoverPassword({ code, password })` for recovery, and `resetPassword({ email, currentPassword, newPassword })` to change a signed-in user's password. See [docs/providers/password.md](docs/providers/password.md).

## Auth client

Create one client per plugin instance with `new AuthClient(name, { payloadBaseURL? })`. The base URL is resolved from `payloadBaseURL`, then `NEXT_PUBLIC_PAYLOAD_AUTH_URL`, then `window.location.origin` in the browser.

| Method                                                   | Returns                                  | Description                                                                   |
| -------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------- |
| `signin(additionalScope?)`                               | `{ oauth(provider), password(payload) }` | Starts an OAuth redirect, or signs in with a password.                        |
| `register()`                                             | `{ password(payload) }`                  | Creates a password account with optional `allowAutoSignin` and `userInfo`.    |
| `forgotPassword({ email })`                              | `Promise<AuthPluginOutput>`              | Requests a password recovery email.                                           |
| `recoverPassword({ code, password })`                    | `Promise<AuthPluginOutput>`              | Sets a new password using the recovery token from the email.                  |
| `resetPassword({ email, currentPassword, newPassword })` | `Promise<AuthPluginOutput>`              | Changes the signed-in user's password after checking the current password.    |
| `getSession({ headers })`                                | `Promise<AuthPluginOutput>`              | Reads the session server-side using forwarded request headers.                |
| `getClientSession()`                                     | `Promise<AuthPluginOutput>`              | Reads the session in the browser using the cookie. Only works in the browser. |
| `signout({ returnTo }?)`                                 | `Promise<AuthPluginOutput>`              | Clears the session cookie and optionally redirects to `returnTo`.             |
| `refreshSession()`                                       | `Promise<AuthPluginOutput>`              | Refreshes the session cookie and stored session expiry.                       |

Every async method returns `AuthPluginOutput` with `message`, `kind`, `data`, `isSuccess` and `isError`. See [docs/auth-client.md](docs/auth-client.md).

## Sessions

Sessions use Payload's native HTTP-only, signed JWT cookie. Read the session on the server with `await adminAuthClient.getSession({ headers: await headers() })`, or in a browser Client Component with `await adminAuthClient.getClientSession()`. On success, `data` is `{ isAuthenticated: true, user: { id, email } }`. With `auth.useSessions: true`, sessions are stored on the user and can be revoked; with `auth.useSessions: false`, tokens stay valid until they expire. See [docs/session-management.md](docs/session-management.md).

## Endpoints

Routes are mounted under Payload's API route (default `/api`) and the formatted plugin `name`.

| Method | Path                                            | Description                                                                |
| ------ | ----------------------------------------------- | -------------------------------------------------------------------------- |
| `GET`  | `/api/{name}/oauth/authorization/:provider`     | Redirects to the OAuth/OIDC provider. Registered with OAuth providers.     |
| `GET`  | `/api/{name}/oauth/callback/:provider`          | Handles the provider callback, sets the session cookie and redirects.      |
| `POST` | `/api/{name}/auth/signin`                       | Password sign-in. Registered with `PasswordProvider`.                      |
| `POST` | `/api/{name}/auth/signup`                       | Password sign-up. Registered with `PasswordProvider`.                      |
| `POST` | `/api/{name}/auth/forgot-password?stage=init`   | Sends a password recovery email. Registered with `PasswordProvider`.       |
| `POST` | `/api/{name}/auth/forgot-password?stage=verify` | Verifies the recovery token and sets a new password.                       |
| `POST` | `/api/{name}/auth/reset-password`               | Changes the signed-in user's password. Registered with `PasswordProvider`. |
| `GET`  | `/api/{name}/session/user`                      | Returns the signed-in user's `id` and `email`.                             |
| `GET`  | `/api/{name}/session/signout`                   | Clears the session cookie and redirects when `returnTo` is given.          |
| `GET`  | `/api/{name}/session/refresh`                   | Refreshes the session cookie and stored session expiry.                    |

For users collections that are not the admin collection, the plugin also blocks Payload's `POST /api/<users-slug>/first-register` with `403`, unless you set your own `create` access.

## Exports

| Entry point                            | Exports                                                                                                                                                                                                  |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `payload-auth-plugin`                  | `authPlugin`, types `OAuthProfileInput` and `OAuthProfileMapping`.                                                                                                                                       |
| `payload-auth-plugin/providers`        | All provider factories: OAuth/OIDC providers, `RobloxAuthProvider`, `PasswordProvider`, `PasskeyAuthProvider`; types `AccountInfo`, `OAuth2ProviderConfig`, `OAuthProviderConfig`, `OIDCProviderConfig`. |
| `payload-auth-plugin/client`           | `AuthClient`.                                                                                                                                                                                            |
| `payload-auth-plugin/collection`       | `withUsersCollection`, `withAccountCollection`.                                                                                                                                                          |
| `payload-auth-plugin/collection/hooks` | `deleteLinkedAccounts`.                                                                                                                                                                                  |

## Security notes

- OAuth and OIDC authorization requests use random `state` and PKCE (`S256`), plus a `nonce` for OIDC, stored in short-lived HTTP-only flow cookies scoped to the plugin and provider. Callbacks validate the returned `state`, PKCE verifier and OIDC nonce before issuing a session.
- `allowVerifiedLink` defaults to `false`. Linking requires verified email evidence from the provider, fails closed without transaction support, and refuses more than one matching local user. An unverified local owner loses plugin password credentials, native reset fields and stored sessions; a verified owner keeps plugin credentials but reset fields and stored sessions are cleared.
- When `auth.verify` is enabled it applies to OAuth sign-ins: providers that confirm the address verify new users at once, others require the verification email, and unverified users cannot sign in, use session routes or refresh. Providers using `emailDomain` cannot sign up new users while verification is on.
- The injected `claims` field is readable only by the user it belongs to (admins included) unless you declare your own `claims` field access; create and update are denied by default.
- The Accounts collection denies all access by default. The Users collection defaults to admin-only management and owner-only reads.

## Limitations

- Collections with `loginWithUsername: true` cannot use password sign-up.
- Passkey authentication is disabled (`PasskeyAuthProvider` registers no routes).
- MongoDB 8 is not tested; 0.8.0 was tested on MongoDB 7.0.

## Upgrading

0.8.0 has breaking changes and, on SQL databases, needs a Payload migration. Before upgrading from 0.7.x, read [docs/migration-0.8.md](docs/migration-0.8.md) and [CHANGELOG.md](CHANGELOG.md).

## Documentation

- [Documentation index](docs/README.md)
- [Installation](docs/installation.md)
- [Setup guide](docs/setup.md)
- [One users collection for admins and customers](docs/shared-users.md)
- [Configuration reference](docs/configuration.md)
- [Collections API](docs/collections.md)
- [Auth client API](docs/auth-client.md)
- [Session management](docs/session-management.md)
- [Providers overview](docs/providers/README.md)
- Provider guides: [Apple](docs/providers/apple.md), [Atlassian](docs/providers/atlassian.md), [Auth0](docs/providers/auth0.md), [Cognito](docs/providers/cognito.md), [Discord](docs/providers/discord.md), [Facebook](docs/providers/facebook.md), [GitHub](docs/providers/github.md), [GitLab](docs/providers/gitlab.md), [Google](docs/providers/google.md), [JumpCloud](docs/providers/jumpcloud.md), [Keycloak](docs/providers/keycloak.md), [Microsoft Entra](docs/providers/microsoft-entra.md), [Okta](docs/providers/okta.md), [Passkey](docs/providers/passkey.md), [Password](docs/providers/password.md), [Roblox](docs/providers/roblox.md), [Slack](docs/providers/slack.md), [Twitch](docs/providers/twitch.md)
- [Migration to 0.8.0](docs/migration-0.8.md)
- [Example project](examples/with-website/README.md)

## Contributing

Use [Bun](https://bun.sh).

```sh
bun install
bun run build
bun run test
```

Add a changeset for any user-facing change with `bunx changeset`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
