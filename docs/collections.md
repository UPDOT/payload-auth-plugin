# Collections API Reference

> Helper functions for creating the Payload collections that `payload-auth-plugin` depends on.

Source: [`src/collection/index.ts`](../src/collection/index.ts) · [`src/collection/hooks.ts`](../src/collection/hooks.ts)

---

## Table of Contents

- [Overview](#overview)
- [`withUsersCollection`](#withuserscollection)
  - [Signature](#signature)
  - [Injected Fields](#injected-fields)
  - [Default Access Rules](#default-access-rules)
  - [Usage](#usage)
- [`withAccountCollection`](#withaccountcollection)
  - [Signature](#signature-1)
  - [Injected Fields](#injected-fields-1)
  - [Default Access Rules](#default-access-rules-1)
  - [Usage](#usage-1)
- [`deleteLinkedAccounts` Hook](#deletelinkedaccounts-hook)
  - [Signature](#signature-2)
  - [Usage](#usage-2)
- [Relationship Diagram](#relationship-diagram)
- [Custom Fields & Access Override](#custom-fields--access-override)

---

## Overview

The plugin does **not** create its own collections automatically. Instead it provides two higher-order functions — `withUsersCollection` and `withAccountCollection` — that augment your own `CollectionConfig` objects with the fields and access rules the plugin needs.

This approach gives you full control:

- Add any extra fields you need alongside the plugin's base fields.
- Override the default access rules per collection.
- Use your own collection slugs.

Both functions are exported from the `payload-auth-plugin/collection` sub-path:

```ts
import { withUsersCollection, withAccountCollection } from 'payload-auth-plugin/collection'
```

---

## `withUsersCollection`

Wraps a base `CollectionConfig` and injects authentication fields required by the plugin. The wrapper does not turn on Payload `auth`; set it yourself if you need it. Plugin passwords are stored in the plugin's own fields either way.

### Signature

```ts
function withUsersCollection(
  incomingCollection: Omit<CollectionConfig, 'fields'> & {
    fields?: Field[]
  },
): CollectionConfig
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `incomingCollection` | `CollectionConfig` (without `fields` required) | Your base collection config including `slug`, optional `fields`, `hooks`, `access`, `admin`, etc. |

**Returns** a fully resolved `CollectionConfig` with all plugin fields merged in.

> **Payload `auth`:** Turn on `auth` (`true` or an options object) for the collection used by the admin panel, or to set `tokenExpiration`, `cookies` and `useSessions`. Without it, sessions last 2 hours. Do not add your own fields named `salt` or `hash`; Payload reserves them. See [Session Management](./session-management.md).

**Admin list defaults:** When your fields include a top-level field named `name`, `admin.useAsTitle` defaults to `'name'` and `admin.defaultColumns` to `['name', 'email']`. Without a `name` field they default to `'email'` and `['email']`. Any `admin` keys you provide overwrite these defaults.

### Injected Fields

These fields are appended to the `fields` array you provide:

| Field Name | Payload Type | Unique | Description |
|------------|-------------|--------|-------------|
| `hashedPassword` | `text` | Yes | PBKDF2-hashed password (password auth only) |
| `hashSalt` | `text` | Yes | Random salt used during hashing |
| `hashIterations` | `number` | No | Number of hash iterations |
| `verificationCode` | `text` | Yes | Legacy verification field kept for compatibility; not used for new recovery tokens |
| `verificationHash` | `text` | No | HMAC hash of the current 43-character recovery token |
| `verificationTokenExpire` | `number` | No | Unix timestamp when the verification token expires |
| `verificationKind` | `text` | No | Purpose of the current verification token (e.g. `forgotPassword`) |
| `claims` | `json` | No | OAuth/OIDC claims attached to the user. Stored with sessions off; kept when a provider sends no claims. Readable only by the user it belongs to (admins included) unless you declare your own `claims` field access |
| `email` | `email` | Yes | Added automatically **only** if you haven't included an `email`-type field in your own `fields` array |

### Default Access Rules

The wrapper applies secure default access. You can override any key by providing that key in `incomingCollection.access`; overrides are merged per key, so keys you do not supply keep the default below.

```ts
access: {
  admin:        ({ req }) => isAdminCollectionUser(req),
  create:       ({ req }) => isAdminCollectionUser(req),
  delete:       ({ req }) => isAdminCollectionUser(req),
  read:         ({ req }) => {
    if (isAdminCollectionUser(req)) return true
    const user = req.user
    if (user?.collection === 'users' && user?.id != null) {
      return { id: { equals: user.id } }
    }
    return false
  },
  readVersions: () => false,
  unlock:       () => false,
  update:       ({ req }) => isAdminCollectionUser(req),
}
```

`isAdminCollectionUser` means the signed-in user belongs to Payload's configured admin collection (`config.admin.user`) and has an id. Other signed-in users of this collection can read only their own user document.

The `claims` field has its own default field access: `read` only for the user the claims belong to, and `create`/`update` denied. Admins are included in this restriction. If you declare a field named `claims` with your own `access`, your keys override the defaults for that field while omitted keys remain denied/owner-only.

If the users collection has Payload `auth` enabled, uses the default create access and is not the Payload admin user collection, the plugin also adds a `POST /api/<collection>/first-register` endpoint that returns `403`.

> **Upgrading:** Earlier releases used broader defaults (`Boolean(user)` for many operations). Audit existing users for unexpected privileged values or roles, and provide explicit access overrides where your app needs them.

### Usage

**Minimal setup:**

```ts
// src/collections/Users.ts
import type { CollectionConfig } from 'payload'
import { withUsersCollection } from 'payload-auth-plugin/collection'

export const Users: CollectionConfig = withUsersCollection({
  slug: 'users',
})
```

**With custom fields:**

```ts
// src/collections/Users.ts
import type { CollectionConfig } from 'payload'
import { withUsersCollection } from 'payload-auth-plugin/collection'

export const Users: CollectionConfig = withUsersCollection({
  slug: 'users',
  admin: {
    defaultColumns: ['email', 'first_name', 'last_name'],
    useAsTitle: 'email',
  },
  fields: [
    {
      name: 'email',          // If you include an email-type field, the plugin won't add a duplicate
      type: 'email',
      required: true,
      label: 'Email',
    },
    {
      name: 'first_name',
      type: 'text',
      label: 'First Name',
    },
    {
      name: 'last_name',
      type: 'text',
      label: 'Last Name',
    },
    {
      name: 'role',
      type: 'select',
      options: ['admin', 'editor', 'viewer'],
      defaultValue: 'viewer',
    },
  ],
  timestamps: true,
})
```

**With custom access rules (override defaults per key):**

```ts
export const Users: CollectionConfig = withUsersCollection({
  slug: 'users',
  fields: [ /* ... */ ],
  access: {
    // Allow public reads (e.g. for public profiles)
    read: () => true,
    // Only admins can create users directly
    create: ({ req: { user } }) => user?.role === 'admin',
    // Keys you do not specify keep the secure defaults from withUsersCollection.
  },
})
```

---

## `withAccountCollection`

Wraps a base `CollectionConfig` and injects fields needed to store provider-specific account data, including a required `relationship` field that links each account to a user.

### Signature

```ts
function withAccountCollection(
  incomingCollection: Omit<CollectionConfig, 'fields'> & {
    fields?: Field[]
  },
  usersCollectionSlug: string,
): CollectionConfig
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `incomingCollection` | `CollectionConfig` (without `fields` required) | Your base collection config. |
| `usersCollectionSlug` | `string` | The slug of the Users collection. Used to define the `relationship` field. |

**Returns** a fully resolved `CollectionConfig`.

### Injected Fields

These fields are **prepended** to the `fields` array you provide (plugin fields come first):

| Field Name | Payload Type | Required | Description |
|------------|-------------|----------|-------------|
| `name` | `text` | No | Display name as returned by the provider |
| `picture` | `text` | No | Avatar URL from the provider |
| `user` | `relationship` | Yes | Reference to the Users collection (`hasMany: false`) |
| `issuerName` | `text` | Yes | The provider's issuer URL (e.g. `https://accounts.google.com`) |
| `scope` | `text` | No | OAuth scopes granted (space-separated string) |
| `sub` | `text` | Yes | Provider's unique subject identifier (the user's ID at the provider) |
| `access_token` | `text` | No | OAuth access token (stored for server-side API calls) |
| `refresh_token` | `text` | No | OAuth refresh token |
| `expires_in` | `number` | No | Token lifetime in seconds |
| `passkey` | `group` | No | Passkey credential group (shown only when `issuerName === 'Passkey'`). Passkey sign-in is disabled in this release |

**Passkey group sub-fields** (`passkey.*`):

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `credentialId` | `text` | Yes | Passkey credential identifier |
| `publicKey` | `json` | Yes | Serialised public key (`Uint8Array`) |
| `counter` | `number` | Yes | Authenticator signature counter |
| `transports` | `json` | Yes | Allowed transports (e.g. `["internal", "usb"]`) |
| `deviceType` | `text` | Yes | `singleDevice` or `multiDevice` |
| `backedUp` | `checkbox` | Yes | Whether the passkey is backed up to the cloud |

### Unique Index

The collection gets a unique index on `issuerName` and `sub`, so the database refuses a second account for the same provider login. Your own `indexes` are kept.

If your database already has duplicates, remove them before you create the index. Check which user each row belongs to first: deleting the wrong row moves that sign-in to another user.

### Default Access Rules

```ts
access: {
  admin:        () => false,
  read:         () => false,
  create:       () => false,
  update:       () => false,
  delete:       () => false,
  readVersions: () => false,
  unlock:       () => false,
}
```

All account operations are denied by default, including for Payload admin users. Accounts are unreadable through the API unless your app sets explicit access rules. The plugin's own auth flows use the database layer directly.

> The `create` and `update` rules are locked down by default — accounts should only be created or modified through the plugin's own auth flows, not via direct Payload API calls. Provide explicit access if your app needs API reads or writes. Overrides are merged per key: keys you supply replace the defaults; other keys keep the denied default.

### Usage

**Standard setup:**

```ts
// src/collections/Accounts.ts
import type { CollectionConfig } from 'payload'
import { withAccountCollection } from 'payload-auth-plugin/collection'
import { Users } from './Users'

export const Accounts: CollectionConfig = withAccountCollection(
  {
    slug: 'accounts',
  },
  Users.slug,
)
```

**With extra custom fields:**

```ts
export const Accounts: CollectionConfig = withAccountCollection(
  {
    slug: 'accounts',
    admin: {
      defaultColumns: ['issuerName', 'user', 'createdAt'],
      useAsTitle: 'issuerName',
    },
    fields: [
      // Your extra fields are appended after the plugin's base fields
      {
        name: 'lastSignedInAt',
        type: 'date',
        label: 'Last Signed In',
      },
    ],
  },
  Users.slug,
)
```

---

## `deleteLinkedAccounts` Hook

A Payload `CollectionAfterDeleteHook` factory that deletes all Account documents belonging to a User when that User is deleted. This prevents orphaned account records in the Accounts collection.

Source: [`src/collection/hooks.ts`](../src/collection/hooks.ts)

### Signature

```ts
function deleteLinkedAccounts(
  accountsSlug: string,
): CollectionAfterDeleteHook
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `accountsSlug` | `string` | The slug of the Accounts collection to delete from. |

**Returns** a `CollectionAfterDeleteHook` that can be added to the Users collection's `hooks.afterDelete` array.

### Usage

```ts
// src/collections/Users.ts
import type { CollectionConfig } from 'payload'
import { withUsersCollection } from 'payload-auth-plugin/collection'
import { deleteLinkedAccounts } from 'payload-auth-plugin/collection/hooks'
import { Accounts } from './Accounts'

export const Users: CollectionConfig = withUsersCollection({
  slug: 'users',
  fields: [
    // ... your fields
  ],
  hooks: {
    afterDelete: [
      deleteLinkedAccounts(Accounts.slug),
      // You can add more afterDelete hooks here
    ],
  },
})
```

When a User document is deleted (via the Payload admin UI or API), the hook runs `payload.delete({ collection: accountsSlug, where: { user: { equals: userId } } })` to cascade the deletion.

---

## Relationship Diagram

```
┌─────────────────────────────┐
│          Users              │
│  slug: 'users'              │
│                             │
│  id          (string)       │
│  email       (email)        │
│  first_name  (text)         │
│  last_name   (text)         │
│  hashedPassword (text)  ─── plugin fields
│  claims      (json)     ─── plugin fields
│  ...                        │
└──────────────┬──────────────┘
               │ 1
               │
               │ has many
               ▼
┌─────────────────────────────┐
│         Accounts            │
│  slug: 'accounts'           │
│                             │
│  id          (string)       │
│  user        (relationship) │──► Users
│  issuerName  (text)         │  the provider's issuer URL
│  sub         (text)         │  provider user ID
│  access_token (text)        │
│  refresh_token (text)       │
│  passkey     (group)    ─── passkey accounts only
│  ...                        │
└─────────────────────────────┘
```

- One **User** → many **Accounts** (one per provider)
- One **Account** → exactly one **User**

---

## Custom Fields & Access Override

Both `withUsersCollection` and `withAccountCollection` use a **merge-then-override** pattern:

1. Plugin base fields are merged with your fields (users: appended after yours; accounts: prepended before yours).
2. Plugin default `access` rules are applied first, then your `access` keys **overwrite the corresponding defaults per key**. Keys you omit keep the default, so you can override one operation without accidentally opening the others.
3. For a custom `claims` field, your field access keys override the plugin's owner-only read / denied write defaults per key.
4. Plugin default `admin` config is applied first, then your `admin` keys overwrite them.
5. `timestamps: true` is always set on both collections.

This means you only need to specify the keys you want to change — everything else falls back to the plugin's sensible defaults.

```ts
// Only override what you need
export const Users: CollectionConfig = withUsersCollection({
  slug: 'users',
  fields: [{ name: 'role', type: 'text' }],
  access: {
    read: () => true,          // override: allow public reads
    // create / delete / update → remain as plugin defaults
  },
  admin: {
    useAsTitle: 'email',       // override: display email in the admin list title
    // defaultColumns → remains as plugin default (['email'] without a name field)
  },
})
```

---

## See Also

- [Setup Guide](./setup.md) — how to wire up the collections in a real project
- [Configuration](./configuration.md) — `usersCollectionSlug` and `accountsCollectionSlug` options
- [Auth Client](./auth-client.md) — browser-side API for interacting with auth flows