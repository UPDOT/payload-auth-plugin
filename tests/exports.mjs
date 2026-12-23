import a from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"

const pkg = JSON.parse(readFileSync("package.json", "utf8"))

a.equal(pkg.homepage, "https://github.com/authsmith/payload-auth-plugin")
a.equal(
  pkg.types.replace(/^\.\//, ""),
  pkg.exports["."].types.replace(/^\.\//, ""),
)
for (const { types, import: path } of Object.values(pkg.exports)) {
  for (const file of [types, path]) a.ok(existsSync(file), file)
}
