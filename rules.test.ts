import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadRules, matchesRule, parseOptions, parseRule, RuleTracker, type Rule } from "./index"

const worktree = "/project"

function rule(source: string, globs: string[], alwaysApply = false): Rule {
  return { source, body: "Follow this rule.", globs, alwaysApply }
}

async function writeRule(worktree: string, path: string): Promise<void> {
  const file = join(worktree, path)
  await mkdir(join(file, ".."), { recursive: true })
  await writeFile(file, `---\nalwaysApply: true\n---\nRule from ${path}`)
}

describe("parseRule", () => {
  test("parses Cursor-style frontmatter and a glob list", () => {
    expect(
      parseRule("api.mdc", "---\ndescription: API\nglobs:\n  - src/api/**/*.ts\nalwaysApply: false\n---\nUse API helpers."),
    ).toEqual({
      source: "api.mdc",
      body: "Use API helpers.",
      globs: ["src/api/**/*.ts"],
      alwaysApply: false,
    })
  })

  test("rejects rules with no applicability", () => {
    expect(parseRule("empty.mdc", "---\ndescription: Empty\n---\nNothing")).toBeUndefined()
  })
})

describe("parseOptions", () => {
  test("accepts rule directories alongside unrelated plugin options", () => {
    expect(parseOptions({ rules: ["docs/standards/*"], unrelated: true })).toEqual({
      rules: ["docs/standards/*"],
    })
  })

  test("rejects invalid rule directories", () => {
    expect(() => parseOptions({ rules: "docs/standards" })).toThrow()
    expect(() => parseOptions({ rules: [""] })).toThrow()
    expect(() => parseOptions({ rules: [42] })).toThrow()
  })
})

describe("loadRules", () => {
  test("adds exact and globbed directories to the default project directory", async () => {
    const worktree = await mkdtemp(join(tmpdir(), "opencode-rules-"))
    try {
      await writeRule(worktree, ".opencode/rules/default.mdc")
      await writeRule(worktree, "docs/shared/shared.mdc")
      await writeRule(worktree, "docs/standards/api/api.mdc")
      await writeRule(worktree, "docs/standards/web/nested/web.mdc")
      await writeRule(worktree, "docs/standards/root.mdc")

      const rules = await loadRules(worktree, ["docs/shared", "docs/standards/*"])
      const sources = rules.filter((rule) => rule.source.startsWith(worktree)).map((rule) => rule.source)

      expect(sources).toEqual([
        join(worktree, ".opencode/rules/default.mdc"),
        join(worktree, "docs/shared/shared.mdc"),
        join(worktree, "docs/standards/api/api.mdc"),
        join(worktree, "docs/standards/web/nested/web.mdc"),
      ])
    } finally {
      await rm(worktree, { recursive: true, force: true })
    }
  })

  test("deduplicates rule files found through overlapping configured paths", async () => {
    const worktree = await mkdtemp(join(tmpdir(), "opencode-rules-"))
    try {
      await writeRule(worktree, "docs/standards/api/api.mdc")
      const rules = await loadRules(worktree, ["docs/standards/*", "docs/standards/api"])
      const matches = rules.filter((rule) => rule.source === join(worktree, "docs/standards/api/api.mdc"))
      expect(matches).toHaveLength(1)
    } finally {
      await rm(worktree, { recursive: true, force: true })
    }
  })
})

describe("matchesRule", () => {
  test("matches worktree-relative paths and excludes outside paths", () => {
    const apiRule = rule("api.mdc", ["src/api/**/*.ts"])
    expect(matchesRule(apiRule, worktree, "/project/src/api/users.ts")).toBe(true)
    expect(matchesRule(apiRule, worktree, "/project/src/ui/users.ts")).toBe(false)
    expect(matchesRule(apiRule, worktree, "/outside/src/api/users.ts")).toBe(false)
  })
})

describe("RuleTracker", () => {
  test("injects always rules once per session", () => {
    const tracker = new RuleTracker()
    const rules = [rule("global.mdc", [], true)]
    expect(tracker.consume("session-1", rules, worktree)).toEqual(rules)
    expect(tracker.consume("session-1", rules, worktree)).toEqual([])
    expect(tracker.consume("session-2", rules, worktree)).toEqual(rules)
  })

  test("injects a path rule once after its first matching access", () => {
    const tracker = new RuleTracker()
    const rules = [rule("api.mdc", ["src/api/**/*.ts"])]
    tracker.access("session-1", "/project/src/ui/page.ts")
    expect(tracker.consume("session-1", rules, worktree)).toEqual([])
    tracker.access("session-1", "/project/src/api/users.ts")
    expect(tracker.consume("session-1", rules, worktree)).toEqual(rules)
    tracker.access("session-1", "/project/src/api/orders.ts")
    expect(tracker.consume("session-1", rules, worktree)).toEqual([])
  })
})
