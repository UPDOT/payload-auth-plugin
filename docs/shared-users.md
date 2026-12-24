# One Users Collection for Admins and Customers

Admins and customers can share one users collection, told apart by a `role` field. Everyone signs in on your frontend, and only admins can open the admin panel.

> **Set the access rules below before you let customers sign up.** Two defaults are unsafe in this setup:
>
> - The plugin treats every user of the admin panel's collection as an admin. Without your own rules, any customer can open the panel and manage other users.
> - Payload lets any signed-in user read and change collections that set no `access`. With a shared collection, that includes your customers. Set `access` on **every** collection and global.

If admins and customers do not need the same account, two collections are safer. See [Multi-app Setup](./setup.md#7-multi-app-setup).

## 1. Write the role checks

```ts
// src/access/roles.ts
import type { PayloadRequest } from 'payload'

const roleOf = (req: PayloadRequest) => (req.user as { role?: string } | null)?.role

export const isAdmin = ({ req }: { req: PayloadRequest }): boolean => roleOf(req) === 'admin'

export const isAdminOrSelf = ({ req }: { req: PayloadRequest }) => {
  if (!req.user) return false
  return isAdmin({ req }) || { id: { equals: req.user.id } }
}
```

## 2. Create the users collection

```ts
// src/collections/Users.ts
import type { CollectionConfig } from 'payload'
import { withUsersCollection } from 'payload-auth-plugin/collection'
import { deleteLinkedAccounts } from 'payload-auth-plugin/collection/hooks'
import { isAdmin, isAdminOrSelf } from '../access/roles'

export const Users: CollectionConfig = withUsersCollection({
  slug: 'users',
  auth: true,
  access: {
    admin: isAdmin, // who can open the admin panel
    create: isAdmin,
    delete: isAdmin,
    read: isAdminOrSelf,
    update: isAdmin,
  },
  fields: [
    { name: 'name', type: 'text' },
    {
      name: 'role',
      type: 'select',
      options: ['admin', 'customer'],
      defaultValue: 'customer',
      required: true,
      access: { create: isAdmin, update: isAdmin },
    },
  ],
  hooks: {
    beforeDelete: [deleteLinkedAccounts('accounts')],
  },
})
```

Sign-up through the plugin still works with `create: isAdmin`, and always creates a customer. The plugin refuses a `role` sent by the sign-up form. Never map a role in [`oauthProfile`](./configuration.md#oauthprofile).

`update: isAdmin` means customers cannot edit their own profile through Payload's API. If you allow it, remember that they can then also change their email address and Payload password there, and keep the `access` rules on `role`.

## 3. Register the plugin once

```ts
// src/payload.config.ts
export default buildConfig({
  admin: { user: 'users' },
  collections: [Users, Accounts /* , ... each with its own access */],
  plugins: [
    authPlugin({
      name: 'app',
      useAdmin: true,
      usersCollectionSlug: 'users',
      accountsCollectionSlug: 'accounts',
      allowOAuthAutoSignUp: true,
      successRedirectPath: '/dashboard',
      errorRedirectPath: '/auth/signin',
      providers: [
        GoogleAuthProvider({
          client_id: process.env.GOOGLE_CLIENT_ID!,
          client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        }),
        PasswordProvider({
          emailTemplates: { forgotPassword: renderForgotPasswordEmail },
          allowAdminSignup: true,
        }),
      ],
    }),
  ],
  // ...
})
```

- `useAdmin: true` makes the plugin use Payload's own session cookie, so one sign-in covers the frontend and the panel.
- `allowAdminSignup: true` allows password sign-up into the panel's collection. Only turn it on with the access rules above.
- `allowOAuthAutoSignUp: true` creates a customer the first time someone signs in with a provider.

Use one client everywhere: `new AuthClient('app')`.

## 4. Create the first admin

New users are customers, so create the first admin yourself, before the site is public:

```ts
// src/scripts/create-admin.ts
import config from '@payload-config'
import { getPayload } from 'payload'

const payload = await getPayload({ config })
await payload.create({
  collection: 'users',
  data: {
    email: process.env.ADMIN_EMAIL!,
    password: process.env.ADMIN_PASSWORD!,
    role: 'admin',
  },
})
process.exit(0)
```

```sh
npx payload run src/scripts/create-admin.ts
```

After that, admins can promote other users in the panel.

A user created this way or in the panel has a Payload password, which works on the panel's login page. To use a password on your frontend sign-in too, they set one through [Forgot Password](./providers/password.md#forgot-password).

## Protect your other collections

```ts
export const Posts: CollectionConfig = {
  slug: 'posts',
  access: {
    read: () => true,
    create: isAdmin,
    update: isAdmin,
    delete: isAdmin,
  },
  // ...
}
```

Before launch, sign in as a customer and check that `/admin` refuses you and that `/api/users` returns only your own user.
