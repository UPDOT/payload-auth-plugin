import { test, a, boot, jwt } from "./h.js"

// Two users each: MongoDB's unique indexes accept a single stored null.
const people = ["one@example.org", "two@example.org"]

test("several unverified users can link a provider", async (t) => {
  const f = await boot(t, { plugin: { allowVerifiedLink: true } })
  for (const [i, email] of people.entries()) {
    await f.signup({ email })
    const user = await f.row(email)
    const linked = await f.oauth({ sub: `l${i}`, email, canLink: true })
    a.equal(String(jwt(linked).id), String(user.id))
    a.equal((await f.row(email)).hashedPassword ?? null, null)
    a.equal((await f.login({ email })).status, 400)
  }
})

test("several blocked users can be confirmed by their provider", async (t) => {
  const f = await boot(t, { tx: false, auth: { verify: true } })
  for (const [i, email] of people.entries()) {
    await f.signup({ email })
    const user = await f.row(email)
    await f.p.db.create({
      collection: "accts",
      data: { user: user.id, issuerName: "https://a.test", sub: `p${i}` },
    })
    const signedIn = await f.oauth({ sub: `p${i}`, email, verifiedEmail: email })
    a.equal(String(jwt(signedIn).id), String(user.id))
    const after = await f.row(email)
    a.equal(after._verified, true)
    a.equal(after.hashedPassword ?? null, null)
  }
})

test("users without a password can be updated", async (t) => {
  const f = await boot(t)
  for (const [i, email] of people.entries()) {
    const { id } = jwt(await f.oauth({ sub: `u${i}`, email }))
    await f.p.update({ collection: "members", id, data: { bio: "x" } })
  }
  a.equal((await f.p.count({ collection: "members" })).totalDocs, 2)
})
