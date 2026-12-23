// Runs against dist: each entry point is bundled separately, so anything shared
// between them through module state works in src but not in the published package.
import a from "node:assert/strict"
import { authPlugin } from "../dist/esm/index.js"
import {
  withAccountCollection,
  withUsersCollection,
} from "../dist/esm/collection/index.js"

const firstRegister = (access) => {
  const config = authPlugin({
    name: "app",
    usersCollectionSlug: "members",
    accountsCollectionSlug: "accts",
    successRedirectPath: "/",
    errorRedirectPath: "/",
    providers: [],
  })({
    serverURL: "https://app.test",
    admin: { user: "admins" },
    collections: [
      { slug: "admins", auth: true, fields: [] },
      withUsersCollection({ slug: "members", auth: true, access }),
      withAccountCollection({ slug: "accts" }, "members"),
    ],
  })
  const members = config.collections.find((c) => c.slug === "members")
  return (members.endpoints ?? []).some((e) => e.path === "/first-register")
}

a.equal(firstRegister(undefined), true, "first-register must be blocked")
a.equal(firstRegister({ create: () => true }), false, "caller policy wins")
