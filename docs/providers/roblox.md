# Roblox Auth Provider

> Sign users in with Roblox using OpenID Connect (OIDC).

Source: [`src/providers/oidc/roblox.ts`](../../src/providers/oidc/roblox.ts)

**Protocol:** OIDC
**Callback ID:** `roblox`
**Default scope:** `openid email profile`

## Setup

Create an OAuth 2.0 app in the Roblox Creator Dashboard and add your callback URL:

```
https://your-domain.com/api/{name}/oauth/callback/roblox
```

Replace `{name}` with the `name` you passed to `authPlugin()`.

## Configuration

```ts
import { RobloxAuthProvider } from 'payload-auth-plugin/providers'

RobloxAuthProvider({
  client_id: process.env.ROBLOX_CLIENT_ID!,
  client_secret: process.env.ROBLOX_CLIENT_SECRET!,
  emailDomain: 'users.example.com',
})
```

`emailDomain` is required. Roblox does not share users' real email addresses, so the plugin creates a unique address on this domain for each new user. Use a domain you control. An invalid domain stops the app at startup.

These addresses never link to existing users, and new users cannot sign up this way while `auth.verify` is on.

## Usage

```ts
const { oauth } = appAuthClient.signin()

oauth('roblox')
```
