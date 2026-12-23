import { test, a, boot } from "./h.js"
import { PasskeyAuthProvider } from "../src/providers/index.js"

test("warnings allow boot", async (t) => {
  const warn = t.mock.method(console, "warn", () => {})
  const f = await boot(t, { extra: [PasskeyAuthProvider()] })
  a.equal(
    (
      await f.call("POST", "/app/passkey/init", {
        data: { email: "x@example.org" },
      })
    ).status,
    404,
  )
  a.ok(!f.p.config.endpoints.some((e) => e.path.includes("/passkey/")))
  await boot(t, { plugin: { name: "Members" } })
  const text = warn.mock.calls.map((x) => x.arguments.join(" ")).join(" ")
  a.match(text, /passkey/i)
  a.match(text, /members/i)
})
