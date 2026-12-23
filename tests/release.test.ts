import { test } from "node:test"
import a from "node:assert/strict"
import { readFileSync } from "node:fs"

test("manual release order", () => {
  const s = readFileSync(".github/workflows/release.yml", "utf8")
  a.match(s, /workflow_dispatch:/)
  a.match(s, /ubuntu-latest/)
  a.doesNotMatch(s, /pnpm|release:(major|minor|patch)/)
  let i = -1
  for (const cmd of [
    "bun install --frozen-lockfile",
    "bun run test",
    "bun run build",
    "bun run release",
  ]) {
    const j = s.indexOf(cmd)
    a.ok(j > i, cmd)
    i = j
  }
})

test("release workflow is main-only, uses full history and scopes npm credentials", () => {
  const s = readFileSync(".github/workflows/release.yml", "utf8")
  a.match(s, /github\.ref == 'refs\/heads\/main'/)
  a.match(s, /fetch-depth:\s*0/)
  a.match(s, /node-version:\s*["']?22["']?/)
  a.match(s, /registry-url:\s*["']?https:\/\/registry\.npmjs\.org["']?/)
  a.match(s, /bun-version:\s*["']?1\.3\.12["']?/)
  const releaseStep = s.slice(s.indexOf("bun run release"))
  const envStart = releaseStep.indexOf("env:")
  a.ok(envStart >= 0)
  const envBlock = releaseStep.slice(envStart)
  a.match(envBlock, /NODE_AUTH_TOKEN:\s*\$\{\{\s*secrets\.NPM_TOKEN\s*\}\}/)
  a.match(envBlock, /NPM_TOKEN:\s*\$\{\{\s*secrets\.NPM_TOKEN\s*\}\}/)
  a.equal((s.match(/NODE_AUTH_TOKEN/g) ?? []).length, 1)
  a.match(envBlock, /^\s+NPM_TOKEN:/m)
  a.equal((s.match(/secrets\.NPM_TOKEN/g) ?? []).length, 2)
})

test("changesets commit is disabled for manual review", () => {
  const c = JSON.parse(readFileSync(".changeset/config.json", "utf8"))
  a.equal(c.commit, false)
})
