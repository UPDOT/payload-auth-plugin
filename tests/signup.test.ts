import { test, a, boot, password } from "./h.js"

test("profile contract", async (t) => {
  for (const auth of [true, false]) {
    const f = await boot(t, { auth })
    for (const userInfo of [
      { role: "admin" },
      { isStaff: true },
      { password },
      { bio: "hi" },
      { _verified: true },
    ]) {
      a.equal((await f.signup({ userInfo })).status, 400)
      a.equal(await f.row(), undefined)
    }
    a.equal((await f.signup({ userInfo: { first_name: "Ada" } })).status, 201)
    a.equal((await f.row()).first_name, "Ada")
    a.equal((await f.row()).role, "user")
  }
  const g = await boot(t, { password: { signupFields: ["bio"] } })
  a.equal((await g.signup({ userInfo: { bio: "hi" } })).status, 201)
  a.equal((await g.row()).bio, "hi")
  a.equal((await (await boot(t, { admin: true })).signup()).status, 403)
})

test("signup profile validation and admin opt-in", async (t) => {
  const listed = [
    "role",
    "email",
    "password",
    "permissions",
    "_verified",
    "sessions",
    "__proto__",
  ]
  const f = await boot(t, {
    password: { signupFields: [...listed, "bio"] },
  })
  for (const key of listed) {
    const userInfo = JSON.parse(JSON.stringify({ [key]: "value" }))
    a.equal((await f.signup({ userInfo })).status, 400, key)
    a.equal(await f.row(), undefined)
  }
  const proto = JSON.parse('{"__proto__":{"polluted":true}}')
  a.equal((await f.signup({ userInfo: proto })).status, 400)
  a.equal(await f.row(), undefined)
  a.equal((await f.signup({ userInfo: { bio: { nested: true } } })).status, 400)
  a.equal(await f.row(), undefined)

  const g = await boot(t, {
    password: { signupFields: ["bio"] },
  })
  a.equal((await g.signup({ userInfo: { first_name: "Ada" } })).status, 400)
  a.equal(await g.row(), undefined)

  const h = await boot(t, {
    admin: true,
    password: { allowAdminSignup: true },
  })
  a.equal((await h.signup({ userInfo: { first_name: "Ada" } })).status, 201)
  a.equal((await h.row()).first_name, "Ada")
})
