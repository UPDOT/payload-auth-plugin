import { test, a, boot, pair, email, password } from "./h.js"
import { decodeProtectedHeader, decodeJwt } from "jose"
import { JWT_AUTH_VERSION } from "payload"

test("Payload accepts both session modes", async (t) => {
  for (const useSessions of [false, true]) {
    const f = await boot(t, {
      auth: { useSessions, tokenExpiration: 600 },
      plugin: { useAdmin: true },
    })
    const token = pair(
      await f.signup({ allowAutoSignin: true, userInfo: { password } }),
      "custom-token",
    ).split("=")[1]
    a.equal(decodeProtectedHeader(token).authVersion, JWT_AUTH_VERSION)
    a.equal("sid" in decodeJwt(token), useSessions)
    const auth = await f.p.auth({
      headers: new Headers({
        Authorization: "JWT " + token,
        DisableAutologin: "true",
      }),
    })
    a.equal(auth.user?.email, email)
  }
})
