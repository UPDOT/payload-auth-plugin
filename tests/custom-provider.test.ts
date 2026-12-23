import { test, a, boot, pair } from "./h.js"
import { flow } from "./flow.js"
import type { OAuth2ProviderConfig } from "../src/providers/index.js"

test("a provider the plugin does not ship can sign a user in", async (t) => {
  const provider: OAuth2ProviderConfig = {
    id: "acme-sso",
    name: "Acme SSO",
    scope: "email",
    algorithm: "oauth2",
    kind: "oauth",
    client_id: "x",
    client_secret: "y",
    authorization_server: {
      issuer: "https://sso.acme.test",
      authorization_endpoint: "https://sso.acme.test/authorize",
      token_endpoint: "https://sso.acme.test/token",
      userinfo_endpoint: "https://sso.acme.test/userinfo",
    },
    profile: (raw) => ({
      sub: String(raw.employee),
      name: String(raw.label),
      email: String(raw.mail),
      picture: "",
    }),
  }
  const f = await boot(t, { extra: [provider] })
  const start = await f.call("GET", "/app/oauth/authorization/acme-sso")
  a.match(
    start.headers.get("location") ?? "",
    /^https:\/\/sso\.acme\.test\/authorize\?/,
  )
  const raw = { employee: 77, label: "Ada", mail: "ada@acme.test" }
  const r = await flow(t, f, "acme-sso", raw)
  a.equal(r.headers.get("location"), "https://app.test/ok")
  a.ok(pair(r))
  a.equal((await flow(t, f, "acme-sso", raw)).status, 302)
  const { docs, totalDocs } = await f.p.find({ collection: "accts" })
  a.equal(totalDocs, 1)
  a.equal(docs[0].sub, "77")
  a.equal(docs[0].issuerName, "https://sso.acme.test")
})
