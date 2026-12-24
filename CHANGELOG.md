# Changelog

## 0.8.3

### Patch Changes

- 82587f3: Add a guide for using one users collection for both admins and customers, with the access rules it needs (#74).

## 0.8.2

### Patch Changes

- 34b4de6: Limit wrong guesses when changing a password. Before, someone with a stolen session could try the current password as often as they liked. Wrong tries now count towards the same limit as sign-in (`auth.maxLoginAttempts` and `auth.lockTime`), so they can also lock sign-in for that user until the lock ends. Users collections without Payload `auth`, or with `maxLoginAttempts: 0`, still have no limit.

## 0.8.1

### Patch Changes

- ee2efc5: Add a complete README with a quick start, all options, providers and endpoints. The setup guide no longer shows collections that import each other, and Roblox now has a docs page.

## 0.8.0

This release applies Payload's email verification to OAuth sign-ins, saves provider profile data on your users, and fixes problems found by testing on real PostgreSQL and MongoDB databases. **It has breaking changes, and SQL projects need a database migration.** Follow the [migration guide](https://github.com/UPDOT/payload-auth-plugin/blob/main/docs/migration-0.8.md).

Tested on SQLite, PostgreSQL 17 and MongoDB 7.0, with Payload 3.90.0 and 3.97.0.

### ⬆️ Before You Upgrade

- **Upgrade Payload to 3.90.0 or later.** Earlier versions are no longer supported.
- **On PostgreSQL, edit one line of the generated migration** before you run it. The guide shows which one.
- **Remove duplicate accounts.** The database now allows each provider login only once, through a unique index on `issuerName` and `sub`.
- **If your app uses the `apiKeys` collection, add it to your own config** before you create the migration. The plugin no longer adds it, because it never used it. The unused `verificationCode` field on users is gone too.
- **If your users collection sets `auth.verify`, it now applies to OAuth sign-ins.** Users of providers that confirm the email address, such as Google, are verified at once. New users of other providers, such as GitHub, must click a link in one email first, so you need an email adapter.
- **Move `deleteLinkedAccounts` from `afterDelete` to `beforeDelete`** on your users collection.
- **Update the client and server together.** Sign-ins in progress during the upgrade must be started again.
- **Remove `state`, `nonce` and `redirect_uri` from provider `params`.** They can no longer replace the plugin's own values.
- **Expect an error at startup if sign-in could not work,** for example when an admin users collection has no `auth`. The message says how to fix it. Frontend setups without `auth` keep working.

### ✨ New

- `oauthProfile` saves provider data, such as an avatar URL or a department, on your own user fields (#80, #96, #117).
- `AuthClient` uses the current site's address in the browser when you set no URL, so one build can run in several environments (#138).
- `signin().oauth()` accepts the ID of your own providers, and the provider config types are exported from `payload-auth-plugin/providers` (#136).

### 🔒 Security

- Every OAuth and OIDC sign-in is checked to confirm that it returns to the browser that started it.
- The password attempt limit is exact when several servers share a database.
- A session ends when its user is marked unverified.

### 🐛 Bug Fixes

- Users with linked accounts can be deleted on PostgreSQL and SQLite.
- On MongoDB, more than one unverified user can link a provider account. Before, only the first could.
- Sign-ins with different providers or plugins, for example in two tabs, no longer interfere with each other.
- Saving a session no longer undoes a change made to the user at the same moment.
- `AuthClient.signout()` can be called without arguments.
- Users collections without a `name` field use `email` as their admin title.

### 📝 Documentation

- New [migration guide](https://github.com/UPDOT/payload-auth-plugin/blob/main/docs/migration-0.8.md) for apps on 0.7.x.
- The example app installs and runs again. Its admin panel no longer lets anyone with a Google account sign up as an admin.
- Provider pages show the correct sign-in URL, and the setup guide no longer asks for `PAYLOAD_AUTH_SECRET`, which was never used.

## 0.7.15

This release makes password sign-in respect two Payload security settings that it ignored before. **Everyone using `PasswordProvider` should upgrade.** There is no database migration.

### ⬆️ Before You Upgrade

- **If your users collection sets `auth.verify`,** users who have not verified their email can no longer sign in with a password. Check that verification emails are being delivered first.
- **If your users collection has `auth` turned on,** accounts now lock after too many wrong passwords. Payload's defaults are 5 tries and 10 minutes. Change them with `maxLoginAttempts` and `lockTime`.
- **If your code calls the OAuth callback itself and reads JSON errors,** it now gets a redirect instead.

### 🔒 Security

- Password sign-in follows `maxLoginAttempts` and `lockTime`. A locked account gets the same reply as a wrong password, and completing password recovery unlocks it (#68).
- With `auth.verify` on, unverified users cannot sign in with a password, and `allowAutoSignin` does not sign them in. OAuth sign-in is unchanged.

### 🐛 Bug Fixes

- A failed OAuth sign-in redirects to `errorRedirectPath` with `error` and `message` query parameters, as the docs always said, instead of showing raw JSON. The server log says which setting refused the sign-in.
- The plugin warns at startup when `auth.disableLocalStrategy` makes sign-in impossible (#153).
- The name clash warning also catches names with capital letters, and explains how to fix the 404s (#156).

### 📝 Documentation

- The docs explain when to turn on Payload `auth` and how to set session length and cookies (#144).
- The README and docs links work again (#155).

## 0.7.14

This release fixes several security problems in sign-up, password recovery, sessions, account linking and default collection access. **Everyone should upgrade.** There is no database migration, and the `payload` peer range is still `^3.0.0`.

Tested on SQLite with Payload 3.97.0 and 3.48.0. MongoDB support was checked by reading the adapter's source, not by running it.

### ⬆️ Before You Upgrade

- **Set your own access rules if you relied on the defaults.** See "Default access" below.
- **List your custom sign-up fields.** `userInfo` accepts only `name`, `firstName`, `lastName`, `first_name`, `last_name` and `displayName`. If you send anything else, set `PasswordProvider({ signupFields: [...] })`. Your list replaces the default one.
- **Update password recovery emails.** The code is now a 43-character token, valid for 15 minutes and usable once. Send it as a link with the token in the URL fragment (`#code=...`), remove it from the address bar on load, and submit `{ code, password }`. Codes sent before the upgrade stop working.
- **Update `resetPassword()` calls.** It now takes `{ email, currentPassword, newPassword }` and only changes the signed-in user's own password.
- **Expect some users to sign in again.** Tokens that last longer than your `tokenExpiration` are rejected. If other services accept your Payload tokens, consider rotating `PAYLOAD_SECRET`.
- **Review existing users for roles or values they should not have.** Earlier versions accepted any profile field at sign-up.
- **Remove `PasskeyAuthProvider`.** Passkeys are disabled in this release, and existing passkey accounts cannot sign in.
- **Check for a name clash.** If the plugin warns that its `name` matches a collection slug, rename the plugin and update your provider callback URLs and client.
- **Microsoft Entra accounts with an old issuer URL (#143)** no longer match. See [Microsoft Entra](https://github.com/UPDOT/payload-auth-plugin/blob/main/docs/providers/microsoft-entra.md#upgrading-from-old-issuer-urls).

### 🔒 Security

- **Default access:** users can read only their own record, and only users of the admin panel collection can manage other users. The accounts and generated `apiKeys` collections are closed to everyone, admins included. Access rules you set replace the defaults key by key.
- **Sign-up:** unlisted, nested and reserved fields are refused with `400`. Sign-up into the admin panel collection is refused with `403` unless you set `allowAdminSignup: true`.
- **Password recovery:** tokens are random, stored only as a hash and single use, with at most one email a minute.
- **Account linking:** an OAuth login no longer attaches to an existing user just because the email matches. Set `allowVerifiedLink: true` to allow it when the provider confirms the email is verified.
- **OAuth accounts** are matched by provider and subject together, so the same ID from two providers cannot be mixed up.
- **Sessions:** session routes check that the user and the stored session still exist. Signing out ends that session, and changing or recovering a password ends all of them. With `auth.useSessions: false`, tokens already issued stay valid until they expire.
- **Claims** are readable only by the user they belong to, unless you set your own access on the `claims` field.
- **Sign-in and forgot-password** no longer reveal whether an email has an account.

### 🐛 Bug Fixes

- Password sign-in and password changes work again.
- Sessions work on Payload 3.90 and later (#160).
- Session lifetime follows `auth.tokenExpiration` (#154), and cookies follow your collection's cookie settings.
- Sessions created by OAuth sign-in work with the session routes.
- OAuth sign-in no longer locks up when database transactions are on, and failures roll back cleanly.
- OAuth claims are saved again and available on `req.user` (#161).
- GitHub sign-in works and saves the avatar. Discord sign-in works for users without an avatar.
- Additional scopes are applied to OAuth2 providers.
- Several plugin instances can be used together.
- The package's TypeScript types resolve correctly.

### 📝 Other Behaviour Changes

- OAuth sign-up runs your collection's validation and hooks, so it fails if a required field is missing from the provider's data.
- New GitHub users with a private email cannot sign up. Existing ones can still sign in.
- Sign-in with an unknown email returns `400` instead of `404`, and forgot-password always returns `201`.
- Refreshing a session extends it and keeps your `saveToJWT` fields up to date.
- GitHub, Facebook, Atlassian and Apple's OAuth2 provider never confirm that an email is verified, so they cannot use `allowVerifiedLink`.
- Linking removes the existing password, pending resets and sessions unless Payload has verified that user's email. It needs a database with transaction support.

### 🙏 Thanks

@ahmad-firearmland (#160), @smakman (#154), @FredDeadRedemption (#161) and @ligong (#158).

## [0.7.13] - 2026-05-18

### 🐛 Bug Fixes

- Use transactions for db ops

## [0.7.12] - 2026-05-11

### 🚀 Features

- Support saveToJWT

### ⚙️ Miscellaneous Tasks

- Release v0.7.12

## [0.7.11] - 2026-05-09

### 🚀 Features

- Adds account based user creation

### ⚙️ Miscellaneous Tasks

- Release v0.7.11
- Release v0.7.11

## [0.7.10] - 2026-05-07

### 🚀 Features

- Custom email support

### ⚙️ Miscellaneous Tasks

- Release 0.7.10

## [0.7.9] - 2026-05-04

### 🐛 Bug Fixes

- Use payload updat function

### ⚙️ Miscellaneous Tasks

- Release v0.7.9

## [0.7.8] - 2026-05-03

### 🐛 Bug Fixes

- Provider name typo

### ⚙️ Miscellaneous Tasks

- Release v0.7.8

## [0.7.7] - 2026-05-03

### 🚀 Features

- Api key
- Adds robolox auth provider
- Adds robolox auth provider
- Updates build process

### 🐛 Bug Fixes

- Hide confidential fields

### ⚙️ Miscellaneous Tasks

- Release v0.7.7

## [0.7.6] - 2026-02-22

### 🐛 Bug Fixes

- Peer deps

### ⚙️ Miscellaneous Tasks

- Release v0.7.6

## [0.7.5] - 2026-02-21

### 🚀 Features

- _(oauth)_ Add support for additional scope in oauth flow
- _(oauth)_ Add additionalScope parameter to OAuthHandlers
- _(oauth)_ Add refresh_token and expires_in fields to oauth flow
- Added claims to users
- Using ciamlogin.com instead of .microsoftonline.com as the latter only supports work and school accounts. Microsoft Entra uses ciamlogin.com for everything

### 🐛 Bug Fixes

- _(password)_ Correct typo in variable name isVerified
- Add support for payload auth cookie settings to be added to the token.
- Missing claims:w

### ⚙️ Miscellaneous Tasks

- Release v0.7.4
- Added Microsoft example
- Added support for postgres in example
- Deleted examples/with-website/start_db.sh
- Cleanup
- Cleanup
- Release v0.7.5

## [0.7.4] - 2025-07-19

### 🚀 Features

- Add access_token support for oauth authentication

### 🐛 Bug Fixes

- Include name in user creation data for OAuth auto sign-up
- Make use of sessions

### ⚙️ Miscellaneous Tasks

- Update example

## [0.7.3] - 2025-06-27

### 🚀 Features

- Adds option to override the default scope

### 🐛 Bug Fixes

- Update success redirection URL to use server configuration
- Use lower cased email
- Type

### ⚙️ Miscellaneous Tasks

- Release v0.7.2
- Prepare 0.7.3

## [0.7.2] - 2025-06-23

### 🐛 Bug Fixes

- Error type
- Updates validation pattern
- Updates validation pattern

### 📚 Documentation

- Updated jsdoc

## [0.7.1] - 2025-06-15

### 🐛 Bug Fixes

- Changes redirection to function call

### ⚙️ Miscellaneous Tasks

- Release v0.7.0
- Env
- Release v0.7.1

## [0.7.0] - 2025-06-15

### 🚀 Features

- Auth plugin config and session
- Oauth new response
- Pass metadata
- Add Okta ODIC support
- Adds oauth options
- Adds password template flow
- Adds signout

### 🐛 Bug Fixes

- Shift session
- Rm auth strategy
- Merge clients
- Merge config
- Change status code
- Oauth response
- Add password on auto signup
- Check collection auth
- Fields
- Expire
- Use hook
- Oauth flow
- ClientOrigin
- Session client origin name
- Use redirections
- Collection config
- Password
- Password
- Password
- Ssr session
- Client session
- Render type
- Client config
- Client config

### 💼 Other

- Rename field
- Change option name
- Use redirect only

### ⚙️ Miscellaneous Tasks

- Cleanup
- Cleanup
- Example
- Fix config
- Fix collection
- Custom route and view
- Cleanup
- Send success
- Rm lock
- Cleanup
- Updated env
- Ui
- Fmt

## [0.6.4] - 2025-03-21

### 🐛 Bug Fixes

- Make calls async

### ⚙️ Miscellaneous Tasks

- Release
- Logs

## [0.6.3] - 2025-03-21

### 🐛 Bug Fixes

- Oauth workflow

### ⚙️ Miscellaneous Tasks

- Release
- Logs

## [0.6.2] - 2025-03-20

### 🐛 Bug Fixes

- Typo
- Docs and typos
- Dynamic user slug

### ⚙️ Miscellaneous Tasks

- Logs
- Release

## [0.6.1] - 2025-03-20

### 🚀 Features

- Example

### 🐛 Bug Fixes

- Make fields optional
- Dynamic user slug
- Rm example

### ⚙️ Miscellaneous Tasks

- Cleanup
- Use plugin
- Release

## [0.6.0] - 2025-03-17

### 🚀 Features

- App plugin
- Updated endpoint strategy
- Use new endpoint strategy
- New provider utils
- Adds endpoints
- Cli
- All the basic implementations
- Deps installer
- Create accounts collection
- Admin plugin init process
- Added instruction
- Collection process
- All init process
- Local config
- Transform plugin
- Adds transform plugin
- Update imports
- Sub-cmd
- Slugifier
- App session
- Updates client func
- Updates client func
- Oauth session
- Collections preflight
- New error kind
- New exceptions
- New callbacks
- OnSuccess payload updates
- Creds signin
- Adding JumpCloud provider
- Add support for `client_secret_basic` client auth type.
- New error type
- Session for app
- Oaut app session
- Adds redirection util
- Adds refresh lops
- Signup
- Signup
- Error
- Pw util
- Cred signin
- Password recovery
- Twitch provider
- Collections and hooks
- Current user session

### 🐛 Bug Fixes

- Add support for non standard api path in signin function
- Make executable
- Rm collection setup
- Spinner
- Use consola
- Use new looger
- Path join
- Update const
- Message
- Type
- Params
- Adds missing property
- Adds missing forward slash
- Use plugin type
- Callback
- Use inbuilt error
- Base implementation
- Client config
- Bug where none utc times would cause the cookie to not be set by browsers
- Provider config
- Signin options
- Preflight collections
- Env preflight
- Use secrets
- Rm search params
- Use jose
- Session creations
- Refresh process
- Rm baseURL opts
- Rm dependency
- Error response
- Export cred provider
- Session response
- Env
- Signin
- Output
- Adds callback
- Refresh response
- Missing file
- Args
- Rename to password
- Rename to password
- Verification
- Config
- Response updates
- Config

### 💼 Other

- File and func name
- Move files
- Moves cli to its own repository
- Password reset

### 📚 Documentation

- Updates JSDoc
- Provider doc
- Updated

### ⚙️ Miscellaneous Tasks

- Type changes
- Type changes
- Type changes
- Cleanup
- Setup workspace
- Dep updated
- Changes scripts
- Fmt
- Script updates
- Fix cli meta
- Comments
- Cleanup
- Scripts updated
- Script
- Cleanup
- Cleanup
- Cleanup
- Fmt
- Converts to arrow func.
- Rename var
- Info
- User arrow func
- Cleanup
- Format
- New keyword
- Release
- Change log created

## [0.5.8] - 2025-02-10

### 🐛 Bug Fixes

- Export types

### ⚙️ Miscellaneous Tasks

- Release v0.5.8
- Release v0.5.8

## [0.5.7] - 2025-02-09

### 🐛 Bug Fixes

- Ownership
- Force lowercased emails
- Type name

### 📚 Documentation

- Updates

## [0.5.6] - 2025-01-28

### 🐛 Bug Fixes

- Pass response mode param
- Use params

### ⚙️ Miscellaneous Tasks

- Release v0.5.6
- Update changelogs

## [0.5.5] - 2025-01-23

### ⚙️ Miscellaneous Tasks

- Release v0.5.5
- Release logs

## [0.5.4] - 2025-01-23

### 🐛 Bug Fixes

- Use UTC

### 💼 Other

- Format code

### ⚙️ Miscellaneous Tasks

- Update changelog
- Changes keyword
- Release v0.5.4
- Fix script
- Release logs

## [0.5.3] - 2025-01-21

### 🐛 Bug Fixes

- Client secret is not always required

### 💼 Other

- File name

### ⚙️ Miscellaneous Tasks

- Release v0.5.2
- Adds changelog conf
- Adds provider names
- Bump version

## [0.5.2] - 2025-01-21

### 📚 Documentation

- Update docs

### ⚙️ Miscellaneous Tasks

- Release v0.5.1

## [0.5.1] - 2025-01-18

### 🚀 Features

- Update package config to use bun
- Changeset

### 🐛 Bug Fixes

- Update exports

### 💼 Other

- Format code
- Format code

## [0.5.0] - 2025-01-18

### 🚀 Features

- Allow user signup
- Passkey registration
- Adds passkey provider
- Adds missing browser deps
- New error type
- Allow availabel providers
- Passkey provider
- Client side for passkey
- New err
- Update protocols
- New hash logic
- New account fields
- New error
- Passkey reg
- Passkey auth flow
- Apple auth
- Last setup
- Supports both alg from Apple
- Add successPath config option

### 🐛 Bug Fixes

- Rm app config
- Endpoints config
- Rm status code and imporve message
- Rm use config server URL
- Use email
- Update types
- Field name
- Hashin logic
- Redirect URL
- Signin method
- Rm nextjs and react
- Redirection
- Update to v0.5.0
- Use cutom success path
- Added type and keywords
- Create user password
- Allow user signup using passkey
- Update access
- Rm custom cookie parser

### 💼 Other

- Rename route
- Cleanup
- Updated dir
- Console error file
- Update naming conventions
- Passkey methods

### 📚 Documentation

- Update doc
- Update readme

### ⚙️ Miscellaneous Tasks

- Dep updates
- Cleanup
- Fmt
- Cleanup
- Rm unused scripts
- Cleanup
- Added keywords
- Release v0.5.0

## [0.4.3] - 2025-01-01

### 🐛 Bug Fixes

- Version

### ⚙️ Miscellaneous Tasks

- Release v0.4.3

## [0.4.2] - 2025-01-01

### 📚 Documentation

- Updated
- Updated

### ⚙️ Miscellaneous Tasks

- Release v0.4.2

## [0.4.1] - 2024-12-31

### 🚀 Features

- Adds auth0 provider
- Adds auth0 provider
- Update example
- Adds cognito provider
- Keycloak
- Updates account options

### 🐛 Bug Fixes

- Issuer url
- Use slug from config
- Type
- Format

### 💼 Other

- Re-organize

### ⚙️ Miscellaneous Tasks

- Cleanup
- Bump version
- Bump version
- Add missing type
- Rm examples dir
- Rm type
- Enable publish
- Release v0.4.1

## [0.4.0] - 2024-11-29

### 🚀 Features

- Updates error handling
- New implementation
- Adds check for base url in env

### 🐛 Bug Fixes

- Create base type and rm error type
- Update implementation
- Remove cookies

### ⚙️ Miscellaneous Tasks

- Bump
- Update doc
- Release v0.4.0

## [0.3.2] - 2024-09-24

### ⚙️ Miscellaneous Tasks

- Release v0.3.2
- Fix change
- Release v0.3.2

## [0.3.1] - 2024-09-24

### ⚙️ Miscellaneous Tasks

- Release v0.3.1

## [0.3.0] - 2024-09-24

### 🚀 Features

- Adds facebook provider
- Adds slack provider
- Update export
- Adds client functions
- Update build conf

### 🐛 Bug Fixes

- Ignore example files
- Replace next cookies with header cookies
- Dev script
- Adds missing payload ui
- Update to support importMap
- Issuer type
- Issuer type
- Build outputs
- Spin up latest payload example app
- Issuer type
- Add root
- Rm async
- Error handling
- Rm jsx components
- Export
- Updates example

### 📚 Documentation

- Update providers
- Adds contributing guide
- Adds contributing guide
- Adds local env instruction
- Adds instructions to run the example app

### ⚙️ Miscellaneous Tasks

- Update deps
- Update deps and scripts
- Cleanup
- Release v0.2.1
- Release v0.3.0
- Release v0.3.0

## [0.2.0] - 2024-07-26

### 🚀 Features

- Add package meta data
- Github provider
- Delegate protocol auth, cb and session
- Adds new providers
- Add auth components
- Provider integrations
- Update ts config and clinet implementation
- Add error redirections
- Adds bundler config
- Release
- Beta release conf
- Beta workflow
- Adds example app
- Adds discord
- Adds providers

### 🐛 Bug Fixes

- Use oidc conventions
- Cookie read
- Use user provided scope
- PackageManager version
- Plugin version
- Payload dep mismatch
- Use dynamic path and use algorthim specific config
- Use dynamic path and use algorthim specific config
- Missing types
- Add generic provider type
- Typow
- Syntax
- Exports
- Cleanup URL
- Form action
- Payload breaking changes
- Changes package manager and adds esbuild
- Changes css import strategy
- Plugin param type
- Changes action event and node version
- Package manager
- Install package manager
- Css path
- Missing deps
- Changes access
- Error format
- Margin
- Duplicate scripts
- Config
- Conf
- Conf
- Conf
- Registry
- Missing step
- Workflow trigger
- Changes provider types and adds profile callback
- Button spacing

### 💼 Other

- Endpoints
- Rename files

### 📚 Documentation

- Provider updates
- Add alert
- Update roadmap
- Update doc
- Add content
- Update provider setup
- Missing usage
- Update

### ⚙️ Miscellaneous Tasks

- Updated readme
- Update deps
- Cleanup
- Cleanup
- Adds guide and basic information
- Cleanup
- Config update
- Add metadata
- Cleanup
- Cleanup
- Cleanup
- Rename package
- Rename package
- Change versioning
- Change versioning
- Version updated
- Rm beta script
- Update workflow
- Cleanup
- Update workflow
- Rm paackage type
- Cleanup
- Release v0.2.0

<!-- generated by git-cliff -->
