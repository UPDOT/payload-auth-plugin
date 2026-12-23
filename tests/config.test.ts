import { test, a } from "./h.js"
import { authPlugin } from "../src/index.js"
import { withUsersCollection } from "../src/collection/index.js"

const apply = (
  name: string,
  usersSlug: string,
  auth?: unknown,
  useAdmin = false,
): any => {
  const userCollection: Record<string, unknown> = {
    slug: usersSlug,
    fields: [],
  }
  if (auth !== undefined) {
    userCollection.auth = auth
  }
  return authPlugin({
    name,
    useAdmin,
    usersCollectionSlug: usersSlug,
    accountsCollectionSlug: "accts",
    providers: [],
    successRedirectPath: "/ok",
    errorRedirectPath: "/err",
  })({
    serverURL: "https://app.test",
    collections: [userCollection, { slug: "accts", fields: [] }],
  } as any)
}

const startupError = (fn: () => unknown): string => {
  try {
    fn()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return a.fail("expected the plugin to refuse this configuration")
}

test("setups that cannot work are refused", () => {
  const adminFix = /Remove disableLocalStrategy\./
  const sessionFix = /Remove disableLocalStrategy, or set auth\.useSessions to false\./

  for (const auth of [undefined, false]) {
    const message = startupError(() => apply("app", "members", auth, true))
    a.match(message, /Collection "members" has no auth enabled/)
    a.match(message, /Enable auth on the collection\./)
  }

  for (const disableLocalStrategy of [true, { enableFields: true }]) {
    const message = startupError(() =>
      apply("app", "members", { disableLocalStrategy }, true),
    )
    a.match(message, /"members" sets auth\.disableLocalStrategy/)
    a.match(message, /admin sessions/)
    a.match(message, adminFix)
  }

  for (const auth of [
    { disableLocalStrategy: true },
    { disableLocalStrategy: true, useSessions: true },
    { disableLocalStrategy: { enableFields: false } },
  ]) {
    const message = startupError(() => apply("app", "members", auth))
    a.match(message, /"members" sets auth\.disableLocalStrategy/)
    a.match(message, /no field to store sessions/)
    a.match(message, sessionFix)
  }

  for (const [typed, usersSlug] of [
    ["members", "members"],
    ["Members", "members"],
    ["_Users", "_Users"],
  ]) {
    const formatted = typed
      .replace(/ /g, "-")
      .replace(/[^\w-]+/g, "")
      .toLowerCase()
    const renamed = `${formatted}-auth`
    const message = startupError(() => apply(typed, usersSlug))
    a.match(
      message,
      new RegExp(
        `Plugin "${typed}" formats to "${formatted}" and collides with collection "${usersSlug}"`,
      ),
    )
    a.match(message, /404/)
    a.match(message, new RegExp(`Rename the plugin to e\\.g\\. "${renamed}"`))
    a.match(
      message,
      new RegExp(`/api/${renamed}/oauth/callback/\\{provider\\}`),
    )
    a.match(message, new RegExp(`AuthClient\\("${renamed}"\\)`))
  }
})

test("disabled plugin never throws", () => {
  const config = {
    collections: [{ slug: "members", fields: [] }],
  } as any
  const result = authPlugin({
    enabled: false,
    name: "members",
    useAdmin: true,
    usersCollectionSlug: "members",
    accountsCollectionSlug: "accts",
    providers: [],
    successRedirectPath: "/ok",
    errorRedirectPath: "/err",
  })(config)
  a.equal(result.collections, config.collections)
  a.equal(result.serverURL, undefined)
})

test("email title without name", () => {
  const withoutName = withUsersCollection({ slug: "users" })
  a.equal(withoutName.admin?.useAsTitle, "email")
  a.deepEqual(withoutName.admin?.defaultColumns, ["email"])

  const withName = withUsersCollection({
    slug: "users",
    fields: [{ name: "name", type: "text" }],
  })
  a.equal(withName.admin?.useAsTitle, "name")
  a.deepEqual(withName.admin?.defaultColumns, ["name", "email"])

  const text = { name: "name", type: "text" as const }
  for (const [field, title] of [
    [{ type: "row", fields: [text] }, "name"],
    [{ type: "tabs", tabs: [{ label: "Main", fields: [text] }] }, "name"],
    [{ type: "group", name: "profile", fields: [text] }, "email"],
  ] as [any, string][])
    a.equal(
      withUsersCollection({ slug: "users", fields: [field] }).admin?.useAsTitle,
      title,
    )

  const custom = withUsersCollection({
    slug: "users",
    admin: {
      useAsTitle: "username",
      defaultColumns: ["email", "username"],
    },
    fields: [{ name: "username", type: "text" }],
  })
  a.equal(custom.admin?.useAsTitle, "username")
  a.deepEqual(custom.admin?.defaultColumns, ["email", "username"])

  const partial = withUsersCollection({
    slug: "users",
    admin: { useAsTitle: "bio" },
    fields: [{ name: "bio", type: "text" }],
  })
  a.equal(partial.admin?.useAsTitle, "bio")
  a.deepEqual(partial.admin?.defaultColumns, ["email"])
})
