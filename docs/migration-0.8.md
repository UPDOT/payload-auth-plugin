# Migrate to 0.8.0

This guide is for apps on 0.7.x. Do the first section for every upgrade, then read the "Only if" sections that apply.

## Do this for every upgrade

1. Back up your database. Try the upgrade on a copy first.
2. Upgrade `payload` and all `@payloadcms/*` packages together to `3.90.0` or later.
3. [Check for duplicate accounts](#check-for-duplicate-accounts).
4. If your app uses the `apiKeys` collection, [add it to your config](#only-if-your-app-uses-the-apikeys-collection) now. Otherwise the next step drops the table.
5. On SQL databases, create a Payload migration, read the generated SQL, then run it:

   ```sh
   payload migrate:create
   payload migrate
   ```

   - If `migrate:create` asks whether a column was created or renamed, always choose **create column**. `verification_code` was removed, not renamed.
   - **PostgreSQL only:** the generated migration fails with `constraint "payload_locked_documents_rels_api_keys_fk" does not exist`. Before you run it, open the new file and add `IF EXISTS` to that line. Skip this if you kept the `apiKeys` collection.

     ```sql
     ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_api_keys_fk";
     ```

   The migration adds the unique account index and drops the `verification_code` column from users, which nothing used. Your forgot-password email template still receives `{ verificationCode }`.
6. Deploy the server and the client (`AuthClient`) together. Users who are in the middle of signing in must start again.

## Check for duplicate accounts

The accounts collection now has a unique index on `issuerName` and `sub`, so one provider login can belong to only one user. The database cannot create the index while duplicates exist.

In these queries, replace `accounts` with the name of your table or collection.

SQL:

```sql
SELECT issuer_name, sub, COUNT(*) AS copies
FROM accounts
WHERE issuer_name IS NOT NULL AND sub IS NOT NULL
GROUP BY issuer_name, sub
HAVING COUNT(*) > 1;
```

MongoDB, where rows that miss both values also count as duplicates of each other:

```js
db.accounts.aggregate([
  {
    $group: {
      _id: { issuerName: "$issuerName", sub: "$sub" },
      copies: { $sum: 1 },
    },
  },
  { $match: { copies: { $gt: 1 } } },
])
```

For each result, find out which user owns the provider login, keep that row and delete the others. A matching email address alone does not prove ownership.

## Only if your app uses the `apiKeys` collection

The plugin created this collection but never used it, and no longer adds it. To keep your data, add it to `collections` in your Payload config:

```ts
{
  slug: "apiKeys",
  access: {
    admin: () => false,
    create: () => false,
    delete: () => false,
    read: () => false,
    update: () => false,
  },
  fields: [
    {
      name: "collections",
      type: "array",
      fields: [
        {
          name: "collection",
          type: "select",
          // The slugs of all your other collections
          options: ["users", "accounts"],
        },
      ],
    },
  ],
}
```

## Only if you use the `deleteLinkedAccounts` hook

On your users collection, move `deleteLinkedAccounts(...)` from `afterDelete` to `beforeDelete`. On PostgreSQL and SQLite, users with linked accounts could not be deleted before.

## Only if a provider sets `params`

Remove security values from provider `params`. The plugin sets these itself, so values left in `params` are overwritten:

- `client_id`
- `redirect_uri`
- `response_type`
- `code_challenge`
- `code_challenge_method`
- `state`
- `nonce` (OIDC providers)

`scope` still works in `params`: it replaces the provider's default scope. A scope passed to `signin(additionalScope)` is appended.

## Only if the app fails to start

The plugin now stops at startup when sign-in cannot work. Fix the reported error:

| Error | Fix |
|---|---|
| `Collection "<slug>" has no auth enabled, and useAdmin requires auth for admin sessions. Enable auth on the collection.` | Turn on `auth` for the admin users collection. |
| `Collection "<slug>" sets auth.disableLocalStrategy, and current Payload versions reject admin sessions for such collections. Users will return to the login page after signing in. Remove disableLocalStrategy.` | Remove `disableLocalStrategy` from the admin users collection. |
| `Collection "<slug>" sets auth.disableLocalStrategy, so Payload adds no field to store sessions in. Users will be signed out right after signing in. Remove disableLocalStrategy, or set auth.useSessions to false.` | For a frontend plugin, remove `disableLocalStrategy`, set `auth.useSessions: false`, or set `disableLocalStrategy: { enableFields: true }`. |
| `Plugin "<name>" formats to "<formatted>" and collides with collection "<slug>". Auth routes can return 404. Rename the plugin to e.g. "<formatted>-auth", update each provider callback URL (/api/<formatted>-auth/oauth/callback/{provider}), and use new AuthClient("<formatted>-auth").` | Rename the plugin as suggested. Update its callback URLs and the `AuthClient` name. |
| ``oauthProfile needs a `fields` array and a `map` function.`` | Pass both `fields` and `map`. |
| `oauthProfile field "<field>" ...` (is reserved / is not a top-level field / is hidden / is virtual / has a type that cannot hold a single value / must hold a single value) | Map only top-level, visible, stored, single-value fields. Do not map roles or permissions. |

Frontend plugins whose users collection has no `auth` still work.

## Only if `auth.verify` is on

`auth.verify` now also applies to OAuth sign-ins.

- Providers that confirm the email address, such as Google, verify new users at once.
- Users of providers that do not confirm it, such as GitHub, must click the link in one verification email and then sign in again.
- Existing users marked `_verified: false` follow the same rules at their next OAuth sign-in. If a linked provider such as Google confirms their address, they become verified, but their old password and sessions stop working.
- A working Payload email adapter is required. Without it, users who need the email can never sign in. For a frontend app, set `auth.verify.generateEmailHTML` so the link opens your app, not the admin panel.
- Providers with `emailDomain` cannot sign up new users, because a generated address cannot be confirmed.
- Users with no `_verified` value are not blocked by the plugin, but Payload's own session check rejects them. Set `_verified: true` for accounts the app trusts.

See [Email Verification with OAuth](./providers/README.md#email-verification-with-oauth).

## Only if you want the new options

- `oauthProfile` saves provider data, such as an avatar URL, on your own user fields at sign-up. See [Configuration — oauthProfile](./configuration.md#oauthprofile).
- `AuthClient` works without a base URL in the browser. It uses `window.location.origin` when neither `payloadBaseURL` nor `NEXT_PUBLIC_PAYLOAD_AUTH_URL` is set. On the server one of those is still required.
- `signin().oauth()` accepts the ID of your own providers. The ID may contain only letters, digits and `-`, `.`, `_` or `~`; empty, `.`, `..` and other values throw `InvalidProvider`.

## Check after upgrading

- OAuth sign-in
- Password sign-in
- Password recovery
- Sign-out
- Admin sign-in
