import type {
  Access,
  CollectionConfig,
  Field,
  FieldAccess,
  PayloadRequest,
} from "payload"
import { MissingCollectionSlug } from "../core/errors/consoleErrors.js"

const denyAccess: Access = () => false

const hasPresentId = (req: PayloadRequest): boolean => {
  const user = req.user as { id?: unknown } | null | undefined
  return user?.id !== undefined && user?.id !== null
}

/**
 * Users of the collection that signs in to the admin panel keep full access,
 * including to separate frontend users collections.
 */
const isAdminCollectionUser = (req: PayloadRequest): boolean => {
  const user = req.user as { collection?: string } | null | undefined
  return (
    Boolean(user?.collection) &&
    user?.collection === req.payload.config.admin.user &&
    hasPresentId(req)
  )
}

/**
 * Marks the default access function so that config assembly can tell whether the
 * caller supplied their own. The marker is a registered symbol on the function,
 * not module state: each package entry point is bundled separately.
 */
const DEFAULT_ACCESS = Symbol.for("payload-auth-plugin.defaultUsersAccess")

const adminOnlyAccess: Access = Object.assign(
  (({ req }) => isAdminCollectionUser(req)) as Access,
  { [DEFAULT_ACCESS]: true },
)

export const isDefaultUsersCreateAccess = (
  access: Access | undefined,
): boolean => Boolean(access && DEFAULT_ACCESS in access)

const createDefaultUsersReadAccess = (slug: string): Access => ({ req }) => {
  if (isAdminCollectionUser(req)) {
    return true
  }
  const user = req.user as
    | { id?: unknown; collection?: string }
    | null
    | undefined
  if (user?.collection === slug && hasPresentId(req)) {
    return { id: { equals: user?.id } }
  }
  return false
}

const usersAdminAccess = ({ req }: { req: PayloadRequest }): boolean =>
  isAdminCollectionUser(req)

const mergeAccess = (
  defaults: NonNullable<CollectionConfig["access"]>,
  incoming: CollectionConfig["access"] | undefined,
): NonNullable<CollectionConfig["access"]> => {
  const access: Record<string, unknown> = { ...defaults }
  for (const [key, value] of Object.entries(incoming ?? {})) {
    if (value !== undefined) {
      access[key] = value
    }
  }
  return access as NonNullable<CollectionConfig["access"]>
}

/**
 * A higher order function that takes the collection config for the argument
 * @param incomingCollection
 * @returns {CollectionConfig}
 */
// Rows, collapsibles and unnamed groups or tabs do not nest their fields' data.
const hasTopLevelName = (fields: any[]): boolean =>
  fields.some((field) =>
    field.name
      ? field.name === "name"
      : hasTopLevelName([...(field.fields ?? []), ...(field.tabs ?? [])]),
  )

export const withUsersCollection = (
  incomingCollection: Omit<CollectionConfig, "fields"> & {
    fields?: Field[] | undefined
  },
): CollectionConfig => {
  if (!incomingCollection.slug) {
    throw new MissingCollectionSlug()
  }

  if (incomingCollection.auth) {
  }

  const collectionConfig: CollectionConfig = {
    ...incomingCollection,
    fields: [],
  }

  const baseFields: Field[] = [
    {
      name: "hashedPassword",
      type: "text",
      unique: true,
      hidden: true,
    },
    {
      name: "hashSalt",
      type: "text",
      unique: true,
      hidden: true,
    },
    {
      name: "hashIterations",
      type: "number",
      hidden: true,
    },
    {
      name: "verificationCode",
      label: "Verification Code",
      type: "text",
      hidden: true,
      unique: true,
    },
    {
      name: "verificationHash",
      label: "Verification Hash",
      type: "text",
      hidden: true,
    },
    {
      name: "verificationTokenExpire",
      label: "Verification Token Expire",
      type: "number",
      hidden: true,
    },
    {
      name: "verificationKind",
      label: "Verification Kind",
      type: "text",
      hidden: true,
    },
  ]
  const hasCustomClaims = incomingCollection.fields?.some(
    (field) =>
      "name" in field && (field as { name?: unknown }).name === "claims",
  )
  const claimsAccess: {
    read: FieldAccess
    create: FieldAccess
    update: FieldAccess
  } = {
    read: ({ id, doc, req }) => {
      if (!hasPresentId(req)) {
        return false
      }
      const user = req.user as
        | { id?: string | number; collection?: string }
        | null
        | undefined
      return (
        user?.collection === incomingCollection.slug &&
        user?.id === (id ?? doc?.id)
      )
    },
    create: () => false,
    update: () => false,
  }
  if (!hasCustomClaims) {
    baseFields.push({
      name: "claims",
      label: "Claims",
      type: "json",
      access: claimsAccess,
    })
  }
  if (!incomingCollection.fields?.find((field) => field.type === "email")) {
    baseFields.push({
      name: "email",
      type: "email",
      unique: true,
      required: true,
    })
  }

  const incomingFields = (incomingCollection.fields ?? []).map((field) => {
    if (
      !(
        "name" in field &&
        (field as { name?: unknown }).name === "claims"
      )
    ) {
      return field
    }
    const existingAccess =
      "access" in field && field.access && typeof field.access === "object"
        ? (field.access as Record<string, unknown>)
        : {}
    const access: Record<string, unknown> = { ...claimsAccess }
    for (const [key, value] of Object.entries(existingAccess)) {
      if (value !== undefined) {
        access[key] = value
      }
    }
    return { ...field, access } as Field
  })
  collectionConfig.fields = [...incomingFields, ...baseFields]
  const usersSlug = incomingCollection.slug
  collectionConfig.access = mergeAccess(
    {
      admin: usersAdminAccess,
      create: adminOnlyAccess,
      delete: adminOnlyAccess,
      read: createDefaultUsersReadAccess(usersSlug),
      readVersions: denyAccess,
      unlock: denyAccess,
      update: adminOnlyAccess,
    },
    incomingCollection.access,
  )
  const hasNameField = hasTopLevelName(incomingCollection.fields ?? [])
  collectionConfig.admin = {
    defaultColumns: hasNameField ? ["name", "email"] : ["email"],
    useAsTitle: hasNameField ? "name" : "email",
    ...incomingCollection.admin,
  }
  collectionConfig.timestamps = true

  return collectionConfig
}

/**
 * A higher order function that takes the collection config and a Users collection slug for the arguments
 * @param incomingCollection
 * @param userCollectionSlug
 * @returns {CollectionConfig}
 */
export const withAccountCollection = (
  incomingCollection: Omit<CollectionConfig, "fields"> & {
    fields?: Field[] | undefined
  },
  usersCollectionSlug: string,
): CollectionConfig => {
  if (!incomingCollection.slug) {
    throw new MissingCollectionSlug()
  }

  const collectionConfig: CollectionConfig = {
    ...incomingCollection,
    fields: [],
  }

  const baseFields: Field[] = [
    {
      name: "name",
      type: "text",
    },
    {
      name: "picture",
      type: "text",
    },
    {
      name: "user",
      type: "relationship",
      relationTo: usersCollectionSlug,
      hasMany: false,
      required: true,
      label: "User",
    },
    {
      name: "issuerName",
      type: "text",
      required: true,
      label: "Issuer Name",
    },
    {
      name: "scope",
      type: "text",
    },
    {
      name: "sub",
      type: "text",
      required: true,
    },
    {
      name: "access_token",
      type: "text",
    },
    {
      name: "refresh_token",
      type: "text",
    },
    {
      name: "expires_in",
      type: "number",
    },
    {
      name: "passkey",
      type: "group",
      fields: [
        {
          name: "credentialId",
          type: "text",
          required: true,
        },
        {
          name: "publicKey",
          type: "json",
          required: true,
        },
        {
          name: "counter",
          type: "number",
          required: true,
        },
        {
          name: "transports",
          type: "json",
          required: true,
        },
        {
          name: "deviceType",
          type: "text",
          required: true,
        },
        {
          name: "backedUp",
          type: "checkbox",
          required: true,
        },
      ],
      admin: {
        condition: (_data, peerData) => {
          if (peerData.issuerName === "Passkey") {
            return true
          }
          return false
        },
      },
    },
  ]

  collectionConfig.fields = [
    ...baseFields,
    ...(incomingCollection.fields ?? []),
  ]

  collectionConfig.access = mergeAccess(
    {
      admin: () => false,
      read: denyAccess,
      create: denyAccess,
      update: denyAccess,
      delete: denyAccess,
      readVersions: denyAccess,
      unlock: denyAccess,
    },
    incomingCollection.access,
  )
  collectionConfig.admin = {
    defaultColumns: ["issuerName", "scope", "user"],
    useAsTitle: "id",
    ...incomingCollection.admin,
  }
  const incomingIndexes = incomingCollection.indexes ?? []
  const isIssuerSubIndex = (index: NonNullable<CollectionConfig["indexes"]>[number]) =>
    index.fields.length === 2 &&
    index.fields.includes("issuerName") &&
    index.fields.includes("sub")
  collectionConfig.indexes = incomingIndexes.some(isIssuerSubIndex)
    ? incomingIndexes.map((index) =>
        isIssuerSubIndex(index) && index.unique !== true
          ? { ...index, unique: true }
          : index,
      )
    : [...incomingIndexes, { fields: ["issuerName", "sub"], unique: true }]
  collectionConfig.timestamps = true
  return collectionConfig
}
