import { test } from "node:test"
import a from "node:assert/strict"
import { readFileSync } from "node:fs"

const workflow = readFileSync(".github/workflows/release.yml", "utf8")
const pkg = JSON.parse(readFileSync("package.json", "utf8"))

test("release runs on main only and checks the package before publishing", () => {
  a.match(workflow, /on:\n  push:\n    branches: \[main\]\n/)
  a.doesNotMatch(workflow, /pull_request:|workflow_dispatch:/)
  let last = -1
  for (const step of [
    "bun install --frozen-lockfile",
    "bun run test",
    "bun run build",
    "node tests/exports.mjs && node tests/built.mjs",
    "uses: changesets/action@",
    "publish: bun run release",
  ]) {
    const at = workflow.indexOf(step)
    a.ok(at > last, step)
    last = at
  }
})

test("actions are pinned and only the publish step sees the npm token", () => {
  const uses = workflow.match(/uses: .*/g) ?? []
  a.equal(uses.length, 4)
  for (const line of uses) a.match(line, /@[0-9a-f]{40} # v\d/)
  const publishAt = workflow.indexOf("uses: changesets/action@")
  a.ok(workflow.indexOf("secrets.") > publishAt)
  a.equal((workflow.match(/secrets\.NPM_TOKEN/g) ?? []).length, 2)
})

test("provenance can match the repository", () => {
  a.equal(pkg.publishConfig.provenance, true)
  a.equal(pkg.publishConfig.access, "public")
  a.equal(
    pkg.repository.url,
    "git+https://github.com/UPDOT/payload-auth-plugin.git",
  )
  a.match(workflow, /id-token: write/)
})

// changesets/action publishes first, then fails if it finds no heading that is
// exactly the version, so the tag would have no GitHub release.
test("the changelog has an entry the release step can find", () => {
  const headings = readFileSync("CHANGELOG.md", "utf8").match(/^## .*$/gm) ?? []
  a.equal(headings[0], `## ${pkg.version}`)
  a.equal(headings.filter((h) => h === `## ${pkg.version}`).length, 1)
})

test("changesets leaves commits to the release workflow", () => {
  const config = JSON.parse(readFileSync(".changeset/config.json", "utf8"))
  a.equal(config.commit, false)
  a.equal(config.baseBranch, "main")
})

test("supported peer and CI agree", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8")
  a.equal(pkg.peerDependencies.payload, "^3.90.0")
  a.ok(
    ci.includes(
      "bun add --no-save payload@3.90.0 @payloadcms/db-sqlite@3.90.0",
    ),
    "the compatibility leg must install both floor packages at 3.90.0",
  )
  a.doesNotMatch(ci, /grep\s+-v|--test-name-pattern|--skip/)
  for (const command of [
    "bun run test",
    "bun run build",
    "node tests/exports.mjs",
    "node tests/built.mjs",
  ]) {
    const escaped = command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    a.equal((ci.match(new RegExp(escaped, "g")) ?? []).length, 2, command)
  }
})
