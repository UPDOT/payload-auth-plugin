import { test } from "node:test"
import a from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { AuthClient } from "../src/client/index.js"
import { MissingPayloadAuthBaseURL } from "../src/core/errors/consoleErrors.js"

const okBody = JSON.stringify({
  message: "ok",
  kind: "Retrieved",
  data: {},
  isSuccess: true,
  isError: false,
})

async function serve(t: any) {
  const paths: string[] = []
  const server = createServer((req, res) => {
    paths.push(req.url ?? "")
    res.setHeader("content-type", "application/json")
    res.end(okBody)
  })
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", resolve),
  )
  t.after(
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  )
  const { port } = server.address() as AddressInfo
  return { origin: `http://127.0.0.1:${port}`, paths }
}

function setGlobal(name: "window" | "document", value: unknown) {
  if (value === undefined) {
    delete (globalThis as any)[name]
  } else {
    ;(globalThis as any)[name] = value
  }
}

function setEnv(value: string | undefined) {
  if (value === undefined) {
    delete process.env.NEXT_PUBLIC_PAYLOAD_AUTH_URL
  } else {
    process.env.NEXT_PUBLIC_PAYLOAD_AUTH_URL = value
  }
}

function withoutProcess<T>(fn: () => T): T {
  const saved = (globalThis as any).process
  try {
    ;(globalThis as any).process = undefined
    return fn()
  } finally {
    ;(globalThis as any).process = saved
  }
}

test("runtime origin without process", async (t) => {
  const server = await serve(t)
  const savedWindow = (globalThis as any).window
  const savedDocument = (globalThis as any).document
  const savedEnv = process.env.NEXT_PUBLIC_PAYLOAD_AUTH_URL
  delete process.env.NEXT_PUBLIC_PAYLOAD_AUTH_URL
  setGlobal("window", {
    location: { origin: server.origin, href: `${server.origin}/` },
  })
  try {
    const client = withoutProcess(() => new AuthClient("app"))
    await client.getSession({ headers: {} })
    a.deepEqual(server.paths, ["/api/app/session/user"])
  } finally {
    setGlobal("window", savedWindow)
    setGlobal("document", savedDocument)
    setEnv(savedEnv)
  }
})

test("explicit URL beats env and keeps path prefixes", async (t) => {
  const server = await serve(t)
  const envServer = await serve(t)
  const savedWindow = (globalThis as any).window
  const savedDocument = (globalThis as any).document
  const savedEnv = process.env.NEXT_PUBLIC_PAYLOAD_AUTH_URL
  setEnv(`${envServer.origin}/env-prefix/`)
  setGlobal("window", {
    location: {
      origin: "https://browser.example",
      href: "https://browser.example/",
    },
  })
  try {
    const explicit = new AuthClient("app", {
      payloadBaseURL: `${server.origin}/prefix/`,
    })
    await explicit.getSession({ headers: {} })
    a.deepEqual(server.paths, ["/prefix/api/app/session/user"])
    a.equal(envServer.paths.length, 0)

    const emptyExplicit = new AuthClient("app", { payloadBaseURL: "" })
    await emptyExplicit.getSession({ headers: {} })
    a.deepEqual(envServer.paths, ["/env-prefix/api/app/session/user"])
  } finally {
    setGlobal("window", savedWindow)
    setGlobal("document", savedDocument)
    setEnv(savedEnv)
  }
})

test("a client created during SSR works once it runs in the browser", async (t) => {
  const server = await serve(t)
  const savedWindow = (globalThis as any).window
  const savedEnv = process.env.NEXT_PUBLIC_PAYLOAD_AUTH_URL
  setGlobal("window", undefined)
  setEnv(undefined)
  try {
    const client = new AuthClient("app")
    for (const c of [client, new AuthClient("app", { payloadBaseURL: "" })])
      await a.rejects(
        async () => c.getSession({ headers: {} }),
        MissingPayloadAuthBaseURL,
      )
    a.equal(server.paths.length, 0)
    // Components call these while they render, which also happens on the server.
    const signin = client.signin()
    const register = client.register()

    const location = { origin: server.origin, href: "" }
    setGlobal("window", { location })
    await client.getSession({ headers: {} })
    a.deepEqual(server.paths, ["/api/app/session/user"])
    signin.oauth("google")
    a.equal(
      location.href,
      `${server.origin}/api/app/oauth/authorization/google`,
    )
    server.paths.length = 0
    const user = { email: "ada@example.org", password: "plain-pass-123" }
    await signin.password(user)
    await register.password(user)
    a.deepEqual(server.paths, ["/api/app/auth/signin", "/api/app/auth/signup"])
  } finally {
    setGlobal("window", savedWindow)
    setEnv(savedEnv)
  }
})

test("the client formats the plugin name like the server", async (t) => {
  const server = await serve(t)
  const client = new AuthClient("My App", { payloadBaseURL: server.origin })
  await client.getSession({ headers: {} })
  a.deepEqual(server.paths, ["/api/my-app/session/user"])
})

test("realm-a navigates; ../x does not", () => {
  const savedWindow = (globalThis as any).window
  const savedDocument = (globalThis as any).document
  const location = {
    href: "https://app.example/start",
    origin: "https://app.example",
  }
  const doc = { cookie: "" }
  setGlobal("window", { location })
  setGlobal("document", doc)
  try {
    const client = new AuthClient("app", {
      payloadBaseURL: "https://api.example/prefix/",
    })
    client.signin("profile").oauth("realm-a")
    a.equal(
      location.href,
      "https://api.example/prefix/api/app/oauth/authorization/realm-a",
    )
    a.match(doc.cookie, /\.scope=profile/)

    for (const bad of [
      "",
      ".",
      "..",
      "../x",
      "a/b",
      "a\\b",
      "realm?next=1",
      "realm#frag",
      "realm%2fa",
      "realm%3Fnext",
      "realm with space",
      "realm\n",
    ]) {
      location.href = "https://app.example/start"
      doc.cookie = "keep=1"
      a.throws(() => client.signin().oauth(bad), undefined, bad)
      a.equal(location.href, "https://app.example/start", bad)
      a.equal(doc.cookie, "keep=1", bad)
    }
  } finally {
    setGlobal("window", savedWindow)
    setGlobal("document", savedDocument)
  }
})

test("signout works without arguments", async (t) => {
  const server = await serve(t)
  setGlobal("window", { location: { origin: server.origin } })
  t.after(() => setGlobal("window", undefined))
  const result = await new AuthClient("app", {
    payloadBaseURL: server.origin,
  }).signout()
  a.equal(result.isSuccess, true)
  a.deepEqual(server.paths, ["/api/app/session/signout"])
})
