# Password Auth Provider

> Email and password authentication with sign-up, sign-in, forgot-password, and account recovery flows.

Source: [`src/providers/password.ts`](../../src/providers/password.ts)

---

## Table of Contents

- [Overview](#overview)
- [Prerequisites](#prerequisites)
- [Configuration](#configuration)
- [Usage](#usage)
  - [Sign Up](#sign-up)
  - [Sign In](#sign-in)
  - [Forgot Password](#forgot-password)
  - [Recover Password](#recover-password)
- [Email Templates](#email-templates)
  - [Forgot Password Template](#forgot-password-template)
- [Parameters Reference](#parameters-reference)
- [Endpoints](#endpoints)
- [Returns](#returns)

---

## Overview

`PasswordProvider` enables classic email + password authentication within your Payload app. It handles:

- **Sign-up** — creates a new User document from an allowlisted set of declared scalar profile fields and optionally signs the user in immediately
- **Sign-in** — validates credentials and issues a session cookie
- **Forgot password** — sends a 43-character, 15-minute, single-use recovery token to the user's email address
- **Recover password** — accepts the recovery token and a new password, clearing recovery state and stored sessions
- **Reset password** — changes the password of the signed-in user when you know the current password

Unlike OAuth providers, `PasswordProvider` stores credentials (hashed with PBKDF2) directly in the Users collection via the fields injected by `withUsersCollection`. Password hashes created by 0.6.x with a legacy `salt` field and no iterations still verify; missing iterations default to 600000.

**Protocol:** Credential-based
**Provider ID:** `password`

---

## Prerequisites

### Email Adapter (required for forgot-password)

The forgot-password flow dispatches a recovery email to the user. Payload's [email adapter](https://payloadcms.com/docs/email/overview) must be configured in your Payload config for this to work.

```ts
// payload.config.ts
import { nodemailerAdapter } from '@payloadcms/email-nodemailer'
import nodemailer from 'nodemailer'

export default buildConfig({
  email: nodemailerAdapter({
    defaultFromAddress: 'no-reply@myapp.com',
    defaultFromName: 'My App',
    transport: nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT),
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    }),
  }),
  // ...
})
```

> Sign-up and sign-in work without the email adapter. Only the forgot-password flow requires it. If `PasswordProvider` is registered and no email adapter is configured, the plugin throws a `MissingEmailAdapter` error at startup.

---

## Configuration

```ts
// payload.config.ts
import { buildConfig } from 'payload'
import { authPlugin } from 'payload-auth-plugin'
import { PasswordProvider } from 'payload-auth-plugin/providers'
import { renderForgotPasswordEmail } from './emails/forgotPassword'

export default buildConfig({
  plugins: [
    authPlugin({
      name: 'app',
      usersCollectionSlug: 'users',
      accountsCollectionSlug: 'accounts',
      successRedirectPath: '/dashboard',
      errorRedirectPath: '/auth/signin',
      providers: [
        PasswordProvider({
          emailTemplates: {
            forgotPassword: renderForgotPasswordEmail,
          },
          // Optional: replaces the default list of allowed signup profile fields.
          // signupFields: ['first_name', 'last_name', 'bio'],
          // Optional: default false. Blocks password signup for the Payload admin collection.
          // allowAdminSignup: false,
        }),
      ],
    }),
  ],
})
```

> `signupFields` replaces the default list (`name`, `firstName`, `lastName`, `first_name`, `last_name`, `displayName`); it does not extend it. List every custom safe field your signup form sends.

> Password signup into the collection configured as Payload's admin user collection (`config.admin.user`) is refused with `403` unless `allowAdminSignup: true`. Enable it only with a restricted access policy, as in [One Users Collection for Admins and Customers](../shared-users.md).

---

## Usage

Create the `AuthClient` instance for your app:

```ts
// src/lib/auth.ts
import { AuthClient } from 'payload-auth-plugin/client'

export const appAuthClient = new AuthClient('app')
```

All password-related methods are available on this client. See the [Auth Client API](../auth-client.md) for the full reference.

---

### Sign Up

```tsx
// src/app/auth/signup/page.tsx
'use client'
import { appAuthClient } from '@/lib/auth'

export default function SignUpPage() {
  const { password } = appAuthClient.register()

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)

    const result = await password({
      email: data.get('email') as string,
      password: data.get('password') as string,
      // allowAutoSignin: true signs the user in immediately after registration
      allowAutoSignin: true,
      // userInfo sets additional fields on the created User document
      userInfo: {
        first_name: data.get('first_name'),
        last_name: data.get('last_name'),
      },
    })

    if (result.isError) {
      console.error(result.message)
      // result.kind === 'Conflict' means the email is already registered
    }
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

**`PasswordSignupPayload` fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | `string` | Yes | The new user's email address. Must be unique. |
| `password` | `string` | Yes | The plaintext password. Hashed server-side with PBKDF2 before storage. |
| `allowAutoSignin` | `boolean` | No | If `true`, a session cookie is issued immediately after registration. Defaults to `false`. |
| `userInfo` | `Record<string, unknown>` | No | Extra fields to write to the User document on creation. Only declared scalar fields allowed by `signupFields` (or the default list) are accepted. Reserved identity, auth, role, permission, verification and session keys, nested objects, arrays and prototype paths are rejected. |

**Profile validation:**

- Default allowed keys: `name`, `firstName`, `lastName`, `first_name`, `last_name`, `displayName`.
- With defaults, accepted fields must be declared as `text` or `textarea` on the users collection.
- Setting `signupFields` replaces the list. With a custom list, accepted fields must be declared as `text`, `textarea`, `number`, `checkbox`, `select`, `radio` or `date`.
- Values must be scalar (`string`, `number`, `boolean` or `null`).
- Reserved keys (and prefixes such as `verification`, `verify`, `resetPassword`) are always refused, even if listed.
- Upgrading apps that send custom fields such as `bio` must add every custom field they send to `signupFields` (and keep any default keys they still send in that list).
- Password signup into the Payload admin user collection returns `403` unless `allowAdminSignup: true`.

**Possible error kinds:**

| Kind | Meaning |
|------|---------|
| `Conflict` | A user with this email already exists |
| `BadRequest` | Missing or invalid payload, or a rejected/undeclared profile field |
| `NotAuthorized` | Signup into the admin user collection is disabled |
| `InternalServer` | Unexpected server error |

---

### Sign In

```tsx
// src/app/auth/signin/page.tsx
'use client'
import { appAuthClient } from '@/lib/auth'

export default function SignInPage() {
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
      // Unknown email and wrong password both return BadRequest (400) with the same body
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <input name="email" type="email" placeholder="Email" required />
      <input name="password" type="password" placeholder="Password" required />
      <button type="submit">Sign in</button>
    </form>
  )
}
```

**`PasswordSigninPayload` fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | `string` | Yes | The user's email address. |
| `password` | `string` | Yes | The user's plaintext password. |

**Possible error kinds:**

| Kind | Meaning |
|------|---------|
| `BadRequest` | Invalid email or password, or missing/invalid payload |

Unknown email no longer returns `404`: it returns `400` with the same response body as a wrong password, so sign-in does not reveal whether an email exists.

Password sign-in also follows the users collection's `auth.maxLoginAttempts` and `auth.lockTime` settings (Payload's defaults are 5 tries and 10 minutes when `auth` is on). Changing a password with `resetPassword()` uses the same count, so wrong current passwords there can also lock sign-in. A locked account receives the same reply as a wrong password. Completing password recovery unlocks the account. When `auth.verify` is on, unverified users cannot sign in with a password and `allowAutoSignin` does not sign them in, so a working email adapter is required for the verification email. Recovery does not verify the email address. OAuth sign-in is unchanged by these settings.

---

### Forgot Password

> Requires the Payload email adapter to be configured.

This is a two-step flow:

1. **Step 1** — user submits their email; the plugin generates a random 43-character recovery token and emails a recovery link. The response is always `201` for unknown and known addresses, and at most one email is sent per user per minute.
2. **Step 2** — user submits the token and their new password within 15 minutes; the plugin validates the token, updates the password and clears recovery state and all stored sessions. Completing recovery also unlocks the account if password sign-in had locked it, and recovery does not verify the email address. The token is single use; single-use is atomic on database adapters that honour `options.atomic`.

The 43-character token is impractical to type. Email a fragment link (for example `/auth/recover-password#code=<token>`), read and strip the fragment on page load, and submit `{ code, password }`. Older six-digit recovery rows are rejected; ask users to request a fresh recovery link.

**Step 1 — request a recovery link:**

```tsx
// src/app/auth/forgot-password/page.tsx
'use client'
import { useState } from 'react'
import { appAuthClient } from '@/lib/auth'

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false)

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)

    const result = await appAuthClient.forgotPassword({
      email: data.get('email') as string,
    })

    if (result.isSuccess) {
      setSent(true)
    }
    if (result.isError) {
      console.error(result.message)
    }
  }

  if (sent) {
    return <p>Check your inbox — we've sent you a recovery link.</p>
  }

  return (
    <form onSubmit={handleSubmit}>
      <input name="email" type="email" placeholder="Your email address" required />
      <button type="submit">Send recovery email</button>
    </form>
  )
}
```

**Step 2 — submit the token and new password:**

The recovery email should link to a page with the token in the URL fragment (for example `#code=<token>`). Read the fragment on load and remove it from the address bar before submitting. Do not put the token in a query string. Tokens expire after 15 minutes and work once.

```tsx
// src/app/auth/recover-password/page.tsx
'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { appAuthClient } from '@/lib/auth'

export default function RecoverPasswordPage() {
  const [code, setCode] = useState('')
  const router = useRouter()

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1))
    setCode(params.get('code') ?? '')
    window.history.replaceState(null, '', window.location.pathname)
  }, [])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)

    const result = await appAuthClient.recoverPassword({
      code,
      password: data.get('password') as string,
    })

    if (result.isSuccess) {
      router.push('/auth/signin')
    }
    if (result.isError) {
      console.error(result.message)
      // BadRequest (400) means the token is invalid, expired, reused or an old six-digit row
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <input name="password" type="password" placeholder="New password" required />
      <button type="submit">Update password</button>
    </form>
  )
}
```

**`ForgotPasswordPayload` fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | `string` | Yes | The email address associated with the account. |

Forgot-password always returns `201`, even for unknown emails, and never reveals whether an account exists.

**`PasswordRecoverPayload` fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `code` | `string` | Yes | The 43-character single-use recovery token from the recovery link. |
| `password` | `string` | Yes | The new plaintext password to set. |

---

### Reset Password

`resetPassword({ email, currentPassword, newPassword })` is a separate flow from recovery. It does not use a recovery token, but it requires a signed-in session cookie for that user and verifies `currentPassword` before changing the password. A session can only change its own user's password. Success returns `201`, clears outstanding recovery state and native Payload reset fields, and ends all stored sessions for that user. With `auth.useSessions: false`, already issued tokens remain valid until they expire.

```ts
const result = await appAuthClient.resetPassword({
  email: 'user@example.com',
  currentPassword: 'current-password',
  newPassword: 'new-secure-password',
})
if (result.isError) console.error(result.message)
```

## Email Templates

### Forgot Password Template

The `emailTemplates.forgotPassword` function is called by the plugin when the forgot-password flow is initiated. It receives only `{ verificationCode }` (the 43-character recovery token) and must return a value that your Payload email adapter can send (typically an HTML string or a React Email component).

```ts
type ForgotPasswordEmailContext = {
  verificationCode: string
}
```

The token is valid for 15 minutes and single use. Build a fragment link from your app URL and pass the token in `#code=...`; do not ask users to type the 43-character value.

**Example using React Email:**

```tsx
// src/emails/forgotPassword.tsx
import {
  Html, Body, Container, Heading, Text, Button, Preview
} from '@react-email/components'

interface ForgotPasswordEmailProps {
  verificationCode: string
}

export function ForgotPasswordEmail({ verificationCode }: ForgotPasswordEmailProps) {
  const appURL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.example.com'
  const recoveryLink = `${appURL}/auth/recover-password#code=${verificationCode}`
  return (
    <Html>
      <Preview>Reset your password</Preview>
      <Body style={{ fontFamily: 'sans-serif' }}>
        <Container>
          <Heading>Reset your password</Heading>
          <Text>
            Click the button below to reset your password. This link expires in 15 minutes
            and works once.
          </Text>
          <Button href={recoveryLink}>
            Reset Password
          </Button>
          <Text style={{ color: '#666', fontSize: '12px' }}>
            If you didn't request a password reset, you can safely ignore this email.
          </Text>
        </Container>
      </Body>
    </Html>
  )
}

// Export a render function for use in PasswordProvider
export async function renderForgotPasswordEmail(context: ForgotPasswordEmailProps) {
  const { render } = await import('@react-email/render')
  return render(<ForgotPasswordEmail {...context} />)
}
```

Pass the render function to `PasswordProvider`:

```ts
import { renderForgotPasswordEmail } from './emails/forgotPassword'

PasswordProvider({
  emailTemplates: {
    forgotPassword: renderForgotPasswordEmail,
  },
})
```

> A complete example email template is available in the [example project](https://github.com/UPDOT/payload-auth-plugin/tree/main/examples/with-website/src/templates/forgot-password.tsx).

---

## Parameters Reference

`PasswordProvider` accepts a single config object:

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `emailTemplates` | `object` | Yes | — | Object containing email template functions. |
| `emailTemplates.forgotPassword` | `function` | Yes | — | Called when the forgot-password flow is initiated. Receives `{ verificationCode }` and must return the email content in a format your Payload email adapter accepts. |
| `signupFields` | `readonly string[]` | No | `['name', 'firstName', 'lastName', 'first_name', 'last_name', 'displayName']` | Allowlist of declared scalar profile fields accepted from signup `userInfo`. Replaces the default list; does not extend it. Reserved keys are always refused. |
| `allowAdminSignup` | `boolean` | No | `false` | Allows password signup into Payload's admin user collection. Enable only with a restricted access policy. |

---

## Endpoints

`PasswordProvider` registers the following endpoints under `/api/{name}/`:

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/{name}/auth/signup` | Create a new user account |
| `POST` | `/api/{name}/auth/signin` | Sign in with email and password |
| `POST` | `/api/{name}/auth/forgot-password?stage=init` | Request a password recovery link (201 always; at most one email per minute) |
| `POST` | `/api/{name}/auth/forgot-password?stage=verify` | Verify the 43-character recovery token and set a new password |
| `POST` | `/api/{name}/auth/reset-password` | Change the signed-in user's password using `{ email, currentPassword, newPassword }` |

Where `{name}` is the `name` you passed to `authPlugin()`.

---

## Returns

`PasswordProvider` returns a `PasswordProviderConfig` object:

```ts
{
  id: 'password',
  kind: 'password',
  emailTemplates: {
    forgotPassword: renderForgotPasswordEmail,
  },
  signupFields: undefined, // or a readonly string[] that replaces the default list
  allowAdminSignup: undefined, // false by default
}
```

Source: [`src/types.ts`](../../src/types.ts)

---

## See Also

- [Providers Overview](./README.md) — all supported providers
- [Auth Client API](../auth-client.md) — full reference for `signin()`, `register()`, `forgotPassword()`, `recoverPassword()`, `resetPassword()`
- [Session Management](../session-management.md) — reading and refreshing sessions after sign-in
- [Collections](../collections.md) — `withUsersCollection` fields used for credential storage
- [Configuration](../configuration.md) — full `authPlugin()` options