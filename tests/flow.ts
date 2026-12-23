export async function flow(t, f, id, raw, alter = (u: URL) => {}, grant = {}) {
  const mock = t.mock.method(globalThis, "fetch", async (input) => {
    const u = new URL(input.url ?? String(input))
    if (u.pathname.includes(".well-known"))
      return Response.json({
        issuer: u.origin,
        authorization_endpoint: u.origin + "/authorize",
        token_endpoint: u.origin + "/token",
        userinfo_endpoint: u.origin + "/userinfo",
        code_challenge_methods_supported: ["S256"],
      })
    if (u.pathname.endsWith("/token") || u.pathname.endsWith("/access_token"))
      return Response.json({
        access_token: "fake",
        token_type: "Bearer",
        scope: "email",
        ...grant,
      })
    if (
      ["/user", "/api/users/@me", "/userinfo", "/oauth2/userinfo"].includes(
        u.pathname,
      )
    )
      return Response.json(raw)
    throw Error("Unexpected fake URL: " + u.pathname)
  })
  try {
    const start = await f.call("GET", "/app/oauth/authorization/" + id)
    const url = new URL(start.headers.get("location")!)
    await alter(url)
    const q = new URLSearchParams({ code: "fixture" })
    if (url.searchParams.has("state"))
      q.set("state", url.searchParams.get("state")!)
    const cookies = start.headers
      .getSetCookie()
      .map((x) => x.split(";")[0])
      .join("; ")
    return await f.call(
      "GET",
      `/app/oauth/callback/${id}?${q}`,
      undefined,
      cookies,
    )
  } finally {
    mock.mock.restore()
  }
}
