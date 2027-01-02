# Contributing to DSH Game Studio

DSH Game Studio welcomes focused bug fixes, DSH compatibility improvements,
documentation corrections, tests, and carefully scoped features.

All contributions, including source, comments, tests, documentation, issues,
and commit messages, must be written in English. Translated Plugin Manager
metadata under `locale/` is the documented exception.

## Development setup

Use [pnpm](https://pnpm.io/) for every dependency and script operation. Do not
use npm or commit an npm-generated lockfile.

```sh
pnpm install
pnpm run build
pnpm run typecheck
pnpm run typecheck:scripts
pnpm run check
pnpm run check:commits -- HEAD~1..HEAD
```

`pnpm run check` runs the source type check, the scripts/tests type check, the
test suite, content verification, and package verification.
`pnpm run typecheck:scripts` runs `tsc -p tsconfig.scripts.json --noEmit` over
`scripts/**/*.ts` and `tests/**/*.ts`, so generator and verifier changes are
typechecked as well as the runtime sources. Tests must not require a live DSH
profile, the ignored upstream checkout, or external network access;
generator transforms are covered by offline fixture tests.
`pnpm run check:commits -- <range>` validates commit messages in a Git revision
range.

GitHub Actions runs on pushes to every branch, pull requests, and manual
dispatch. The `verify` job runs `pnpm run check` on Ubuntu with Node.js 22; a
separate `generated-content` job fetches the pinned upstream source and runs
`pnpm run check:generated`; a `smoke` matrix runs source/scripts type checks and
the runtime build plus unit tests on macOS and Windows with Node.js 22 (the full
suite on macOS and the portable non-POSIX subset on Windows); and the
`commit-messages` job validates every commit in range plus the pull request
squash title. Third-party actions are pinned to full reviewed commit SHAs. CI
rejects a committed `dist/` runtime that differs from a fresh build and a
generated `studio/` tree or `upstream.lock.json` that differs from the generator.

Regenerating content needs the ignored pinned reference checkouts:

```sh
pnpm run upstream:checkout
pnpm run generate:studio
pnpm run check:generated
```

`upstream:checkout` fetches the Claude Code Game Studios commit declared in
`scripts/lib/upstream-meta.ts` into `refers/Claude-Code-Game-Studios/` and the
two reference commits into `refers/awesome-gamedev-agent-skills/` and
`refers/opengame/`.
`generate:studio` stages and validates the new files before swapping them into
place; `check:generated` is read-only and exits nonzero on any missing, changed
or extra generated file or lock drift. `pnpm run verify:content` still works
without the upstream checkout by checking the packaged manifest. The upstream
metadata is centralized in `scripts/lib/upstream-meta.ts`; package/release
expectations in verifiers come from `package.json` and `upstream.lock.json`.

The compiled runtime under `dist/` is committed because DSH installs Git-hosted
packages from their checked-out tree. After changing `src/`, run
`pnpm run build` and include the regenerated `dist/` files in the same change.
CI rejects a committed runtime that does not match the source.

## Commit message standard

This repository follows [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).

```text
<type>[optional scope][!]: <description>

[optional body]

[optional footer(s)]
```

### Header rules

- Use a lowercase type from the table below.
- Add a scope in parentheses when it clarifies the affected area, for example
  `fix(hooks): ...` or `feat(cli): ...`.
- Write the description in the imperative mood, as a command to the codebase:
  `add`, not `added` or `adds`.
- Start the description with lowercase and do not end it with a period.
- Keep the complete header at 72 characters or fewer.
- Put exactly one blank line between the header and the body.

### Types

| Type | Use for |
|---|---|
| `feat` | A new capability visible to users or plugin consumers |
| `fix` | A defect fix or compatibility correction |
| `docs` | Documentation-only changes |
| `refactor` | A behavior-preserving code restructuring |
| `test` | Adding or correcting tests only |
| `perf` | A measurable performance improvement |
| `build` | Build system, dependencies, or package metadata |
| `ci` | Continuous integration configuration |
| `chore` | Maintenance that does not fit another type |
| `revert` | Reverting an earlier commit |

Common scopes are `skills`, `hooks`, `config`, `cli`, `workspace`, `qa`, `scaffold`, `runtime`,
`icon`, `docs`, `deps`, and `release`. A scope is optional and should name the
smallest meaningful area rather than a person or an entire project.

### Body and footers

Use the body to explain **why** the change is needed and anything a reviewer
needs to know that the diff does not show. Wrap body lines at 72 characters.
Do not merely restate the diff.

Reference issues in the footer, for example `Refs: #42` or `Closes: #42`.
A contributor may add a `Signed-off-by:` trailer when they certify the
Developer Certificate of Origin.

### Breaking changes

Mark a breaking change with `!` immediately before the colon **and** include a
`BREAKING CHANGE:` footer. The footer must start with `BREAKING CHANGE:` in
uppercase and describe both what breaks and the migration path.

```text
feat(config)!: rename the rigor key to review depth

BREAKING CHANGE: `modes.rigor` is now `modes.review_depth`. Existing project
files must rename the key; the resolver reports the old key in `notes`.
```

### Examples

```text
feat(skills): expose the studio catalog through the native DSH provider
fix(config): fall back to minimal rigor for invalid values
docs(readme): document local plugin installation and first-run setup
refactor(hooks): share project-scoped advisory formatting
test(cli): cover idempotent workspace initialization
build(deps): update TypeScript to 5.9.3
```

### Avoid

```text
update files                       # no type, vague description
fix: Fixed the bug.                # past tense and trailing period
Feat(UI): add stuff                # uppercase type, vague scope and description
feat: add hooks and rewrite all    # too broad; split the work
```

The same rules are enforced in CI. To check your branch locally before pushing:

```sh
pnpm run check:commits -- origin/main..HEAD
```

Every commit in the checked range must pass, including its header, body line
length, and breaking-change footer rules. Merge commits are **not** exempt:
GitHub's default `Merge pull request #…` message does not meet this standard.

This repository uses squash merges. The pull request title becomes the squash
commit title with a `(#<number>)` suffix, so CI validates both the PR title and
every commit on the branch. Keep the title in the same Conventional Commits
format and keep the resulting header within 72 characters.

## Pull requests

Keep each pull request focused on one outcome. Include:

1. What changed and why.
2. Which DSH version and operating system you tested.
3. The exact verification commands you ran and their results.
4. Documentation updates when behavior, configuration, or installation changes.

Do not claim compatibility that you have not exercised. If a change touches a
DSH event or service contract, cite the running contract or source you checked.

## Content changes

The studio catalog is generated from Claude Code Game Studios,
awesome-gamedev-agent-skills and opengame. Do not hand-edit generated files
under `studio/`, including `studio/qa/`, `studio/awesome/`, `studio/opengame/`,
`studio/kits/` and `studio/scaffold/`; update the transformation in
`scripts/port-upstream.ts`, `scripts/port-awesome.ts`, `scripts/port-opengame.ts` or `scripts/qa-port.ts`,
then run:

```sh
pnpm run upstream:checkout
pnpm run generate:studio
pnpm run check:generated
pnpm run verify:content
node dist/cli.js qa validate
```

The generated catalog, QA harness and project scaffold are adapted from
Claude Code Game Studios; reference skills, router, trigger data and runtime kits
are adapted from awesome-gamedev-agent-skills and opengame. The adapted QA harness is packaged under `studio/qa/`
and keeps its full upstream MIT notice in `studio/qa/ATTRIBUTION.md`; the
package-root `THIRD_PARTY_NOTICES.md` reproduces the full upstream MIT notice
for all adapted skills, role cards, rules, templates, helper scripts, QA harness
and project scaffold. QA catalog, rubric, specs and templates are adapted data,
not targets for hand edits. Mutable QA history is written only to
`.dsh/qa-state/` after explicit user approval.

Keep project documentation focused on DSH Game Studio and its upstream
references: Claude Code Game Studios, awesome-gamedev-agent-skills and opengame. DSH Game Studio is an independent project that also
develops its own DSH-first features; do not describe it as only a port or add
references to unrelated projects.

## Licensing

By contributing, you agree that your contribution is licensed under the MIT
License in [LICENSE](LICENSE), copyright Phạm Văn Định. Upstream attribution is
recorded under [License and attribution](README.md#license-and-attribution);
the full upstream MIT notice covering all adapted material travels with the
package in `THIRD_PARTY_NOTICES.md`. The QA harness also retains its notice in
`studio/qa/ATTRIBUTION.md`.
