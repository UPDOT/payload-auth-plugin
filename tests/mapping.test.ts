import { test, a, boot } from "./h.js"
import { authPlugin } from "../src/index.js"
import type { OAuthProfileInput, OAuthProfileMapping } from "../src/index.js"
import { withUsersCollection } from "../src/collection/index.js"
import { mapOAuthProfile } from "../src/core/utils/oauthProfile.js"

const profileFields: any[] = [
  { name: "name", type: "text" },
  { name: "picture", type: "text" },
  { name: "bio", type: "textarea" },
  { name: "age", type: "number" },
  { name: "newsletter", type: "checkbox" },
  { name: "birthday", type: "date" },
  {
    name: "department",
    type: "select",
    options: ["engineering", { label: "Legal", value: "legal" }, "sales"],
  },
  { name: "location", type: "radio", options: ["remote", "office"] },
  { name: "role", type: "text" },
  { name: "hiddenField", type: "text", hidden: true },
  { name: "adminHidden", type: "text", admin: { hidden: true } },
  { name: "virtualField", type: "text", virtual: true },
  { name: "tags", type: "text", hasMany: true },
  { name: "metadata", type: "json" },
  {
    name: "profile",
    type: "group",
    fields: [{ name: "nestedField", type: "text" }],
  },
  { name: "locked", type: "text", access: { update: () => false } },
]

const usersCollection = (fields = profileFields) =>
  withUsersCollection({ slug: "members", auth: true, fields })

const apply = (oauthProfile?: unknown, fields = profileFields): any =>
  authPlugin({
    name: "app",
    usersCollectionSlug: "members",
    accountsCollectionSlug: "accts",
    providers: [],
    successRedirectPath: "/ok",
    errorRedirectPath: "/err",
    ...(oauthProfile === undefined ? {} : { oauthProfile }),
  } as any)({
    serverURL: "https://app.test",
    collections: [usersCollection(fields), { slug: "accts", fields: [] }],
  } as any)

const startupError = (fn: () => unknown): string => {
  try {
    fn()
  } catch (error) {
    a.ok(error instanceof Error)
    return error.message
  }
  throw new Error("expected startup validation to fail")
}

const mappingFailure = (fn: () => unknown): string => {
  try {
    fn()
  } catch (error) {
    a.ok(error instanceof Error)
    return error.message
  }
  throw new Error("expected profile mapping to fail")
}

const input: OAuthProfileInput = {
  provider: "github",
  issuer: "https://github.com",
  sub: "42",
  name: "Ada",
  picture: "https://avatars.example/ada.png",
  userInfo: {
    avatar_url: "https://avatars.example/ada.png",
    bio: "Mathematician",
    department: "legal",
    role: "admin",
    email: "ada@example.org",
    password: "leaky-value-123",
  },
  claims: {
    department: "legal",
    email_verified: true,
  },
}

test("oauthProfile startup validation accepts allowed fields and skips disabled plugin", () => {
  const valid: OAuthProfileMapping = {
    fields: [
      "name",
      "picture",
      "bio",
      "age",
      "newsletter",
      "birthday",
      "department",
      "location",
      // Server-managed fields are what a provider should fill.
      "adminHidden",
      "locked",
    ],
    map: () => ({}),
  }
  a.doesNotThrow(() => apply(valid))

  const result = authPlugin({
    enabled: false,
    name: "members",
    useAdmin: true,
    usersCollectionSlug: "members",
    accountsCollectionSlug: "accts",
    providers: [],
    successRedirectPath: "/ok",
    errorRedirectPath: "/err",
    oauthProfile: {
      fields: ["missing", "role"],
      map: () => ({ missing: "x" }),
      updateOnSignIn: "yes",
    },
  } as any)({
    collections: [{ slug: "members", fields: [] }],
  } as any)
  a.deepEqual(result.collections, [{ slug: "members", fields: [] }])
})

test("oauthProfile startup validation names the field and reason", () => {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["missing", { fields: ["missing"] }, /not a declared|not declared|top-level/i],
    [
      "nestedField",
      { fields: ["nestedField"] },
      /not a declared|not declared|top-level/i,
    ],
    ["hiddenField", { fields: ["hiddenField"] }, /hidden/i],
    ["virtualField", { fields: ["virtualField"] }, /virtual/i],
    ["tags", { fields: ["tags"] }, /single|many/i],
    ["metadata", { fields: ["metadata"] }, /scalar|type/i],
    ["role", { fields: ["role"] }, /reserved/i],
    ["claims", { fields: ["claims"] }, /reserved/i],
    ["email", { fields: ["email"] }, /reserved/i],
    ["_verified", { fields: ["_verified"] }, /reserved/i],
    ["password", { fields: ["password"] }, /reserved/i],
    [
      "resetPasswordToken",
      { fields: ["resetPasswordToken"] },
      /reserved/i,
    ],
    ["profile.nestedField", { fields: ["profile.nestedField"] }, /top-level/i],
    ["constructor", { fields: ["constructor"] }, /reserved/i],
    ["fields", { fields: "bio" }, /fields/i],
    ["map", { fields: ["bio"] }, /map/i],
  ]
  for (const [field, mapping, reason] of cases) {
    const map = field === "map" ? undefined : () => ({})
    const message = startupError(() => apply({ map, ...mapping }))
    a.ok(message.includes(field), `${field}: ${message}`)
    a.match(message, reason, field)
  }
})

test("oauthProfile maps typed scalar fields and allows null", () => {
  const fields = usersCollection().fields
  let seen: OAuthProfileInput | undefined
  const mapping: OAuthProfileMapping = {
    fields: [
      "picture",
      "bio",
      "age",
      "newsletter",
      "birthday",
      "department",
      "location",
    ],
    map: (value) => {
      seen = value
      return {
        picture:
          typeof value.userInfo.avatar_url === "string"
            ? value.userInfo.avatar_url
            : null,
        bio: null,
        age: 0,
        newsletter: false,
        birthday: "1990-01-02",
        department: "sales",
        location: null,
      }
    },
  }
  a.deepEqual(mapOAuthProfile(mapping, fields, input), {
    picture: "https://avatars.example/ada.png",
    bio: null,
    age: 0,
    newsletter: false,
    birthday: "1990-01-02",
    department: "sales",
    location: null,
  })
  a.equal(seen, input)

  const accepted: [string, unknown][] = [
    ["bio", "text"],
    ["bio", null],
    ["age", 3.5],
    ["age", null],
    ["newsletter", true],
    ["newsletter", null],
    ["birthday", "2026-01-01"],
    ["birthday", null],
    ["department", "engineering"],
    ["department", "legal"],
    ["department", null],
    ["location", "remote"],
    ["location", null],
  ]
  for (const [field, value] of accepted) {
    const patch = mapOAuthProfile(
      {
        fields: [field],
        map: () => ({ [field]: value }) as any,
      },
      fields,
      input,
    )
    a.deepEqual(patch, { [field]: value })
  }

  const rejected: [string, unknown][] = [
    ["bio", 3],
    ["bio", true],
    ["bio", {}],
    ["bio", Promise.resolve("x")],
    ["age", "3"],
    ["age", true],
    ["age", Number.NaN],
    ["age", Number.POSITIVE_INFINITY],
    ["age", Number.NEGATIVE_INFINITY],
    ["newsletter", "true"],
    ["newsletter", 1],
    ["birthday", 123],
    ["birthday", true],
    ["department", "unknown"],
    ["department", 1],
    ["location", "unknown"],
    ["location", true],
  ]
  for (const [field, value] of rejected) {
    const message = mappingFailure(() =>
      mapOAuthProfile(
        { fields: [field], map: () => ({ [field]: value }) as any },
        fields,
        input,
      ),
    )
    a.equal(message, `oauthProfile.map returned an invalid value for "${field}".`)
  }
  a.deepEqual(
    mapOAuthProfile(
      { fields: ["bio", "age"], map: () => ({ bio: undefined, age: 1 }) },
      fields,
      input,
    ),
    { age: 1 },
  )
})

test("reserved, unknown and raw profile keys fail as a unit", () => {
  const reservedNames = [
    "role",
    "roles",
    "permissions",
    "email",
    "id",
    "sub",
    "claims",
    "_verified",
    "password",
    "hashedPassword",
    "access_token",
    "refreshToken",
    "apiKey",
    "sessions",
    "resetPasswordToken",
    "recoveryToken",
    "verificationHash",
    "twoFactor",
    "scope",
    "__proto__",
  ]
  const reservedFields = reservedNames.map((name) => ({
    name,
    type: name === "_verified" ? "checkbox" : "text",
  }))
  const fields = usersCollection(reservedFields).fields
  for (const name of reservedNames) {
    const value = name === "_verified" ? true : "leaky-value-123"
    const message = mappingFailure(() =>
      mapOAuthProfile(
        {
          fields: [name],
          map: () => ({ [name]: value }) as any,
        },
        fields,
        input,
      ),
    )
    a.match(message, /not listed|plain object/, name)
    a.doesNotMatch(message, /leaky-value-123|ada@example\.org/)
  }

  const baseFields = usersCollection().fields
  const declared = profileFields.map((field) => field.name)
  for (const output of [
    { bio: "ok", name: "Ada" },
    { bio: "ok", unknown: "x" },
    { bio: "ok", picture: { nested: true } },
    { bio: "ok", role: "admin" },
    { ...input.userInfo },
  ]) {
    const message = mappingFailure(() =>
      mapOAuthProfile(
        {
          fields: ["bio"],
          map: () => output as any,
        },
        baseFields,
        input,
      ),
    )
    a.doesNotMatch(message, /leaky-value-123|ada@example\.org/)
  }

  for (const shape of [
    null,
    "text",
    1,
    true,
    [],
    () => ({ bio: "ok" }),
    new Date(),
    Promise.resolve({ bio: "ok" }),
    Object.create({ bio: "ok" }),
  ]) {
    const message = mappingFailure(() =>
      mapOAuthProfile(
        {
          fields: ["bio"],
          map: () => shape as any,
        },
        baseFields,
        input,
      ),
    )
    a.doesNotMatch(message, /leaky-value-123|ada@example\.org/)
  }

  const thrownMessage = mappingFailure(() =>
    mapOAuthProfile(
      {
        fields: ["bio"],
        map: () => {
          throw new Error("leaky-value-123 ada@example.org")
        },
      },
      baseFields,
      input,
    ),
  )
  a.doesNotMatch(thrownMessage, /leaky-value-123|ada@example\.org/)
  a.equal(thrownMessage, "oauthProfile.map threw an error.")

  const badFields: [Record<string, unknown>, string][] = [
    [{ fields: ["hiddenField"], map: () => ({ hiddenField: "x" }) }, "hiddenField"],
    [
      { fields: ["virtualField"], map: () => ({ virtualField: "x" }) },
      "virtualField",
    ],
    [{ fields: ["tags"], map: () => ({ tags: "x" }) }, "tags"],
    [{ fields: ["metadata"], map: () => ({ metadata: "x" }) }, "metadata"],
    [{ fields: ["nestedField"], map: () => ({ nestedField: "x" }) }, "nestedField"],
  ]
  for (const [mapping, label] of badFields) {
    const message = mappingFailure(() =>
      mapOAuthProfile(mapping as any, baseFields, input),
    )
    a.match(message, /not listed/, label)
  }
  a.ok(declared.includes("name"))
  a.ok(declared.includes("bio"))
})

test("oauthProfile shares checks with signup but not its allowlist", async (t) => {
  const f = await boot(t, {
    plugin: {
      oauthProfile: {
        fields: ["bio"],
        map: () => ({ bio: "from provider" }),
      },
    },
  })
  a.equal((await f.signup({ userInfo: { bio: "hi" } })).status, 400)
  a.equal(await f.row(), undefined)
  a.equal((await f.signup({ userInfo: { first_name: "Ada" } })).status, 201)
  a.equal((await f.row()).first_name, "Ada")

  const g = await boot(t, {
    password: { signupFields: ["bio"] },
    plugin: {
      oauthProfile: {
        fields: ["first_name"],
        map: () => ({ first_name: "Ada" }),
      },
    },
  })
  a.equal((await g.signup({ userInfo: { bio: "hi" } })).status, 201)
  a.equal((await g.row()).bio, "hi")
  a.equal((await g.signup({ userInfo: { first_name: "Ada" } })).status, 400)
})
