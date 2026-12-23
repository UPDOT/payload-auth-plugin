import { test, a, email } from "./h.js"
import {
  verified,
  verifiedOIDC,
} from "../src/core/protocols/oauth/evidence.js"

test("provider-specific evidence", () => {
  for (const id of ["discord", "auth0", "jumpcloud", "twitch"]) {
    const key = id === "discord" ? "verified" : "email_verified"
    for (const flag of [true, false, undefined, "true"]) {
      a.equal(verified(id, { email, [key]: flag }, email), flag === true)
    }
    a.equal(
      verified(id, { email, [key]: true }, "other@example.org"),
      false,
    )
  }
  for (const id of ["github", "facebook", "atlassian", "apple"]) {
    a.equal(
      verified(id, { email, verified: true, email_verified: true }, email),
      false,
    )
  }
})

test("evidence requires a boolean flag and matching address", () => {
  a.equal(verified("discord", { email }, email), false)
  a.equal(verified("discord", null, email), false)
  a.equal(verified("discord", { email, verified: 1 }, email), false)
  a.equal(
    verified(
      "discord",
      { email: "ADA@Example.org", verified: true },
      "ada@example.org",
    ),
    true,
  )
  a.equal(
    verified("unknown", { email, email_verified: true }, email),
    false,
  )
})

test("OIDC evidence needs one true flag and no contradiction", () => {
  const yes = { email, email_verified: true }
  const no = { email, email_verified: false }
  const other = { email: "other@example.org", email_verified: true }
  const cases: [string, unknown, unknown, boolean][] = [
    ["both", yes, yes, true],
    ["UserInfo only", { sub: "1" }, yes, true],
    ["ID token only", yes, { email }, true],
    ["neither", { email }, { email }, false],
    ["ID token contradicts", no, yes, false],
    ["UserInfo contradicts", yes, no, false],
    ["string flag", {}, { email, email_verified: "true" }, false],
    ["string flag against true", yes, { email, email_verified: "true" }, false],
    ["different ID token address", other, yes, false],
    ["flag for another address", {}, other, false],
    ["missing ID token claims", undefined, yes, false],
  ]
  for (const [name, claims, userInfo, expected] of cases) {
    a.equal(verifiedOIDC(claims, userInfo, email, false), expected, name)
  }
  a.equal(verifiedOIDC(yes, yes, email, true), false, "synthetic address")
  a.equal(verifiedOIDC(yes, yes, undefined, false), false, "no address")
})
