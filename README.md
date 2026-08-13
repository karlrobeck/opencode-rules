# opencode-rules

Cursor-style, path-aware instruction rules for [OpenCode](https://opencode.ai).

`opencode-rules` injects a rule when OpenCode first reads, edits, or writes a file matching that rule. Each rule is injected at most once per OpenCode session, so repeated tool calls do not grow the context.

## Requirements

- OpenCode `1.18.15`
- Bun

## Installation

After publishing to npm, install it with:

```bash
opencode plugin opencode-rules
```

Install directly from this GitHub repository with Bun's Git specifier:

```bash
opencode plugin git+https://github.com/karlrobeck/opencode-rules.git
```

For local development, reference this checkout directly in `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["file:///absolute/path/to/opencode-rules/index.ts"]
}
```

Quit and restart OpenCode after changing its plugin configuration.

### Additional Rule Directories

Add worktree-relative rule directories with the plugin's `rules` option. Entries support Bun glob syntax and matched directories are scanned recursively for `.mdc` files.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": [
    "opencode-helicone-session",
    [
      "opencode-rules",
      {
        "rules": ["docs/standards/*", "packages/*/.rules"]
      }
    ],
    "@nick-vi/opencode-type-inject"
  ]
}
```

Plugin options belong to the same two-item array as `opencode-rules`. Other plugins remain separate entries and do not receive the `rules` option. Configured directories supplement the default locations below rather than replacing them.

## Rule Locations

The plugin scans `.mdc` files recursively from both locations:

- `~/.config/opencode/rules/` for personal rules shared by every project.
- `.opencode/rules/` at the active worktree root for project rules.
- Directories matched by `rules` in the plugin options.

Global rules load before project rules, followed by configured directories in option order; each source is sorted by path. A rule file reached through multiple paths, such as overlapping globs or a symlink, is loaded once.

## Rule Format

Rule files use Cursor-compatible Markdown with YAML-style frontmatter.

```md
---
description: API conventions
globs:
  - src/api/**/*.ts
  - src/routes/**/*.ts
alwaysApply: false
---

Use the shared API error helpers. Validate request data at the boundary.
```

`globs` accepts a single pattern, an inline list, or a YAML-style list. Patterns use Bun's native glob syntax, including `*`, `**`, character classes, and brace expansion.

```md
---
description: TypeScript conventions
globs: "src/**/*.{ts,tsx}"
---

Prefer explicit return types for exported functions.
```

Use `alwaysApply: true` for instructions that should apply without a file match:

```md
---
description: Verification
alwaysApply: true
---

Run focused tests before reporting completion.
```

A rule must set `alwaysApply: true`, provide one or more `globs`, or both. Rules with invalid or missing applicability are ignored.

## Injection Behavior

- Global and project `alwaysApply` rules are injected during the first model turn.
- A glob rule is injected after the first matching `read`, `edit`, or `write` operation, before the next model turn.
- A rule is never injected again during the same session, even when later file operations also match it.
- Rule files are re-read before every injection check. Changes apply to rules that have not yet been injected; a consumed rule remains consumed for that session.
- Only files inside the active worktree can activate path-specific rules.

## Development

```bash
bun test
bun run typecheck
```
