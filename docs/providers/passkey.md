# Passkey Auth Provider

> ⚠️ **Disabled in 0.7.14.** Passkey authentication routes are not registered.

Source: [`src/providers/passkey.ts`](../../src/providers/passkey.ts)

---

## Current Status

`PasskeyAuthProvider()` is still exported so existing configurations can load, but the plugin no longer registers passkey endpoints. When `PasskeyAuthProvider()` is present in `providers`, the plugin logs a warning and skips passkey routes.

- Do not add `PasskeyAuthProvider()` to new configurations.
- Remove `PasskeyAuthProvider()` from existing configurations.
- Existing passkey accounts remain in the Accounts collection, but users cannot sign in with them.
- The browser-side passkey helpers under `payload-auth-plugin/client` should not be used.

Any request to `/api/{name}/passkey/...` returns `404` because no passkey endpoints are registered.

---

## Configuration

Remove the provider from `providers`:

```ts
// Before (passkey routes are disabled)
authPlugin({
  name: 'app',
  usersCollectionSlug: 'users',
  accountsCollectionSlug: 'accounts',
  successRedirectPath: '/dashboard',
  errorRedirectPath: '/auth/signin',
  providers: [PasskeyAuthProvider()],
})
```

```ts
// After
authPlugin({
  name: 'app',
  usersCollectionSlug: 'users',
  accountsCollectionSlug: 'accounts',
  successRedirectPath: '/dashboard',
  errorRedirectPath: '/auth/signin',
  providers: [
    // Use PasswordProvider, OAuth/OIDC providers, or both.
  ],
})
```

---

## Existing Data

The `passkey` group field remains in the Accounts collection schema for compatibility, and existing account rows are not deleted. The plugin does not expose passkey registration or authentication routes.

---

## See Also

- [Providers Overview](./README.md) — all supported providers
- [Password Provider](./password.md) — email and password authentication
- [Collections](../collections.md) — Accounts collection fields
- [Configuration](../configuration.md) — full `authPlugin()` options
