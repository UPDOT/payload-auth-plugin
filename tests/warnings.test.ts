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

test("working setups without auth start without warnings", (t) => {
  const warnings = spyWarn(t)
  const fields = { disableLocalStrategy: { enableFields: true } }
  const stateless = { disableLocalStrategy: true, useSessions: false }

  apply("app", "members")
  apply("app", "members", false)
  apply("app", "members", stateless)
  apply("app", "members", fields)
  apply("app", "members", { ...fields, useSessions: true })
  apply("app", "members", true, true)
  a.deepEqual(warnings, [])
})

test("auth without disableLocalStrategy is silent", (t) => {
  const warnings = spyWarn(t)
  for (const auth of [true, {}, { useSessions: true }, false]) {
    apply("app", "members", auth)
  }
  apply("app", "members")
  a.deepEqual(warnings, [])
})
