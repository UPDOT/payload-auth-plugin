# Auth Client API Reference

> The `AuthClient` class is the browser-side interface for all authentication operations. It maps directly to the plugin's API endpoints and provides a typed, promise-based API for use in React / Next.js components.

Source: [`src/client/index.ts`](../src/client/index.ts)

---

## Table of Contents

- [Import](#import)
- [Constructor](#constructor)
- [Methods](#methods)
  - [`signin()`](#signin)
  - [`register()`](#register)
  - [`forgotPassword()`](#forgotpassword)
  - [`recoverPassword()`](#recoverpassword)
  - [`resetPassword()`](#resetpassword)
  - [`getSession()`](#getsession)
  - [`getClientSession()`](#getclientsession)
  - [`signout()`](#signout)
  - [`refreshSession()`](#refreshsession)
- [Return Type — `AuthPluginOutput`](#return-type--authpluginoutput)
- [Error Handling](#error-handling)
- [Multiple Clients](#multiple-clients)

---

## Import

```ts
import { AuthClient } from 'payload-auth-plugin/client'
```

---

## Constructor

```ts
new AuthClient(name: string, options?: { payloadBaseURL?: string })
```

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `name` | `string` | Yes | Must match the `name` option passed to `authPlugin()` in your Payload config. This is used to construct the correct API endpoint paths (e.g. `/api/{name}/oauth/...`). |
| `options.payloadBaseURL` | `string` | No | Explicit non-empty base URL of your Payload server. Takes precedence over the environment variable and browser origin. Path prefixes are preserved and trailing slashes are removed before endpoint paths are appended. Useful when you need to point to a different server in tests or SSR contexts. |

**Base URL resolution:** The client uses the first non-empty value in this order:

1. `options.payloadBaseURL`
2. `NEXT_PUBLIC_PAYLOAD_AUTH_URL` (read directly so Next.js can inline it at build time; handled safely in browsers where `process` is absent)
3. `window.location.origin` in the browser

The URL is looked up each time you use the client, so you can create one client in a shared file. On the server there is no browser address: calling a method there without a URL or the environment variable throws `MissingPayloadAuthBaseURL`.

```ts
// Standard setup — reads base URL from environment variable, or the browser origin
export const adminAuthClient = new AuthClient('admin')

// Explicit base URL — useful for testing or SSR overrides
export const appAuthClient = new AuthClient('app', {
  payloadBaseURL: 'https://api.myapp.com',
})

// Path prefixes are kept and a trailing slash is not doubled
export const prefixedAuthClient = new AuthClient('app', {
  payloadBaseURL: 'https://api.myapp.com/payload/',
})
// Requests go to https://api.myapp.com/payload/api/app/...
```

---

## Methods

### `signin()`

Returns an object with methods for initiating different sign-in strategies.

Source: [`src/client/signin.ts`](../src/client/signin.ts)

```ts
signin(additionalScope?: string): {
  oauth: (provider: OauthProvider) => void
  password: (payload: PasswordSigninPayload) => Promise<AuthPluginOutput>
}
```

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `additionalScope` | `string` | No | Extra OAuth scope to request on top of the provider's default scope. |

**Returns an object with:**

#### `oauth(provider)`

Triggers an OAuth / OIDC sign-in by redirecting the browser to the provider's authorization endpoint via the plugin's OAuth authorization endpoint.

```ts
oauth(provider: OauthProvider): void
```

`OauthProvider` suggests the built-in provider IDs in your editor and accepts any configured provider ID, including custom providers and Keycloak `identifier` values such as `'realm-a'`.

| Parameter | Type | Description |
|-----------|------|-------------|
| `provider` | `string` | The provider ID — must match the `id` of a provider registered in `authPlugin()` (for Keycloak, the configured `identifier`). Common values: `'google'`, `'github'`, `'discord'`, `'auth0'`, etc. |

The function constructs `{baseURL}/api/{name}/oauth/authorization/{provider}` (without doubling a trailing slash) and sets `window.location.href` to initiate the redirect flow. After the OAuth callback completes, the browser is redirected to either `successRedirectPath` or `errorRedirectPath`.

An ID may contain only letters, digits and `-`, `.`, `_` or `~`. Anything else throws `InvalidProvider` before the browser navigates.

**Example:**

```tsx
'use client'
import { adminAuthClient } from '@/lib/auth'

export function OAuthButtons() {
  const { oauth } = adminAuthClient.signin()

  return (
    <div>
      <button onClick={() => oauth('google')}>Sign in with Google</button>
      <button onClick={() => oauth('github')}>Sign in with GitHub</button>
      <button onClick={() => oauth('discord')}>Sign in with Discord</button>
      <button onClick={() => oauth('realm-a')}>Sign in with Realm A</button>
    </div>
  )
}
```

#### Provider IDs and profile handling

`getOAuthProviders()` and the `/:resource/:provider` endpoint route already accept every configured provider ID, including arbitrary Keycloak `identifier` values. The callback handling differs by protocol:

- **OAuth 2.0 providers** call the provider's `profile(profile)` callback with the raw UserInfo response and use the returned `AccountInfo`. Unknown OAuth 2.0 provider IDs have no trusted email-verification evidence, so they cannot link an existing account by email, even when `allowVerifiedLink` is enabled.
- **OIDC providers** read the validated ID token claims and the subject-matched UserInfo response directly instead of relying on the `profile` callback for callback data.

Custom providers can import their config types from `payload-auth-plugin/providers`:

```ts
import type {
  AccountInfo,
  OAuth2ProviderConfig,
  OAuthProviderConfig,
  OIDCProviderConfig,
} from 'payload-auth-plugin/providers'
```

---

#### `password(payload)`

Signs in a user with email and password credentials.

Source: [`src/client/password.ts`](../src/client/password.ts)

```ts
password(payload: PasswordSigninPayload): Promise<AuthPluginOutput>
```

**`PasswordSigninPayload`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | `string` | Yes | The user's email address. |
| `password` | `string` | Yes | The user's plaintext password (transmitted over HTTPS). |

Calls `POST /api/{name}/auth/signin`.

**Example:**

```tsx
'use client'
import { appAuthClient } from '@/lib/auth'

export function SignInForm() {
  const { password } = appAuthClient.signin()

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const result = await password({
      email: data.get('email') as string,
      password: data.get('password') as string,
    })
    if (result.isError) {
      console.error(result.message)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <input name="email" type="email" required />
      <input name="password" type="password" required />
      <button type="submit">Sign in</button>
    </form>
  )
}
```

---

### `register()`

Returns an object with methods for registering a new user.

Source: [`src/client/register.ts`](../src/client/register.ts)

```ts
register(): {
  password: (payload: PasswordSignupPayload) => Promise<AuthPluginOutput>
}
```

#### `password(payload)`

Creates a new user account with email and password.

Source: [`src/client/password.ts`](../src/client/password.ts)

```ts
password(payload: PasswordSignupPayload): Promise<AuthPluginOutput>
```

**`PasswordSignupPayload`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | `string` | Yes | The new user's email address. Must be unique. |
| `password` | `string` | Yes | The new user's plaintext password. |
| `allowAutoSignin` | `boolean` | No | If `true`, the user is automatically signed in after successful registration. Defaults to `false`. |
| `userInfo` | `Record<string, unknown>` | No | Extra fields to set on the created User document. Only declared scalar fields in `signupFields` (default: `name`, `firstName`, `lastName`, `first_name`, `last_name`, `displayName`) are accepted. Reserved auth, role and verification keys are refused. Keys must match fields defined on your Users collection. |

Calls `POST /api/{name}/auth/signup`. Signup into the Payload admin user collection is refused with `403` unless the PasswordProvider sets `allowAdminSignup: true`.

**Example:**

```tsx
'use client'
import { appAuthClient } from '@/lib/auth'

export function SignUpForm() {
  const { password } = appAuthClient.register()

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const result = await password({
      email: data.get('email') as string,
      password: data.get('password') as string,
      allowAutoSignin: true,
      userInfo: {
        first_name: data.get('first_name'),
        last_name: data.get('last_name'),
      },
    })
    if (result.isError) console.error(result.message)
    if (result.isSuccess) console.log('Account created!')
  }

  return (
    <form onSubmit={handleSubmit}>
      <input name="first_name" type="text" placeholder="First name" />
      <input name="last_name" type="text" placeholder="Last name" />
      <input name="email" type="email" placeholder="Email" required />
      <input name="password" type="password" placeholder="Password" required />
      <button type="submit">Create account</button>
    </form>
  )
}
```

---

### `forgotPassword()`

Requests a password recovery email for the submitted address. The email contains a random 43-character recovery token, not a six-digit code. The token is valid for 15 minutes, single use, and at most one email is sent per user per minute. Unknown addresses receive the same `201` response and no email, so the endpoint does not reveal whether an account exists.

Source: [`src/client/password.ts`](../src/client/password.ts)

```ts
async forgotPassword(payload: ForgotPasswordPayload): Promise<AuthPluginOutput>
```

**`ForgotPasswordPayload`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | `string` | Yes | The email address associated with the account. |

Calls `POST /api/{name}/auth/forgot-password?stage=init`.

> **Prerequisites:** Payload's [email adapter](https://payloadcms.com/docs/email/overview) must be configured in your Payload config. The plugin uses it to dispatch the recovery email. The template receives `{ verificationCode }` (the 43-character token). See [PasswordProvider](./providers/password.md). Older six-digit recovery rows are rejected; ask users to request a fresh link.

**Example:**

```tsx
'use client'
import { useState } from 'react'
import { appAuthClient } from '@/lib/auth'

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false)

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const result = await appAuthClient.forgotPassword({
      email: data.get('email') as string,
    })
    if (result.isSuccess) setSent(true)
    if (result.isError) console.error(result.message)
  }

  if (sent) return <p>Check your inbox for a recovery link.</p>

  return (
    <form onSubmit={handleSubmit}>
      <input name="email" type="email" placeholder="Email" required />
      <button type="submit">Send recovery email</button>
    </form>
  )
}
```

---

### `recoverPassword()`

Completes the password recovery flow. The user submits the recovery token from the email together with a new password within 15 minutes. The token is 43 characters, single use, and too long to ask users to type. Email a link that carries the token in the URL fragment (for example `/auth/recover-password#code=<token>`), read the fragment on load, strip it from the address bar, and submit `{ code, password }`.

Source: [`src/client/password.ts`](../src/client/password.ts)

```ts
async recoverPassword(payload: PasswordRecoverPayload): Promise<AuthPluginOutput>
```

**`PasswordRecoverPayload`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `code` | `string` | Yes | The 43-character single-use recovery token from the email. |
| `password` | `string` | Yes | The new plaintext password to set. |

Calls `POST /api/{name}/auth/forgot-password?stage=verify`. On success the token, recovery state and all stored sessions are cleared and the response is `201`. Invalid, expired, reused or old six-digit recovery rows return `400`.

**Example:**

```tsx
'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { appAuthClient } from '@/lib/auth'

// Rendered at /auth/recover-password#code=<token>
export function RecoverPasswordForm() {
  const [code, setCode] = useState('')
  const router = useRouter()

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1))
    const token = fragment.get('code') ?? ''
    setCode(token)
    // Strip the token from the address bar and history.
    window.history.replaceState(null, '', window.location.pathname)
  }, [])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const result = await appAuthClient.recoverPassword({
      code,
      password: data.get('password') as string,
    })
    if (result.isSuccess) router.push('/auth/signin')
    if (result.isError) console.error(result.message)
  }

  return (
    <form onSubmit={handleSubmit}>
      <input name="password" type="password" placeholder="New password" required />
      <button type="submit">Update password</button>
    </form>
  )
}
```

---

### `resetPassword()`

Changes the password of the signed-in user. This is separate from the recovery flow: it does not use a recovery token, but it requires the browser session cookie for that user and the current password.

Source: [`src/client/password.ts`](../src/client/password.ts)

```ts
async resetPassword(payload: PasswordResetPayload): Promise<AuthPluginOutput>
```

**`PasswordResetPayload`:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | `string` | Yes | The signed-in user's email address. |
| `currentPassword` | `string` | Yes | The user's current password. |
| `newPassword` | `string` | Yes | The new plaintext password to set. |

Calls `POST /api/{name}/auth/reset-password`. A missing session cookie returns `403`; an invalid session returns `401`. The email must belong to the session's own user, otherwise the endpoint returns `400` without changing anything. Wrong current passwords count towards the same limit as sign-in (`auth.maxLoginAttempts` and `auth.lockTime`). While the account is locked, the endpoint returns the same `400` as for a wrong password. A successful reset returns `201`, clears outstanding recovery state and native Payload reset fields, and ends all stored sessions for that user. With `useSessions: false`, already issued tokens remain valid until they expire.

**Example:**

```ts
const result = await appAuthClient.resetPassword({
  email: 'user@example.com',
  currentPassword: 'current-password',
  newPassword: 'new-secure-password',
})
if (result.isError) console.error(result.message)
```

---

### `getSession()`

Fetches the current user's session **server-side** by forwarding the request headers (which carry the session cookie). On success, `data` is `{ isAuthenticated: true, user: { id, email } }` — only the user id and email, not the full user document.

Source: [`src/client/session.ts`](../src/client/session.ts)

```ts
async getSession(options: { headers: HeadersInit }): Promise<AuthPluginOutput>
```

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `options.headers` | `HeadersInit` | Yes | The incoming request headers. In Next.js App Router, use `await headers()` from `next/headers`. |

Calls `GET /api/{name}/session/user` with the provided headers forwarded.

**When to use:** In Next.js Server Components, `page.tsx` files, Route Handlers, and server actions — anywhere you have access to the raw request headers.

**Example:**

```ts
// src/app/dashboard/page.tsx
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { adminAuthClient } from '@/lib/auth'

export default async function DashboardPage() {
  const session = await adminAuthClient.getSession({
    headers: await headers(),
  })

  if (session.isError) {
    redirect('/admin/login')
  }

  const { user } = session.data as { user: { id: string; email: string } }

  return (
    <main>
      <h1>Welcome, {user.email}</h1>
    </main>
  )
}
```

---

### `getClientSession()`

Fetches the current user's session **client-side** using the browser's cookie store. No headers need to be passed — the browser sends the session cookie automatically. On success, `data` is `{ isAuthenticated: true, user: { id, email } }`.

Source: [`src/client/session.ts`](../src/client/session.ts)

```ts
async getClientSession(): Promise<AuthPluginOutput>
```

**Throws** `WrongClientUsage` if called in a server-side (Node.js) environment where `window` is not defined.

Calls `GET /api/{name}/session/user` without explicit headers.

**When to use:** In Client Components (`'use client'`) or custom React hooks.

**Example — custom hook:**

```ts
// src/hooks/useSession.ts
'use client'
import { useEffect, useState } from 'react'
import { appAuthClient } from '@/lib/auth'

type SessionState = {
  loading: boolean
  isSuccess: boolean
  message: string
  data: Record<string, unknown>
}

export function useSession(): SessionState {
  const [state, setState] = useState<SessionState>({
    loading: true,
    isSuccess: false,
    message: '',
    data: {},
  })

  useEffect(() => {
    appAuthClient.getClientSession().then((result) => {
      setState({
        loading: false,
        isSuccess: result.isSuccess,
        message: result.message,
        data: (result.data as Record<string, unknown>) ?? {},
      })
    })
  }, [])

  return state
}
```

```tsx
// src/components/UserBadge.tsx
'use client'
import { useSession } from '@/hooks/useSession'

export function UserBadge() {
  const { loading, isSuccess, data } = useSession()

  if (loading) return <span>Loading…</span>
  if (!isSuccess) return <span>Not signed in</span>

  return <span>{(data as any).user?.email}</span>
}
```

---

### `signout()`

Signs the current user out by ending that stored session and clearing the session cookie. When `returnTo` is given, it redirects the browser to that path; otherwise it returns the result without redirecting. Other stored sessions for the same user stay valid. With `auth.useSessions: false`, sign-out only clears the cookie and the already issued token stays valid until it expires.

Source: [`src/client/signout.ts`](../src/client/signout.ts)

```ts
async signout(options?: { returnTo?: string }): Promise<AuthPluginOutput>
```

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `options.returnTo` | `string` | No | Path to redirect to after sign-out. If omitted, the server returns `200` JSON with the cookie cleared and the client does not redirect. |

**Throws** `WrongClientUsage` if called in a server-side environment.

Calls `GET /api/{name}/session/signout?returnTo={returnTo}`. When `returnTo` is given, sets `window.location.href` to the redirect URL returned by the server.

**Example:**

```tsx
'use client'
import { appAuthClient } from '@/lib/auth'

export function SignOutButton() {
  const handleSignOut = async () => {
    await appAuthClient.signout({ returnTo: '/auth/signin' })
    // The browser is redirected by the signout function itself
  }

  return (
    <button onClick={handleSignOut}>
      Sign out
    </button>
  )
}
```

---

### `refreshSession()`

Refreshes the current session cookie, re-signing the current stored user identity and extending the stored session's expiry by the configured `tokenExpiration`. It does not cap total session age. Refresh fails without setting cookies if the stored session was revoked or expired.

Source: [`src/client/refresh.ts`](../src/client/refresh.ts)

```ts
async refreshSession(): Promise<AuthPluginOutput>
```

**Throws** `WrongClientUsage` if called in a server-side environment.

Calls `GET /api/{name}/session/refresh`.

**Example:**

```ts
// Periodically refresh the session while the user is active
setInterval(async () => {
  const result = await appAuthClient.refreshSession()
  if (result.isError) {
    // Session has expired — redirect to sign-in
    window.location.href = '/auth/signin'
  }
}, 10 * 60 * 1000) // every 10 minutes
```

---

## Return Type — `AuthPluginOutput`

All async methods return a `Promise<AuthPluginOutput>`.

Source: [`src/types.ts`](../src/types.ts)

```ts
interface AuthPluginOutput {
  message: string          // Human-readable status message
  kind: ErrorKind | SuccessKind  // Categorised result kind
  data: unknown            // Response payload (user data, tokens, etc.)
  isSuccess: boolean       // true when the operation succeeded
  isError: boolean         // true when the operation failed
}
```

**`SuccessKind` values:**

| Value | Meaning |
|-------|---------|
| `Created` | A new resource was created (e.g. new user registered) |
| `Updated` | An existing resource was updated (e.g. password reset) |
| `Retrieved` | A resource was successfully fetched (e.g. session loaded) |
| `Deleted` | A resource was deleted (e.g. signed out) |

**`ErrorKind` values:**

| Value | Meaning |
|-------|---------|
| `NotFound` | The requested resource does not exist |
| `InternalServer` | An unexpected server-side error occurred |
| `BadRequest` | The request payload was invalid or malformed |
| `NotAuthorized` | The user does not have permission for this action |
| `NotAuthenticated` | No valid session was found |
| `Conflict` | A resource already exists (e.g. email already registered) |

---

## Error Handling

Always check `isError` and `isSuccess` on the returned object. Never assume a response is successful.

```ts
const result = await appAuthClient.signin().password({
  email: 'user@example.com',
  password: 'hunter2',
})

if (result.isError) {
  switch (result.kind) {
    case 'BadRequest':
      showToast('Invalid email or password.')
      break
    case 'NotAuthorized':
      showToast('You are not allowed to do that.')
      break
    case 'InternalServer':
      showToast('Something went wrong. Please try again.')
      break
    default:
      showToast(result.message)
  }
  return
}

// Success
router.push('/dashboard')
```

---

## Multiple Clients

When you have multiple `authPlugin()` instances (e.g. admin + storefront), create a separate `AuthClient` for each. The `name` must match the corresponding plugin instance.

```ts
// src/lib/auth.ts
import { AuthClient } from 'payload-auth-plugin/client'

/** Manages authentication for the Payload admin panel */
export const adminAuthClient = new AuthClient('admin')

/** Manages authentication for the customer-facing storefront */
export const storefrontAuthClient = new AuthClient('storefront')
```

Each client targets its own `/api/{name}/` endpoint namespace and reads/writes its own session cookie independently.

---

## See Also

- [Setup Guide](./setup.md) — end-to-end integration walkthrough
- [Session Management](./session-management.md) — detailed session patterns
- [Configuration](./configuration.md) — `name`, `successRedirectPath`, `errorRedirectPath` options
- [PasswordProvider](./providers/password.md) — password auth provider setup