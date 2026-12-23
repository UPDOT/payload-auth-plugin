/**
 * The App plugin is used for authenticating users in the frontent app of the Payload CMS application.
 * It support magic link, password, OAuth, and Passkey based authentications.
 *
 * On top of it, to add additional security it also support 2FA using OTP, and TOTP.
 *
 * The set up is very lean and flexible to tailor the auth process in a specific way.
 *
 * ```ts
 * import {authPlugin} from "payload-auth-plugin";
 *
 * export const plugins = [
 *  authPlugin({
 *    name: "a-unique-name",
 *    usersCollectionSlug: "users-collection-slug",
 *    accountsCollectionSlug: "accounts-collection-slug",
 *    providers:[]
 *  })
 * ]
 *
 * ```
 * @packageDocumentation
 */

import type { Config, Endpoint, Plugin } from "payload"
import type {
  PasswordProviderConfig,
  OAuthProviderConfig,
  PasskeyProviderConfig,
} from "./types.js"
import {
  InvalidServerURL,
  MissingEmailAdapter,
} from "./core/errors/consoleErrors.js"
import {
  getPasswordProvider,
  getOAuthProviders,
  getPasskeyProvider,
} from "./providers/utils.js"
import {
  PasswordAuthEndpointStrategy,
  EndpointsFactory,
  OAuthEndpointStrategy,
  SessionEndpointStrategy,
} from "./core/endpoints.js"
import { formatSlug } from "./core/utils/slug.js"
import { preflightCollectionCheck } from "./core/preflights/collections.js"
import { generateAPIKeysCollection } from "./collection/auto-generates/APIKeys.js"
import { isDefaultUsersCreateAccess } from "./collection/index.js"

/**
 * Adds authentication to the Payload app.
 */
interface PluginOptions {
  /**
   * Enable or disable plugin
   *
   * @default true
   *
   */
  enabled?: boolean | undefined
  /**
   * This name will be used to created endpoints, tokens, and etc.
   * For example, if you want to pass
   */
  name: string

  /**
   *
   * Enable authuentication only-for Admin
   *
   */

  useAdmin?: boolean | undefined

  /**
   * Auth providers supported by the plugin
   *
   */
  providers: (
    | OAuthProviderConfig
    | PasskeyProviderConfig
    | PasswordProviderConfig
  )[]

  /**
   * Users collection slug.
   *
   * The collection to store all the user records.
   *
   */
  usersCollectionSlug: string

  /**
   * User accounts collection slug.
   *
   * The collection to store all the account records thant belongs to a user.
   * Multiple accounts can belong to one user
   *
   */
  accountsCollectionSlug: string

  /**
   * Allow auto signup if user doesn't have an account.
   *
   * @default false
   *
   */
  allowOAuthAutoSignUp?: boolean | undefined

  /**
   * Allow verified provider emails to link to an existing user account.
   *
   * Only providers that explicitly report the address as verified can link.
   * Unless Payload has verified the local user (`auth.verify`), linking removes
   * their password, pending password resets and sessions, because someone else
   * may have registered the address first. With `auth.useSessions` off, tokens
   * issued before linking stay valid until they expire.
   *
   * @default false
   *
   */
  allowVerifiedLink?: boolean | undefined

  /**
   * Path to redirect upon successful signin, signups and etc
   *
   * Example: /dashboard or /admin or /profile
   */
  successRedirectPath: string

  /**
   * Path to redirect upon failed signin, signups and etc.
   *
   * Example: /dashboard or /admin or /profile
   */
  errorRedirectPath: string
}

export const authPlugin =
  (pluginOptions: PluginOptions): Plugin =>
  (incomingConfig: Config): Config => {
    const config = { ...incomingConfig }

    if (pluginOptions.enabled === false) {
      return config
    }

    if (!config.serverURL) {
      throw new InvalidServerURL()
    }

    const {
      usersCollectionSlug,
      accountsCollectionSlug,
      providers,
      allowOAuthAutoSignUp,
      allowVerifiedLink,
      useAdmin,
      successRedirectPath,
      errorRedirectPath,
    } = pluginOptions

    preflightCollectionCheck(
      [usersCollectionSlug, accountsCollectionSlug],
      config.collections,
    )

    const name = formatSlug(pluginOptions.name)

    const oauthProviders = getOAuthProviders(providers)
    const passkeyProvider = getPasskeyProvider(providers)
    const passwordProvider = getPasswordProvider(providers)

    const endpointsFactory = new EndpointsFactory(
      name,
      {
        usersCollection: usersCollectionSlug,
        accountsCollection: accountsCollectionSlug,
      },
      allowOAuthAutoSignUp ?? false,
      !!useAdmin,
      successRedirectPath,
      errorRedirectPath,
    )

    let oauthEndpoints: Endpoint[] = []
    let passwordEndpoints: Endpoint[] = []

    if (Object.keys(oauthProviders).length > 0) {
      endpointsFactory.registerStrategy(
        "oauth",
        new OAuthEndpointStrategy(oauthProviders, allowVerifiedLink ?? false),
      )
      oauthEndpoints = endpointsFactory.createEndpoints("oauth")
    }

    if (passkeyProvider) {
      console.warn(
        `[payload-auth-plugin] Passkey authentication is disabled for plugin "${name}"; passkey routes will not be registered.`,
      )
    }

    if (passwordProvider) {
      if (!config.email) {
        throw new MissingEmailAdapter()
      }
      endpointsFactory.registerStrategy(
        "password",
        new PasswordAuthEndpointStrategy(
          {
            usersCollectionSlug,
          },
          passwordProvider,
        ),
      )
      passwordEndpoints = endpointsFactory.createEndpoints("password")
    }

    endpointsFactory.registerStrategy(
      "session",
      new SessionEndpointStrategy({ usersCollectionSlug }),
    )
    const sessionEndpoints = endpointsFactory.createEndpoints("session")
    const existingCollections = config.collections ?? []
    const adminUserCollectionSlug =
      config.admin?.user ||
      existingCollections.find((collection) => Boolean(collection.auth))
        ?.slug
    const collections = existingCollections.map((collection) => {
      if (
        collection.slug !== usersCollectionSlug ||
        !collection.auth ||
        !isDefaultUsersCreateAccess(collection.access?.create) ||
        adminUserCollectionSlug === usersCollectionSlug ||
        collection.endpoints === false
      ) {
        return collection
      }
      const firstRegisterDenial: Endpoint = {
        path: "/first-register",
        method: "post",
        handler: () =>
          Response.json(
            { message: "Forbidden" },
            { status: 403 },
          ),
      }
      return {
        ...collection,
        endpoints: [firstRegisterDenial, ...(collection.endpoints ?? [])],
      }
    })
    if (!collections.some((collection) => collection.slug === "apiKeys")) {
      collections.push(generateAPIKeysCollection(existingCollections))
    }

    const collision = collections.find(
      (collection) =>
        collection.slug === name || collection.slug === pluginOptions.name,
    )
    if (collision) {
      const renamed = `${name}-auth`
      console.warn(
        `[payload-auth-plugin] Plugin "${pluginOptions.name}" formats to "${name}" and collides with collection "${collision.slug}". Auth routes can return 404. Rename the plugin to e.g. "${renamed}", update each provider callback URL (/api/${renamed}/oauth/callback/{provider}), and use new AuthClient("${renamed}").`,
      )
    }

    const usersConfig = collections.find(
      (collection) => collection.slug === usersCollectionSlug,
    )
    const auth = usersConfig?.auth
    const disabled =
      auth && typeof auth === "object" ? auth.disableLocalStrategy : undefined
    if (disabled && typeof auth === "object") {
      const keepsFields = typeof disabled === "object" && disabled.enableFields
      // Payload refuses its own login cookie for these collections. The plugin's
      // cookie works as long as sessions have a field, or are not stored at all.
      if (pluginOptions.useAdmin) {
        console.warn(
          `[payload-auth-plugin] Collection "${usersCollectionSlug}" sets auth.disableLocalStrategy, and current Payload versions reject admin sessions for such collections. Users will return to the login page after signing in. Remove disableLocalStrategy.`,
        )
      } else if (!keepsFields && auth.useSessions !== false) {
        console.warn(
          `[payload-auth-plugin] Collection "${usersCollectionSlug}" sets auth.disableLocalStrategy, so Payload adds no field to store sessions in. Users will be signed out right after signing in. Remove disableLocalStrategy, or set auth.useSessions to false.`,
        )
      }
    }
    return {
      ...config,
      endpoints: [
        ...(config.endpoints ?? []),
        ...oauthEndpoints,
        ...passwordEndpoints,
        ...sessionEndpoints,
      ],
      collections,
    }
  }
