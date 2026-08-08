import { describe, expect, test } from "bun:test"
import { matchesRule, parseRule, RuleTracker, type Rule } from "./index"

const worktree = "/project"

function rule(source: string, globs: string[], alwaysApply = false): Rule {
  return { source, body: "Follow this rule.", globs, alwaysApply }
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
