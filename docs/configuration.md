# Configuration Reference

> Complete reference for all options accepted by `authPlugin()`.

Source: [`src/plugin.ts`](../src/plugin.ts) · Type: [`PluginOptions`](../src/plugin.ts#L64)

---

## Table of Contents

- [Overview](#overview)
- [Options](#options)
  - [enabled](#enabled)
  - [name](#name)
  - [useAdmin](#useadmin)
  - [usersCollectionSlug](#userscollectionslug)
  - [accountsCollectionSlug](#accountscollectionslug)
  - [providers](#providers)
  - [allowOAuthAutoSignUp](#allowoauthautosignup)
  - [allowVerifiedLink](#allowverifiedlink)
  - [oauthProfile](#oauthprofile)
  - [successRedirectPath](#successredirectpath)
  - [errorRedirectPath](#errorredirectpath)
- [Full Example](#full-example)
- [Validation & Errors](#validation--errors)

---

## Overview

`authPlugin` is a standard Payload plugin factory. You call it with an options object and pass the result into Payload's `plugins` array:

```ts
// payload.config.ts
import { buildConfig } from 'payload'
import { authPlugin } from 'payload-auth-plugin'

export default buildConfig({
  plugins: [
    authPlugin({ /* PluginOptions */ }),
  ],
})
```

You can register `authPlugin` **multiple times** with different `name` values to support independent auth flows (e.g. admin panel + customer storefront). Each instance maintains its own endpoint namespace, session cookie, and redirect paths.

---

## Options

### `enabled`

| | |
|---|---|
| **Type** | `boolean` |
| **Default** | `true` |
| **Required** | No |

Enables or disables the plugin. When `false`, the plugin is a no-op and Payload's config is returned unchanged, and no startup validation runs. Useful for feature-flagging auth in specific environments.

```ts
authPlugin({
  enabled: process.env.NODE_ENV !== 'test',
  // ...
})
```

---

### `name`

| | |
|---|---|
| **Type** | `string` |
| **Default** | — |
| **Required** | Yes |

A **unique** slug-safe identifier for this plugin instance. It is used to:

- Namespace all API endpoints: `/api/{name}/oauth/...`, `/api/{name}/auth/...`, `/api/{name}/session/...`
- Distinguish session cookies when multiple plugin instances are registered
- Match the `name` passed to `new AuthClient(name)` on the client side

The value is automatically slug-formatted for endpoint and cookie namespaces (lowercased, spaces replaced with hyphens, other punctuation removed).

```ts
authPlugin({
  name: 'admin',        // → /api/admin/oauth/...
  // name: 'storefront' → /api/storefront/oauth/...
  // ...
})
```

> **Important:** Pass the same name to `new AuthClient(name)`. The client formats it the same way as the plugin (see below).

The `name` must be unique and must not match a collection slug, either as you typed it or in its formatted form. Payload would send the auth routes to that collection and they would return `404`. The plugin throws an error at startup, naming the plugin and collection, instead of starting with broken routes.

To fix a collision, rename the plugin (for example to `<name>-auth`), update each provider callback URL to `/api/<new-name>/oauth/callback/{provider}`, and use `new AuthClient("<new-name>")`. Update any other configuration that references the old name.

---

### `useAdmin`

| | |
|---|---|
| **Type** | `boolean` |
| **Default** | `false` |
| **Required** | No |

Set to `true` when this plugin instance is authenticating users for the **Payload admin panel**. When enabled, the plugin integrates with Payload's admin session handling so that the admin UI correctly reflects the authenticated user.

Only one plugin instance should have `useAdmin: true`.

```ts
authPlugin({
  name: 'admin',
  useAdmin: true,
  // ...
})
```

---

### `usersCollectionSlug`

| | |
|---|---|
| **Type** | `string` |
| **Default** | — |
| **Required** | Yes |

The slug of the Payload collection that stores user records. This collection should be created with the [`withUsersCollection`](./collections.md#withuserscollection) helper.

```ts
import { Users } from './collections/Users'

authPlugin({
  usersCollectionSlug: Users.slug,  // e.g. 'users'
  // ...
})
```

The plugin uses this slug to:
- Look up and create user records during sign-in / sign-up
- Read user data when building the session payload
- Scope password-auth operations to the correct collection

> **Avoid `auth.disableLocalStrategy`:** With `useAdmin: true`, current Payload versions reject the login cookie for such collections, so users return to the login page after signing in. The plugin refuses to start in that case, and also when the users collection has no `auth` enabled. For other plugin instances, `disableLocalStrategy` works only with `auth.useSessions: false` or `disableLocalStrategy: { enableFields: true }`; the plugin refuses to start when the sessions field is removed and `useSessions` is not `false`. Frontend instances without Payload `auth`, or with `auth: false`, start normally without warnings.

> **Users created before their first OAuth sign-in** are refused unless you set [`allowVerifiedLink: true`](#allowverifiedlink). The provider must confirm the email, and the database must support transactions. For SQLite, pass `transactionOptions: {}` to `sqliteAdapter`.

---

### `accountsCollectionSlug`

| | |
|---|---|
| **Type** | `string` |
| **Default** | — |
| **Required** | Yes |

The slug of the Payload collection that stores account records. This collection should be created with the [`withAccountCollection`](./collections.md#withaccountcollection) helper.

```ts
import { Accounts } from './collections/Accounts'

authPlugin({
  accountsCollectionSlug: Accounts.slug,  // e.g. 'accounts'
  // ...
})
```

The plugin uses this slug to:
- Create or update account documents after a successful OAuth / OIDC callback
- Look up existing accounts to link back to a user
- Store provider-specific data (tokens, `sub`, `scope`, passkey credentials, etc.)

---

### `providers`

| | |
|---|---|
| **Type** | `(OAuthProviderConfig \| PasskeyProviderConfig \| PasswordProviderConfig)[]` |
| **Default** | — |
| **Required** | Yes |

An array of provider configurations. At least one provider is required.

Providers are imported from `payload-auth-plugin/providers`. The array may contain any mix of OAuth / OIDC providers, `PasswordProvider`, and `PasskeyAuthProvider`. `PasskeyAuthProvider` is still accepted but passkey routes are disabled; the plugin logs a warning and registers no passkey endpoints.

```ts
import {
  GoogleAuthProvider,
  GitHubAuthProvider,
  PasswordProvider,
} from 'payload-auth-plugin/providers'

authPlugin({
  providers: [
    GoogleAuthProvider({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
    GitHubAuthProvider({
      client_id: process.env.GITHUB_CLIENT_ID!,
      client_secret: process.env.GITHUB_CLIENT_SECRET!,
    }),
    PasswordProvider({
      emailTemplates: {
        forgotPassword: renderForgotPasswordEmail,
      },
    }),
  ],
  // ...
})
```

See [Providers](./providers/README.md) for the full list and configuration details.

#### Provider type definitions

Source: [`src/types.ts`](../src/types.ts)

**`OAuthBaseProviderConfig`** — shared fields for all OAuth / OIDC providers:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `client_id` | `string` | Yes | OAuth client ID from the provider |
| `client_secret` | `string` | No* | OAuth client secret (*required for most providers) |
| `client_auth_type` | `"client_secret_basic" \| "client_secret_post"` | No | Token endpoint auth method |
| `params` | `Record<string, string>` | No | Extra query params to include in the authorization request |
| `overrideScope` | `string` | No | Replace the provider's default scope |

**`OIDCProviderConfig`** — extends `OAuthBaseProviderConfig` for OIDC providers:

| Field | Type | Description |
|-------|------|-------------|
| `issuer` | `string` | OIDC issuer URL |
| `algorithm` | `"oidc"` | Fixed discriminant |
| `kind` | `"oauth"` | Fixed discriminant |
| `skip_email_verification` | `boolean` | Skip email verification check |

**`OAuth2ProviderConfig`** — extends `OAuthBaseProviderConfig` for plain OAuth 2.0 providers:

| Field | Type | Description |
|-------|------|-------------|
| `authorization_server` | `AuthorizationServer` | Endpoint URLs for the provider |
| `algorithm` | `"oauth2"` | Fixed discriminant |
| `kind` | `"oauth"` | Fixed discriminant |

**`PasswordProviderConfig`** — returned by `PasswordProvider()`:

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `emailTemplates` | `{ forgotPassword: any }` | — | Recovery email template renderer |
| `signupFields` | `readonly string[]` | `["name", "firstName", "lastName", "first_name", "last_name", "displayName"]` | Allowlist of scalar profile fields accepted from signup `userInfo`; replaces the default list |
| `allowAdminSignup` | `boolean` | `false` | Allows password signup into the Payload admin user collection; enable only with a restricted access policy |

---

### `allowOAuthAutoSignUp`

| | |
|---|---|
| **Type** | `boolean` |
| **Default** | `false` |
| **Required** | No |

When `true`, a new user record is automatically created the first time someone signs in via an OAuth provider — even if no matching user exists in the Users collection.

When `false` (the default), only users who already exist in the Users collection can sign in via OAuth. New users attempting to sign in will be redirected to `errorRedirectPath`.

OAuth sign-up creates a user with `email` and `name` (plus a random Payload password when the users collection has `auth` enabled). It runs Payload validation and collection hooks. A required user field that the provider does not supply makes sign-up fail.

If `auth.verify` is on, new users must also have a confirmed email address. See [Email Verification with OAuth](./providers/README.md#email-verification-with-oauth).

> **Security note:** Enable this only when open registration is intentional. For admin panel auth, leave it `false` and pre-create admin user records manually. Earlier releases allowed arbitrary signup profile fields; audit existing users for unexpected privileged values or roles before relying on the new defaults.

```ts
authPlugin({
  allowOAuthAutoSignUp: true,  // open registration
  // allowOAuthAutoSignUp: false, // invite-only (default)
  // ...
})
```

---

### `allowVerifiedLink`

| | |
|---|---|
| **Type** | `boolean` |
| **Default** | `false` |
| **Required** | No |

Allows an OAuth/OIDC sign-in to link a provider account to an existing local user when the provider supplies **verified email evidence** for the same address. Default is `false`: an existing email with no matching provider account is refused.

The provider evidence is checked server-side:

- **OIDC** — validated ID token claims and the subject-matched UserInfo response must agree, and at least one must report `email_verified: true` for the accepted address. Conflicting addresses or flags fail closed. Synthetic addresses (providers using `emailDomain`) never link.
- **OAuth2** — only Discord (`verified`), Auth0 (`email_verified`), JumpCloud (`email_verified`) and Twitch (`email_verified`) supply evidence. GitHub, Facebook, Atlassian and Apple OAuth2 never supply verification, so they cannot link by email even when this option is enabled.
- **Local email matches** — email comparison is normalized (trimmed, lowercase). More than one matching local user fails closed.

Linking an unverified local owner removes their password hash, salt, iterations, recovery state, Payload native reset fields and stored sessions, so the provider login is not added beside an existing password that still works. When `auth.verify` is on, a successful link also sets `_verified: true` and clears `_verificationToken`. If the owner is verified by Payload (`auth.verify` and `_verified: true`), their plugin credentials are kept but native reset fields and stored sessions are still cleared. An unverified owner with another linked account is refused. Linking requires transaction support from the database adapter and fails closed when no transaction is available. With `auth.useSessions: false`, tokens issued before linking stay valid until they expire; rotate the signing secret if you need to invalidate them immediately.

```ts
authPlugin({
  allowVerifiedLink: true, // default false
  // ...
})
```

---

### `oauthProfile`

| | |
|---|---|
| **Type** | `OAuthProfileMapping` |
| **Default** | — |
| **Required** | No |

Saves data from an OAuth or OIDC provider on your own user fields when a user signs up. Existing users are only updated if you set `updateOnSignIn: true`, which overwrites edits made in your app.

- **`fields`**: the user fields that may be filled. Each must be a top-level field that holds a single value (`text`, `textarea`, `number`, `checkbox`, `select`, `radio` or `date`). A wrong name stops the app at startup.
- **`map`**: receives `{ provider, issuer, sub, name, picture, userInfo, claims }` and returns the values to save. `userInfo` is a copy of the provider's own response, and `claims` is a copy of the ID token claims of OIDC providers (`{}` for OAuth 2.0 providers). On later sign-ins, leave a field out to keep its value, or return `null` to clear it. It cannot be async. If it throws or returns a wrong value, the sign-in fails; for a wrong value the server log names the field.

> **Never map roles or permissions.** Users can edit much of their provider profile. The plugin refuses common names such as `role`, `permissions` and `email`, but it cannot recognise your own names for them.

The values are saved even when users cannot edit the field themselves.

```ts
// GitHub avatar URL; users collection: { name: 'avatar', type: 'text' }
authPlugin({
  // ...
  oauthProfile: {
    fields: ['avatar'],
    map: ({ userInfo }) => ({
      avatar:
        typeof userInfo.avatar_url === 'string' ? userInfo.avatar_url : null,
    }),
  },
})
```

```ts
// Keycloak department claim; users collection: { name: 'department', type: 'text' }
authPlugin({
  // ...
  oauthProfile: {
    fields: ['department'],
    map: ({ claims }) => ({
      department:
        typeof claims.department === 'string' ? claims.department : null,
    }),
    updateOnSignIn: true,
  },
})
```

---

### `successRedirectPath`

| | |
|---|---|
| **Type** | `string` |
| **Default** | — |
| **Required** | Yes |

The **path** (not a full URL) to redirect the user to after a successful authentication event (sign-in, sign-up, OAuth callback).

```ts
authPlugin({
  successRedirectPath: '/dashboard',
  // successRedirectPath: '/admin',
  // successRedirectPath: '/admin/collections',
  // ...
})
```

The redirect is issued as a `302` response from the Payload API endpoint. The `NEXT_PUBLIC_SERVER_URL` environment variable is prepended automatically to form the full redirect URL.

---

### `errorRedirectPath`

| | |
|---|---|
| **Type** | `string` |
| **Default** | — |
| **Required** | Yes |

The **path** to redirect the browser to when an OAuth authorization or callback fails. This browser-facing redirect applies to the OAuth `authorization` and `callback` routes only; password and session responses keep their existing JSON contracts.

```ts
authPlugin({
  errorRedirectPath: '/signin?lang=en',
  // errorRedirectPath: '/admin/login',
  // ...
})
```

It must be a path on your own site, starting with a single `/`. If it is missing or invalid, a failed sign-in returns `500` JSON and the server log says why.

On failure the browser receives a `302` with `Location` built from the configured path and `Cache-Control: no-store`. The reserved `error` and `message` query parameters are replaced, while other parameters (including repeated values) and the fragment are preserved:

`/signin?lang=en` → `/signin?lang=en&error=access_denied&message=Sign-in+was+cancelled.`

| `error` | `message` | Cause |
|---|---|---|
| `access_denied` | Sign-in was cancelled. | Provider returned `error=access_denied` with a validated state |
| `flow_expired` | Sign-in expired. Please try again. | Missing or invalid OAuth flow session |
| `email_missing` | An email address is required. | Provider did not return an email address |
| `email_unverified` | Verify your email before signing in. | Provider email is not verified |
| `sign_in_denied` | Sign-in was not allowed. | User not found, sign-in refused, or ambiguous/refused linking |
| `provider_error` | The provider could not complete sign-in. | Invalid provider response/profile or OAuth library processing error |
| `sign_in_failed` | Sign-in failed. Please try again. | Any other failure, including network errors and hook failures |

Use the `error` code for translations or custom text. Anyone can craft a link with these parameters, so escape them and don't treat them as proof that a sign-in was attempted. Don't start OAuth automatically on this page, or a failure will loop.

The server log has the exact reason.

---

## Full Example

Below is a complete, annotated `authPlugin` configuration demonstrating every available option:

```ts
// payload.config.ts
import { buildConfig } from 'payload'
import { authPlugin } from 'payload-auth-plugin'
import {
  GoogleAuthProvider,
  GitHubAuthProvider,
  Auth0AuthProvider,
  PasswordProvider,
} from 'payload-auth-plugin/providers'
import { Users } from './collections/Users'
import { Accounts } from './collections/Accounts'
import { renderForgotPasswordEmail } from './emails/forgotPassword'

export default buildConfig({
  serverURL: process.env.NEXT_PUBLIC_SERVER_URL!,
  collections: [Users, Accounts],

  plugins: [
    // ── Admin panel ──────────────────────────────────────────────────────────
    authPlugin({
      enabled: true,                          // default; can be toggled per environment
      name: 'admin',                          // → endpoints at /api/admin/...
      useAdmin: true,                         // integrate with Payload's admin session
      usersCollectionSlug: Users.slug,        // 'users'
      accountsCollectionSlug: Accounts.slug,  // 'accounts'
      allowOAuthAutoSignUp: false,            // admins must be pre-created
      allowVerifiedLink: false,               // default: do not link by email
      successRedirectPath: '/admin',
      errorRedirectPath: '/admin/login',
      providers: [
        GoogleAuthProvider({
          client_id: process.env.GOOGLE_CLIENT_ID!,
          client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        }),
        Auth0AuthProvider({
          client_id: process.env.AUTH0_CLIENT_ID!,
          client_secret: process.env.AUTH0_CLIENT_SECRET!,
          domain: process.env.AUTH0_DOMAIN!,
        }),
      ],
    }),

    // ── Frontend / storefront app ─────────────────────────────────────────────
    authPlugin({
      name: 'storefront',                     // → endpoints at /api/storefront/...
      usersCollectionSlug: Users.slug,
      accountsCollectionSlug: Accounts.slug,
      allowOAuthAutoSignUp: true,             // anyone can self-register
      allowVerifiedLink: false,               // default: do not link by email
      successRedirectPath: '/dashboard',
      errorRedirectPath: '/auth/signin',
      providers: [
        GoogleAuthProvider({
          client_id: process.env.GOOGLE_CLIENT_ID!,
          client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        }),
        GitHubAuthProvider({
          client_id: process.env.GITHUB_CLIENT_ID!,
          client_secret: process.env.GITHUB_CLIENT_SECRET!,
        }),
        PasswordProvider({
          emailTemplates: {
            forgotPassword: renderForgotPasswordEmail,
          },
        }),
      ],
    }),
  ],
})
```

---

## Validation & Errors

The plugin performs several checks at startup and throws descriptive errors if the configuration is invalid.

| Error | Cause | Source |
|-------|-------|--------|
| `InvalidServerURL` | `config.serverURL` is not set in Payload config | [`src/core/errors/consoleErrors.ts`](../src/core/errors/consoleErrors.ts) |
| `MissingEmailAdapter` | `PasswordProvider` is enabled but no email adapter is configured in Payload | [`src/core/errors/consoleErrors.ts`](../src/core/errors/consoleErrors.ts) |
| `MissingCollectionSlug` | The slug for users or accounts collection is empty | [`src/core/errors/consoleErrors.ts`](../src/core/errors/consoleErrors.ts) |
| Collection not found | `usersCollectionSlug` or `accountsCollectionSlug` does not match any registered collection | [`src/core/preflights/collections.ts`](../src/core/preflights/collections.ts) |
| Users collection without auth | `useAdmin: true` and the users collection has no `auth` (or has `auth: false`); the error names the collection and says to enable auth | [`src/core/preflights/collections.ts`](../src/core/preflights/collections.ts) |
| `disableLocalStrategy` with admin | `useAdmin: true` and the users collection has a truthy `auth.disableLocalStrategy`; the error names the collection and says to remove it | [`src/core/preflights/collections.ts`](../src/core/preflights/collections.ts) |
| `disableLocalStrategy` without sessions | A frontend instance where `disableLocalStrategy` removes the sessions field and `auth.useSessions` is not `false`; the error names the collection and says to remove `disableLocalStrategy` or set `useSessions` to `false` | [`src/core/preflights/collections.ts`](../src/core/preflights/collections.ts) |
| Plugin name collision | The plugin `name`, as typed or formatted, equals a collection slug; the error names both and suggests a `-auth` name plus the callback URL and `AuthClient` changes | [`src/core/preflights/collections.ts`](../src/core/preflights/collections.ts) |
| Invalid `oauthProfile` field | A name in `oauthProfile.fields` is reserved, missing from the users collection, or cannot hold a single value; the error names the field | [`src/core/utils/oauthProfile.ts`](../src/core/utils/oauthProfile.ts) |

These errors are thrown at **build time** (when Payload initialises), not at request time, so misconfiguration is caught immediately on startup. A disabled plugin (`enabled: false`) never runs these checks and never throws.

---

## See Also

- [Setup Guide](./setup.md) — end-to-end integration walkthrough
- [Collections](./collections.md) — `withUsersCollection` and `withAccountCollection` API
- [Providers](./providers/README.md) — all supported provider options
- [Auth Client](./auth-client.md) — browser-side `AuthClient` API