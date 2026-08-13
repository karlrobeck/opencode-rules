import { readdir, realpath, readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, relative, resolve, sep } from "node:path"
import type { Plugin, PluginOptions } from "@opencode-ai/plugin"

const RULE_DIRECTORIES = [".opencode/rules", resolve(homedir(), ".config/opencode/rules")]
const FILE_ARGUMENT_NAMES = ["filePath", "path", "file", "filename"]

export type RulesOptions = {
  rules?: string[]
}

export type Rule = {
  source: string
  body: string
  globs: string[]
  alwaysApply: boolean
}

type RuleFrontmatter = Pick<Rule, "globs" | "alwaysApply">

function parseValue(value: string): string {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function parseGlobs(value: string): string[] {
  const trimmed = parseValue(value)
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed
      .slice(1, -1)
      .split(",")
      .map(parseValue)
      .filter(Boolean)
  }
  return trimmed ? [trimmed] : []
}

export function parseRule(source: string, content: string): Rule | undefined {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return undefined
  const frontmatterText = match[1]
  const body = match[2]
  if (frontmatterText === undefined || body === undefined) return undefined

  const frontmatter: RuleFrontmatter = { globs: [], alwaysApply: false }
  let readingGlobs = false

  for (const line of frontmatterText.split(/\r?\n/)) {
    const item = line.match(/^\s*-\s*(.+)$/)
    if (readingGlobs && item) {
      frontmatter.globs.push(parseValue(item[1] ?? ""))
      continue
    }

    readingGlobs = false
    const field = line.match(/^\s*([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/)
    if (!field) continue

    const key = field[1] ?? ""
    const value = field[2] ?? ""
    if (key === "globs") {
      readingGlobs = value.length === 0
      frontmatter.globs.push(...parseGlobs(value))
    }
    if (key === "alwaysApply") frontmatter.alwaysApply = parseValue(value).toLowerCase() === "true"
  }

  if (!frontmatter.alwaysApply && frontmatter.globs.length === 0) return undefined
  return { source, body: body.trim(), ...frontmatter }
}

async function findRuleFiles(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true, encoding: "utf8" })
    const files = await Promise.all(
      entries.map(async (entry) => {
        const path = resolve(directory, entry.name)
        if (entry.isDirectory()) return findRuleFiles(path)
        return entry.isFile() && entry.name.endsWith(".mdc") ? [path] : []
      }),
    )
    return files.flat()
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
}

function configuredRuleGlob(directory: string): Bun.Glob {
  const path = directory.replaceAll("\\", "/").replace(/\/+$/, "")
  return new Bun.Glob(`${path}/**/*.mdc`)
}

async function findConfiguredRuleFiles(worktree: string, directories: string[]): Promise<string[]> {
  const files = await Promise.all(
    directories.map(async (directory) =>
      Array.fromAsync(
        configuredRuleGlob(directory).scan({ cwd: worktree, absolute: true, dot: true, onlyFiles: true }),
      ),
    ),
  )
  return files.flatMap((files) => files.sort())
}

export function parseOptions(options: PluginOptions | undefined): RulesOptions {
  if (options?.rules === undefined) return {}
  if (!Array.isArray(options.rules) || options.rules.some((path) => typeof path !== "string" || path.trim() === "")) {
    throw new TypeError('[opencode-rules] "rules" must be an array of non-empty directory paths')
  }
  return { rules: options.rules }
}

export async function loadRules(worktree: string, configuredDirectories: string[] = []): Promise<Rule[]> {
  const defaultDirectories = [RULE_DIRECTORIES[1]!, resolve(worktree, RULE_DIRECTORIES[0]!)]
  const files = [
    ...(await Promise.all(defaultDirectories.map(findRuleFiles))).flatMap((files) => files.sort()),
    ...(await findConfiguredRuleFiles(worktree, configuredDirectories)),
  ]
  const seen = new Set<string>()
  const rules: Rule[] = []

  for (const file of files) {
    try {
      const source = await realpath(file)
      if (seen.has(source)) continue
      seen.add(source)
      const rule = parseRule(source, await readFile(source, "utf8"))
      if (rule) rules.push(rule)
    } catch (error) {
      console.warn(`[opencode-rules] Could not load ${file}:`, error)
    }
  }
  return rules
}

export function matchesRule(rule: Rule, worktree: string, filePath: string): boolean {
  const path = relative(worktree, filePath).split(sep).join("/")
  return path !== "" && !path.startsWith("../") && !isAbsolute(path) && rule.globs.some((glob) => new Bun.Glob(glob).match(path))
}

export class RuleTracker {
  private readonly accessed = new Map<string, Set<string>>()
  private readonly injected = new Map<string, Set<string>>()

  access(sessionID: string, filePath: string): void {
    const paths = this.accessed.get(sessionID) ?? new Set<string>()
    paths.add(filePath)
    this.accessed.set(sessionID, paths)
  }

  consume(sessionID: string, rules: Rule[], worktree: string): Rule[] {
    const injected = this.injected.get(sessionID) ?? new Set<string>()
    const accessed = this.accessed.get(sessionID) ?? new Set<string>()
    const applicable = rules.filter(
      (rule) =>
        !injected.has(rule.source) &&
        (rule.alwaysApply || [...accessed].some((filePath) => matchesRule(rule, worktree, filePath))),
    )
    for (const rule of applicable) injected.add(rule.source)
    this.injected.set(sessionID, injected)
    return applicable
  }
}

function getFilePath(args: Record<string, unknown>, worktree: string): string | undefined {
  for (const name of FILE_ARGUMENT_NAMES) {
    const value = args[name]
    if (typeof value !== "string") continue
    const path = isAbsolute(value) ? resolve(value) : resolve(worktree, value)
    const fromWorktree = relative(worktree, path)
    if (fromWorktree === "" || (!fromWorktree.startsWith(`..${sep}`) && fromWorktree !== "..")) return path
  }
}

const OpenCodeRules: Plugin = async ({ worktree }, options) => {
  const { rules: directories = [] } = parseOptions(options)
  const tracker = new RuleTracker()

  return {
    "tool.execute.before": async (input, output) => {
      if (!(["read", "edit", "write"] as string[]).includes(input.tool)) return
      const filePath = getFilePath(output.args as Record<string, unknown>, worktree)
      if (filePath) tracker.access(input.sessionID, filePath)
    },
    "experimental.chat.system.transform": async (input, output) => {
      if (!input.sessionID) return
      const rules = tracker.consume(input.sessionID, await loadRules(worktree, directories), worktree)
      for (const rule of rules) {
        output.system.push(`## Rule: ${rule.source}\n${rule.body}`)
      }
    },
  }
}

export default OpenCodeRules
