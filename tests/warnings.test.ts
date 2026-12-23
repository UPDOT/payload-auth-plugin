import { test, a } from "./h.js"
import { authPlugin } from "../src/index.js"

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
    collections: [
      userCollection,
      { slug: "accts", fields: [] },
    ],
  } as any)
}

const spyWarn = (t: any) => {
  const calls: string[] = []
  t.mock.method(console, "warn", (...args: unknown[]) => {
    calls.push(args.map(String).join(" "))
  })
  return calls
}

test("mixed-case collision warns once with migration steps", (t) => {
  const warnings = spyWarn(t)
  const config = apply("_Users", "_Users")
  a.equal(warnings.length, 1)
  a.match(
    warnings[0],
    /Plugin "_Users" formats to "_users" and collides with collection "_Users"/,
  )
  a.match(warnings[0], /404/)
  a.match(warnings[0], /Rename the plugin/)
  a.match(warnings[0], /\/api\/_users-auth\/oauth\/callback\/\{provider\}/)
  a.match(warnings[0], /AuthClient\("_users-auth"\)/)
  a.ok(config.collections.some((collection: any) => collection.slug === "_Users"))
})

test("exact collision warns once", (t) => {
  const warnings = spyWarn(t)
  apply("_users", "_users")
  a.equal(warnings.length, 1)
  a.match(
    warnings[0],
    /Plugin "_users" formats to "_users" and collides with collection "_users"/,
  )
})

test("case-different slug does not warn", (t) => {
  const warnings = spyWarn(t)
  apply("_users", "_Users")
  a.deepEqual(warnings, [])
})

test("distinct name does not warn", (t) => {
  const warnings = spyWarn(t)
  apply("members", "_Users")
  a.deepEqual(warnings, [])
})

test("disableLocalStrategy warns only where sign-in cannot work", (t) => {
  const warnings = spyWarn(t)
  const fields = { disableLocalStrategy: { enableFields: true } }
  const stateless = { disableLocalStrategy: true, useSessions: false }

  apply("app", "members", { disableLocalStrategy: true })
  a.equal(warnings.length, 1)
  a.match(warnings[0], /"members" sets auth\.disableLocalStrategy/)
  a.match(warnings[0], /useSessions to false/)
  apply("app", "members", fields)
  apply("app", "members", stateless)
  a.equal(warnings.length, 1)

  for (const auth of [{ disableLocalStrategy: true }, fields, stateless]) {
    apply("app", "staff", auth, true)
  }
  a.equal(warnings.length, 4)
  for (const text of warnings.slice(1)) {
    a.match(text, /"staff" sets auth\.disableLocalStrategy/)
    a.match(text, /admin sessions/)
  }
})

test("auth without disableLocalStrategy is silent", (t) => {
  const warnings = spyWarn(t)
  for (const auth of [true, {}, { useSessions: true }, false]) {
    apply("app", "members", auth)
  }
  apply("app", "members")
  a.deepEqual(warnings, [])
})
