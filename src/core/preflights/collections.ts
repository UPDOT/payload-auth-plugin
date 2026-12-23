import { CollectionConfig } from "payload"
import {
  InvalidCollectionSlug,
  MissingCollections,
} from "../errors/consoleErrors.js"

export function preflightCollectionCheck(
  slugs: string[],
  collections: CollectionConfig[] | undefined,
) {
  if (!collections?.length) {
    throw new MissingCollections()
  }
  slugs.forEach((slug) => {
    if (!collections.some((c) => c.slug === slug)) {
      throw new InvalidCollectionSlug()
    }
  })
  return
}

export function preflightPluginNameCheck(
  typedName: string,
  formattedName: string,
  collections: CollectionConfig[],
) {
  const collision = collections.find(
    (collection) =>
      collection.slug === formattedName || collection.slug === typedName,
  )
  if (!collision) return
  const renamed = `${formattedName}-auth`
  throw new Error(
    `Plugin "${typedName}" formats to "${formattedName}" and collides with collection "${collision.slug}". Auth routes can return 404. Rename the plugin to e.g. "${renamed}", update each provider callback URL (/api/${renamed}/oauth/callback/{provider}), and use new AuthClient("${renamed}").`,
  )
}

export function preflightAuthCheck(
  usersCollectionSlug: string,
  usersCollection: CollectionConfig | undefined,
  useAdmin: boolean,
) {
  const auth = usersCollection?.auth
  if (useAdmin) {
    if (!auth) {
      throw new Error(
        `Collection "${usersCollectionSlug}" has no auth enabled, and useAdmin requires auth for admin sessions. Enable auth on the collection.`,
      )
    }
    if (typeof auth === "object" && auth.disableLocalStrategy) {
      throw new Error(
        `Collection "${usersCollectionSlug}" sets auth.disableLocalStrategy, and current Payload versions reject admin sessions for such collections. Users will return to the login page after signing in. Remove disableLocalStrategy.`,
      )
    }
    return
  }
  if (!auth || typeof auth !== "object") return
  const disabled = auth.disableLocalStrategy
  if (!disabled) return
  const keepsFields =
    typeof disabled === "object" && Boolean(disabled.enableFields)
  // Payload refuses its own login cookie for these collections. The plugin's
  // cookie works as long as sessions have a field, or are not stored at all.
  if (!keepsFields && auth.useSessions !== false) {
    throw new Error(
      `Collection "${usersCollectionSlug}" sets auth.disableLocalStrategy, so Payload adds no field to store sessions in. Users will be signed out right after signing in. Remove disableLocalStrategy, or set auth.useSessions to false.`,
    )
  }
}
