import { test, a, boot, pair, email, password } from "./h.js"

// Keep in step with docs/shared-users.md.
const isAdmin = ({ req }: any) => req.user?.role === "admin"
const isAdminOrSelf = ({ req }: any) => {
  if (!req.user) return false
  return isAdmin({ req }) || { id: { equals: req.user.id } }
}

const users = {
  access: {
    admin: isAdmin,
    create: isAdmin,
    delete: isAdmin,
    read: isAdminOrSelf,
    update: isAdmin,
  },
  fields: [
    { name: "name", type: "text" },
    {
      name: "role",
      type: "select",
      options: ["admin", "customer"],
      defaultValue: "customer",
      required: true,
      access: { create: isAdmin, update: isAdmin },
    },
  ],
}

const boss = "boss@example.org"
const shared = async (t: any, over: any = {}) => {
  const f = await boot(t, {
    admin: true,
    plugin: { useAdmin: true },
    password: { allowAdminSignup: true },
    users,
    ...over,
  })
  await f.p.create({
    collection: "members",
    data: { email: boss, password, role: "admin" },
  })
  const { token } = await f.p.login({
    collection: "members",
    data: { email: boss, password },
  })
  // Payload takes its cookie only with browser headers, so send the same token
  // in the Authorization header.
  const as = (cookie: string, method: string, path: string, data?: unknown) =>
    f.call(method, path, data, "", cookie.split("=")[1])
  const canUseAdmin = async (cookie: string) => {
    const res = await (await as(cookie, "GET", "/access")).json()
    const me = await (await as(cookie, "GET", "/members/me")).json()
    a.ok(me.user?.id, "Payload accepts the session")
    return res.canAccessAdmin === true
  }
  return { ...f, as, adminCookie: `custom-token=${token}`, canUseAdmin }
}

test("customers and admins share a collection but not the panel", async (t) => {
  const f = await shared(t)
  a.equal((await f.signup({ userInfo: { name: "Ada" } })).status, 201)
  a.equal((await f.row()).role, "customer")
  const cookie = pair(await f.login(), "custom-token")

  a.equal((await (await f.session("user", cookie)).json()).data.user.email, email)
  a.equal(await f.canUseAdmin(cookie), false)
  a.equal(await f.canUseAdmin(f.adminCookie), true)
  a.equal(
    (await (await f.session("user", f.adminCookie)).json()).data.user.email,
    boss,
    "the panel's own login works for the frontend too",
  )
})

test("customers cannot see or change other users or their own role", async (t) => {
  const f = await shared(t)
  await f.signup()
  const cookie = pair(await f.login(), "custom-token")
  const me = await f.row()
  const other = await f.row(boss)

  const list = await (await f.as(cookie, "GET", "/members")).json()
  a.deepEqual(
    list.docs.map((d: any) => d.id),
    [me.id],
  )
  for (const id of [me.id, other.id]) {
    a.equal(
      (await f.as(cookie, "PATCH", `/members/${id}`, { role: "admin" })).status,
      403,
    )
    a.equal(
      (await f.as(cookie, "DELETE", `/members/${id}`)).status,
      403,
    )
  }
  a.equal(
    (await f.as(cookie, "POST", "/members", { email: "x@example.org", password }))
      .status,
    403,
  )
  a.equal((await f.row()).role, "customer")
})

test("sign-up cannot choose a role", async (t) => {
  const f = await shared(t)
  a.equal((await f.signup({ userInfo: { role: "admin" } })).status, 400)
  a.equal(await f.row(), undefined)
})

test("provider sign-up creates a customer", async (t) => {
  const f = await shared(t)
  const res = await f.oauth()
  a.equal(res.status, 302)
  a.equal((await f.row()).role, "customer")
  a.equal(await f.canUseAdmin(pair(res, "custom-token")), false)
})

test("an admin can promote a customer", async (t) => {
  const f = await shared(t)
  await f.signup()
  const cookie = pair(await f.login(), "custom-token")
  const { id } = await f.row()
  a.equal(
    (await f.as(f.adminCookie, "PATCH", `/members/${id}`, { role: "admin" }))
      .status,
    200,
  )
  a.equal(await f.canUseAdmin(cookie), true)
})

test("an admin made in the panel gets a frontend password by recovery", async (t) => {
  const f = await shared(t)
  a.equal((await f.login({ email: boss })).status, 400)
  await f.init(boss)
  a.equal(f.mail.length, 1)
  await f.verify(f.mail[0]!)
  const res = await f.login({ email: boss, password: "changed-123" })
  a.equal(res.status, 302)
  a.equal(await f.canUseAdmin(pair(res, "custom-token")), true)
})

test("without role rules every customer is an admin", async (t) => {
  const f = await shared(t, { users: { fields: users.fields } })
  await f.signup()
  const cookie = pair(await f.login(), "custom-token")
  a.equal(await f.canUseAdmin(cookie), true)
})

test("collections without access rules are open to customers", async (t) => {
  const f = await shared(t)
  await f.signup()
  const cookie = pair(await f.login(), "custom-token")
  // "admins" stands in for any collection that sets no access of its own.
  const res = await f.as(cookie, "POST", "/admins", {
    email: "new@example.org",
    password,
  })
  a.equal(res.status, 201)
})
