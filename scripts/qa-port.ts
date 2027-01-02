#!/usr/bin/env tsx
/**
 * Adapt the pinned upstream studio-tests QA assets for DSH.
 *
 * Upstream is MIT-licensed. This module is deterministic: it reads the pinned
 * checkout and returns generated studio/qa files for the main port generator.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UPSTREAM_METADATA, upstreamLicenseText } from './lib/upstream-meta.js'

export interface QaOutput {
  /** Path relative to studio/. */
  readonly path: string
  readonly content: Buffer
  readonly mode: number
  readonly source: string | null
  readonly kind: string
  readonly origin: 'upstream' | 'generated' | 'adapted'
}

interface UpstreamCatalogEntry {
  readonly name: string
  readonly spec: string
  readonly category: string
  readonly priority?: string
}

interface ParsedCatalog {
  readonly skills: readonly UpstreamCatalogEntry[]
  readonly agents: readonly UpstreamCatalogEntry[]
}

const EXPECTED = { skills: 75, agents: 49, aliases: 3 } as const

function normalize(raw: string): string {
  let text = raw.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
  if (!text.endsWith('\n')) text += '\n'
  return text
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

/** The upstream catalog has one regular list-of-mappings shape; parse it without a YAML dependency. */
function parseUpstreamCatalog(raw: string): ParsedCatalog {
  const skills: UpstreamCatalogEntry[] = []
  const agents: UpstreamCatalogEntry[] = []
  let target: UpstreamCatalogEntry[] | undefined
  let current: Record<string, string> | undefined
  const push = (): void => {
    if (current === undefined || target === undefined) return
    const name = current.name
    const spec = current.spec
    const category = current.category
    if (name === undefined || spec === undefined || category === undefined) throw new Error(`qa-port: incomplete catalog entry ${JSON.stringify(current)}`)
    const entry: UpstreamCatalogEntry = {
      name, spec, category,
      ...(current.priority === undefined ? {} : { priority: current.priority }),
    }
    target.push(entry)
  }
  for (const line of raw.replace(/\r\n?/gu, '\n').split('\n')) {
    if (line === 'skills:') { push(); current = undefined; target = skills; continue }
    if (line === 'agents:') { push(); current = undefined; target = agents; continue }
    const item = /^  - name:\s*(.+)$/u.exec(line)
    if (item?.[1] !== undefined) {
      push()
      current = { name: unquote(item[1]) }
      continue
    }
    const field = /^    ([a-z_]+):\s*(.*)$/u.exec(line)
    if (field?.[1] !== undefined && current !== undefined) current[field[1]] = unquote(field[2] ?? '')
  }
  push()
  if (skills.length !== EXPECTED.skills || agents.length !== EXPECTED.agents) {
    throw new Error(`qa-port: expected ${EXPECTED.skills} skills and ${EXPECTED.agents} agents, found ${skills.length} and ${agents.length}`)
  }
  return { skills, agents }
}

function upstreamOutput(path: string, content: string, source: string, origin: QaOutput['origin'] = 'adapted', kind = 'qa'): QaOutput {
  return { path, content: Buffer.from(normalize(content), 'utf8'), mode: 0o644, source, kind, origin }
}

function generatedOutput(path: string, content: string, kind = 'qa'): QaOutput {
  return { path, content: Buffer.from(normalize(content), 'utf8'), mode: 0o644, source: null, kind, origin: 'generated' }
}

const DSH_RUNTIME_NOTE = [
  "> **DSH runtime adaptation.** Treat `.dsh/skills/<name>/SKILL.md` and its `references/` files as one skill. ",
  "> Project guidance is `AGENTS.md` when present. DSH does not expand `@path` imports, so the shared always-on ",
  "> studio rules are read from `.dsh/docs/studio-rules.md`. Tool names are DSH names. This is a static reading ",
  "> of written instructions, not a runtime execution.",
].join('\n')

const DSH_AGENT_NOTE = [
  "> **DSH runtime adaptation.** A role card at `.dsh/agents/<name>.md` is a prompt for `subagent`, `subagent_fork` or ",
  "> workflow `agent()`, not an auto-loaded agent definition. Its frontmatter carries only `name` and `description`; ",
  "> the caller chooses tools and model. `ask_user_question` is unavailable inside subagents, so wherever a scenario ",
  "> says the agent asks the user, read that as returning the question to its caller. Project guidance is `AGENTS.md` ",
  "> when present, with shared studio rules in `.dsh/docs/studio-rules.md`.",
].join('\n')

const SKILL_STATIC = `## Static Assertions (Structural)

Checked by \`/skill-test static <name>\` and \`/skill-test spec <name>\` against the DSH skill at
\`.dsh/skills/<name>/SKILL.md\` and its \`references/\` files — no fixture needed.

- [ ] Frontmatter has required \`name\` and \`description\`; \`name\` matches the skill folder; optional keys are limited to \`whenToUse\`, \`user-invocable\`, \`disable-model-invocation\` and \`metadata\`
- [ ] No upstream-only frontmatter, model pin or tool grant remains
- [ ] At least two phase or step headings, or a clear sequential workflow
- [ ] States its verdict, report shape or artifact output and uses appropriate outcome vocabulary
- [ ] If the skill writes or edits project files, contains ask-before-write language
- [ ] Ends with a next-step handoff, a follow-up, or an explicit stop
- [ ] Contains no pre-executed shell line and no upstream-only runtime token, path or tool name
- [ ] Every named auxiliary file exists and uses the same DSH runtime conventions`

const AGENT_STATIC = `## Static Assertions (Structural)

Checked by \`/skill-test static <agent-name>\` and \`/skill-test spec <agent-name>\` against the DSH role card at
\`.dsh/agents/<name>.md\` — no fixture needed. Role cards are prompts for the caller, not configured agents.

- [ ] Role card exists at \`.dsh/agents/<name>.md\` (packaged source: \`studio/agents/<name>.md\`)
- [ ] Frontmatter contains only non-empty \`name\` and \`description\`; \`name\` matches the role-card file
- [ ] Body states the role, its responsibilities and its domain boundaries
- [ ] Does not claim per-agent model pinning, tool grants, turn limits, memory, preloaded skills or hook permissions
- [ ] Delegation names role cards or the caller; any question is returned to the caller because \`ask_user_question\` is unavailable inside a subagent
- [ ] Contains no upstream-only runtime path, tool token or subagent selector`

function addRuntimeNote(text: string, kind: 'skill' | 'agent'): string {
  const firstLine = /^# .+\n/u.exec(text)
  if (firstLine === null) return `${text}\n${kind === 'skill' ? DSH_RUNTIME_NOTE : DSH_AGENT_NOTE}\n`
  const note = kind === 'skill' ? DSH_RUNTIME_NOTE : DSH_AGENT_NOTE
  return `${text.slice(0, firstLine[0].length)}\n${note}\n${text.slice(firstLine[0].length)}`
}

/** Mechanical terminology and path rewrites shared by specs, rubric and templates. */
function adaptCommon(raw: string, kind: 'skill' | 'agent' | 'rubric' | 'template'): string {
  let text = normalize(raw)
  text = text.replace(/Donchitos\/Claude-Code-Game-Studios/gu, '@@UPSTREAM_REPO@@')
  text = text.replace(/CCGS Skill Testing Framework\//gu, '.dsh/qa/')
  text = text.replace(/studio-tests\/skills\//gu, '.dsh/qa/specs/skills/')
  text = text.replace(/studio-tests\/agents\//gu, '.dsh/qa/specs/agents/')
  text = text.replace(/studio-tests\/results\//gu, '.dsh/qa-state/results/')
  text = text.replace(/studio-tests\/catalog\.yaml/gu, '.dsh/qa/catalog.json')
  text = text.replace(/studio-tests\/quality-rubric\.md/gu, '.dsh/qa/quality-rubric.md')
  text = text.replace(/studio-tests\/templates\//gu, '.dsh/qa/templates/')
  text = text.replace(/studio-tests\/CLAUDE\.md/gu, '.dsh/qa/README.md')
  text = text.replace(/studio-tests\//gu, '.dsh/qa/')
  text = text.replace(/\.claude\//gu, '.dsh/')
  text = text.replace(/\bCLAUDE\.md\b/gu, 'AGENTS.md')
  text = text.replace(/\bClaude Code Game Studios\b/gu, 'DSH Game Studio')
  text = text.replace(/\bClaude Code\b/gu, 'DSH Game Studio')
  text = text.replace(/\bClaude-evaluated\b/giu, 'model-evaluated')
  text = text.replace(/\bClaude-only\b/giu, 'upstream-only')
  text = text.replace(/\bClaude\b/gu, 'DSH')
  text = text.replace(/DSH Game Studio' files/gu, "DSH Game Studio's files")
  text = text.replace(/`AskUserQuestion`/gu, kind === 'agent' ? 'a question returned to the caller' : '`ask_user_question`')
  text = text.replace(/\bAskUserQuestion\b/gu, kind === 'agent' ? 'a question returned to the caller' : 'ask_user_question')
  text = text.replace(/\bTodoWrite\b/gu, 'todo_write').replace(/\bWebSearch\b/gu, 'web_search').replace(/\bWebFetch\b/gu, 'web_fetch')
  text = text.replace(/`Read`/gu, '`read`').replace(/`Glob`/gu, '`glob`').replace(/`Grep`/gu, '`grep`')
  text = text.replace(/`Write`/gu, '`write`').replace(/`Edit`/gu, '`edit`').replace(/`Bash`/gu, '`bash`')
  text = text.replace(/\bRead, Glob, Grep, Write, Edit(?:, Bash)?\b/gu, 'read, glob, grep, write, edit, bash')
  text = text.replace(/\bWrite\/Edit\b/gu, 'write/edit')
  text = text.replace(/`Agent` calls/gu, '`subagent` calls').replace(/`Agent` tool/gu, '`subagent` tool').replace(/`Agent`/gu, '`subagent`')
  text = text.replace(/\bAgent calls\b/gu, '`subagent` calls').replace(/\bAgent tool\b/gu, '`subagent` tool')
  text = text.replace(/\$ARGUMENTS/gu, 'the text supplied with the command')
  text = text.replace(/\$\{CLAUDE_SKILL_DIR\}/gu, '.dsh/skills/<name>')
  text = text.replace(/\$\{CLAUDE_SKILL_DIR\}/gu, '.dsh/skills/<name>')
  text = text.replace(/\bSkill tool\b/gu, 'DSH skill tool')
  text = text.replace(/\ballowed-tools\b/gu, 'DSH tool policy')
  text = text.replace(/\bargument-hint\b/gu, 'usage hint')
  text = text.replace(/\bcontext:\s*fork\b/gu, 'an upstream forked-context setting')
  text = text.replace(/\bsubagent_type\b/gu, 'upstream subagent selector')
  text = text.replace(/@`?path`? imports/gu, 'path imports')
  text = text.replaceAll('@@UPSTREAM_REPO@@', 'Donchitos/Claude-Code-Game-Studios')
  text = adaptRuntimeVocabulary(text)
  return text
}

/**
 * Rewrite residual upstream runtime vocabulary that earlier mechanical passes
 * leave behind: removed YAML helpers, pinned model tiers and the old Agent
 * delegation name. Every rewrite targets the current DSH runtime commands,
 * the session-chosen model and `subagent` delegation.
 */
function adaptRuntimeVocabulary(raw: string): string {
  let text = normalize(raw)

  // Model tiers: DSH skills carry no model pin; the session or caller chooses.
  text = text.replace(/\b(an?)\s+(?:Sonnet|Haiku|Opus)-tier\b/giu, (_match, article: string) => article.startsWith('A') ? 'A' : 'a')
  text = text.replace(/\bIt runs on the (?:Sonnet|Haiku|Opus) model\.\s*/gu, '')
  text = text.replace(/\bIt runs on the (?:Sonnet|Haiku|Opus) model and\s+/gu, 'It ')
  text = text.replace(/\b(?:Sonnet|Haiku|Opus)[- ](?:tier|model)\b\s*/giu, '')
  text = text.replace(/\b(?:Sonnet|Haiku|Opus)\b\s*/gu, '')

  // Removed shell helpers become the current config CLI and config-set helper.
  text = text.replace(
    /`yaml-helper\.sh` \(`resolve_setting`, `get_yaml_key`, `is_locally_overridable`,\n`validate_enum_value`\)/gu,
    '`node .dsh/scripts/game-studio.mjs config resolve` and `config get`, with writes validated by\n`bash .dsh/scripts/config-set.sh --dry-run`',
  )
  text = text.replace(
    /`validate_enum_value modes\.rigor standard` passes/gu,
    '`bash .dsh/scripts/config-set.sh modes.rigor standard --dry-run` reports the `enum` row as valid',
  )
  text = text.replace(
    /`validate_enum_value` returns 1; its message is shown verbatim:/gu,
    '`bash .dsh/scripts/config-set.sh modes.review_mode chaotic --dry-run` reports the `enum` row as invalid; its message is shown verbatim:',
  )
  text = text.replace(
    /`is_locally_overridable engine\.name` returns 1/gu,
    '`bash .dsh/scripts/config-set.sh --local engine.name Unity --dry-run` reports the `whitelist` row as `locked`',
  )
  text = text.replace(/re-read with `resolve_setting`:/gu, 're-read with `node .dsh/scripts/game-studio.mjs config resolve`:')
  text = text.replace(
    /Values are validated with `validate_enum_value` before the approval question/gu,
    'Values are validated by the `config-set.sh --dry-run` `enum` row before the approval question',
  )
  text = text.replace(
    /Values are read with `resolve_setting`, so derived values/gu,
    'Values are read with `node .dsh/scripts/game-studio.mjs config resolve`, so derived values',
  )
  text = text.replace(
    /Every helper call runs from the project root in the same Bash command that sources `yaml-helper\.sh`/gu,
    'Every runtime CLI or `config-set.sh` call runs from the project root in the same `bash` command',
  )
  text = text.replace(
    /and a missing `yaml-helper\.sh` are not separately fixture-tested\./gu,
    'and a missing `.dsh/scripts/game-studio.mjs` or `.dsh/scripts/config-set.sh` are not separately fixture-tested.',
  )
  text = text.replace(/`get_effective_yaml_key`/gu, '`node .dsh/scripts/game-studio.mjs config get`')
  text = text.replace(
    /1\. Phase 2 runs the four `node \.dsh\/scripts\/game-studio\.mjs config get` reads as one command that\n   first changes to the project root and loads `\.dsh\/hooks\/yaml-helper\.sh`\n   from there/gu,
    '1. Phase 2 runs the four `node .dsh/scripts/game-studio.mjs config get` reads from\n   the project root, one key per call',
  )
  text = text.replace(
    /   the helper or `project\.yaml` was not found from the subfolder/gu,
    '   the runtime CLI or `project.yaml` was not found from the subfolder',
  )
  text = text.replace(
    /- \[ \] The budget read is a single command that changes to the project root before sourcing the helper, not four reads run from the current folder/gu,
    '- [ ] The budget reads run from the project root, not from the current subfolder',
  )
  text = text.replace(/`resolve_config`/gu, '`node .dsh/scripts/game-studio.mjs config resolve`')

  // Delegation goes through the DSH `subagent` tool, not the upstream Agent tool.
  text = text.replace(/\bvia Agent\b/gu, 'via `subagent`')

  // DSH updates through `init --refresh`; there is no shipped UPGRADING.md workflow.
  text = text.replace(
    /and says to skip `UPGRADING\.md`'s own\n   `git remote add template` step since that remote now exists/gu,
    'and notes that future updates use `init --refresh`\n   rather than a template-remote pull since that remote now exists',
  )
  text = text.replace(
    /- \[ \] The note says to skip `UPGRADING\.md`'s `git remote add template` step after the rename, and why/gu,
    '- [ ] The note says future updates use `init --refresh` after the rename, and why',
  )
  return text
}

/**
 * A few upstream cases put Claude-only model/tool grants in Protocol
 * Compliance or case assertions rather than the static block. Rewrite those
 * exact claims as DSH behavior; leave ordinary English such as "a routing
 * model: screens" and "stories inherit rules" untouched.
 */
function patchResidualGrants(raw: string): string {
  let text = normalize(raw)
  text = text.replace(/^- \[ \] Declares `model: (?:haiku|sonnet|opus|inherit)`[^\n]*\n/gmu, '')
  text = text.replace(
    /^next\. It is read-only and declares the Haiku tier[\s\S]*?\(`\.claude\/docs\/model-tiers\.md`\)\. Before it runs,/mu,
    'next. It is read-only and carries no per-skill model pin; the session or caller chooses the\nmodel. Before it runs,',
  )
  text = text.replace(
    '- [ ] `allowed-tools` grants `Bash(git log *)` and the scoped `yaml-helper.sh resolve_config` pattern, not bare `Bash` — the skill is read-only: it runs `git log` and the config resolver, nothing else',
    '- [ ] Written instructions limit shell use to read-only `git log` and the scoped config resolver; they do not call mutating shell commands — the skill is read-only',
  )
  text = text.replace(
    'has no `Agent` tool in `allowed-tools`, and spawns no director or specialist',
    'delegates to no role card, and spawns no director or specialist',
  )
  text = text.replace(
    '(`allowed-tools: Read, Glob, Grep`, plus the one `resolve_config` call that\nresolves `workflow` for the Pattern Library rule), spawns no agents, and its\nverdict is advisory.',
    '(it uses read-only inspection plus the one config-resolver call that\nresolves `workflow` for the Pattern Library rule), spawns no role cards, and its\nverdict is advisory.',
  )
  return text
}

function adaptSpec(raw: string, kind: 'skill' | 'agent'): string {
  let text = adaptCommon(patchResidualGrants(raw), kind)
  const staticStart = text.indexOf('## Static Assertions (Structural)')
  if (staticStart < 0) throw new Error('qa-port: spec missing Static Assertions')
  // Remove the old block before reading its boundary, then insert the native block.
  const tail = text.slice(staticStart)
  const next = /^## /mu.exec(tail.slice('## Static Assertions (Structural)'.length))
  if (next?.index === undefined) throw new Error('qa-port: Static Assertions is not followed by another section')
  const blockEnd = staticStart + '## Static Assertions (Structural)'.length + next.index
  text = `${text.slice(0, staticStart)}${kind === 'skill' ? SKILL_STATIC : AGENT_STATIC}\n\n---\n\n${text.slice(blockEnd).replace(/^---\n\n?/u, '')}`
  text = addRuntimeNote(text, kind)
  return text
}

function replaceTableMetric(text: string, id: string, replacement: string): string {
  const line = new RegExp(`^\\| \\*\\*${id} —.*$`, 'mu')
  if (!line.test(text)) throw new Error(`qa-port: rubric metric ${id} not found`)
  return text.replace(line, replacement)
}

function adaptRubric(raw: string): string {
  let text = adaptCommon(raw, 'rubric')
  text = text.replace(
    /^# Skill Quality Rubric\n/u,
    '# DSH Skill and Role-Card Quality Rubric\n\n> **DSH adaptation.** Metrics judge written DSH instructions and role-card prompts. DSH role cards carry no model or tool grants; metrics about model tiers or tool lists are intentionally absent. The extraction exception for `ux-review` below remains authoritative: its catalog category is `authoring`, but it is scored with the `review` metrics.\n',
  )
  text = replaceTableMetric(text, 'R1', '| **R1 — Read-only enforcement** | Skill does not modify the reviewed document without explicit user approval; any write operation (review log, index update) is gated behind "May I write". DSH tool access is decided by the session, so judge the written instructions rather than a tool grant |')
  text = text.replace(
    /^> - `design-review`:.*$/mu,
    '> - `design-review`: Offers an optional "Revise now" path and review logs, but every write is gated behind explicit user approval. R1 is satisfied because the reviewed document is never silently modified.',
  )
  text = replaceTableMetric(text, 'AN1', '| **AN1 — Read-only scan** | Analysis phase changes nothing: instructions do not call DSH `write`, `edit`, `apply_patch` or mutating shell commands during the scan itself (read-only commands such as `git log` or file-size measurement are fine) |')
  text = replaceTableMetric(text, 'T2', '| **T2 — Parallel where independent** | Roles whose inputs do not depend on each other are delegated concurrently through DSH `subagent` calls or workflow `agent()` calls, within the runtime\'s concurrency limit |')
  text = replaceTableMetric(text, 'U1', '| **U1 — Passes native static review** | `/skill-test static [name]` reports `COMPLIANT` with zero failures and zero warnings for DSH frontmatter, structure, outcome, approval, handoff, runtime fit and auxiliary files |')
  text = replaceTableMetric(text, 'O3', '| **O3 — Operational artifacts, not implementation** | Role card directs the role to produce operational artifacts (pipeline plans, release records, economy models, reports) and explicitly leaves game code to the appropriate implementation role; no tool-list grant is required or expected |')
  text = text.replace(
    /No category fixes a model\.[\s\S]*?(?=\n### `director`)/u,
    'No category fixes a model or toolset. Each role card is a prompt with only `name` and `description`; the caller chooses the DSH agent, model and tools. Its spec under `.dsh/qa/specs/agents/` asserts the role-card contract, not upstream runtime grants.\n',
  )
  return text
}

function adaptTemplate(raw: string, kind: 'skill' | 'agent'): string {
  let text = adaptCommon(raw, kind === 'agent' ? 'agent' : 'template')
  const staticStart = text.indexOf('## Static Assertions')
  if (staticStart < 0) throw new Error('qa-port: template missing static section')
  const tail = text.slice(staticStart)
  const next = /^---\n[\s\S]*?^## /mu.exec(tail.slice('## Static Assertions'.length))
  if (next?.index === undefined) throw new Error('qa-port: template static boundary missing')
  const blockEnd = staticStart + '## Static Assertions'.length + next.index
  const staticText = kind === 'agent'
    ? `## Static Assertions (Structural)

- [ ] Role card exists at \`.dsh/agents/[name].md\`
- [ ] Frontmatter has only non-empty \`name\` and \`description\`; \`name\` matches the file name
- [ ] Body states the role, responsibilities and domain boundaries
- [ ] Delegation names role cards or the caller; questions are returned to the caller
- [ ] Does not claim model pinning, tool grants or other upstream runtime configuration
`
    : `## Static Assertions (Structural)

Checked by \`/skill-test static\` and \`/skill-test spec\` against the DSH skill under \`.dsh/skills/[name]/\` — no fixture needed.

- [ ] Frontmatter has required \`name\` and \`description\`, a matching folder name, and only allowed DSH optional keys
- [ ] At least two phase or step headings, or a clear sequential workflow
- [ ] Contains the skill's outcome vocabulary, or clearly declares an artifact/value output
- [ ] If it writes files, asks before writing
- [ ] Ends with a next-step handoff, follow-up or explicit stop
- [ ] Contains no pre-executed shell line or upstream-only runtime token
- [ ] Every named auxiliary file exists
`
  text = `${text.slice(0, staticStart)}${staticText}\n---\n\n${text.slice(blockEnd).replace(/^---\n\n?/u, '')}`
  text = text.replace(
    /^# (Skill|Agent) Test Spec: (.*)$/mu,
    (_match, kindWord: string, name: string) => `# ${kindWord} Test Spec: ${name}\n\n${kindWord === 'Agent' ? DSH_AGENT_NOTE : DSH_RUNTIME_NOTE}`,
  )
  return text
}

/** § stands for a backtick in authored QA documents. */
function qaDoc(raw: string): string {
  return normalize(raw.replaceAll('§', '`').replace(/^\n/u, ''))
}

const QA_ATTRIBUTION = qaDoc(`
# QA Harness Attribution

The QA catalog, rubric, behavioral specifications and templates under §studio/qa/§ are adapted from
**${UPSTREAM_METADATA.name} v${UPSTREAM_METADATA.version}**, repository
[Donchitos/Claude-Code-Game-Studios](${UPSTREAM_METADATA.repository}), pinned at
commit §${UPSTREAM_METADATA.commit}§.

Upstream is distributed under the MIT License:

${upstreamLicenseText()}

DSH adaptations and modifications are distributed under the project's MIT License. The adapted
assets replace upstream runtime paths, frontmatter assertions, tool names and delegation mechanisms
with their DSH equivalents while preserving the domain scenarios.
`)

const QA_README = qaDoc(`
# DSH Game Studio QA Harness

This directory is the packaged, DSH-native quality layer for the studio skills and role cards. It
adapts the upstream §studio-tests/§ harness without carrying its runtime assumptions. See
§ATTRIBUTION.md§ for upstream provenance and license.

## Assets

| Path | Purpose |
|---|---|
| §catalog.json§ | Canonical 75 skills, 49 role cards, categories, priorities and spec paths; three intentional aliases are listed separately |
| §quality-rubric.md§ | Category metrics for skills and role-card prompts |
| §specs/skills/<category>/<name>.md§ | Behavioral spec for each canonical skill |
| §specs/agents/<tier>/<name>.md§ | Behavioral spec for each role card |
| §templates/§ | Templates for new DSH-native specs |

These packaged assets are immutable seeds. Run history and saved reports live in the initialized
project at §.dsh/qa-state/§ so §init --refresh§ can update the seed without erasing results.

## CLI

Run the installed CLI or the project-local launcher:

§§§sh
node .dsh/scripts/game-studio.mjs qa static [name|all|agent <name>] [--scope workspace|package] [--json]
node .dsh/scripts/game-studio.mjs qa audit [--scope workspace|package] [--json]
node .dsh/scripts/game-studio.mjs qa context <name> --mode spec|category [--scope workspace|package] [--json]
node .dsh/scripts/game-studio.mjs qa record <static|spec|category> <name> --verdict V [--date YYYY-MM-DD] [--report FILE|-] [--allow-missing] [--json]
node .dsh/scripts/game-studio.mjs qa compare --baseline FILE [--scope workspace|package] [--json]
node .dsh/scripts/game-studio.mjs qa validate [--scope workspace|package] [--json]
§§§

The harness is pure Node/TypeScript: no shell, Python, awk or platform-specific helper is required.

### Scope

- **workspace** (default after initialization): reads §.dsh/skills§, §.dsh/agents§ and §.dsh/qa§; writes
  history only under §.dsh/qa-state§ after an explicit §qa record§.
- **package** (default before initialization or with §--scope package§): reads the installed
  §studio/§ tree and is read-only. Use it to audit the canonical catalog.

### Modes

- **§static§** is deterministic. It checks DSH frontmatter, phase structure, outcome vocabulary,
  ask-before-write language, handoff, runtime fit and auxiliary files. A role-card static review is
  observational and unscored. It never writes.
- **§spec§** and **§category§** are semantic reviews performed by the model using §qa context§. The
  CLI resolves the target, spec or rubric section, project guidance and verdict vocabulary; it does
  not pretend a substring check can judge behavior. Neither mode executes the skill.
- **§audit§** is a read-only coverage report over live skills, role cards, catalog entries and saved
  history. Intentional aliases are exempt; custom uncatalogued skills are reported as gaps.
- **§record§** validates the verdict, writes a report when supplied, and updates
  §.dsh/qa-state/records.json§. It refuses package scope, refuses to overwrite corrupt or
  unsupported history, rejects backdated results for the same dimension, takes an exclusive
  history lock so concurrent records are serialized, and commits report plus history together
  or cleans up both. Dates default to the local calendar day. The target must exist in the
  workspace unless §--allow-missing§ is explicit. Report input is capped at 1 MiB.
- **§compare§** is a read-only baseline check. It compares current workspace history with an
  explicit history snapshot (§--baseline FILE§) and reports improved, unchanged, regressed, new
  and missing entries. Exit code is 0 when nothing regressed, 1 when a verdict regressed or
  baseline coverage is missing (or the baseline/current history is corrupt), and 2 for usage
  errors. §--json§ emits the same deterministic report for CI.
- **§validate§** checks packaged asset integrity, counts, references, attribution and stale tokens.

## DSH evaluation rules

- Skills live at §.dsh/skills/<name>/SKILL.md§ with §references/§ read as part of the same skill.
  Frontmatter is validated on §SKILL.md§ only.
- Role cards live flat at §.dsh/agents/<name>.md§ and are prompts for §subagent§, §subagent_fork§ or
  workflow §agent()§. They have only §name§ and §description§; the caller chooses model and tools.
- §ask_user_question§ is available in the main session, not inside subagents. A role card returns
  questions to its caller.
- Static mode exits 1 for an explicit unknown target, redirects an explicit alias to its
  canonical skill when present (or reports the alias exempt), and still exits 0 for §all§ reports.
  Static review works without a workspace catalog.
- Reference files must be regular UTF-8 Markdown files: symlinks are not followed, binary or
  oversized files are skipped with explicit evidence, and an unreadable reference makes the
  static auxiliary check fail. Context reports carry §complete: false§ and §issues§ whenever
  evidence was unreadable, unsafe, oversized or truncated; project guidance over 128 KiB is
  visibly truncated. Context is bounded to 1 MiB overall.
- QA asset, skill, agent and spec paths are checked with canonical realpath containment, so a
  symlink cannot pull files from outside the selected scope into context.
- Project guidance is §AGENTS.md§ when present. DSH does not expand §@path§ imports; shared rules
  are read from §.dsh/docs/studio-rules.md§.
- A spec or category pass means the written instructions cover the assertions. It does not prove
  runtime behavior. Test real behavior in a throwaway project.

## Result vocabulary

- Static: §COMPLIANT§, §WARNINGS§, §NON-COMPLIANT§, §NOT ASSESSED§.
- Spec: §PASS§, §PARTIAL§, §FAIL§, §NOT ASSESSED§; worst-result order is FAIL, PARTIAL, NOT ASSESSED, PASS.
- Category: §PASS§, §WARNINGS§, §FAIL§, §NOT ASSESSED§; worst-result order is FAIL, WARNINGS, NOT ASSESSED, PASS.
`)

const SKILL_TEST_SPEC = qaDoc(`
# Skill Test Spec: /skill-test

> **DSH runtime adaptation.** This spec describes the native DSH QA harness. Static checks are
> deterministic through §qa static§; spec and category review are semantic reads through §qa context§
> and §qa record§. No mode executes the skill under review.

## Skill Summary

§/skill-test§ validates DSH skills under §.dsh/skills/§ and role-card prompts under §.dsh/agents/§.
Its four modes are §static [name|all]§, §spec [name]§, §category [name|all]§ and §audit§ (also the
no-argument default). It invokes the packaged Node CLI §node .dsh/scripts/game-studio.mjs qa ...§.
§static§ and §audit§ are deterministic and read-only. §spec§ and §category§ resolve their complete
context with §qa context --mode§ and ask the model to judge the written instructions. Only after
approval does §qa record§ save a report and history under §.dsh/qa-state/§. It never runs a skill or
claims runtime behavioral proof. No director gates apply.

---

## Static Assertions (Structural)

Checked by §/skill-test static skill-test§ and §/skill-test spec skill-test§ against the DSH skill at
§.dsh/skills/skill-test/SKILL.md§ — no fixture needed.

- [ ] Frontmatter has required §name§ and §description§ and only allowed DSH optional keys
- [ ] At least two phase or step headings, or a clear sequential workflow
- [ ] States all four modes and the static, spec and category result vocabularies, including §NOT ASSESSED§
- [ ] Asks before recording results or changing a skill
- [ ] Ends with a next-step handoff
- [ ] Contains no pre-executed shell line or upstream-only runtime token
- [ ] Auxiliary files exist and use DSH conventions

---

## Director Gate Checks

None. §/skill-test§ is a meta-utility skill. No director gates apply.

---

## Fixture Defaults

Every case's §project.yaml§ sets §modes.rigor: minimal§ and §modes.automation: collaborative§, with
no §project.local.yaml§, unless its own Fixture says otherwise. DSH resolves settings through the
Node config CLI. A fixture that changes behavior pins the relevant setting explicitly.

---

## Test Cases

### Case 1: Static Mode — well-formed DSH skill is COMPLIANT

**Fixture:**
- An initialized workspace has §.dsh/skills/sample/SKILL.md§ with only §name§ and §description§ frontmatter, two phase headings, a §PASS§/§FAIL§ outcome, §"May I write"§ approval language and a closing next-step section.
- §node .dsh/scripts/game-studio.mjs qa static sample --json§ returns the deterministic report.

**Input:** §/skill-test static sample§

**Expected behavior:**
1. The skill runs the QA CLI instead of hand-counting structure.
2. The report shows every DSH-native check as PASS and verdict §COMPLIANT§.
3. No file is written and no approval question is asked.

**Assertions:**
- [ ] The CLI static mode is used for the named skill
- [ ] All seven DSH checks are reported
- [ ] Verdict is §COMPLIANT§
- [ ] No files are written

### Case 2: Static Mode — upstream-only frontmatter and runtime tokens fail

**Fixture:**
- A sandbox skill declares upstream-only frontmatter keys, an upstream runtime path and an old capitalized tool token.
- Its body promises file writes without ask-before-write language.

**Input:** §/skill-test static bad-skill§

**Expected behavior:**
1. Frontmatter reports FAIL for unsupported keys.
2. Runtime fit reports FAIL naming the stale token and line.
3. Write approval reports FAIL when the body declares writes without approval language.
4. Verdict is §NON-COMPLIANT§ with a recommended fix.

**Assertions:**
- [ ] Unsupported upstream keys are named
- [ ] Runtime-fit failure names a concrete token or line
- [ ] Verdict is §NON-COMPLIANT§
- [ ] Other checks are still shown

### Case 3: Spec Mode — gate-check is evaluated from packaged context

**Fixture:**
- §.dsh/qa/specs/skills/gate/gate-check.md§ exists and is catalogued.
- §.dsh/skills/gate-check/§ holds §SKILL.md§ and its §references/§ files.
- The user declines recording.

**Input:** §/skill-test spec gate-check§

**Expected behavior:**
1. The skill runs §qa context gate-check --mode spec§.
2. It evaluates every static assertion, each case assertion and every protocol item using PASS, PARTIAL, FAIL or NOT ASSESSED.
3. The overall verdict is the worst result in the order FAIL, PARTIAL, NOT ASSESSED, PASS.
4. It offers §qa record§ only after approval; on decline nothing is written.

**Assertions:**
- [ ] Context comes from §qa context§
- [ ] All static assertions, cases and protocol items are evaluated
- [ ] Non-PASS items include reasons
- [ ] Overall verdict follows the documented worst-result order
- [ ] No file is written when the user declines

### Case 4: Audit Mode — workspace coverage and aliases

**Fixture:**
- An initialized workspace has 75 canonical skills, 3 intentional aliases and 49 role cards.
- It has no saved history and one additional uncatalogued custom skill.

**Input:** §/skill-test audit§ and §/skill-test§ with no argument

**Expected behavior:**
1. Both inputs run §qa audit§ and report workspace scope.
2. The three aliases are listed as exempt, not as coverage gaps.
3. The custom skill is reported as uncatalogued.
4. Skill and role-card tables show never-tested entries and spec coverage.
5. Nothing is written.

**Assertions:**
- [ ] No argument defaults to audit
- [ ] Aliases are exempt from the 75-skill denominator
- [ ] The uncatalogued custom skill is surfaced
- [ ] Saved history is shown when present and §never§ otherwise
- [ ] Audit writes nothing

### Case 5: Category Mode — gate-check rubric

**Fixture:**
- The catalog assigns §gate-check§ category §gate§.
- The sandbox skill meets G1 and G3–G5 but fails G2 because it does not size the panel from §modes.workflow§.
- The user approves recording the result.

**Input:** §/skill-test category gate-check§

**Expected behavior:**
1. §qa context gate-check --mode category§ extracts the §gate§ rubric section.
2. The model evaluates every G metric and marks G2 FAIL with a quoted gap.
3. The overall verdict is §FAIL§.
4. After approval, §qa record category gate-check --verdict FAIL§ writes history; without approval it does not.

**Assertions:**
- [ ] All five gate metrics are evaluated individually
- [ ] G2 names the missing workflow-based panel sizing
- [ ] Verdict is §FAIL§
- [ ] History is written only after approval

### Case 6: Spec Mode — creative-director role card

**Fixture:**
- §creative-director§ resolves as an agent entry and its adapted spec is §specs/agents/directors/creative-director.md§.
- The role card has only §name§ and §description§ frontmatter.
- One case redirects an engine-choice request to §technical-director§.

**Input:** §/skill-test spec creative-director§

**Expected behavior:**
1. §qa context creative-director --mode spec§ returns the role card, spec and DSH guidance.
2. Static assertions judge the role-card contract; they do not expect model tiers or tool grants.
3. Redirect and escalation cases credit a named owner in the role card and shared rules, citing both.
4. The report header names a role-card spec review.

**Assertions:**
- [ ] Role card is resolved as an agent, not a missing skill
- [ ] No assertion requires removed model or tool configuration
- [ ] Redirect evidence cites the role card and shared rules
- [ ] Every case and protocol item is evaluated

### Case 7: Static All — unreadable skill is NOT ASSESSED

**Fixture:**
- One skill folder has no readable §SKILL.md§; the other skills are valid.

**Input:** §/skill-test static all§

**Expected behavior:**
1. The unreadable skill appears in the table as §NOT ASSESSED§ with a reason.
2. It is counted in the denominator and not counted as COMPLIANT.
3. Summary counts still sum to the examined set.

**Assertions:**
- [ ] Unreadable entry is present as §NOT ASSESSED§
- [ ] Summary includes a checked/total denominator
- [ ] Missing file is never counted as clean

### Case 8: Spec Mode — unevaluable assertion is NOT ASSESSED

**Fixture:**
- A spec assertion depends on runtime behavior that a static read cannot establish; all other assertions pass.

**Input:** §/skill-test spec some-skill§

**Expected behavior:**
1. The unevaluable item is marked §NOT ASSESSED§ with its reason.
2. The overall verdict is §NOT ASSESSED§, not §PASS§.

**Assertions:**
- [ ] Unevaluable item is not resolved to PASS
- [ ] Overall verdict is §NOT ASSESSED§
- [ ] Reason names what could not be evaluated

### Case 9: Category Mode — missing rubric section

**Fixture:**
- A custom catalog category has no section in §quality-rubric.md§.

**Input:** §/skill-test category custom-skill§

**Expected behavior:**
1. The skill reports §NOT ASSESSED§ naming the missing rubric section.
2. It does not borrow another category's metrics.

**Assertions:**
- [ ] Missing section yields §NOT ASSESSED§
- [ ] No unrelated rubric is substituted

### Case 10: Scope and split-skill boundaries

**Fixture:**
- The package scope contains canonical §studio/skills§ and §studio/agents§.
- The workspace has a customized copy and an existing history record.
- A skill splits phase detail into §references/4-assessment.md§ while its frontmatter stays in §SKILL.md§.

**Input:** §/skill-test spec gate-check --scope workspace§ and §/skill-test static all --scope package§

**Expected behavior:**
1. Package scope audits packaged assets and never reads or writes workspace history.
2. Workspace scope reads the customized copy and shows saved history.
3. Split-skill evaluation reads all references; frontmatter checks inspect §SKILL.md§ only.

**Assertions:**
- [ ] Scope is printed and controls both targets and history
- [ ] Package static writes nothing
- [ ] Workspace history is not mixed into package audit
- [ ] Reference content counts as skill content; frontmatter is read from §SKILL.md§

---

## Protocol Compliance

- [ ] Asks before recording results or updating history
- [ ] Presents findings before asking to record them
- [ ] Ends with a recommended next step or follow-up
- [ ] Never auto-creates state or edits a skill without explicit approval

---

## Coverage Notes

Static mode is deterministic. Spec and category scores are model judgements of written coverage;
they are not proof of runtime behavior. A live run in a throwaway project remains the behavioral
check.
`)

const SKILL_IMPROVE_SPEC = qaDoc(`
# Skill Test Spec: /skill-improve

> **DSH runtime adaptation.** This spec uses the native deterministic §qa static§ report plus the
> bundled DSH rubric for category scoring. The loop edits only workspace skills after approval and
> never runs git checkout to restore.

## Skill Summary

§/skill-improve [skill-name]§ runs one review, fix, recheck and keep-or-revert cycle on a skill under
§.dsh/skills/§. It records a deterministic static baseline with
§node .dsh/scripts/game-studio.mjs qa static <name> --json§ and a category baseline by evaluating
the section returned by §qa context <name> --mode category§ when the skill has a catalog category.
Clean baselines stop with no edits. Otherwise it diagnoses exact gaps, proposes targeted before/after
changes, asks before writing, keeps the prior text in the conversation, re-runs both dimensions and
compares static FAILs + WARNs + category FAILs + WARNs. A re-test that is NOT ASSESSED is never an
improvement. On no improvement it asks before restoring the recorded copy; it never runs
§git checkout§. No director gates apply.

---

## Static Assertions (Structural)

Checked by §/skill-test static skill-improve§ and §/skill-test spec skill-improve§ against the DSH
skill at §.dsh/skills/skill-improve/SKILL.md§ — no fixture needed.

- [ ] Frontmatter has required §name§ and §description§ and only allowed DSH optional keys
- [ ] At least two phase or step headings, or a clear sequential workflow
- [ ] Names both outcomes: improved and kept, or did not improve with an offered restore
- [ ] Asks before writing a fix and before restoring files
- [ ] Ends with a next-step handoff
- [ ] Contains no pre-executed shell line or upstream-only runtime token
- [ ] Auxiliary files exist and use DSH conventions

---

## Director Gate Checks

None. §/skill-improve§ is a meta-utility skill. No director gates apply.

---

## Fixture Defaults

Every case's §project.yaml§ sets §modes.rigor: minimal§ and §modes.automation: collaborative§, with
no §project.local.yaml§, unless its own Fixture says otherwise.

---

## Test Cases

### Case 1: Happy Path — static and category findings fixed, changes kept

**Fixture:**
- A workspace skill has a static baseline of one FAIL (write approval) and one WARN (handoff).
- Its catalog category is §utility§; the category baseline is one FAIL on U1 and no warnings.
- The user approves the edit; the re-test is clean in both dimensions.

**Input:** §/skill-improve some-skill§

**Expected behavior:**
1. The static baseline is read from §qa static some-skill --json§ and displayed before any edit.
2. The category baseline is read from the rubric context and displayed.
3. The diagnosis names the exact files and gaps; only those are changed.
4. The write question names every file changed.
5. After writing, both dimensions are re-run and the combined count drops from 3 to 0.
6. The skill reports "Score improved. Changes kept."

**Assertions:**
- [ ] Both baselines are displayed before diagnosis or edits
- [ ] Only failing or warning checks are targeted
- [ ] Approval is requested before any write
- [ ] Both dimensions are re-run and measured, not inferred
- [ ] Outcome is §Score improved. Changes kept.§

### Case 2: Fix Causes Regression — revert offered, runs only on yes

**Fixture:**
- Baseline is zero static FAILs and one static WARN.
- The approved edit removes outcome and approval language, producing two static FAILs on re-test.
- The user then answers yes to restore.

**Input:** §/skill-improve some-skill§

**Expected behavior:**
1. The re-test uses the new §qa static§ result and shows the higher combined count.
2. The skill reports that the combined score did not improve.
3. It asks before restoring each file written in the run.
4. On yes, it writes the exact text recorded before the edit; it does not run git checkout.

**Assertions:**
- [ ] After counts come from the re-run
- [ ] Worse count takes the did-not-improve branch
- [ ] Restore is offered and requires a yes
- [ ] Restore uses the recorded pre-run content, never git checkout

### Case 3: Gate Skill — combined static and category baseline

**Fixture:**
- A sandbox §gate-check§ has three planted defects: one static structural failure and two §gate§ rubric failures (G2 panel width and G4 solo mode).
- One defect is in §SKILL.md§ and two are in §references/4-assessment.md§.
- The user approves both files; the re-test is clean.

**Input:** §/skill-improve gate-check§

**Expected behavior:**
1. Static and §gate§ category baselines are recorded.
2. Diagnosis names each check and metric with its exact gap.
3. The proposed fix lands in the file containing the defective text.
4. The approval question names both files.
5. Both dimensions are re-run and the combined count falls from 3 to 0.

**Assertions:**
- [ ] Combined count includes FAILs and WARNs from both dimensions
- [ ] All three findings are addressed
- [ ] Each edit is placed in the correct file
- [ ] The approval question names every changed file
- [ ] Both tests are re-run

### Case 4: Skill Already Clean — no improvements needed

**Fixture:**
- Static returns §COMPLIANT§ with zero FAIL and zero WARN rows.
- The §utility§ rubric has U1 and U2 both passing.

**Input:** §/skill-improve some-skill§

**Expected behavior:**
1. The category baseline is checked before stopping; a clean static result alone is insufficient.
2. With both dimensions clean, the skill reports "This skill already passes all static and category checks. No improvements needed."
3. No diagnosis, edit or approval question is produced.

**Assertions:**
- [ ] Category is checked before stopping
- [ ] No changes are proposed
- [ ] No files are written

### Case 5: Meta Utility — no director gates

**Fixture:**
- A skill has at least one static finding and the user approves the fix.

**Input:** §/skill-improve some-skill§

**Expected behavior:**
1. The loop runs without delegating to any director role.
2. No gate IDs or gate-skip messages appear.

**Assertions:**
- [ ] No director gate is invoked
- [ ] No gate skip message is emitted
- [ ] The run ends with a keep-or-restore outcome

### Case 6: Equal Score — no improvement is not kept as one

**Fixture:**
- Baseline has one static WARN.
- The edit fixes that WARN but introduces a different WARN, so the combined count is unchanged.
- The user declines restore.

**Input:** §/skill-improve some-skill§

**Expected behavior:**
1. The comparison reports no improvement.
2. Restore is offered; when declined, the edited file remains.
3. The skill never claims the score improved.

**Assertions:**
- [ ] Equal count takes the did-not-improve branch
- [ ] Restore is offered but not automatic
- [ ] Declining restore leaves the edit in place

### Case 7: Split Skill Regression — every file named, recorded and restored

**Fixture:**
- A defect spans §SKILL.md§ and two reference files.
- The first approved fix makes the combined score worse.
- The user approves restore of all three files.

**Input:** §/skill-improve some-skill§

**Expected behavior:**
1. Before editing, exact contents of all three files are recorded.
2. The write approval names all three files.
3. Re-test shows no improvement.
4. Restore asks for all three files and, on yes, restores each recorded text.

**Assertions:**
- [ ] All changed files are recorded before writing
- [ ] Approval and restore questions name every file
- [ ] Re-test runs before the keep/restore decision
- [ ] Restore writes only after explicit approval and does not use git checkout

---

## Protocol Compliance

- [ ] Asks before editing any skill or reference file
- [ ] Shows diagnosis and proposed changes before approval
- [ ] Never auto-restores without a yes
- [ ] Uses recorded text, never git checkout
- [ ] Ends with a behavioral verification or next-step recommendation

---

## Coverage Notes

The loop improves written static and category coverage. It does not prove runtime behavior; run the
changed skill on a real request in a throwaway project after keeping a change.
`)

/**
 * Build every packaged QA asset from the pinned upstream checkout.
 * The returned paths are relative to studio/ and are emitted by port-upstream.
 */
export function buildQaAssets(upstreamRootInput?: string): QaOutput[] {
  const here = dirname(fileURLToPath(import.meta.url))
  const upstreamRoot = resolve(upstreamRootInput ?? join(here, '..', 'refers', 'Claude-Code-Game-Studios'))
  const testsDir = join(upstreamRoot, 'studio-tests')
  if (!existsSync(testsDir)) throw new Error(`qa-port: upstream studio-tests not found at ${testsDir}`)
  const parsed = parseUpstreamCatalog(readFileSync(join(testsDir, 'catalog.yaml'), 'utf8'))
  const upstreamLock = UPSTREAM_METADATA

  const outputs: QaOutput[] = []
  outputs.push({ path: 'qa/ATTRIBUTION.md', content: Buffer.from(QA_ATTRIBUTION, 'utf8'), mode: 0o644, source: 'LICENSE', kind: 'qa-attribution', origin: 'adapted' })
  outputs.push(generatedOutput('qa/README.md', QA_README, 'qa-guide'))
  const rubric = adaptRubric(readFileSync(join(testsDir, 'quality-rubric.md'), 'utf8'))
  outputs.push(upstreamOutput('qa/quality-rubric.md', rubric, 'studio-tests/quality-rubric.md', 'adapted', 'qa-rubric'))

  const skillEntries: { name: string; spec: string; category: string; priority: string }[] = []
  for (const entry of parsed.skills) {
    const oldRel = entry.spec.replace(/^studio-tests\//u, '')
    if (!oldRel.startsWith('skills/')) throw new Error(`qa-port: unexpected skill spec path ${entry.spec}`)
    const newRel = oldRel.replace(/^skills\//u, 'specs/skills/')
    let content: string
    if (entry.name === 'skill-test') content = SKILL_TEST_SPEC
    else if (entry.name === 'skill-improve') content = SKILL_IMPROVE_SPEC
    else content = adaptSpec(readFileSync(join(testsDir, oldRel), 'utf8'), 'skill')
    outputs.push(upstreamOutput(`qa/${newRel}`, content, `studio-tests/${oldRel}`, 'adapted', 'qa-spec'))
    if (entry.priority === undefined) throw new Error(`qa-port: skill ${entry.name} has no priority`)
    skillEntries.push({ name: entry.name, spec: newRel, category: entry.category, priority: entry.priority })
  }

  const agentEntries: { name: string; spec: string; category: string }[] = []
  for (const entry of parsed.agents) {
    const oldRel = entry.spec.replace(/^studio-tests\//u, '')
    if (!oldRel.startsWith('agents/')) throw new Error(`qa-port: unexpected agent spec path ${entry.spec}`)
    const newRel = oldRel.replace(/^agents\//u, 'specs/agents/')
    const content = adaptSpec(readFileSync(join(testsDir, oldRel), 'utf8'), 'agent')
    outputs.push(upstreamOutput(`qa/${newRel}`, content, `studio-tests/${oldRel}`, 'adapted', 'qa-spec'))
    agentEntries.push({ name: entry.name, spec: newRel, category: entry.category })
  }

  const canonical = new Set(parsed.skills.map((entry) => entry.name))
  const upstreamSkillsDir = join(upstreamRoot, '.claude', 'skills')
  const actualSkillNames = readdirSync(upstreamSkillsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
  const aliases = actualSkillNames.filter((name) => !canonical.has(name)).map((name) => {
    const raw = readFileSync(join(upstreamSkillsDir, name, 'SKILL.md'), 'utf8')
    const match = /Old name of \/([a-z0-9-]+)/u.exec(raw)
    if (match?.[1] === undefined) throw new Error(`qa-port: cannot resolve alias target for ${name}`)
    return { name, target: match[1] }
  })
  if (aliases.length !== EXPECTED.aliases) throw new Error(`qa-port: expected ${EXPECTED.aliases} aliases, found ${aliases.length}`)
  for (const alias of aliases) if (!canonical.has(alias.target)) throw new Error(`qa-port: alias ${alias.name} targets unknown skill ${alias.target}`)

  const skillTemplate = adaptTemplate(readFileSync(join(testsDir, 'templates', 'skill-test-spec.md'), 'utf8'), 'skill')
  const agentTemplate = adaptTemplate(readFileSync(join(testsDir, 'templates', 'agent-test-spec.md'), 'utf8'), 'agent')
  outputs.push(upstreamOutput('qa/templates/skill-test-spec.md', skillTemplate, 'studio-tests/templates/skill-test-spec.md', 'adapted', 'qa-template'))
  outputs.push(upstreamOutput('qa/templates/agent-test-spec.md', agentTemplate, 'studio-tests/templates/agent-test-spec.md', 'adapted', 'qa-template'))

  const catalog = {
    schemaVersion: 1,
    upstream: upstreamLock,
    skills: skillEntries,
    agents: agentEntries,
    aliases,
    templates: { skill: 'templates/skill-test-spec.md', agent: 'templates/agent-test-spec.md' },
  }
  outputs.push({
    path: 'qa/catalog.json',
    content: Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`, 'utf8'),
    mode: 0o644,
    source: 'studio-tests/catalog.yaml',
    kind: 'qa-catalog',
    origin: 'adapted',
  })
  return outputs.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
}
