---
name: markdown-hygiene
description: Configure, run, or audit Markdown linting, formatting, Unicode/Trojan Source safety, and local link integrity for Saddle documentation and skill files. Use when editing docs, adding Markdown governance checks, wiring pre-commit/CI doc gates, or resolving linter/formatter conflicts with Prettier.
---

# Markdown and documentation hygiene

Keep Markdown structurally valid, mechanically formatted, free of hidden Unicode attacks, and free of stale monorepo paths or broken local links.

## 1. Two tools, one order, proven convergence

Use **both** `markdownlint-cli2` (linter) and `mdformat` (formatter), because they solve different problems:

- **`markdownlint-cli2`** evaluates numbered structural and semantic rules (missing fenced-code language tags `MD040`, skipped heading levels `MD001`, bare URLs `MD034`, duplicate headings `MD024`) and reports violations by rule ID.
- **`mdformat`** parses CommonMark/GFM to an AST and reprints canonical layout (lists, spacing, table alignment). A formatter cannot report semantic defects it does not rewrite; a linter cannot normalize whole-document layout reliably.

**Execution order is mandatory:**
1. `markdownlint-cli2` runs **first** (`--fix` locally; read-only in CI).
2. `mdformat` runs **second** (`--check` in CI) so the formatter has the last word on layout.

**Verify convergence:** Whenever adding or upgrading either tool or changing rules, run `markdownlint-cli2 --fix` -> `mdformat` -> `markdownlint-cli2` -> `mdformat --check` on representative Saddle files (YAML frontmatter in `.agents/skills/*/SKILL.md`, GFM tables in `GOVERNANCE.md`, inline HTML in `README.md`, and language-tagged code fences) and verify zero remaining lint errors and zero diff on the second pass.

### Prettier conflict prevention

Saddle uses Prettier (`.prettierrc.js`) for JS/TS/JSON code. **Do not let Prettier format Markdown** once `mdformat` is adopted: add `*.md` to `.prettierignore` so Prettier and `mdformat` never fight over tables, list indentation, or line wrapping.

## 2. Shared NUL-safe file inventory and configuration

Drive **all three** Markdown checks (`markdownlint-cli2`, `mdformat`, and the offline link checker) from **one shared NUL-safe tracked-file inventory** with identical exclusions, so hidden repo-owned files (`.agents/skills/**/*.md`, `.github/**/*.md`) are always covered, filenames containing spaces never break shell expansion, and `THIRD_PARTY_NOTICES.md` / `licenses/**` are consistently excluded everywhere:

```sh
git ls-files -z -- '*.md' ':!THIRD_PARTY_NOTICES.md' ':!licenses/**'
```

### `.markdownlint-cli2.jsonc`

```jsonc
{
  "config": {
    // Allow prose lines longer than 80 chars; mdformat runs with --wrap no.
    "MD013": false,
    // Allow intentional inline HTML (e.g., centered logo <img> in README.md).
    "MD033": false,
    // mdformat owns table alignment and runs last; disable table-style conflicts.
    "MD060": false
  },
  // Keep exclusions aligned with mdformat and the link checker.
  "ignores": [
    "node_modules/**",
    "rust/target/**",
    "build/**",
    "artifacts/**",
    "licenses/**",
    "THIRD_PARTY_NOTICES.md"
  ]
}
```

Rules for fixing linter findings:
- When rolling out, run `markdownlint-cli2 --fix` over the shared tracked Markdown inventory once and inspect the diff.
- Do **not** disable `MD040` (fenced code language). Add an explicit language tag to every bare fence; use `text` for directory trees, terminal output, paths, and pseudo-code.
- Exempt generated or third-party notice files (`THIRD_PARTY_NOTICES.md`, `licenses/**`) explicitly rather than weakening rules globally. Keep repo-owned `.agents/skills/**` checked.

### `mdformat` flags and pinned plugins

Always run `mdformat` with:
- `--wrap no` (prevents noisy prose reflow diffs across long sentences and tables)
- `--number` (ordered lists remain explicitly numbered `1.`, `2.`, `3.`)
- Pinned `mdformat-gfm==<ver>` (preserves GFM tables, task lists, strikethrough, autolinks)
- Pinned `mdformat-frontmatter==<ver>` (preserves YAML `---` frontmatter in `.agents/skills/*/SKILL.md` and `.github/ISSUE_TEMPLATE/*.md`)

Note: `mdformat` flattens dialects its parser does not model (MDX, Liquid, MyST directives). Saddle uses plain CommonMark + GFM + YAML frontmatter.

### Pre-commit hook snippet (verify and pin exact versions before installing)

Check current versions via `npm view markdownlint-cli2 version`, PyPI JSON API for `mdformat`, `mdformat-gfm`, and `mdformat-frontmatter`, and GitHub releases before committing `.pre-commit-config.yaml`:

```yaml
  - repo: https://github.com/DavidAnson/markdownlint-cli2
    rev: <pinned-tag>
    hooks:
      - id: markdownlint-cli2
        args: [--fix]
  # mdformat runs after markdownlint-cli2 so it owns final layout.
  - repo: https://github.com/hukkin/mdformat
    rev: <pinned-tag>
    hooks:
      - id: mdformat
        args: [--wrap, "no", --number]
        additional_dependencies:
          - mdformat-gfm==<pinned-ver>
          - mdformat-frontmatter==<pinned-ver>
        exclude: ^(THIRD_PARTY_NOTICES\.md|licenses/)
```

In CI, run both checks **read-only** (no `--fix`, and pass `--check` to `mdformat`).

## 3. Targeted Unicode and Trojan Source safety

Saddle is a multilingual/CJK terminal and chat application whose production code, UI copy, and docs legitimately contain non-ASCII glyphs (for example, `AgentChatView.tsx`, `SftpDownloadService.kt`, `apps/saddle/src/locales/en.ts`, `apps/saddle/assets/terminal-fonts/README.md`, and `README.md`). Blanket strict-ASCII enforcement across the whole repository is disproportionate.

Use a **targeted Unicode policy** across all tracked text files (code, configs, skills, and docs):
1. **Hard-block dangerous bidi & invisible controls everywhere** (narrowly reviewed per-file exemptions only for intentional security-test fixtures testing those exact code points):
   - Bidirectional override/isolate controls (Trojan Source, CVE-2021-42574): `U+202A`–`U+202E`, `U+2066`–`U+2069`, `U+200E`, `U+200F`, `U+061C`.
   - Zero-width space / word joiner / mid-file BOM: `U+200B`, `U+2060`, `U+FEFF` (after byte 0).
2. **Allow narrowly reviewed ZWJ/ZWNJ (`U+200D`, `U+200C`) where legitimate:** `U+200D` is required by UTS #51 emoji sequences and script shaping in terminal/chat rendering fixtures, localization, and Unicode tests; flag `U+200C`/`U+200D` in ordinary code identifiers/configs while permitting reviewed exemptions in rendering, locale, and Unicode fixture files.
3. **Scope smart-quote detection to syntactic contexts:** Reject curly quotes (`‘`, `’`, `“`, `”`) in shell, YAML, JSON, TOML, and code syntax outside string literals / documented locale exemptions (`apps/saddle/src/locales/en.ts`), while allowing intentional prose typography (`—`, `→`, `×`, `·`, `…`, box-drawing, CJK, UI glyphs) in Markdown docs and UI strings.

Implement this as a small self-contained Python check in the governance catalog over `git ls-files -z` with unit tests covering bidi overrides, zero-width spaces, legitimate ZWJ emoji fixtures, syntactic smart quotes, and allowed CJK/box-drawing prose.

## 4. Local link, path, and fragment integrity

Formatting does not catch broken documentation after a monorepo restructure. Saddle's docs drifted when paths moved (`packages/react-native-saddle-ssh/rust/...` -> `rust/crates/saddle-ssh/...`, `scripts/...` -> `tools/...`, removed `docs/herdr-core.md` and `CONTRIBUTING.md`).

Run an offline Markdown link + fragment check in `ci` over the **shared NUL-safe tracked-file inventory**:

```sh
git ls-files -z -- '*.md' ':!THIRD_PARTY_NOTICES.md' ':!licenses/**' \
  | xargs -0 lychee --offline --include-fragments --no-progress
```

Requirements (whether using `lychee --offline --include-fragments` or an AST-based script):
- Pass `--include-fragments` explicitly (`lychee --offline` alone does not validate heading anchors).
- Use the shared NUL-safe tracked inventory so `THIRD_PARTY_NOTICES.md` and `licenses/**` are excluded consistently and whitespace in paths is safe.
- Skip fenced code blocks and inline code unless explicitly opted in.
- Verify every relative file link resolves to a tracked file (add a tracked-target check if link integrity requires Git membership, not just an untracked build output) and every `#anchor` matches a real heading slug in the target file.
- Never make live HTTP requests in PR CI (run external URL checks only in an optional scheduled/manual audit so third-party outages do not block PRs).

## 5. Writing discipline for docs and specs

Apply plain, dense technical writing to `GOVERNANCE.md`, `docs/*.md`, `.agents/skills/**`, and design notes:
- Short sentences, one claim each; use bullet lists or tables wherever prose carries a set.
- Ban historical narration ("previously we did X, then we refactored Y") — Git history holds it. State current ownership, invariants, and boundaries.
- Never couple unit tests to live `README.md`, `docs/*.md`, or `docs/*.svg` files; move test inputs into `apps/saddle/__tests__/fixtures/` so documentation edits cannot break CI. (Note that `rust/crates/{herdr-protocol,agent-transcript-core,agent-transcript-view}/README.md` are compiled via `include_str!` and run Rust doctests, so treat them as code/test inputs rather than neutral docs.)
- Keep `docs/ARCHITECTURE.md` and `docs/feature-map.md` aligned with reality: when a subsystem is deleted from code, delete its section from architecture docs in the same PR.
