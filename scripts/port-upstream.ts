#!/usr/bin/env tsx
/**
 * Deterministic generator for the DSH Game Studio catalog adapted from
 * Claude Code Game Studios v1.3.0 (MIT).
 *
 * Reads the pinned upstream checkout under refers/Claude-Code-Game-Studios and
 * writes the runtime pack under studio/. Nothing here reads the clock, the
 * network or an absolute machine path into generated content.
 */

import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha256, toPosix, walkFiles } from './lib/fs-tree.js'
import { checkOutputPlan, hasOutputDrift, writeOutputPlanTransactionally, type PlannedFile } from './lib/studio-output.js'
import { UPSTREAM_METADATA, upstreamLockText } from './lib/upstream-meta.js'
import { buildQaAssets } from './qa-port.js'
import { buildAwesomeAssets } from './port-awesome.js'
import { buildOpengameAssets } from './port-opengame.js'
import { neutralizeUnresolvedLinks, normalizeReferenceText } from './lib/reference-content.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const UPSTREAM_ROOT = join(REPO_ROOT, 'refers', 'Claude-Code-Game-Studios')
const UPSTREAM = join(UPSTREAM_ROOT, '.claude')
const STUDIO = join(REPO_ROOT, 'studio')

const UPSTREAM_LOCK = UPSTREAM_METADATA

const EXPECTED = {
  skills: 78,
  totalSkills: 163,
  agents: 49,
  rules: 14,
  scripts: 54,
  docs: 134,
  engines: 28,
  genres: 74,
  projectDocs: 60,
  scaffoldFiles: 66,
  qaAssets: 130,
  qaSpecs: 124,
} as const

interface OutFile {
  /** Path relative to studio/. */
  readonly path: string
  readonly content: Buffer
  readonly mode: number
  /** Upstream repo-relative source path, or null when generated here. */
  readonly source: string | null
  readonly kind: string
  readonly origin: 'upstream' | 'generated' | 'adapted'
}

const outputs = new Map<string, OutFile>()

function emit(path: string, content: string | Buffer, meta: Omit<OutFile, 'path' | 'content' | 'mode'> & { mode?: number }): void {
  const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
  if (outputs.has(path)) throw new Error(`port-upstream: duplicate output ${path}`)
  outputs.set(path, { path, content: data, mode: meta.mode ?? 0o644, source: meta.source, kind: meta.kind, origin: meta.origin })
}

function readUpstream(rel: string): string {
  return readFileSync(join(UPSTREAM, rel), 'utf8')
}

function normalizeText(text: string): string {
  let out = text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
  if (!out.endsWith('\n')) out += '\n'
  return out
}

function replaceLiteral(text: string, from: string, to: string): string {
  return text.split(from).join(to)
}

// ---------------------------------------------------------------------------
// Markdown rewriting
// ---------------------------------------------------------------------------

interface MdContext {
  readonly kind: 'skill' | 'agent' | 'rule' | 'doc' | 'engine' | 'genre'
  readonly skillName?: string
  readonly relPath: string
}

/** Rewrite upstream agent-card questions about unavailable tools and grants. */
function rewriteAgentDelegation(text: string): string {
  let out = text
  out = out.replace(
    /`AskUserQuestion` is not in your `tools:` grant, so whoever called you presents\nyour decisions\./gu,
    '`ask_user_question` is not available inside a subagent, so whoever called you presents\nyour decisions. Return every question or decision you need answered in your reply, clearly\nseparated from your findings, and end your turn so your caller can put it to the user.',
  )
  out = out.replace(
    /You have the `Agent` tool to delegate to your sub-specialists\. Start only the\nfour below: this is Coordination Rule #1 \(Vertical Delegation\), and keeping to\nit is up to you, because when you run as a subagent Claude Code lets the `Agent`\ntool start any agent\. If you have no `Agent` tool \(Claude Code withholds it at\nits subagent depth limit\), do the work yourself or name the sub-specialist in\nyour report so your caller can start it\. Use it when a task requires deep expertise in a specific ([A-Za-z]+) subsystem:/gu,
    'Role cards do not carry their own tool grants. When your caller allows delegation, use DSH\'s\n`subagent` tool to delegate to the four sub-specialist role cards below: read the named\ncard from `.dsh/agents/<name>.md` and pass it as the prompt. Start only the four below:\nthis is Coordination Rule #1 (Vertical Delegation). If your caller did not give you\ndelegation tools, or subagent depth is exhausted, do the work yourself or name the\nsub-specialist in your report so your caller can start it. Use this when a task requires\ndeep expertise in a specific $1 subsystem:',
  )
  return out
}

function rewriteAgentReferences(text: string): string {
  let out = text

  // subagent_type bullets and parentheticals become role-card references.
  out = out.replace(/`subagent_type: ([^`]+)`/gu, (_match, rawName: string) => {
    const name = rawName.trim()
    if (name.startsWith('[') || name.includes(' ')) {
      return 'the matching engine specialist role card (choose from `.dsh/agents/`)'
    }
    return `the \`${name}\` role card (read \`.dsh/agents/${name}.md\`)`
  })

  // Role-card bullets: "- `subagent_type: name` — role" is now "- the `name` role card ... — role".
  out = out.replace(/^- the `([a-z0-9-]+)` role card \(read `\.dsh\/agents\/\1\.md`\) — /gmu, '- **`$1` role card** (`.dsh/agents/$1.md`) — ')
  out = out.replace(/^- the matching engine specialist role card \(choose from `\.dsh\/agents\/`\) — /gmu, '- **matching engine specialist role card** (choose the right card under `.dsh/agents/`) — ')

  // Team-skill spawn instruction.
  out = out.replace(
    /Use the `Agent` tool to spawn each team member as a subagent:/gu,
    'Use the `subagent` tool to spawn each team member. Read each named role card from `.dsh/agents/<name>.md` and pass it as the prompt:',
  )

  // Spawn `role` via `Agent` with: ...
  out = out.replace(/\b(Spawn|spawn) `([a-z0-9-]+)` via `Agent` with:/gu, (_m, verb: string, name: string) => {
    const lead = verb === 'Spawn' ? 'Use' : 'use'
    return `${lead} \`subagent\` with the \`${name}\` role card: read \`.dsh/agents/${name}.md\` and pass it as the prompt, then supply the following:`
  })
  out = out.replace(/\b(Spawn|spawn) `([a-z0-9-]+)` via `Agent`/gu, (_m, verb: string, name: string) => {
    const lead = verb === 'Spawn' ? 'Delegate' : 'delegate'
    return `${lead} to the \`${name}\` role card with \`subagent\` (read \`.dsh/agents/${name}.md\` and pass it as the prompt)`
  })
  out = out.replace(/\b(Spawn|spawn) `\[agent-name\]` via `Agent`/gu, (_m, verb: string) => {
    const lead = verb === 'Spawn' ? 'Delegate' : 'delegate'
    return `${lead} to the named role card with \`subagent\` (read \`.dsh/agents/<name>.md\` and pass it as the prompt)`
  })
  out = out.replace(/\*\*`([a-z0-9-]+)`\*\* via `Agent`:/gu, '**`$1` role card** via `subagent` (read `.dsh/agents/$1.md`):')
  out = out.replace(/spawn the \*\*primary engine specialist\*\* via `Agent`/gu, 'delegate to the primary engine specialist role card with `subagent` (choose the right card under `.dsh/agents/`)')
  out = out.replace(/Spawned via the `Agent` tool/gu, 'Spawned with the `subagent` tool')
  out = out.replace(/spawned via `Agent`/gu, 'spawned via `subagent`')
  out = out.replace(/spawn agents via `Agent`/gu, 'spawn subagents via `subagent`')
  out = out.replace(/via `Agent`/gu, 'via `subagent`')
  out = out.replace(/`Agent` tool/gu, '`subagent` tool')
  out = out.replace(/`Agent` prompt/gu, '`subagent` prompt')
  out = out.replace(/`Agent` calls/gu, '`subagent` calls')
  out = out.replace(/`Agent` call/gu, '`subagent` call')
  out = out.replace(/`Agent` in this skill/gu, '`subagent` in this skill')
  out = out.replace(/\bAgent tool\b/gu, '`subagent` tool')
  out = out.replace(/\bAgent prompt\b/gu, '`subagent` prompt')
  out = out.replace(/\bAgent calls\b/gu, '`subagent` calls')
  out = out.replace(/\bAgent call\b/gu, '`subagent` call')
  out = out.replace(/\bAgent delegation\b/gu, 'subagent delegation')
  out = out.replace(/\bAgent failures\b/gu, 'subagent failures')
  out = out.replace(/\ban `subagent`/gu, 'a `subagent`')
  out = out.replace(/`Agent`/gu, '`subagent`')
  return out
}

function commandInstruction(command: string, explanation: string): string {
  return [
    '**Run this command before continuing.** DSH does not pre-execute commands embedded in skill bodies. Run the following with the `bash` tool now, then use its output in the rest of this skill.',
    '',
    '```bash',
    command,
    '```',
    '',
    explanation,
  ].join('\n')
}

export function rewritePreExec(text: string, skillName: string): string {
  let out = text
  out = out.replace(/^!`bash "\$\{CLAUDE_SKILL_DIR\}\/\.\.\/\.\.\/hooks\/yaml-helper\.sh" resolve_config (--keys [^`]+)`\s*$/gmu, (_m, args: string) => {
    return commandInstruction(`node .dsh/scripts/game-studio.mjs config resolve ${args}`, 'The command prints one `key: value (source)` line per requested key. Use those values as-is for this run; an inline `--review` flag overrides `review_mode`.')
  })
  out = out.replace(/^!`bash "\$\{CLAUDE_SKILL_DIR\}\/\.\.\/\.\.\/scripts\/([^"`]+)"`\s*$/gmu, (_m, script: string) => {
    return commandInstruction(`bash .dsh/scripts/${script}`, 'Use the printed list as the story status input for this skill. Do not run the script a second time or re-rank the stories.')
  })
  out = out.replace(/^!`(.+)`\s*$/gmu, (_m, command: string) => {
    const normalized = command.replace(/\$\{CLAUDE_SKILL_DIR\}/gu, `.dsh/skills/${skillName}`)
    return commandInstruction(normalized, 'Use the command output as the live input this skill refers to below.')
  })
  return out
}

function rewriteSkillConfigProse(text: string): string {
  let out = text
  out = out.replace(/Run the command above before continuing; its output supplies the resolved values\. Use them as-is;/gu, 'Use the resolved values from that output as-is;')
  out = out.replace(/Run the command above before continuing; its output supplies the resolved values\. Use them as-is\./gu, 'Use the resolved values from that output as-is.')
  out = out.replace(/Run the command above before continuing\. Its output supplies these values; use them as-is:/gu, 'Use the resolved values from that output as-is:')
  out = out.replace(/These are resolved before this skill runs\. Use them as-is:/gu, 'Use the resolved values from that output as-is:')
  out = out.replace(/Resolved above(?:;|,| —)? use as-is/gu, 'Use the resolved values from that output as-is')
  out = out.replace(/No\s+block →\s+the defaults in\s+`?\.dsh\/docs\/config-resolution\.md`?\s*\(/gu, 'If the command fails or prints no value for a key, use the defaults in `.dsh/docs/config-resolution.md` (')
  out = out.replace(/No\s+block →\s+defaults in\s+`?\.dsh\/docs\/config-resolution\.md`?\./gu, 'If the command fails or prints no value for a key, use the defaults in `.dsh/docs/config-resolution.md`.')
  out = out.replace(/No\s+block →\s+defaults in\s+`?\.dsh\/docs\/config-resolution\.md`?/gu, 'If the command fails or prints no value for a key, use the defaults in `.dsh/docs/config-resolution.md`.')
  out = out.replace(/from the config block/gu, 'from the command output')
  out = out.replace(/If no config block rendered, shell preprocessing is disabled; fall back to the\s+defaults in `\.dsh\/docs\/config-resolution\.md`\./gu, 'If the command fails or prints no value for a key, fall back to the defaults in `.dsh/docs/config-resolution.md`.')
  out = out.replace(/resolved above/gu, 'resolved by the command above')
  out = out.replace(/\brequires Bash\b/gu, 'requires bash')
  out = replaceLiteral(out, '`Bash:', '`bash:')
  out = replaceLiteral(out, '[output of: Bash:', '[output of: bash:')
  out = replaceLiteral(out, '(Bash)', '(bash)')
  out = out.replace(/`batch`: `/gu, '`batch`: `')
  return out
}

/** Prototype-specific replacements: upstream runtime effort/model controls do not exist in DSH. */
function rewritePrototype(text: string, relPath: string): string {
  let out = text
  if (relPath === 'skills/prototype/SKILL.md') {
    out = out.replace(
      '**Read `references/one-shot-2-build.md` and `references/one-shot-2c-self-check.md` now, and\nfollow the build file:** this session builds the game itself, and starts a builder only for an\neffort the person picked. Read them again if the conversation was compacted or resumed during\nthe build.',
      '**Read `references/one-shot-2-build.md` and `references/one-shot-2c-self-check.md` now, and\nfollow the build file:** this session builds the game itself. DSH does not expose upstream-style\nper-agent effort or model pins, so there is no separate effort-level builder to start. Read the\nfiles again if the conversation was compacted or resumed during the build.',
    )
  }
  if (relPath === 'skills/prototype/references/one-shot-1-card.md') {
    out = out.replace(
      'A good brief is what makes a one-shot work: built from a vague one, the game is thin whatever\nthe effort.',
      'A good brief is what makes a one-shot work: built from a vague one, the game is thin whatever\nmodel runs it.',
    )
    out = out.replace(
      'A spending limit on the\n   session (a budget the runtime shows, a cap the person set) is never said to them, or used to\n   pick a slice or a quick test, or an effort for them:\n   ask the question as it stands.',
      'A spending limit on the\n   session (a budget the runtime shows, a cap the person set) is never said to them, or used to\n   pick a slice or a quick test:\n   ask the question as it stands.',
    )
    out = out.replace(
      '```text\nEffort: this session\'s · "build it at medium" is cheaper and quicker, with a thinner game\nEngine: web (<mark>) · Your goal: <goal> (<mark>)\nModel: <the model you run on> · the one-shot is tuned on Opus: /model switches before Build it\nGuessed: <each field you filled, in a few words>\nWrites: design/game-brief.md, prototypes/<name>/\n```',
      '```text\nEngine: web (<mark>) · Your goal: <goal> (<mark>)\nGuessed: <each field you filled, in a few words>\nWrites: design/game-brief.md, prototypes/<name>/\n```',
    )
    out = out.replace(
      /- \*\*Effort\*\* is this session's:[\s\S]*?- \*\*Model\*\* shows only off Opus \(Sonnet, Haiku or another vendor's\)\.\n/gu,
      '- **No effort or model promise.** DSH does not expose the upstream runtime\'s per-agent effort levels or model pins, and role cards never carry a model. Do not show an Effort or Model line, do not offer "build it at medium" as a cheaper mode, and do not tell the person to switch models before Build it. The session builds the game itself at whatever model the runtime gives it.\n',
    )
    out = out.replace(
      '3. **Pasted images:** run `bash .claude/scripts/references-save.sh <N> [<N> ...]`, each N the\n   number of an image the person pasted as a reference (`[Image #N]`). For each `saved` row,\n   add `- <file>: take: <what they said of it>` to the `notes.md` beside it, or the file name\n   alone when they said nothing of it. A `missing` or `not_assessed` row: say in one line that\n   it was not saved and why, ask them to drop the file into `references/` to keep it, and build\n   from what you saw. It never holds the build up.',
      '3. **Pasted images:** DSH does not expose upstream-runtime session paste logs to this helper, so do not rely on automatic extraction. Ask the person to save any pasted reference image into `references/` and name it in `notes.md` (`- <file>: take: <what they said of it>`); build from the images you can actually see in the conversation. This never holds the build up.',
    )
  }
  if (relPath === 'skills/prototype/references/one-shot-2-build.md') {
    out = out.replace(
      'A good brief built at high effort makes the deepest games; the same brief at medium makes thinner ones. The build follows the brief and the rules below, nothing else from Claude Code Game Studios: the genre sheet has done its work in the brief.',
      'A clear, complete brief makes the deepest games. The build follows the brief and the rules below, nothing else from DSH Game Studio: the genre sheet has done its work in the brief.',
    )
    out = out.replace(
      /2\. \*\*This session builds the game,\*\* from section 2 on, at its own effort\.[\s\S]*?4\. The handover's Effort line is the true one: `this session's`, `<effort> \(set on the\n   builder\)`, or `set by CLAUDE_CODE_EFFORT_LEVEL`\. Never a level nobody set\.\n5\. The report \(section 6\) is the handover's material: a builder's comes back to this session,\n   and built here, the lines go straight on the card\. Check that/gu,
      '2. **This session builds the game,** from section 2 on. DSH has no upstream-style per-subagent effort input and role cards do not pin a model, so do not launch a separate effort-level builder or consult an effort environment variable. Say one line as it starts, with the time `one-shot-new.sh` printed and no estimate: "Building since <time>".\n3. The handover has no Effort line. The report (section 6) is the handover\'s material: built here, its lines go straight on the card. Check that',
    )
  }
  if (relPath === 'skills/prototype/references/one-shot-3-handover.md') {
    out = out.replace("Effort: <the build's effort>\n", '')
    out = out.replace("The Effort line is the build file's true one: `this session's`, `<effort> (set on the builder)`\nor `set by CLAUDE_CODE_EFFORT_LEVEL`.\n", '')
  }
  if (relPath === 'skills/prototype/references/one-shot-0-door.md') {
    out = out.replace("When they do (\"I made it with Claude\", \"the music is from a CC0 pack\"),", "When they do (\"I made it with another AI tool\", \"the music is from a CC0 pack\"),")
  }
  return out
}

/** Upstream hook documents are historical reference; make that explicit. */
function addUpstreamOnlyBanner(text: string, titlePattern: RegExp, banner: string): string {
  return text.replace(titlePattern, (match) => `${match}\n\n${banner}`)
}

export const UPSTREAM_ONLY_BANNER = '> **Upstream reference only.** This page describes internals of the upstream runtime for historical context. DSH Game Studio does not run these shell hooks or load these settings files; it uses native TypeScript studio guardrails. See [DSH differences](../dsh-differences.md) and the project README for what is active here. Paths, sample code and runtime names below are retained verbatim from upstream (for example `.claude/`, `Claude Code`, `Agent` and `yaml-helper.sh`) so the historical design stays accurate. They are not live DSH instructions.'

function isHistoricalHookDoc(rel: string): boolean {
  return rel.startsWith('docs/hooks-reference/')
}

/** Keep upstream hook documentation historical and verbatim: only add the warning banner. */
export function historicalHookDoc(raw: string): string {
  return addUpstreamOnlyBanner(normalizeText(raw), /^# .+$/mu, UPSTREAM_ONLY_BANNER)
}

function rewriteProvenance(text: string): string {
  let out = replaceLiteral(text, 'Claude Code Game Studios', 'DSH Game Studio')
  out = out.replace(/\bCCGS\b/gu, 'DSH Game Studio')
  return out
}

function rewriteInstructionPaths(text: string): string {
  let out = replaceLiteral(text, 'CLAUDE-local-template.md', 'local-instructions-template.md')
  out = replaceLiteral(out, '.claude/', '.dsh/')
  out = replaceLiteral(out, '.claude', '.dsh')
  out = replaceLiteral(out, 'CLAUDE.md', 'AGENTS.md')
  out = replaceLiteral(out, 'CLAUDE.local.md', 'AGENTS.local.md')
  out = replaceLiteral(out, 'claude_md', 'agents_md')
  return out
}

function rewriteYamlHelperHook(text: string): string {
  let out = text.replace(/\.dsh\/hooks\/yaml-helper\.sh/gu, '.dsh/scripts/game-studio.mjs')
  out = out.replace(/\bhooks\/yaml-helper\.sh\b/gu, 'scripts/game-studio.mjs')
  out = out.replace(/\byaml-helper\.sh\b/gu, 'game-studio.mjs')
  return out.replace(/\byaml-helper\b/gu, 'game-studio.mjs')
}

export function rewriteMarkdown(raw: string, ctx: MdContext): string {
  let text = normalizeText(raw)
  const rel = ctx.relPath

  // File-specific authored or context-sensitive rewrites first.
  if (rel.startsWith('skills/prototype/')) text = rewritePrototype(text, rel)

  // Keep factual domain names intact.
  text = replaceLiteral(text, 'code.claude.com', '@@CODE_DOMAIN@@')

  // Runtime brand and provenance.
  text = rewriteProvenance(text)

  // Agent-card and delegation conventions use upstream tool names.
  if (ctx.kind === 'agent') text = rewriteAgentDelegation(text)
  text = rewriteAgentReferences(text)

  // Paths and runtime variables.
  text = rewriteInstructionPaths(text)
  text = text.replace(/\$\{CLAUDE_SKILL_DIR\}\/(?:\.\.\/)+scripts\//gu, '.dsh/scripts/')
  text = text.replace(/\$\{CLAUDE_SKILL_DIR\}\/(?:\.\.\/)+/gu, '.dsh/')
  text = text.replace(/\$\{CLAUDE_SKILL_DIR\}/gu, ctx.skillName === undefined ? '.dsh/skills/<skill-name>' : `.dsh/skills/${ctx.skillName}`)
  text = text.replace(/\$\{?CLAUDE_PROJECT_DIR\}?/gu, 'the project root')
  text = rewriteYamlHelperHook(text)
  text = text.replace(/\bresolve_config\b/gu, 'config resolve')

  // Upstream argument placeholder becomes natural English.
  text = text.replace(/`?\$ARGUMENTS`?/gu, 'the text supplied with the command')

  // Runtime tool names.
  text = replaceLiteral(text, 'AskUserQuestion', 'ask_user_question')
  text = replaceLiteral(text, 'TodoWrite', 'todo_write')
  text = replaceLiteral(text, 'WebSearch', 'web_search')
  text = replaceLiteral(text, 'WebFetch', 'web_fetch')

  // Shell tool naming: generated instructions say bash; Windows uses pwsh equivalents.
  text = text.replace(/\bPowerShell tool\b/gu, 'bash tool')
  text = text.replace(/\bBash, PowerShell\b/gu, 'bash')
  text = text.replace(/\bvia PowerShell\b/gu, 'via bash')
  text = text.replace(/\busing PowerShell\b/gu, 'using bash')
  text = text.replace(/`(Read|Write|Edit|Grep|Glob|Bash|PowerShell)`/gu, (_m, tool: string) => `\`${tool.toLowerCase()}\``)
  text = text.replace(/\b(Read|Write|Edit|Grep|Glob|Bash|PowerShell) (tool|tools|call|calls|step|grant|command)\b/gu, (_m, tool: string, rest: string) => `${tool.toLowerCase()} ${rest}`)
  text = text.replace(/\b(the|a|an|use|using|via|with|through) (Read|Write|Edit|Grep|Glob|Bash|PowerShell)\b/gu, (_m, lead: string, tool: string) => `${lead} ${tool.toLowerCase()}`)
  text = text.replace(/\b(Read|Write|Edit|Grep|Glob|Bash|PowerShell)\/(Read|Write|Edit|Grep|Glob|Bash|PowerShell)\b/gu, (_m, a: string, b: string) => `${a.toLowerCase()}/${b.toLowerCase()}`)
  text = text.replace(/\b(?:Read|Write|Edit|Grep|Glob|Bash)(?:, (?:Read|Write|Edit|Grep|Glob|Bash))+\b/gu, (m) => m.toLowerCase())
  text = text.replace(/^(\s*)(Read|Write|Edit|Grep|Glob|Bash):/gmu, (_m, ws: string, label: string) => `${ws}${label.toLowerCase()}:`)

  // Skill-tool prose and fresh-session wording.
  text = replaceLiteral(text, 'with the Skill tool', "with DSH's skill tool (or the user can run its slash command)")
  text = replaceLiteral(text, 'through the Skill tool', "through DSH's skill tool")
  text = replaceLiteral(text, 'Skill tool', 'skill tool')
  text = text.replace(/\bSkill\(([a-z0-9-]+)\)/gu, 'the `$1` skill')
  text = text.replace(/run \/design-review \[doc-path\] after \/clear/gu, 'start a fresh session and run /design-review [doc-path]')
  text = text.replace(/Recommended: \/clear before re-review/gu, 'Recommended: start a fresh session before re-review')

  // Decision-log helpers are conventions in DSH, not shell functions.
  text = text.replace(/\(`is_always_ask_category` helper\)/gu, '(check the resolved `modes.automation_always_ask` list)')
  text = text.replace(/`is_always_ask_category` helper/gu, 'the `modes.automation_always_ask` check')
  text = text.replace(/`log_decision`/gu, 'the decision log')

  // Claude-only runtime wording that has no DSH equivalent.
  text = replaceLiteral(text, 'Claude Code', 'DSH')
  text = replaceLiteral(text, 'Claude session', 'DSH session')
  text = text.replace(/\bClaude\b/gu, 'DSH')

  // Restore protected factual domain.
  text = replaceLiteral(text, '@@CODE_DOMAIN@@', 'code.claude.com')

  if (rel.startsWith('docs/hooks-reference/') && rel !== 'docs/hooks-reference.md') {
    text = addUpstreamOnlyBanner(text, /^# .+$/mu, UPSTREAM_ONLY_BANNER)
  }
  return text
}

// ---------------------------------------------------------------------------
// Frontmatter
// ---------------------------------------------------------------------------

interface Frontmatter {
  readonly raw: string
  readonly fields: ReadonlyMap<string, string>
  readonly body: string
}

function parseFrontmatter(text: string): Frontmatter {
  const match = /^---\n([\s\S]*?)\n---\n?/u.exec(text)
  if (match === null) return { raw: '', fields: new Map(), body: text }
  const raw = match[1] ?? ''
  const fields = new Map<string, string>()
  for (const line of raw.split('\n')) {
    if (line.length === 0 || /^\s/u.test(line) || line.startsWith('#') || line.startsWith('-')) continue
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    fields.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
  }
  return { raw, fields, body: text.slice(match[0].length) }
}

function skillFrontmatter(fields: ReadonlyMap<string, string>): string {
  const lines = ['---']
  const name = fields.get('name')
  const description = fields.get('description')
  if (name === undefined || description === undefined) throw new Error('skill frontmatter needs name and description')
  lines.push(`name: ${name}`)
  lines.push(`description: ${description}`)
  if (fields.has('whenToUse')) lines.push(`whenToUse: ${fields.get('whenToUse')}`)
  if (fields.has('user-invocable')) lines.push(`user-invocable: ${fields.get('user-invocable')}`)
  if (fields.has('disable-model-invocation')) lines.push(`disable-model-invocation: ${fields.get('disable-model-invocation')}`)
  lines.push('---')
  return `${lines.join('\n')}\n`
}

function agentFrontmatter(fields: ReadonlyMap<string, string>): string {
  const name = fields.get('name')
  const description = fields.get('description')
  if (name === undefined || description === undefined) throw new Error('agent frontmatter needs name and description')
  return `---\nname: ${name}\ndescription: ${description}\n---\n`
}

function ruleFrontmatter(raw: string): string {
  const lines = raw.split('\n')
  const out: string[] = []
  let inPaths = false
  for (const line of lines) {
    if (line.startsWith('paths:')) {
      inPaths = true
      out.push(line)
      continue
    }
    if (inPaths) {
      if (/^\s+- /u.test(line)) {
        out.push(line.replace(/\.claude\//gu, '.dsh/').replace(/\.claude(?=["'])/gu, '.dsh'))
        continue
      }
      inPaths = false
    }
  }
  if (out.length === 0) throw new Error('rule frontmatter needs paths')
  return `---\n${out.join('\n')}\n---\n`
}

// ---------------------------------------------------------------------------
// Scripts and other plain-text assets
// ---------------------------------------------------------------------------

export function rewritePlainText(raw: string, rel: string): string {
  let text = normalizeText(raw)
  if (rel === 'scripts/references-save.sh') return authoredReferencesSave()
  if (rel === 'scripts/set-stage.sh') text = rewriteSetStage(text)
  if (rel === 'scripts/config-set.sh' || rel === 'scripts/write-guard.sh') text = embedYamlHelperConstants(text, rel)

  text = rewriteProvenance(text)
  text = rewriteInstructionPaths(text)
  text = text.replace(/\$\{CLAUDE_SKILL_DIR\}\/(?:\.\.\/)+/gu, '.dsh/')
  text = text.replace(/\$\{CLAUDE_SKILL_DIR\}/gu, '.dsh/skills/<skill-name>')
  text = replaceLiteral(text, 'CLAUDE_CODE_GIT_BASH_PATH', 'GAME_STUDIO_GIT_BASH_PATH')
  text = replaceLiteral(text, 'CLAUDE_CODE_EFFORT_LEVEL', 'GAME_STUDIO_EFFORT_LEVEL')
  text = rewriteYamlHelperHook(text)
  text = text.replace(/^#.*$/gmu, (line) => line.replaceAll('_yaml_helper_locally_overridable', 'the local override whitelist').replaceAll('_yaml_helper_enums', 'the enum table').replaceAll('_yaml_helper_defaults', 'the defaults table').replaceAll('_yaml_helper_rigor_expansion', 'the rigor table'))
  text = replaceLiteral(text, 'Claude Code', 'DSH')
  text = text.replace(/\bClaude\b/gu, 'DSH')
  text = replaceLiteral(text, 'AskUserQuestion', 'ask_user_question')

  if (rel === 'scripts/project-coherence.sh') {
    text = text.replace(/if \[ -n "\$\{CLAUDE_PROJECT_DIR:-\}" \] && \[ -f "\$CLAUDE_PROJECT_DIR\/project\.yaml" \]; then\n  ROOT="\$CLAUDE_PROJECT_DIR"\nfi\n/u, '')
    text = text.replace(/if \[ -n "\$\{DSH_PROJECT_DIR:-\}" \] && \[ -f "\$DSH_PROJECT_DIR\/project\.yaml" \]; then\n  ROOT="\$DSH_PROJECT_DIR"\nfi\n/u, '')
  }
  if (rel === '.gitignore') {
    // DSH has no project-local settings.local.json and no Claude Code worktree
    // protocol. Do not seed ignores for files this runtime never creates.
    text = text.replace(/^\.dsh\/settings\.local\.json\n/mu, '')
    text = text.replace(/# Worktrees from the prototyper[^\n]*\n(?:#[^\n]*\n)*\.dsh\/worktrees\/\n\n?/u, '')
    // Keep the tracked session-state placeholder while ignoring live checkpoints.
    text = text.replace(/^production\/session-state\/\n/mu, 'production/session-state/*\n!production/session-state/.gitkeep\n')
  }
  if (rel === '.gitattributes') {
    // DSH ships no shell hooks and does not read upstream's .worktreeinclude.
    text = text.replace(/^# \.dsh\/hooks\/\*\.sh hooks and \.dsh\/scripts\/\*\.sh\.$/mu, '# .dsh/scripts/*.sh helpers.')
    text = text.replace(/# \.worktreeinclude is a pattern list DSH reads[\s\S]*?^\.worktreeinclude text eol=lf\n\n/mu, '')
  }
  if (rel === 'scripts/one-shot-grow.sh') text = rewriteOneShotGrow(text)
  if (rel === 'scripts/compat-inventory.sh') {
    text = text.replace(/^#!\/usr\/bin\/env bash\n/u, '#!/usr/bin/env bash\n# Compatibility inventory retained to help maintain the adapted catalog.\n# It scans for constructs specific to the upstream runtime; it is not a DSH runtime requirement.\n')
  }
  return text
}

/**
 * The upstream helper reads its version from hooks/update-check.sh. DSH does
 * not ship hooks, so embed the pinned upstream release version directly.
 */
function rewriteSetStage(text: string): string {
  const startMarker = '  # The framework version these scripts ship with; update-check.sh holds the'
  const endMarker = '  Y_NEW=$(mktemp "./.ccgs-stage-XXXXXX"'
  const start = text.indexOf(startMarker)
  const end = text.indexOf(endMarker, start)
  if (start < 0 || end < 0) throw new Error('set-stage.sh: upstream version block not found')
  let out = text.slice(0, start) + [
    '  # The framework version is embedded when the studio catalog is generated.',
    '  # DSH has no upstream hook dependency for this version.',
    `  VERSION="${UPSTREAM_LOCK.version}"`,
    '',
  ].join('\n') + text.slice(end)
  out = out.replace('or find project-state.sh or the framework version;', 'or find project-state.sh;')
  if (out.includes('../hooks/update-check.sh') || !out.includes(`VERSION="${UPSTREAM_LOCK.version}"`)) {
    throw new Error('set-stage.sh: could not replace the upstream update-check dependency')
  }
  return out
}

function embedYamlHelperConstants(text: string, rel: string): string {
  const helper = readUpstream('hooks/yaml-helper.sh')
  const extract = (name: string): string => {
    const start = helper.indexOf(`${name}="\\\n`)
    if (start < 0) throw new Error(`yaml-helper constant ${name} not found`)
    const end = helper.indexOf('"\n', start + name.length + 4)
    return helper.slice(start + name.length + 4, end)
  }
  const enums = extract('_yaml_helper_enums')
  const whitelist = extract('_yaml_helper_locally_overridable')
  if (rel === 'scripts/config-set.sh') {
    const yhMatch = /^YH="\$HERE\/\.\.\/[^\n]*$/mu.exec(text)
    const start = yhMatch?.index ?? -1
    const marker = '# yget FILE KEY'
    const end = text.indexOf(marker)
    if (start < 0 || end < 0) throw new Error('config-set.sh constant block not found')
    const replacement = [
      `EM="$HERE/../docs/effects-map.md"`,
      `[ -f "$EM" ] || { echo "config-set: $EM is missing; the reserved settings live there" >&2; exit 1; }`,
      `[ -f "$HERE/yaml-get.awk" ] || { echo "config-set: $HERE/yaml-get.awk is missing" >&2; exit 1; }`,
      '',
      '# Enum and local-whitelist constants, embedded from the upstream helper at generation time.',
      `ENUMS='${enums.replace(/'/gu, `'\\''`)}'`,
      `WHITELIST='${whitelist.replace(/'/gu, `'\\''`)}'`,
      '',
      '',
    ].join('\n')
    text = text.slice(0, start) + replacement + text.slice(end)
    text = text.replace('yaml-helper.sh _yaml_helper_locally_overridable', 'game-studio.mjs local override whitelist')
  } else {
    const yhMatch = /^YH="\$HERE\/\.\.\/[^\n]*$/mu.exec(text)
    const start = yhMatch?.index ?? -1
    const fnStart = text.indexOf('yh_const() {', start)
    const fnEnd = text.indexOf('\n}\n', fnStart)
    if (start < 0 || fnStart < 0 || fnEnd < 0) throw new Error('write-guard.sh helper block not found')
    // Keep yaml_leaves; replace the helper dependency with embedded constants and a stub that prints them.
    const stub = [
      '# Enum and local-whitelist constants, embedded from the upstream helper at generation time.',
      `_GS_ENUMS='${enums.replace(/'/gu, `'\\''`)}'`,
      `_GS_WHITELIST='${whitelist.replace(/'/gu, `'\\''`)}'`,
      'yh_const() {',
      '  case "$1" in',
      '    _yaml_helper_enums) printf \'%s\\n\' "$_GS_ENUMS" ;;',
      '    _yaml_helper_locally_overridable) printf \'%s\\n\' "$_GS_WHITELIST" ;;',
      '  esac',
      '}',
    ].join('\n')
    text = text.slice(0, start) + stub + '\n' + text.slice(fnEnd + 3)
    text = text.replace(/  if \[ ! -f "\$YH" \]; then\n    printf 'SKIPPED\\tconfig\\tyaml-helper\.sh is missing; the allowed values and the local whitelist live there\\n'\n    return 0\n  fi\n/u, '')
  }
  return text
}

function rewriteOneShotGrow(text: string): string {
  let out = text
  out = out.replace(/^# AGENTS\.md on a Web project, as \/setup-engine writes it:[\s\S]*?^agents_md\(\) \{ # agents_md <vite version>$/mu, [
    '# AGENTS.md on a Web project, when the project has a root instructions file: the ENGINE-REFERENCE-IMPORT',
    '# marker points at the web reference in plain text (DSH does not expand @ imports), and each Technology',
    '# Stack line still a placeholder ([CHOOSE...] or [SPECIFY...]) gets Web\'s. A line already filled in is',
    '# left as it is. With no AGENTS.md, nothing is written and the row says so.',
    'agents_md() { # agents_md <vite version>',
  ].join('\n'))
  const fnStart = out.indexOf('agents_md() {')
  const fnEnd = out.indexOf('\n}\n', fnStart)
  if (fnStart < 0 || fnEnd < 0) throw new Error('one-shot-grow.sh agents_md function not found')
  const fn = [
    'agents_md() { # agents_md <vite version>',
    "  [ -f AGENTS.md ] || { printf 'agents_md\\tnot_written\\tno AGENTS.md\\n'; return 0; }",
    '  tr -d \'\\r\' < AGENTS.md | awk -v ver="$1" \'',
    '    /^(Engine reference: docs\\/engine-reference\\/[a-z]+\\/VERSION\\.md|@docs\\/engine-reference\\/[a-z]+\\/VERSION\\.md)/ && !imp { imp = 1; pend = 0; print "Engine reference: docs/engine-reference/web/VERSION.md (read on demand)"; next }',
    '    pend { pend = 0; if (!imp) { imp = 1; print "Engine reference: docs/engine-reference/web/VERSION.md (read on demand)" } }',
    '    /ENGINE-REFERENCE-IMPORT/ && !mk { mk = 1 }',
    '    mk == 1 && /-->/ { mk = 2; pend = 1; print; next }',
    '    /^- \\*\\*Engine\\*\\*: \\[/ { print "- **Engine**: Web" (ver != "" ? " (Vite " ver ")" : ""); next }',
    '    /^- \\*\\*Language\\*\\*: \\[/ { print "- **Language**: TypeScript"; next }',
    '    /^- \\*\\*Build System\\*\\*: \\[/ { print "- **Build System**: Vite — `npm run build` for `dist/`, `npm run build:single` for one self-contained HTML file"; next }',
    '    /^- \\*\\*Asset Pipeline\\*\\*: \\[/ { print "- **Asset Pipeline**: plain files in `assets/`, imported in the code"; next }',
    '    { print }\' > AGENTS.md.grow || { rm -f AGENTS.md.grow; exit 1; }',
    '  if tr -d \'\\r\' < AGENTS.md | cmp -s AGENTS.md.grow -; then',
    '    rm -f AGENTS.md.grow; printf \'agents_md\\tkept\\n\'',
    '  else',
    '    mv AGENTS.md.grow AGENTS.md || exit 1; printf \'agents_md\\twritten\\n\'',
    '  fi',
  ].join('\n')
  out = out.slice(0, fnStart) + fn + out.slice(fnEnd)
  return out
}

function authoredReferencesSave(): string {
  return [
    '#!/usr/bin/env bash',
    '# references-save.sh — upstream helper for recovering images pasted into the upstream runtime.',
    '#',
    '# DSH Game Studio does not read upstream runtime session logs. This helper is kept so the',
    '# upstream-derived prototype workflow can ask for pasted images honestly: it reports that the',
    '# images were not assessed and tells the caller to save them under references/ instead.',
    '#',
    '# Usage: bash .dsh/scripts/references-save.sh <N> [<N> ...] [--root DIR]',
    '# Exit codes: 0 nothing to recover; 3 not assessed (always in DSH).',
    '',
    'set -u',
    'LC_ALL=C',
    'export LC_ALL',
    '',
    'case "${1:-}" in',
    '  -h|--help) sed -n \'2,/^$/p\' "$0" | sed \'s/^# \\{0,1\\}//\'; exit 0 ;;',
    'esac',
    'printf \'not_assessed\\t%s\\n\' "automatic recovery of pasted images from upstream runtime session logs is not available in DSH; save the image under references/ and add a notes.md line"',
    'exit 3',
    '',
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Authored DSH documentation
// ---------------------------------------------------------------------------

/** § stands for a backtick in the authored templates below. */
function mdDoc(raw: string): string {
  return normalizeText(raw.replaceAll('§', '`').replace(/^\n/u, ''))
}

const DSH_DIFFERENCES = mdDoc(`
# How DSH Game Studio Differs from Upstream

DSH Game Studio is an independent, AI-assisted game development studio for DeepSeek Harness.
Its foundation adapts Claude Code Game Studios v1.3.0 (MIT, Copyright (c) 2026 Donchitos):
[Donchitos/Claude-Code-Game-Studios](https://github.com/Donchitos/Claude-Code-Game-Studios).
It also adapts skills and routing material from awesome-gamedev-agent-skills
(Apache-2.0) and game-production and publishing material from opengame (Apache-2.0).
DSH Game Studio is not affiliated with or endorsed by upstream. The adapted workflows, role
cards, rules, templates and helper scripts keep their upstream meaning where DSH can express it.
Native DSH capabilities and original features are developed by this project on its own release
cycle. This page lists every place where the adapted runtime contract differs from upstream.

## Skills: native provider and workspace copy

- Skills are served by the DSH native skill provider from the installed plugin, and an initialized
  workspace also receives a copy under §.dsh/skills/<name>/§. Both trees come from §studio/skills§.
- Each §SKILL.md§ keeps only DSH-relevant frontmatter: §name§, §description§, optional
  §whenToUse§, §user-invocable§, §disable-model-invocation§ and optional §metadata§. Upstream
  Claude-only keys such as §argument-hint§, §allowed-tools§ and §model§ are dropped.
- DSH does not pre-execute bang-tick command lines embedded in a skill body. Every upstream
  pre-execute line became an explicit English instruction with a fenced §bash§ command. Run that command with the
  shell tool before continuing and use its output as the skill directs.
- §$ARGUMENTS§ and upstream §argument-hint§ wording became plain English: the arguments are the
  text supplied with the command.
- §Skill(name)§ references became instructions to invoke the named skill through DSH's skill tool
  or to ask the user to run its slash command. There are no Claude subagent types, task-list
  tools or Claude permission grants in the generated skills.

## Reference catalog and routing

- The packaged catalog holds 163 skills: 78 adapted from Claude Code Game Studios, 82 plus the
  §router§ from awesome-gamedev-agent-skills, and §opengame-game§ and §opengame-publish§ from
  opengame. All live flat under §studio/skills/<name>/§ and are served by the native DSH skill
  provider. awesome and opengame trigger/routing data and provenance live under
  §.dsh/awesome/§ and §.dsh/opengame/§.
- DSH has no SessionStart hook to open a router automatically. The §router§ skill is available
  from the catalog, and workspace context points game-development requests at it. Use it when a
  request spans engines, disciplines, genres or workflows.
- Reference scripts are bundled beside their skills under §.dsh/skills/<name>/scripts/§. The
  Game Loop journal helper is a native Node port (§game_loop.mjs§); Python 3.10+ is required only
  for the optional Python checkers, and the browser playtest runner requires a project-local
  Playwright installation. Channel publishing is a manual handoff: DSH never publishes on its own.
- Native verification commands replace opengame's hosted game service:
  §node .dsh/scripts/game-studio.mjs game check [DIR] [--strict] [--json]§ checks the browser-game
  contract, offline dependencies, ad-SDK rules, self-test hook, §game.json§ and §tuning.json§;
  §game provenance [DIR] [--write] [--json]§ writes or verifies §provenance.json§ hashes.

## Role cards instead of Claude subagent types

- §studio/agents/<name>.md§ holds all 49 role cards. They are prompts, not auto-loaded agents.
  Read the card and pass it to DSH's §subagent§ tool, §subagent_fork§, or the workflow §agent()§
  helper. §.dsh/agents/README.md§ states the convention.
- §subagent_type: <name>§ references were rewritten to name the matching role card and its path.
  There is no registry of Claude subagent types to select from.
- Role cards carry only §name§ and §description§ in frontmatter. Upstream §tools§, §model§,
  §maxTurns§, §memory§, §skills§, §disallowedTools§ and §isolation§ grants are not configuration
  in DSH. What a subagent may do is decided by the caller and the DSH runtime, not by the card.
- §ask_user_question§ is not available inside subagents. A role card that needs a decision returns
  the question to its caller; the caller puts it to the user.

## No per-agent or per-skill model pinning

Upstream assigned §model: haiku | sonnet | opus | inherit§ to skills and agents. DSH Game Studio
does not pin a model on a skill or a role card. Work runs on the model the session or the caller
chooses. §.dsh/docs/model-tiers.md§ keeps the upstream complexity guidance as advice, not as a
runtime guarantee.

## Guardrails instead of upstream shell hooks

- Upstream wired Bash hook scripts through §.claude/settings.json§. DSH Game Studio does not ship
  or activate those scripts. Native TypeScript studio guardrails replace them and are active in
  initialized workspaces. Their exact behavior, events and limits are documented in the project
  README.
- The native equivalents cover the read guard; commit validation; protected-branch and release
  advisories; write, registry, asset and skill-change advisories; destructive-shell and secret-path
  protection; git activity, compaction and checkpoint archiving; and bounded session orientation.
  An opt-in guard decision audit (§features.guard_audit§ or §DSH_GAME_STUDIO_GUARD_AUDIT§) can
  append JSON Lines allow/deny/warn records with stable codes and shell-command digests to
  §production/session-logs/guard-audit.jsonl§; it is off by default and logging never changes a
  guard decision.
  Windows-only toast notifications and the upstream statusline JSON protocol are not reproduced:
  DSH owns notifications and status display. Tool advisories are appended to the model-visible
  result after a successful call because DSH's pre-execute allow decision cannot carry a warning.
  The upstream §validate-agent-artifact.sh§ SubagentStop warning has no DSH event equivalent;
  verify any artifact path named in a subagent prompt after the subagent returns.
- The runtime pack calls these protections **studio guardrails**. It does not promise that a
  particular upstream hook name, event, JSON schema or exit code exists in DSH. The upstream hook
  documents are retained as historical reference with a banner saying so.
- §.dsh/hooks/yaml-helper.sh§ does not exist. Configuration is resolved by the Node CLI:
  §node .dsh/scripts/game-studio.mjs config resolve --keys <comma-list>§. On success it exits 0
  and prints §key: value (source)§ lines; usage errors such as an unknown requested key exit 2.
  The upstream-derived shell helpers remain under §.dsh/scripts/§ for deterministic file work;
  they are not hooks and are invoked explicitly with §bash§.

## Instructions live in AGENTS.md, not CLAUDE.md

- DSH project instructions use §AGENTS.md§. References to §CLAUDE.md§ in generated content point
  to §AGENTS.md§.
- DSH does not expand §@path§ imports. The three imports referenced by the upstream root
  instructions (directory structure, coordination rules and coding standards) are merged into
  §.dsh/docs/studio-rules.md§, together with the rest of the always-on studio rules. Read that
  file when you need the full studio rules, or copy the parts you want into your project's
  §AGENTS.md§.
- §/setup-engine§ updates the Technology Stack and the §ENGINE-REFERENCE-IMPORT§ marker in a root
  §AGENTS.md§ when one exists. It writes a plain "Engine reference: docs/engine-reference/<engine>/VERSION.md (read on demand)"
  line, never an §@§ import. When no root §AGENTS.md§ exists, it reports that fact and relies on
  §project.yaml§; it does not invent an instruction file.
- The upstream §CLAUDE.local.md§ template is shipped as §local-instructions-template.md§ for
  personal notes. Keep personal preferences in your own DSH user or project settings; a local
  notes file is not auto-loaded by this pack.

## Configuration CLI instead of the Bash/Python helper

- §project.yaml§ remains the project configuration store, with §project.local.yaml§ for personal
  overrides and the legacy text mirrors where upstream documented them.
- Skills resolve settings with the Node CLI, not by sourcing a shell library:
  §node .dsh/scripts/game-studio.mjs config resolve --keys a,b§. Related subcommands are
  §config get <path>§, §config validate§, §config explain <path>§, §config resolve-code-root§,
  §config resolve-test-root§ and §config rigor§. JSON output is available with §--json§ on each
  command; see the project README for the complete command contract and exit codes.
- §/project-settings§ uses the CLI for reads and the copied §.dsh/scripts/config-set.sh§ for
  validated writes. §log_decision§ and §is_always_ask_category§ are conventions described in
  §automation-modes.md§, not shell functions: append the decision-log entry with the normal file
  editing tools and check the resolved §modes.automation_always_ask§ list.
- Upstream's Python-dependent parsing notes are historical. The runtime CLI is Node-based.

## Tools and shell

- Tool names follow DSH: §read§, §write§, §edit§, §grep§, §glob§, §bash§, §web_search§,
  §web_fetch§, §ask_user_question§, §todo_write§, §subagent§ and the skill tool.
- Generated instructions name the shell tool §bash§ and show POSIX shell syntax. On Windows the
  DSH shell tool is §pwsh§: use PowerShell equivalents for redirection, environment variables,
  quoting and path syntax when running commands there. The copied shell helper scripts still
  expect a POSIX bash (Git Bash on Windows); when bash is unavailable, run the Node CLI
  equivalents instead.
- The upstream Claude Code sandbox, permission modes, §/clear§, §/model§, §/effort§ and
  §CLAUDE_CODE_*§ environment switches are not part of the DSH contract. Start a fresh session
  when a skill asks for one; choose the model with the DSH client, not inside a skill.

## Content and provenance

- All generated text is English, UTF-8 and LF. No generated file carries a per-file "generated"
  banner; provenance and hashes live in §.dsh/runtime-manifest.json§ and §upstream.lock.json§.
- Upstream-only internals are retained as reference only where useful, each marked by a banner
  under its title pointing to this page. The active runtime contract is this page,
  §dsh-runtime.md§, §config-resolution.md§ and the project README.
- The upstream QA harness is adapted into §.dsh/qa/§ (catalog, rubric, 124 behavioral specs and
  templates). §/skill-test§ and §/skill-improve§ drive it through the native
  §node .dsh/scripts/game-studio.mjs qa ...§ CLI. Static and audit modes are deterministic;
  spec and category modes are structured semantic reviews of written instructions, not execution.
`)

const DSH_RUNTIME = mdDoc(`
# DSH Game Studio Runtime Guide

A concise guide for a workspace initialized by DSH Game Studio, an AI-assisted game development
studio for DeepSeek Harness. It combines workflows adapted from Claude Code Game Studios v1.3.0,
awesome-gamedev-agent-skills and opengame with native DSH capabilities and a foundation for
independent features.

## What is in the workspace

- §project.yaml§ — project configuration: engine, modes, stage, naming and commands. Created from
  the studio template when absent. Personal overrides go in §project.local.yaml§ (gitignored).
- §AGENTS.md§ — the project's instruction file when present. DSH does not expand §@§ imports;
  the always-on studio rules are merged in §.dsh/docs/studio-rules.md§. §/setup-engine§ updates the
  engine reference line in §AGENTS.md§ when the file exists and reports when it does not.
- §.dsh/skills/<name>/SKILL.md§ — 163 skills with their references and contracts. Invoke one with
  DSH's skill tool or its slash command. Read §.dsh/docs/skills-reference.md§ for the catalog.
- §.dsh/agents/<name>.md§ — 49 role cards. They are prompts for delegation, not auto-loaded
  agents. See §.dsh/agents/README.md§.
- §.dsh/rules/<name>.md§ — 14 path-scoped rules. Their §paths:§ globs are preserved for the native
  studio guardrails; §.dsh/rules/INDEX.md§ maps each rule to its globs.
- §.dsh/docs/§ — guides, templates and upstream-only reference pages. Start with
  §studio-rules.md§ (the merged always-on rules) and §dsh-differences.md§.
- §.dsh/scripts/§ — deterministic helper scripts copied from upstream and adapted. Run them with
  §bash .dsh/scripts/<name>.sh§ where a skill calls them. They are not hooks.
- §.dsh/engines/§ and §.dsh/genres/§ — engine tables, Web starter assets and genre sheets.
- §.dsh/scripts/game-studio.mjs§ — the Node runtime CLI installed by workspace initialization.
- §.dsh/awesome/§ and §.dsh/opengame/§ — adapted reference catalog metadata, trigger evals,
  provenance and offline runtime kits. The §router§ skill routes requests across all catalogs.

## Config resolution

Run the CLI from the project root before acting on settings:

§§§bash
node .dsh/scripts/game-studio.mjs config resolve --keys review_mode,automation,workflow
§§§

On success it exits 0 and prints one §key: value (source)§ line per key, for example
§review_mode: lean (rigor:standard)§. Usage errors such as an unknown requested key exit 2. Use
the printed value as-is. An inline §--review§ flag on a skill overrides §review_mode§ for that
run. If the command fails or prints nothing for a key, use the defaults in
§config-resolution.md§ and say the settings could not be read. Skills never pre-execute
commands: when a skill shows a command in a fenced block and says to run it first, run it with
the shell tool before continuing.

Useful related commands: §config get <path>§ prints the raw resolved value; §config validate§
reports unknown keys, wrong shapes, invalid enums and out-of-range values; §config explain <path>§
shows each precedence candidate and the winner; §config resolve-code-root§ prints the game code
root or reports why it is unresolved; §config rigor§ prints the current rigor level. Add §--json§
to any of these commands for machine-readable output.

Game verification commands are available after initialization:

§§§bash
node .dsh/scripts/game-studio.mjs game check prototypes/my-game --json
node .dsh/scripts/game-studio.mjs game provenance prototypes/my-game --write --json
node .dsh/scripts/game-studio.mjs qa triggers --scope workspace --json
§§§

§game check§ validates the browser-game contract offline (entry point, local assets, external
dependencies, ad-SDK rules, §window.__omGame.runSelfTests§, §game.json§, §tuning.json§).
§game provenance§ computes sha256 hashes and, with §--write§, updates §provenance.json§ atomically.
§qa triggers§ validates the adapted trigger-eval coverage without calling a model.

## Working in a session

- Ask the user with §ask_user_question§. Inside a subagent it is unavailable: return the question
  to the caller and end your turn.
- Delegate by reading the role card and passing it as the prompt to §subagent§,
  §subagent_fork§ or workflow §agent()§. The caller decides tools and model; cards pin neither.
- Follow the collaboration protocol in §studio-rules.md§: propose, show drafts, ask before writes.
  Appends to §production/session-state/active.md§, agent memory and a subagent's named new
  artifact are the documented exceptions.
- Keep state in files. §production/session-state/active.md§ is the checkpoint; read it first after
  compaction or a new session. §production/session-logs/§ and §.dsh/agent-memory/§ are local and
  gitignored.
- The shell tool is §bash§ on POSIX. On Windows it is §pwsh§: translate shell syntax, and use the
  Node CLI when a POSIX helper cannot run. The helper scripts themselves expect bash.

## Guardrails and limitations

- Studio guardrails are native TypeScript checks provided by the DSH runtime. They replace the
  upstream Bash hooks; exact behavior is documented in the project README. Upstream hook pages in
  §.dsh/docs/hooks-reference*§ are historical reference only.
- Active native checks include the read guard; commit JSON validation and commit warnings; write,
  registry, asset and skill-change advisories; protected-branch and release reminders; unsafe
  shell and secret-path denials; root turn-end checkpoint archiving; compaction markers; and
  bounded git/config/checkpoint/gap orientation in workspace context. Advisories are appended to
  the model-visible result after a successful call; blocking checks run before dispatch.
- Guard decision auditing is opt-in: set §features.guard_audit§ to §on§, §true§, §yes§ or §1§ in
  §project.yaml§ (or set §DSH_GAME_STUDIO_GUARD_AUDIT§) to append bounded JSON Lines records to
  §production/session-logs/guard-audit.jsonl§. The default is off; the file rotates once at
  256 KiB and logging failures never change a tool result. See §effects-map.md§ for the key.
- No upstream-runtime subagent types, per-agent model pinning, permission modes, Windows toast
  notifications or statusline JSON protocol. DSH owns notifications and status display. Do not
  follow instructions that assume removed upstream mechanisms.
- The adapted QA harness is bundled at §.dsh/qa/§: catalog, rubric, 124 specs and templates.
  §/skill-test§ and §/skill-improve§ use its native Node CLI through
  §node .dsh/scripts/game-studio.mjs qa ...§. Static and audit checks are deterministic; spec and
  category review are semantic reads of written instructions, not runtime proof. History is saved
  only under §.dsh/qa-state/§ after approval and survives §init --refresh§. The packaged QA
  catalog, rubric and specs carry their upstream MIT attribution in §.dsh/qa/ATTRIBUTION.md§.
- Initialization installs baseline engine references under §docs/engine-reference/§ plus the
  architecture/TR registries and workflow guides under §docs/§, and directory guidance under
  §design/AGENTS.md§ and §src/AGENTS.md§. Existing project files are never overwritten.
  §/setup-engine§ verifies or refreshes the chosen engine's references in place.
`)

const LOCAL_INSTRUCTIONS_TEMPLATE = mdDoc(`
# Local Instructions Template

Personal preferences belong to you, not to the shared project. DSH Game Studio does not ship an
auto-loaded local instructions file equivalent. Use this page as a checklist for your own user-level
instructions or for a local notes file you keep out of version control.

If your DSH client loads a user-level instructions file, put these preferences there. If you keep
a personal notes file in the project, name it §AGENTS.local.md§, keep it gitignored, and tell your
assistant to read it when relevant; do not assume it is loaded automatically. Shared, always-on
rules belong in §AGENTS.md§ or §.dsh/docs/studio-rules.md§.

§§§markdown
# Personal Preferences

## Model and Effort
- Choose the model and reasoning effort in the DSH client for the task at hand
- Do not expect a skill or role card to pin a model; none does

## Workflow Preferences
- Always run tests after code changes
- Compact or start a fresh session before context gets crowded
- Keep one task per session where practical

## Local Environment
- Shell: bash on macOS and Linux; pwsh on Windows
- IDE or editor: your choice
- Runtime config CLI: node .dsh/scripts/game-studio.mjs config resolve --keys <keys>

## Communication Style
- Keep responses concise
- Show file paths in code references
- Explain architectural decisions briefly

## Personal Shortcuts
- When I say "review", run /code-review on the last changed files
- When I say "status", show git status and sprint progress
§§§

## Setup

1. Copy the parts you want into your DSH user-level instructions, or into §AGENTS.local.md§ if you
   keep a local notes file.
2. Add §AGENTS.local.md§ and §.dsh/agent-memory/§ to §.gitignore§. The root
   §.gitignore§ written by the initializer already ignores them when the project
   had no ignore file.
3. Verify the shared project rules still live in §AGENTS.md§ or §.dsh/docs/studio-rules.md§, not
   only in your local file.
`)

const MODEL_TIERS = mdDoc(`
# Model Selection Guidance

> **Adapted for DSH.** Upstream pinned provider-specific models on skills and agents with §model:§ aliases.
> DSH Game Studio does not pin a model on a skill or a role card. This page keeps the task
> complexity guidance; it is advice for the person choosing a model, not a runtime guarantee.
> See [DSH differences](dsh-differences.md).

## What changed

- Skills in §.dsh/skills/§ have no §model:§ field. They run on whatever model the session uses.
- Role cards in §.dsh/agents/§ have no §model:§ field. A card is a prompt passed to §subagent§,
  §subagent_fork§ or workflow §agent()§; the caller or DSH runtime decides which model runs it.
- The upstream aliases §haiku§, §sonnet§, §opus§ and §inherit§ are not part of the generated
  content. Upstream model names and prices are historical facts, not DSH configuration.

## Complexity guidance

Use the lightest model that reliably does the work. The tiers below describe the task, not a
required model id.

| Task shape | Suggested capability | Examples |
|---|---|---|
| Read-only status, formatting, simple lookups | Small/fast model | §/next-step§, §/sprint-status§, §/project-stage-detect§ |
| Implementation, design authoring, single-system analysis | Balanced general model | Most authoring and coding skills, most specialist role cards |
| Multi-document synthesis, high-stakes phase gates, cross-system review | Strongest available model | §/architecture-review§, §/gate-check§, §/review-all-gdds§, director role cards |

When delegating, choose the model for the subagent if your DSH client offers that control.
Otherwise the subagent inherits the session model. A role card cannot request a different model,
a larger context window or a turn limit.

## Upstream tiers, for historical context

Upstream v1.3.0 assigned §haiku§ to six read-only status skills, §opus§ to three synthesis-heavy
skills (§/architecture-review§, §/gate-check§, §/review-all-gdds§), §sonnet§ to the rest, and left
§/prototype§ unpinned. For agents it pinned the three directors to §opus§, sixteen roles to
§sonnet§, and left thirty on §inherit§. None of those assignments is active in DSH Game Studio.
`)

const AGENT_TEAMS = mdDoc(`
# Parallel Work and Delegation

> **Adapted for DSH.** Upstream's experimental "Agent Teams" feature is not part of
> DSH Game Studio. This page describes how to get parallel work done with the mechanisms DSH has:
> role cards passed to §subagent§, §subagent_fork§ and workflow §agent()§. See
> [DSH differences](dsh-differences.md).

## What replaced upstream agent teams

Upstream described multiple independent sessions coordinated through a shared task
list, enabled by a runtime-specific environment variable. DSH has no such feature switch and no
shared upstream task list. The generated skills therefore use ordinary subagents.

- **Role cards are prompts.** Read §.dsh/agents/<name>.md§ and pass its contents as the prompt.
- **Use §subagent§ or §subagent_fork§** for independent workstreams. Issue independent calls
  together when your DSH client supports parallel subagents; otherwise run them in sequence.
- **Use workflow §agent()§** for scripted fan-out across many independent items. See DSH's
  workflow documentation for the script shape; the studio does not ship a workflow runner.
- **Give each subagent full context.** Subagents do not inherit the parent's conversation. Include
  the paths, constraints, role card and return contract in the prompt.

## When parallel work helps

- Work spans multiple subsystems that will not touch the same files.
- Each workstream is large enough to benefit from a separate context window.
- A lead role (technical-director, producer, qa-lead) is coordinating independent reviews or
  implementations.

## When it does not

- One workstream's output is required as input for another: run those in sequence.
- The task fits comfortably in one session's context.
- The workstreams would edit the same files. Split write scopes explicitly before delegating.

## Limits to state honestly

- There is no shared task board owned by the studio pack. Coordination happens through files,
  the parent's prompts and the caller collecting subagent results.
- A subagent cannot ask the user a question with §ask_user_question§. It must return the question
  to the caller, which asks the user and then resumes or re-delegates.
- Role cards do not pin models, tools or turn limits.
- Cost and latency grow with each independent subagent; parallel is not free.
`)

const HOOKS_REFERENCE = mdDoc(`
# Studio Guardrails and the Upstream Hook Reference

> **Upstream reference only.** Upstream Claude Code Game Studios wired Bash hook scripts through a
> upstream-runtime settings file. DSH Game Studio replaces them with native TypeScript studio guardrails.
> This page summarizes the upstream design so the guardrail mapping is intelligible; it does not
> claim that any upstream hook name, event, JSON payload or exit code is active in DSH. The exact
> behavior of the native guardrails is documented in the project README. See
> [DSH differences](dsh-differences.md).

## What DSH ships

DSH Game Studio ships **studio guardrails**, implemented as native TypeScript checks that are
active in initialized workspaces. They are not shell scripts and are not configured through a
§settings.json§ file in this pack. The runtime pack's §.dsh/scripts/§ directory contains deterministic file helpers that a
skill invokes explicitly; none of them is an event hook.

The active native guardrails are listed below; the project README is the authority for their
exact events, matching rules and limits:

- **Path-rule advisories** — after a successful §write§, §edit§, §apply_patch§ or mutating
  §str_replace_editor§ call, matching §.dsh/rules/*.md§ text is appended to the model-visible
  tool result;
- **Read guard** — refuses an unbounded §read§ of a document over §features.read_guard_kb§
  (default 40 KB) under §design/§, §docs/architecture/§ or §production/session-state/§ and returns
  its heading index; ranged reads pass;
- **Shell and path safety** — refuses §git commit --no-verify§ / §-n§, force pushes, destructive
  §git reset --hard§ / forced §git clean§, recursive forced deletion, §sudo§/§doas§ privilege
  escalation (including wrappers and quoted command substitutions), world-writable §chmod 777§,
  secret §.env*§ access and text edits of §.uasset§/§.umap§ files;
- **Sensitive paths** — denies reading, viewing, searching or modifying §.env*§ files, including
  case variants and symlink aliases; §.env.example§ and §.env.sample§ remain allowed;
- **Generated-runtime protection** — refuses file-tool mutation of §.dsh/runtime/**§,
  §.dsh/scripts/game-studio.mjs§ and §.dsh/game-studio.json§;
- **Commit validation** — blocks commits with invalid staged data JSON; appends design-section,
  hardcoded-value, TODO-owner and unresolved-code-root warnings after commit commands;
- **Write guard** — warns about protected overwrites, invalid or locked config values, prototype
  boundaries and headers, active localization freezes and subagent write exceptions;
- **Registry guard** — warns when entity or TR-ID registry entries are removed, renumbered out of
  existence, given unsupported statuses, or laid out unreadably;
- **Asset validation** — reports invalid data JSON and Godot asset naming warnings after writes;
- **Skill-change advisories** — reminds the model to run §/skill-test static <name>§ after edits;
- **Shell advisories** — reminds about pushes to §main§, §master§ or §release/*§ and about tag,
  merge, release and deployment actions;
- **Workspace context** — adds the short initialized-workspace guide plus bounded orientation:
  git branch and recent commits, resolved review mode, config notes, stage disagreement, active
  sprint and milestone, engine-reference checks, gap observations, session checkpoint preview
  and an optional cached plugin update notice;
- **Lifecycle audit** — best-effort agent start/dispose records in
  §production/session-logs/agent-audit.log§;
- **Guard decision audit** — opt-in JSON Lines records for guarded read, mutation, shell and
  search calls in §production/session-logs/guard-audit.jsonl§; set §features.guard_audit§ or
  §DSH_GAME_STUDIO_GUARD_AUDIT§. Records contain stable decision codes and a command digest, not
  raw shell text; the file rotates once at 256 KiB and auditing never changes a decision;
- **Session checkpoint archive** — logs compaction markers and archives changed checkpoint and
  git activity at root-agent turn end without deleting §active.md§. §features.session_state: off§
  disables this pipeline.

DSH pre-execute allows or refuses; it cannot carry a warning with an allow decision. Advisory
checks therefore run after the mutation or command and append their findings to the
model-visible result. They never roll back or claim the action was blocked. The upstream
Windows-only toast notification and statusline JSON protocol have no native counterpart: DSH
owns notifications and its status display.

## Upstream hooks and what they did

The upstream pack shipped eighteen Bash scripts under its hooks folder plus a §statusline.sh§:
fifteen wired event hooks, two sourced helpers (§yaml-helper.sh§ and §update-check.sh§) and one
unwired diagnostic (§log-instructions.sh§). They covered commit and push validation, write and
read checks, asset validation, agent audit logging, session start/stop and context-compaction
bookkeeping. The upstream pages under
§hooks-reference/§ retain their detailed descriptions as historical reference, each with this
banner.

Two upstream design lessons are preserved in the generated skills and rules:

1. **Observations, not verdicts.** A helper reports what it found and why a check did not run;
   the calling skill applies the project's modes and overrides.
2. **A skipped check announces itself.** Missing input or an unresolved code root must appear in
   the output as §NOT ASSESSED§ or an equivalent, never as a silent pass.

## Migration mapping

| Upstream mechanism | DSH Game Studio |
|---|---|
| Upstream §settings.json§ hook wiring | Native TypeScript studio guardrails listed above; see README |
| Bash §validate-*§ hooks | Native read, commit, write, registry, asset and advisory equivalents listed above. Advisories run after dispatch; commit JSON validation blocks before dispatch |
| Bash §session-start.sh§ / §session-stop.sh§ / §pre-compact.sh§ | Bounded orientation in workspace context, compaction marker on §source: compact§, and root turn-end checkpoint/git archive gated by §features.session_state§ |
| Upstream Bash config helper | §node .dsh/scripts/game-studio.mjs config resolve --keys ...§ |
| §statusline.sh§ | No studio statusline is shipped; use the DSH client's own status display |
| Upstream §update-check.sh§ | Optional native cached notice for DSH Game Studio releases; disabled by §updates.check: false§ or §CI§; never blocks on the network |
| Upstream §notify.sh§ | Not reproduced: DSH owns notifications and exposes no matching toast hook |
| Upstream agent-memory hook enforcement | Path-scoped rule §.dsh/rules/agent-memory.md§ and the subagent write advisory |

## Historical detail

The upstream event schemas and sample scripts are kept under §hooks-reference/§ for readers who
need to understand the original design. They are not installation instructions. Their prose,
paths and sample code retain upstream names and the upstream §.claude/§ layout verbatim; the
active DSH pack neither ships §.dsh/hooks/§ nor defines the upstream shell functions.
`)

const CONFIG_RESOLUTION = mdDoc(`
# Config Resolution

How a skill learns its effective settings in DSH Game Studio.

## The command

Skills resolve configuration with the Node CLI, from the project root:

§§§bash
node .dsh/scripts/game-studio.mjs config resolve --keys a,b
§§§

The command:

- exits 0 on a successful resolution, and exits 2 for usage errors such as an unknown requested key;
- prints one §key: value (source)§ line per requested key;
- accepts a comma-separated §--keys§ list and may be called again for other keys;
- resolves the same precedence chain the upstream helper documented.

Related commands: §config get <path>§ prints one resolved value; §config validate§ reports
unknown keys, wrong shapes, invalid enum values and out-of-range values without changing
resolution; §config explain <path>§ lists the local, base, legacy, rigor and default candidates
and marks the winning source; §config resolve-code-root§ and §config resolve-test-root§ print the
resolved engine roots or the validation reason; §config rigor§ prints the rigor level. Add
§--json§ to any of these commands for a structured result. Derived §--keys§ labels include
§gate_level§, §engine_values§, §specialists§, §review_gate§, §perf_budgets§, §input_methods§ and
§engine_row§. See the project README for the complete CLI contract.

## Skills run it themselves

DSH does not pre-execute §!\`command\`§ lines in a skill body. A generated skill shows the command
in a fenced §bash§ block and tells the model to run it before continuing. The model uses the
printed values as-is and does not re-derive them. If the command fails or prints no value for a
key, the skill falls back to the defaults below and says the settings could not be read.

## Precedence

| Step | Source | Applies to |
|---|---|---|
| 1 | §project.local.yaml§ | settings on the local-override whitelist |
| 2 | §project.yaml§ | all keys |
| 3 | legacy plain-text mirrors | §modes.review_mode§ and §project.stage§ |
| 4 | §modes.rigor§ expansion | the six knobs rigor fronts |
| 5 | documented default | the table below |

An explicit value wins over the rigor expansion; the expansion wins over a terminal default. That
ordering keeps an existing §docs.density§ or §modes.workflow§ setting working exactly as written.

The six knobs §modes.workflow§, §docs.density§, §qa.level§, §modes.story_granularity§,
§modes.review_mode§ and §team.size§ have no terminal default. They derive from §modes.rigor§ when
unset. §modes.review_mode§ and §team.size§ may also be overridden in §project.local.yaml§.

| §modes.rigor§ | workflow | docs.density | qa.level | story_granularity | review_mode | team.size |
|---|---|---|---|---|---|---|
| §minimal§ (default) | minimal | terse | minimal | coarse | solo | individual |
| §standard§ | standard | balanced | standard | balanced | lean | individual |
| §full§ | full | thorough | full | fine | full | studio |

## Defaults

| Key | Default |
|---|---|
| §modes.automation§ | §collaborative§ |
| §modes.rigor§ | §minimal§ |
| §modes.automation_always_ask§ | §scope_changes§, §file_deletions§, §schema_changes§ |

§testing.strict§ has no single default: its unset behavior is per skill. §smoke-check§ treats
unset as blocking; authoring skills use the story-type table in §coding-standards.md§.

## Failure behavior

The CLI is designed to emit a complete block even when configuration is malformed. Typical
degradations:

| Condition | Behavior |
|---|---|
| §project.yaml§ absent | defaults; local overrides are ignored and a note says the base file is absent |
| Empty or truncated file | defaults; a note distinguishes empty from absent |
| Malformed YAML | unreadable keys resolve empty and fall through |
| Invalid enum value | chain continues; the rejected value is named in §notes:§ |
| Missing local file | local step skipped, no error |
| Locked key in §project.local.yaml§ | ignored and named on §notes:§ |

A wrong-shaped value (a list where a scalar belongs) resolves empty without a note. Run
§config validate§ to report unknown keys, wrong shapes, invalid enums and out-of-range values with
file and line, or §config explain <path>§ to see which candidate won and which were ignored. The
validator recognizes §features.guard_audit§ and its §on|off|true|false|yes|no|1|0§ values.
§/project-settings§ shows the value that is actually in effect.

## Why not inject at session start

Per-skill reads are fresher as §/project-settings§ writes land, and only load where they are
needed. Session start does not inject configuration in this pack.
`)

const CONTEXT_MANAGEMENT = mdDoc(`
# Context Management

Context is the most critical resource in a session. Manage it actively.

## File-backed state is the primary strategy

**The file is the memory, not the conversation.** Conversations are compacted or lost; files
persist.

### Session state file

Maintain §production/session-state/active.md§ as a living checkpoint. Update it after each
significant milestone:

- a design section approved and written to file;
- an architecture decision made;
- an implementation milestone reached;
- test results obtained.

Create it from §.dsh/docs/templates/session-state.md§. The template defines two regions:

| Region | Who reads it | Rule |
|---|---|---|
| §<!-- STATUS -->§ … §<!-- /STATUS -->§ | a status display, if one is configured | keep the markers even when empty |
| §<!-- CHECKPOINT -->§ … §<!-- /CHECKPOINT -->§ | the next session, including after compaction | overwrite, never append; keep under about 25 lines |
| Everything after §<!-- /CHECKPOINT -->§ | humans and an agent that wants detail | free-form |

The checkpoint holds the current task, the next step, what it is blocked on, files in progress
and open questions. Write it so a cold reader can resume without opening anything else.

### Rotation

When the narrative passes about 200 lines, rotate it into §production/session-logs/§:

§§§bash
bash .dsh/scripts/rotate-session-state.sh
§§§

The checkpoint stays, the narrative is appended to a dated log and nothing is deleted. The
script supports §--dry-run§.

### Status block

When the project is in Production, Polish or Release, keep a small structured block for whichever
status display you use:

§§§markdown
<!-- STATUS -->
Epic: Combat System
Feature: Melee Combat
Task: Implement hitbox detection
<!-- /STATUS -->
§§§

The fields are optional. Remove or empty the block when no focus exists.

After compaction, a crash or a fresh session, read the state file first. DSH has no §/clear§
command to model this: start a new session and read the checkpoint.

### Incremental file writing

For multi-section documents:

1. Ask to create the file and create it with every section header and empty bodies.
2. Discuss and draft one section at a time.
3. Write each approved section immediately.
4. Update the session state after each section.
5. Once a section is written, earlier discussion about it can be compacted safely.

This keeps the context window holding the current section's discussion, not the whole document's
history.

## Proactive compaction

- Compact at about 60–70% context usage, not only at the limit.
- Start a fresh session between unrelated tasks, or after two failed correction attempts.
- Natural points: after writing a section, after a commit, after finishing a task.
- Focused compaction: ask for a summary focused on the current task, with earlier sections on disk.

## Context budgets

| Task type | Typical startup budget |
|---|---|
| Read or review | about 3k tokens |
| Implement one feature | about 8k tokens |
| Multi-system refactor | about 15k tokens |

## Deterministic helpers

The cheapest context saving is not summarizing a document; it is not reading it at all. When a
question has a deterministic answer, a helper script should answer it.

| Location | Purpose | Invoked by |
|---|---|---|
| §.dsh/scripts/§ | manual deterministic helpers | §bash .dsh/scripts/<name>.sh§ |
| Studio guardrails | event-driven checks provided by DSH | the DSH runtime |

The pack does not ship shell event hooks. Skills call helper scripts explicitly.

Two rules for helpers:

1. **Run them as plain commands.** Skills do not pre-approve tool calls in DSH; ask the user when
   a new command needs permission.
2. **Emit observations, not verdicts.** A script reports what is on disk and why a check could
   not run; the caller applies modes and overrides.

## Subagent delegation

Use subagents for research and exploration that would consume more than about 5k tokens of file
reads, or when investigating across many files.

- Subagents do not inherit conversation history; include full context in the prompt.
- Pass the relevant role card from §.dsh/agents/§ as part of the prompt.
- Use direct reads when you know exactly which one or two files to check.

## Compaction instructions

Preserve in the summary:

- the state-file path;
- files modified and why;
- architectural decisions and rationale;
- active sprint tasks and status;
- subagent invocations and outcomes;
- test results and specific failures;
- unresolved blockers or questions;
- the current task and step;
- which document sections are on disk and which are still in progress.

After compaction, read §production/session-state/active.md§ and the files being worked on. The
files contain the decisions.

## Recovery after a crash

1. Read §production/session-state/active.md§.
2. Read the partially completed files it lists.
3. Continue from the next incomplete section or task.
4. If the checkpoint is missing, read the output files' skeletons and reconstruct the next step
   from disk; report that the checkpoint was missing rather than guessing.
`)

const SETUP_REQUIREMENTS = mdDoc(`
# Setup Requirements

DSH Game Studio is a DSH plugin. The requirements below are for the DSH runtime and for the
optional upstream-derived helper scripts.

## Required

| Requirement | Why | Install |
|---|---|---|
| **DeepSeek Harness** | Runs the provider, tools, guardrails and this pack's CLI | Install DSH from its official distribution and use a supported version (§engines.dsh§ in the plugin manifest) |
| **Node.js 22 or newer** | Runs the packaged runtime and §node .dsh/scripts/game-studio.mjs§ | [nodejs.org](https://nodejs.org/) or your version manager |
| **Git** | Version control, tags and the git-backed workflows | [git-scm.com](https://git-scm.com/) |
| **A shell** | §bash§ on macOS/Linux; §pwsh§ on Windows | Included with the OS; on Windows use PowerShell 7+ |
| **Bash on Windows** (optional for shell helpers) | The copied helper scripts are POSIX shell | Install [Git for Windows](https://git-scm.com/downloads/win) if you want to run §.dsh/scripts/*.sh§; otherwise use the Node CLI and manual file edits |

## Optional

| Tool | Used for | Without it |
|---|---|---|
| **pnpm** | Building this plugin from source | Not needed to use an installed pack |
| **Python 3** | Some upstream-derived helper scripts use it as a fallback parser | The Node config CLI is the primary reader; a helper that needs Python reports that it could not run |
| **jq** | JSON inspection in some helper scripts | Helpers fall back to awk/grep where they can, or report §NOT ASSESSED§ |
| **Playwright / Chrome / Edge** | Screenshot checks in the prototype and evidence workflows | Those checks report §not assessed§ with the missing browser named |
| **Engine toolchains** | Godot, Unity or Unreal projects | The Web one-shot still works; engine-specific skills report what is unavailable |

## Platform notes

- **macOS and Linux:** the shell tool is §bash§. The helper scripts run as written.
- **Windows:** the shell tool is §pwsh§. Use PowerShell syntax for redirection, quoting and
  environment variables. For POSIX helper scripts, run them through Git Bash when available; the
  Node CLI (§config resolve§, §config get§, §resolve-code-root§, §rigor§) works without bash.
- **No upstream-runtime installation is required or assumed.** The upstream installer, permission
  modes and environment variables do not apply to DSH Game Studio.

## Editor

Any editor works. The workflows are file-based: Markdown design docs, §project.yaml§, JSON data,
engine source and tests. A Markdown preview and a YAML-aware editor help, but neither is required.

## First run

1. Install and enable the DSH Game Studio plugin in DSH.
2. In a game project, run §node "<plugin>/dist/cli.js" init --target .§ (the plugin README gives
   the installed path) or use the plugin's workspace initialization entry point.
3. Confirm §.dsh/game-studio.json§, §.dsh/skills/§ and §project.yaml§ exist.
4. Run §node .dsh/scripts/game-studio.mjs config resolve --keys modes.rigor,modes.automation§.
5. Start with §/start§ or say "make me a game".
`)

const SETTINGS_LOCAL_TEMPLATE = mdDoc(`
# Personal Settings Template

DSH Game Studio keeps project configuration in §project.yaml§ and per-developer overrides in
§project.local.yaml§. It does not use an upstream-runtime §settings.local.json§ permissions or hooks
file. Personal DSH client settings belong to your DSH profile, not to this pack.

## Project overrides

Use §/project-settings --local <key>=<value>§ for settings on the local-override whitelist. The
file is gitignored and is read after §project.yaml§ and before the rigor expansion.

§§§yaml
# project.local.yaml — per-developer overrides (gitignored)
modes:
  automation: autonomous
§§§

Whitelisted keys are listed in §effects-map.md§ and enforced by §.dsh/scripts/config-set.sh§.
Editing the file by hand is allowed, but a key outside the whitelist is ignored by resolution and
named on the CLI's §notes:§ line. Move such a key to §project.yaml§ or delete it.

## Personal tool and client settings

- Model choice, reasoning effort, approvals and tool permissions are DSH client/profile settings.
  They are not stored in this project by the studio pack.
- The studio does not ship hook definitions. Studio guardrails are native TypeScript checks whose
  behavior is documented in the project README.
- Do not copy upstream-runtime §permissions§, §hooks§ or §env§ blocks into this project. They have no
  effect in DSH and would be misleading.

## Ignored files

The initializer's §.gitignore§ template ignores §project.local.yaml§, §.dsh/agent-memory/§,
§production/session-state/§ and §production/session-logs/§. When initialization creates the
project's §.gitignore§, those entries are already present. Keep personal state out of commits.

DSH does not implement upstream's §.worktreeinclude§ worktree-copy protocol, so this pack omits
that file instead of shipping an inert template. Configure worktree behavior in your DSH client.
`)

const RULES_REFERENCE = mdDoc(`
# Rules Reference

Rules in §.dsh/rules/§ carry §paths:§ frontmatter. The native studio guardrails can match those
globs to files a task touches; the pack does not auto-load rules the way the upstream runtime did. Read
§.dsh/rules/INDEX.md§ for the file-to-glob map, and read a rule directly when its paths match the
work in front of you.

## How rules are used here

- **Path-scoped rules.** A rule applies when a touched path matches one of its §paths:§ globs.
- **The guardrails decide enforcement.** Native TypeScript guardrails may warn or block according
  to the project's configuration. Exact behavior is documented in the project README.
- **Prose still matters.** A rule states standards the model should follow even when no guardrail
  fires. It is not a substitute for tests or review.
- **Always-on conventions** live in §studio-rules.md§, not in a rule file.

## Rule files

| File | Globs | Purpose |
|---|---|---|
| §agent-memory.md§ | §.dsh/agent-memory/**§ | The one place an agent may write without asking, and why absence must never become durable "memory" |
| §ai-code.md§ | §src/ai/**§, engine AI folders | AI budgets, data-driven tuning, debuggability |
| §data-files.md§ | JSON data roots | Valid JSON, schemas, naming |
| §design-docs.md§ | §design/gdd/**§ | The 8 GDD sections and workflow tiers |
| §engine-code.md§ | §src/core/**§, engine core folders | Allocation, threading, dependency direction |
| §gameplay-code.md§ | gameplay code roots | Data-driven values, delta time, UI decoupling |
| §narrative.md§ | §design/narrative/**§ | Canon levels, voice, localization readiness |
| §network-code.md§ | networking code roots | Server authority, versioning, prediction |
| §prototype-code.md§ | §prototypes/**§ | Prototype headers, isolation, throwaway status |
| §scene-files.md§ | engine scene and asset files | Edit scenes in the editor, not by hand |
| §shader-code.md§ | shader roots | Naming, performance, portability |
| §skill-authoring.md§ | §.dsh/skills/**§, §.dsh/agents/**§ | The five obligations for checks and gates |
| §test-standards.md§ | test roots | Test naming, structure and evidence |
| §ui-code.md§ | UI code roots | UI architecture, accessibility and data flow |

## Adding a rule

1. Create §.dsh/rules/<name>.md§ with §paths:§ globs and a short English body.
2. Add it to §.dsh/rules/INDEX.md§.
3. State what a reader should do, not only what is forbidden.
4. If the rule needs enforcement, check whether a studio guardrail covers it; do not assume a
   hook exists.
`)

const DIRECTORY_STRUCTURE = mdDoc(`
# Directory Structure

§§§text
/
├── AGENTS.md                    # Project instructions, when the project has one
├── project.yaml                 # Machine-readable project config (source of truth)
├── project.local.yaml           # Personal overrides (gitignored)
├── .dsh/                        # Initialized studio runtime
│   ├── skills/                  # 163 skills and their references
│   ├── agents/                  # 49 role cards and README
│   ├── rules/                   # 14 path-scoped rules and INDEX.md
│   ├── docs/                    # Guides, templates, studio rules
│   ├── scripts/                 # Deterministic helper scripts + game-studio.mjs CLI
│   ├── engines/                 # Engine table and Web starter assets
│   ├── genres/                  # Genre sheets and chipsets
│   └── agent-memory/            # Per-agent working memory (gitignored)
├── <code root>/                 # Game source; path is engine-specific
├── assets/                      # Art, audio, VFX, shaders, data
├── design/                      # GDDs, narrative, levels, balance
├── docs/                        # Technical docs and engine references
├── tests/                       # Unit, integration, performance, playtest
├── tools/                       # Build and pipeline tools
├── prototypes/                  # Throwaway and one-shot games
└── production/                  # Sprints, milestones, releases, session state
§§§

## The code root is engine-specific

| §engine.name§ | Code root | Why |
|---|---|---|
| **Godot** | §src/§ | Godot loads from §res://§ anywhere under the project root |
| **Unity** | §Assets/§ | Unity compiles only §Assets/§ and §Packages/§ |
| **Unreal** | §Source/<Module>/§ | UnrealBuildTool discovers modules under §Source/§ |
| **Web** | §src/§ | Vite builds what §index.html§ imports |

Resolve the code root from §engine.name§ before writing source. §engine.code_root§ overrides the
table. Ask §node .dsh/scripts/game-studio.mjs config resolve-code-root§ when unsure; an unresolved
root is reported, never silently treated as §src/§.

Tests follow the same rule: Godot §tests/unit/§ and §tests/integration/§; Unity
§Assets/Tests/EditMode/§ and §Assets/Tests/PlayMode/§; Unreal
§Source/<Module>/Private/Tests/§; Web §tests/unit/§ and §tests/integration/§.

## Studio files

The runtime pack under §.dsh/§ is replaced on refresh. Put project content outside it: design
documents, source, assets, production records and your own instructions. §.dsh/project.yaml§ is
not used; the workspace initializer copies the template to the project root only when the project
has no §project.yaml§.
`)

const COORDINATION_RULES = mdDoc(`
# Agent Coordination Rules

These rules apply to role cards and any subagents a session starts.

1. **Vertical delegation.** Leadership roles delegate to department leads, who delegate to
   specialists. Do not skip a tier for a complex decision.
2. **Horizontal consultation.** Roles at the same tier may consult each other but must not make
   binding decisions outside their domain.
3. **Conflict resolution.** When two roles disagree, escalate to the shared parent. With no shared
   parent, escalate to §creative-director§ for design conflicts or §technical-director§ for
   technical conflicts.
4. **Change propagation.** When a design change affects multiple domains, the §producer§ role
   coordinates propagation.
5. **No unilateral cross-domain changes.** Never modify files outside a role's designated
   directories without explicit delegation.
6. **Read design docs by section.** Find a heading with §grep§ (pattern §^#§, content mode) and
   read that range with §read§ and offset/limit. Read a whole doc only when the task needs all of
   it, and say why.
7. **Nothing goes upstream.** Never file, open or comment on an issue or pull request in an
   engine, plugin or vendor repository, even when asked. Write a draft and let the user submit it.

## Delegation in DSH

- Role cards are prompts, not auto-loaded agents. Read the card and pass it to §subagent§,
  §subagent_fork§ or workflow §agent()§.
- Subagents do not inherit this conversation. Put the role card, paths, constraints and return
  contract in the prompt.
- §ask_user_question§ is unavailable inside a subagent. The subagent returns questions to its
  caller; the caller asks the user.
- No role card pins a model, tool grant or turn limit. The caller and the DSH runtime decide what
  a subagent may use.
- Read §agent-teams.md§ for parallel-delegation guidance and §model-tiers.md§ for model-selection
  advice. Neither is an upstream agent-team or model-pin feature.

## Parallel work protocol

When an orchestration skill delegates independent work:

1. Issue all independent subagent calls before waiting for any result, when the runtime supports
   parallel calls.
2. Collect all results before proceeding to dependent phases.
3. If any result is BLOCKED, surface it immediately; do not silently skip it.
4. Always produce a partial report when some work completes and some blocks.
`)

const PROJECT_SETTINGS_SKILL = mdDoc(`
---
name: project-settings
description: "Shows or changes a project setting and where its value comes from. Use to check or set one."
user-invocable: true
---

# /project-settings — view or change project config

Manages §project.yaml§ (team-wide, committed) and §project.local.yaml§ (per-developer overrides,
gitignored). Arguments are the text supplied with the command.

**Automation mode**: run §node .dsh/scripts/game-studio.mjs config resolve --keys automation§ first
and follow §.dsh/docs/automation-modes.md§. Writing §project.yaml§ is a §schema_changes§ decision,
so this skill confirms config writes even in §autonomous§ mode unless the user removed
§schema_changes§ from the always-ask list.

## Phase 0: Parse arguments

| Form | Mode |
|---|---|
| §/project-settings§ (no args) | View-all (Phase 2) |
| §/project-settings <key>§ | View-one (Phase 3) |
| §/project-settings <key>=<value>§ | Set-yaml (Phase 4) |
| §/project-settings --local <key>=<value>§ | Set-local (Phase 5) |

For the write forms, split on the first §=§ after removing a leading §--local§. If the key or value
is empty, or the form matches none of the four, go to Phase 6.

## Phase 1: Runtime commands

Run commands from the project root with the §bash§ tool (use §pwsh§ equivalents on Windows). DSH
does not pre-execute them for you.

- **Read all settings:** §node .dsh/scripts/game-studio.mjs config resolve§
- **Read named settings:** §node .dsh/scripts/game-studio.mjs config resolve --keys <comma-list>§
- **Read one raw value:** §node .dsh/scripts/game-studio.mjs config get <path>§
- **Validated write:** §bash .dsh/scripts/config-set.sh [--local] <key> <value> [--dry-run]§

The CLI prints §key: value (source)§ lines. The write helper prints TSV rows: §file§, §enum§,
§whitelist§, §reserved§, §known§, §shadow§, §current§, §edit§, §readback§. It validates enums,
the local whitelist, known keys and YAML layout, keeps comments and line endings, and writes only
when called without §--dry-run§. If §.dsh/scripts/game-studio.mjs§ is missing, the workspace is
not initialized: report that and stop. If §project.yaml§ is absent, say so and suggest §/start§.

## Phase 2: View-all

1. Run §node .dsh/scripts/game-studio.mjs config resolve§ and show the printed settings and notes.
   Do not re-derive values or hide §notes:§.
2. If §notes:§ reports schema problems, say which file and value each note names.
3. Explain the annotations: §(project.local.yaml)§ is a local override, §(rigor:<level>)§ is derived
   from rigor, §(default)§ is a fallback, and values derived from §modes.rigor§ can still be set
   explicitly in §project.yaml§. A §reserved§ key is stored but nothing reads it, so setting it
   changes no behavior today.

## Phase 3: View-one

1. Run §node .dsh/scripts/game-studio.mjs config resolve --keys <key>§ and show the matching line.
2. Run §node .dsh/scripts/game-studio.mjs config get <key>§ to show the effective value plainly.
3. If the key is absent from both outputs, say it is not a known studio setting; do not invent a
   value or a source. Known keys and their meaning are documented in §.dsh/docs/effects-map.md§.
4. For a key derived from rigor, say that an explicit value wins over the derived value:
   §/project-settings <key>=<value>§.

## Phase 4: Set-yaml

1. **Dry run:** run §bash .dsh/scripts/config-set.sh <key> <value> --dry-run§ and read every row.
   - §enum§ §invalid§: show the allowed values and stop; nothing was written.
   - §known§ §no§: nothing in the studio reads that key; it is usually a typo. Show the nearest key
     when the row names one and ask whether to use it, write anyway, or cancel. Continue only on
     an explicit choice.
   - §reserved§ §yes§: warn before asking: "Note: §<key>§ is reserved; no skill or guardrail reads
     it, so setting it changes no behavior. The value is stored either way."
   - §shadow§ §yes§: warn that §project.local.yaml§ currently overrides this key, so writing
     §project.yaml§ will not change the effective value.
2. **Approval:** ask with §ask_user_question§: set §<key>=<value>§ in §project.yaml§? Options:
   yes, write / no, cancel. A skipped or dismissed answer cancels.
3. **Write:** run the same command without §--dry-run§, show its §edit§ and §readback§ rows, and
   confirm the written value. If it exits 3, 4, 5 or 6, the value was refused and nothing was
   written; explain the row that refused it.
4. **Engine name:** when §<key>§ is §engine.name§ and a root §AGENTS.md§ exists, update its
   §ENGINE-REFERENCE-IMPORT§ marker to the plain line
   §Engine reference: docs/engine-reference/<engine>/VERSION.md (read on demand)§. DSH does not
   expand §@§ imports, so never write an §@docs/...§ line. If no §AGENTS.md§ exists, say the
   reference line was not added; the rest of the engine setup belongs to §/setup-engine§.
5. **Rigor:** when §<key>§ is §modes.rigor§, re-run §config resolve§ for §workflow,docs.density,
   qa.level,story_granularity,review_mode,team.size§ and show the new values with their sources.

## Phase 5: Set-local

1. Run §bash .dsh/scripts/config-set.sh --local <key> <value> --dry-run§.
   - §whitelist§ §locked§: say the key is project-wide and suggest the non-local form; stop.
   - §enum§ §invalid§: show allowed values; stop.
   - §known§ §no§ and §reserved§ §yes§: ask/warn as in Phase 4. Local overrides require an existing
     §project.yaml§; the script reports it when absent.
2. **Approval:** ask with §ask_user_question§: set §<key>=<value>§ in §project.local.yaml§ (your
   personal, gitignored override)? Options: yes, write / no, cancel.
3. **Write:** run without §--dry-run§ and show the §edit§ and §readback§ rows.

## Phase 6: Usage

§§§text
Usage:
  /project-settings                          — view all effective config
  /project-settings <key>                    — view one setting
  /project-settings <key>=<value>            — change a setting (project.yaml)
  /project-settings --local <key>=<value>    — change a setting locally
Examples:
  /project-settings modes.review_mode
  /project-settings modes.review_mode=full
  /project-settings --local modes.automation=autonomous
§§§

## Notes

- The runtime CLI (§.dsh/scripts/game-studio.mjs§) resolves values and prints provenance. The write
  helper (§.dsh/scripts/config-set.sh§) is the copied upstream shell helper with its enum and
  whitelist tables embedded; it expects bash.
- Derived values are not stored. §modes.workflow§, §docs.density§, §qa.level§,
  §modes.story_granularity§, §modes.review_mode§ and §team.size§ derive from §modes.rigor§ when no
  file sets them. Show the CLI's source annotation rather than calling them unset.
- For which value to choose, see §settings-guidance.md§; for what each setting does, see
  §effects-map.md§.
`)

const SKILL_TEST_SKILL = mdDoc(`
---
name: skill-test
description: "Review a studio skill or role card for DSH fit and behavioral coverage. Runs deterministic static and audit checks, and evaluates the bundled spec and category rubric. Use when asked to lint, audit or evaluate a skill."
user-invocable: true
---

# Skill Test

Tests the skills and role cards of DSH Game Studio. The packaged harness lives at §.dsh/qa/§;
history lives at §.dsh/qa-state/§. Arguments are the text supplied with the command.

| Mode | Command | Signal |
|---|---|---|
| §static§ | §/skill-test static [name\|all]§ | Deterministic Node checks — seven for a skill; observations only for a role card |
| §spec§ | §/skill-test spec <name>§ | Model reads the skill or role card against its bundled behavioral spec |
| §category§ | §/skill-test category <name\|all>§ | Model reads the skill or role card against its category rubric |
| §audit§ | §/skill-test audit§ (also the no-argument default) | Deterministic coverage, spec presence and saved history |

Every mode reads text. None executes the skill under review, so a pass never proves runtime behavior.
The harness is a native Node CLI: do not use Bash, Python or awk helper scripts for QA.

## Phase 1: Parse arguments and scope

Use §node .dsh/scripts/game-studio.mjs qa ...§ for every mode. Scope defaults to §workspace§ in an
initialized project (§.dsh/skills§, §.dsh/agents§, §.dsh/qa§, history in §.dsh/qa-state§) and to the
read-only packaged §studio/§ tree before initialization. If the user supplies §--scope workspace§ or
§--scope package§, pass it through unchanged. Always state the scope printed by the CLI.

- §static [name]§ / §static all§ / §static agent [name]§ → Phase 2.
- §spec <name>§ → Phase 3.
- §category <name|all>§ → Phase 4.
- §audit§ or no argument → Phase 5.
- Anything else → print the usage table and stop.

Never infer a clean result from a missing asset, an unreadable file or a failed CLI call.

## Phase 2: Static review

Run:

§§§sh
node .dsh/scripts/game-studio.mjs qa static <name|all|agent name> --json
§§§

The CLI checks DSH frontmatter, phase structure, outcome vocabulary, ask-before-write language,
handoff, runtime fit and auxiliary files. It never writes. Report its checks verbatim with their
status and detail. Skill results are §COMPLIANT§, §WARNINGS§, §NON-COMPLIANT§ or §NOT ASSESSED§;
role-card checks are observations with no verdict. An unreadable or unknown target is §NOT ASSESSED§
and stays in the denominator. If §static all§ reports failures, recommend addressing
§NON-COMPLIANT§ skills first.

## Phase 3: Spec review

Run §qa context <name> --mode spec --json§ (or omit §--json§ for a readable bundle). It resolves the
catalog entry and returns the target files, adapted spec, project guidance and allowed verdicts.
For a skill, read §SKILL.md§ and every §references/§ file as one skill. For a role card, read it as a
prompt for §subagent§ / §subagent_fork§ / workflow §agent()§: DSH cards have only §name§ and
§description§, carry no model or tool grants, and cannot call §ask_user_question§ inside a subagent.
Where a case says an agent asks the user, it returns the question to its caller. Project guidance is
§AGENTS.md§ when present; DSH does not expand imports, so shared rules come from
§.dsh/docs/studio-rules.md§.

Evaluate every static assertion, every case assertion, and every protocol item independently:

- §PASS§ — the written instructions clearly satisfy it.
- §PARTIAL§ — they address it ambiguously or incompletely.
- §FAIL§ — given the fixture, the instructions would not satisfy it.
- §NOT ASSESSED§ — it cannot be evaluated: undefined fixture state, runtime-only behavior, or a
  missing referenced file. A silent skill is §FAIL§ or §PARTIAL§, not §NOT ASSESSED§.

A case with no assertion list uses each expected-behavior bullet as an assertion. For a role card,
a gate-ID case also reads the named gate's instructions under §.dsh/docs/director-gates/§. A redirect
or escalation case passes when shared coordination rules cover it and the role card names the owner;
cite both. Use the spec's own Protocol Compliance list, adding the four approval/handoff floor checks
only when it omits them. Case verdict is the worst assertion result; Overall Verdict is the worst
across static assertions, cases and protocol, ordered **FAIL > PARTIAL > NOT ASSESSED > PASS**.

Report:

§§§text
=== Skill Spec Review: /[name] ===
Scope: [scope]
Spec: [resolved spec path]

Static Assertions:
  [PASS|PARTIAL|FAIL|NOT ASSESSED] [text]
    Reason: [required for every non-PASS result]

Case 1: [title]
  Assertions:
    [result] [text]
      Reason: [required for every non-PASS result]
  Case Verdict: [worst result]

Protocol Compliance:
  [result] [text]

Overall Verdict: [worst result]
§§§

For a role card use §=== Role Card Spec Review: [name] ===§. After presenting the report, ask:
"May I save this report and record the result in §.dsh/qa-state§?" If yes, write the report to
§.dsh/qa-state/results/skill-test-spec-<name>-<date>.md§ with the file tool, then run:

§§§sh
node .dsh/scripts/game-studio.mjs qa record spec <name> --verdict <PASS|PARTIAL|FAIL|NOT ASSESSED> --report .dsh/qa-state/results/skill-test-spec-<name>-<date>.md
§§§

If the user declines, write nothing. Never record §PASS§ in place of §NOT ASSESSED§.

## Phase 4: Category review

For one entry run §qa context <name> --mode category --json§ and evaluate every metric in the
returned rubric section. For §all§, run §qa audit --json§ to obtain the catalogued set and evaluate
each skill and role card separately; list uncatalogued live skills and role cards as §NOT ASSESSED§
by name rather than silently dropping them. §ux-review§ uses the §review§ metrics even though its
catalog category is §authoring§; the CLI resolves this automatically.

Each metric is §PASS§, §FAIL§, §WARN§ or §NOT ASSESSED§. Quote the gap for every non-PASS. A missing
rubric section is §NOT ASSESSED§; never borrow another category's metrics. Category verdict order:
**FAIL > WARNINGS > NOT ASSESSED > PASS**. Report each metric, its status, a §Gap:§ line when
needed, the overall §Verdict:§ and a concrete §Fix:§ for FAIL or WARNINGS. For a role card, judge the
card as a prompt and apply DSH rules: no model tiers or tool grants exist to score.

After presenting one entry's report, ask: "May I record this category result in §.dsh/qa-state§?"
Only on yes run §node .dsh/scripts/game-studio.mjs qa record category <name> --verdict <PASS|WARNINGS|FAIL|NOT ASSESSED>§.
For §all§, ask once and list every entry that would be recorded.

## Phase 5: Audit

Run §node .dsh/scripts/game-studio.mjs qa audit§ (add §--json§ when you need machine-readable
rows). Present the skill and role-card coverage tables, saved dates/results, and the change notes
for aliases, uncatalogued entries, missing targets and missing specs. The three intentional aliases
§changelog§, §help§ and §settings§ are exempt. The live tree, not the catalog, is the covered set.
Audit writes nothing and issues no verdict. If history cannot be read it reports no saved records;
say that history was unavailable rather than treating the entries as freshly passed.

## Phase 6: Limits and next step

Always state that spec and category results are judgements about written instructions, not runtime
proof. To test behavior, run the skill on a real request in a throwaway project and compare the
result. After static review recommend §/skill-test spec <name>§ or §/skill-test category <name>§;
after audit start with critical/high priority gaps; for an improvement loop use
§/skill-improve [name]§. Use §qa validate§ when the packaged harness itself needs an integrity check.
`)

const SKILL_IMPROVE_SKILL = mdDoc(`
---
name: skill-improve
description: "Improve a studio skill through a static and category review-fix-recheck loop. Uses the bundled native DSH QA harness and keeps or restores changes from measured results."
user-invocable: true
---

# Skill Improve

Runs a review → fix → recheck → keep or revert loop on one skill under §.dsh/skills/§. Arguments are
the text supplied with the command. The packaged QA catalog, rubric and specs are available; a
better written score is evidence of clearer coverage, never proof of better runtime behavior.

Run §node .dsh/scripts/game-studio.mjs config resolve --keys automation§ first and follow
§.dsh/docs/automation-modes.md§ for approval and logging. Work in workspace scope: only the
initialized §.dsh/skills§ copy is editable. Never modify the installed package.

## Phase 1: Parse and locate

Read the skill name from the supplied text. If missing, print §Usage: /skill-improve [skill-name]§
and stop. Verify §.dsh/skills/<name>/SKILL.md§ exists; otherwise say "Skill '<name>' not found."
Role cards are not skills: if the name is only a role card, report that and stop.

## Phase 2: Baseline

Run §node .dsh/scripts/game-studio.mjs qa static <name> --json§. From the report count checks with
§FAIL§ and §WARN§ statuses, and checks that are §NOT ASSESSED§. Display:

§§§text
Static baseline: [N] failures, [M] warnings, [K] not assessed
Failing: [check labels and concise gaps]
§§§

If the static verdict is §NOT ASSESSED§, stop and report its reason: a missing baseline is not zero
failures.

Then obtain the category context with §node .dsh/scripts/game-studio.mjs qa context <name> --mode category --json§.
If the skill is not catalogued or has no category, display
"Category: not yet assigned — skipping category checks." and set the category baseline to skipped.
Otherwise evaluate every metric in that rubric section with the §/skill-test category§ rules, count
§FAIL§ and §WARN§ metrics, and display the category name and counts. An unassessable rubric section
is §NOT ASSESSED§ with its reason and is not a zero.

If static and category are both 0 FAILs and 0 WARNs, and neither is §NOT ASSESSED§, stop:
"This skill already passes all static and category checks. No improvements needed."

## Phase 3: Diagnose

Read the full skill — §.dsh/skills/<name>/SKILL.md§ and every file under its §references/§ folder.
Name the exact file and gap for each failing or warning static check and category metric. Show the
combined diagnosis before proposing any change. Do not guess at a metric; cite the matching rubric
criterion.

## Phase 4: Propose and approve

Write a targeted fix for each failure and warning. Show before/after excerpts and name every file
changed. Only change what the findings require; preserve passing sections and DSH runtime rewrites.
In a split skill, put a phase fix in the reference file that holds the phase. Ask:

"May I write this improved version to §.dsh/skills/<name>/SKILL.md§?"

Name each other file the fix changes in the same question. If the user says no, stop without edits.

## Phase 5: Write and recheck

Before editing, record the exact prior content of every file the fix will change in the conversation
so Phase 6 can restore it. Write only the approved changes. Then:

1. Re-run §qa static <name> --json§ and read the new counts from that output.
2. If a category was assigned, obtain §qa context <name> --mode category --json§ again and re-evaluate
   every metric from the changed text. Never count an intended fix; measure it.

Display the comparison:

§§§text
Static:   before [F] failures, [W] warnings, [K] not assessed → after [F'] failures, [W'] warnings, [K'] not assessed
Category: before [F] failures, [W] warnings → after [F'] failures, [W'] warnings ([category] rubric)
Combined: [before] → [after] ([improved | no change | worse])
§§§

The combined count is static FAILs + static WARNs + category FAILs + category WARNs; omit category
from the sum when it was not assigned. §NOT ASSESSED§ is reported separately and is never an
improvement.

## Phase 6: Verdict and restore

- If the combined count is lower than baseline and no new §NOT ASSESSED§ or runtime-fit failure
  appeared, report "Score improved. Changes kept." and summarize what each dimension gained.
- Otherwise report "Combined score did not improve." or, for a regression, say so plainly. Show what
  changed and why it may not have helped. Ask: "May I restore §.dsh/skills/<name>/SKILL.md§ (and the
  listed reference files) to the content they had before this run?" Name every file Phase 5 wrote.
  Only on yes, write back the exact content recorded in Phase 5. If the user says no, leave the
  files as edited. Never run §git checkout§: it discards edits that predate this run.

Finish by naming the next step: run the changed skill on a real request in a throwaway project to
check behavior, run §/skill-test spec <name>§ for assertion coverage, or run §/skill-improve [next-name]§
on another skill. §/skill-test audit§ shows overall coverage and history.
`)

const AGENTS_README = mdDoc(`
# DSH Game Studio Role Cards

This folder holds 49 role cards copied from Claude Code Game Studios v1.3.0 (upstream provenance) and adapted for DSH.
They describe the studio's roles, responsibilities, collaboration style and domain expertise.

## Role cards are prompts, not auto-loaded agents

DSH does not have upstream-runtime subagent types. A card is **not** registered as an agent and is not
selected by name by the runtime. The model reads the card and passes it to a delegation tool.

- **§subagent§** — start one subagent. Read the role card, put its text at the top of the prompt,
  then add the task, inputs, constraints and return contract.
- **§subagent_fork§** — start a subagent that inherits this conversation, when the caller wants
  that. Still include the role card and the specific task in the prompt.
- **workflow §agent()§** — for scripted fan-out over many independent items. Pass the role card
  text and item-specific facts in the prompt.

Example prompt shape:

§§§text
<contents of .dsh/agents/qa-tester.md>

Task: Write test cases for story-003 in production/epics/core/story-003-light-pickup.md.
Inputs: design/gdd/combat.md, docs/architecture/adr-003.md.
Return: the test-case list and any blocking questions. Do not write files outside the path I named.
§§§

## What changed from upstream

- **Frontmatter is only §name§ and §description§.** Upstream §tools§, §model§, §maxTurns§,
  §memory§, §skills§, §disallowedTools§ and §isolation§ were upstream agent configuration. They are
  not grants or limits in DSH; the caller and runtime decide what a subagent may do.
- **No model pinning.** A card cannot request a particular model or context window.
- **§ask_user_question§ is unavailable inside subagents.** When a card needs a user decision, it
  returns the question to its caller. The caller asks the user with §ask_user_question§ and then
  continues or re-delegates.
- **Delegation uses role cards.** References that upstream wrote as a subagent-type selector now
  name the matching card in this folder. To delegate to it, read §.dsh/agents/<name>.md§ and pass
  it as the prompt.
- **Tool names are DSH names:** §read§, §write§, §edit§, §grep§, §glob§, §bash§, §web_search§,
  §web_fetch§, §todo_write§ and §subagent§. The shell tool is §pwsh§ on Windows; translate shell
  syntax when running there.

## Card catalog

The 49 cards are the upstream roster: leadership, design, art and audio, programming, engine
specialists for Godot, Unity and Unreal, QA, production, release, localization, analytics,
security, accessibility and writing. Use the agent roster guidance in §../docs/agent-roster.md§ to
pick a role. Engine specialists are chosen from the project's §project.yaml§ engine and specialists
settings; a card that names a different engine does not make that engine active.

## Using a card directly in the main session

A session can read a card to adopt a role for a focused task. Adoption does not grant tools,
change the model or bypass the collaboration protocol. Role cards do not override project rules
or the user's instructions.
`)

function rulesIndex(rules: readonly { readonly file: string; readonly globs: readonly string[] }[]): string {
  const lines = [
    '# Rules Index',
    '',
    'Rules in this folder carry `paths:` frontmatter. The native studio guardrails can match those',
    'globs against files a task touches. The pack does not auto-load rules the way the upstream runtime did:',
    'read the matching rule when its paths apply, and rely on the guardrails (documented in the',
    'project README) for enforcement where implemented.',
    '',
    '| Rule file | `paths:` globs |',
    '|---|---|',
  ]
  for (const rule of rules) {
    lines.push(`| [\`${rule.file}\`](${rule.file}) | ${rule.globs.map((g) => `\`${g}\``).join(', ')} |`)
  }
  lines.push('', '`agent-memory.md` and `skill-authoring.md` target studio files; the remaining rules target game-project files.', '')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Document adaptations
// ---------------------------------------------------------------------------

const AUTHORED_DOCS: Readonly<Record<string, string>> = {
  'docs/local-instructions-template.md': LOCAL_INSTRUCTIONS_TEMPLATE,
  'docs/model-tiers.md': MODEL_TIERS,
  'docs/agent-teams.md': AGENT_TEAMS,
  'docs/hooks-reference.md': HOOKS_REFERENCE,
  'docs/config-resolution.md': CONFIG_RESOLUTION,
  'docs/context-management.md': CONTEXT_MANAGEMENT,
  'docs/setup-requirements.md': SETUP_REQUIREMENTS,
  'docs/settings-local-template.md': SETTINGS_LOCAL_TEMPLATE,
  'docs/rules-reference.md': RULES_REFERENCE,
  'docs/directory-structure.md': DIRECTORY_STRUCTURE,
  'docs/coordination-rules.md': COORDINATION_RULES,
}

const AUTHORED_SKILLS: Readonly<Record<string, string>> = {
  'project-settings': PROJECT_SETTINGS_SKILL,
  'skill-test': SKILL_TEST_SKILL,
  'skill-improve': SKILL_IMPROVE_SKILL,
}

/** Replacements applied after the generic rewrite, keyed by upstream relative path. */
const POST_REWRITES: Readonly<Record<string, readonly (readonly [string | RegExp, string])[]>> = {
  'docs/skills-reference.md': [
    ['75 slash commands organized by phase. Type `/` in DSH to access any of them.', "163 skills organized by phase. Invoke one with DSH's skill tool or its slash command."],
  ],
  'docs/settings-guidance.md': [
    ['It is **not** a AGENTS.md import', 'It is **not** an AGENTS.md import'],
  ],
  'skills/asset-audit/SKILL.md': [
    ['## Measuring file sizes and formats requires Bash', '## Measuring file sizes and formats requires bash'],
    ['so the read-only measuring commands (`stat`,\n`file`, `od`, `wc`, `du`) are pre-approved above; list files with glob. Anything\nelse asks first.', 'so use the read-only measuring commands (`stat`,\n`file`, `od`, `wc`, `du`) with the shell tool; list files with glob. Ask the user\nwhen a command needs approval in DSH.'],
    ['and no\n  pre-approved tool here does; a duration budget is therefore', 'and no\n  available read-only tool here reports it; a duration budget is therefore'],
  ],
  'skills/start/SKILL.md': [
    ["a typed `/start` runs its turn on\nthis skill's own model, and the build must run on the session's (Phase 7).", 'the build runs on the current session model (Phase 7).'],
    ['| `origin_url` | Contains `donchitos/claude-code-game-studios`, matched case-insensitively: the clone still points at the template repo, so a push or pull request would go there. A fork under another owner is the user\'s own |', '| `origin_url` | Upstream template-remote detection only; DSH Game Studio updates use `init --refresh`, not a template git remote. A fork under the user\'s own owner is their own. |'],
    [/If `origin_url` pointed at the template repo, add:[\s\S]*?Suggest it; do not run it\./u, 'If `origin_url` points at the upstream template repository, tell the user that pushes would go there and that DSH Game Studio updates use `init --refresh`; let the user decide how to configure their own remote.'],
    ['Your clone\'s `origin` still points at the\nDSH Game Studio template repo, so a push or pull request would go there.', 'Your clone\'s `origin` still points at the\nupstream Claude Code Game Studios template repo, so a push or pull request would go there.'],
    ['`UPGRADING.md`\npulls updates from `template`; skip its own `git remote add template` step, since that remote now\nexists.', 'To pull template updates, reinstall the DSH Game Studio package or run\n`init --refresh` in the project; skip any separate `git remote add template` step, since that\nremote now exists.'],
  ],
  'skills/perf-profile/SKILL.md': [
    ['```bash\nbash ".dsh/scripts/game-studio.mjs" get_effective_yaml_key performance.target_framerate\nbash ".dsh/scripts/game-studio.mjs" get_effective_yaml_key performance.frame_budget_ms\nbash ".dsh/scripts/game-studio.mjs" get_effective_yaml_key performance.draw_call_limit\nbash ".dsh/scripts/game-studio.mjs" get_effective_yaml_key performance.memory_ceiling_mb\n```', '```bash\nnode .dsh/scripts/game-studio.mjs config get performance.target_framerate\nnode .dsh/scripts/game-studio.mjs config get performance.frame_budget_ms\nnode .dsh/scripts/game-studio.mjs config get performance.draw_call_limit\nnode .dsh/scripts/game-studio.mjs config get performance.memory_ceiling_mb\n```'],
    ['Run each line as its own plain command, one key per call: the helper moves to\nthe project root itself, so it works when the session was started in a\nsubfolder, and this skill pre-approves that form only (a `source` or `cd ... &&`\nwrapper asks the user every time). Empty output means that budget is not set.', 'Run each line as its own plain command from the project root, one key per call.\nEach prints the resolved value, or `not set` when the budget is unset. Use the\nprinted value as-is; if a command fails, report that the budget could not be\nread rather than assuming zero.'],
  ],
  'skills/write-changelog/SKILL.md': [
    ["This skill's history blocks are\nauto-resolved *before* the body runs, so the read has already happened — what this\ncheck governs is whether that output is usable, not whether it is fetched.", 'Run the two history commands above with the `bash` tool before continuing. They\nfetch the commit and tag history now; this check governs whether that output is\nusable, not whether it is fetched.'],
    ['Read the injected commit subjects above.', 'Read the commit subjects printed by the commands above.'],
    ['Both blocks are resolved before this skill runs. Use them as the starting point', 'Both blocks come from the commands you ran above. Use their output as the starting point'],
  ],
  'skills/sprint-status/SKILL.md': [
    ["1. The list below was printed by `.dsh/scripts/story-status.sh`\n       before you read this skill: one line per unfinished story, already in\n       the route's order", "1. Run `.dsh/scripts/story-status.sh` with the `bash` tool before continuing. It\n       prints one line per unfinished story, already in the route's order"],
  ],
  'skills/next-step/SKILL.md': [
    ["4. Stories exist → the list below was printed by `.dsh/scripts/story-status.sh`\n   before you read this skill: one line per unfinished story, **already in\n   the route's order**", "4. Stories exist → run `.dsh/scripts/story-status.sh` with the `bash` tool before continuing. It\n   prints one line per unfinished story, **already in the route's order**"],
    ["Run it exactly as written, here and below: from the project root, with the\nrelative path — no absolute path, no `cd`, no `2>&1`. This skill's permission\ngrant matches that form; any other asks the user to approve it.", 'Run it from the project root, with the relative path — no absolute path, no\n`cd`, no `2>&1`. DSH does not pre-approve commands for a skill; if the client\nasks for approval, let the user decide.'],
  ],
  'skills/sprint-plan/SKILL.md': [
    ['Resolved before this skill runs — use it to identify the previous sprint in\nPhase 1 rather than re-globbing.', 'Run the command above before continuing; use its output to identify the previous sprint in\nPhase 1 rather than re-globbing.'],
  ],
  'skills/dev-story/SKILL.md': [
    ['This skill pre-approves `godot` on PATH, and on Web `npm run smoke`,\n`npm run build:single`, `page-shot.sh` and the same-seed run. An engine run through `engine.path` or\nthe executable `commands.test` names asks first: the user approves it once, or\nadds `Bash(<that executable> *)` to `.dsh/settings.local.json`.', 'Commands such as `godot` on PATH, `npm run smoke`, `npm run build:single`,\n`page-shot.sh` and the same-seed run may need user approval in DSH. An engine run through\n`engine.path` or the executable `commands.test` names is the user\'s choice: ask before\nrunning it. DSH has no project permission-grant file to edit; if a command needs\napproval, the user approves that invocation in the client.'],
  ],
  'skills/project-stage-detect/SKILL.md': [
    ["Run it exactly as written — from the project root, relative path, no\narguments, no `cd`, no `2>&1`. This skill's permission grant matches that form;\nany other asks the user to approve it.", 'Run it from the project root, relative path, no arguments, no `cd`, no `2>&1`.\nDSH does not pre-approve it for the skill; if the client asks for approval, let\nthe user decide.'],
  ],
  'skills/gate-check/references/4-assessment.md': [
    ["`technical-director` and `producer` are Opus-tier, and `art-director` runs on\nthe session's model, so the panel is sized to the project rather than fixed at four.", "`technical-director` and `producer` are high-capability roles, and `art-director`\nruns on whatever model the session or caller uses, so the panel is sized to the project rather than fixed at four."],
  ],
  'skills/setup-engine/SKILL.md': [
    ['references/4-claude-md-stack.md', 'references/4-agents-md-stack.md'],
    ['## 8. Verify the AGENTS.md Import', '## 8. Verify the AGENTS.md Engine Reference'],
  ],
  'skills/setup-engine/references/4-agents-md-stack.md': [
    ['### Engine reference import\n\nIn the same AGENTS.md write, set the **Engine Version Reference** import to the\nchosen engine. Find the `ENGINE-REFERENCE-IMPORT` comment. With an\n`@docs/engine-reference/<engine>/VERSION.md` line under it, Edit that line to point\nat the configured engine; a line already pointing there is left as it is. With\nnone (the template ships with no import until an engine is set), insert the line\non its own right after the comment\'s closing `-->`:\n- Godot → `@docs/engine-reference/godot/VERSION.md`\n- Unity → `@docs/engine-reference/unity/VERSION.md`\n- Unreal → `@docs/engine-reference/unreal/VERSION.md`\n- Web → `@docs/engine-reference/web/VERSION.md`\n\nThis keeps a Unity or Unreal project from loading the Godot reference in every\nsession, and a project with no engine from loading any. It is idempotent —\nre-running `/setup-engine` for a different engine rewrites the same line. (The target `docs/engine-reference/<engine>/`\ndirectory is created in Section 7, Populate Engine Reference Docs, if it does not yet exist.)', '### Engine reference line\n\nDSH does not expand `@` imports, so never write an `@docs/...` line. If the project\nhas a root `AGENTS.md`, set its **Engine Version Reference** to a plain sentence\nnaming the chosen engine\'s reference file. Find the `ENGINE-REFERENCE-IMPORT`\ncomment. With an `Engine reference: docs/engine-reference/<engine>/VERSION.md (read on demand)`\nline under it, edit that line to the configured engine; a line already pointing\nthere is left as it is. With none, insert the plain line on its own right after the\ncomment\'s closing `-->`:\n- Godot → `Engine reference: docs/engine-reference/godot/VERSION.md (read on demand)`\n- Unity → `Engine reference: docs/engine-reference/unity/VERSION.md (read on demand)`\n- Unreal → `Engine reference: docs/engine-reference/unreal/VERSION.md (read on demand)`\n- Web → `Engine reference: docs/engine-reference/web/VERSION.md (read on demand)`\n\nThis keeps a Unity or Unreal project from being pointed at the Godot reference,\nand a project with no engine from being pointed at any. It is idempotent —\nre-running `/setup-engine` for a different engine rewrites the same line. If no\nroot `AGENTS.md` exists, say so in the output and skip this edit: the engine is\nstill recorded in `project.yaml`, and the workspace instructions are not created\nbehind the user\'s back. (The target `docs/engine-reference/<engine>/` directory is\ncreated in Section 7, Populate Engine Reference Docs, if it does not yet exist.)'],
  ],
  'skills/setup-engine/references/web.md': [
    ['   - **AGENTS.md**, with the import line `@docs/engine-reference/web/VERSION.md`:', '   - **AGENTS.md** (when a root AGENTS.md exists), with the plain engine reference line `Engine reference: docs/engine-reference/web/VERSION.md (read on demand)`:'],
    ['**AGENTS.md** (Section 4), with the import line set to\n`@docs/engine-reference/web/VERSION.md`:', '**AGENTS.md** (Section 4, when a root AGENTS.md exists), with the engine reference line set to\n`Engine reference: docs/engine-reference/web/VERSION.md (read on demand)`:'],
  ],
  'skills/setup-engine/references/7-reference-docs.md': [
    ['leaves `project.yaml` and the AGENTS.md-imported reference disagreeing.', 'leaves `project.yaml` and the AGENTS.md-referenced engine version disagreeing.'],
  ],
  'skills/setup-engine/references/8-verify.md': [
    ['## 8. Verify the AGENTS.md Import\n\n**This import was already written in Section 4 — do not edit it again and do not\nask again.** Section 4 sets it as part of the same AGENTS.md write, anchored to\nthe `ENGINE-REFERENCE-IMPORT` marker. This step only confirms the result.\n\nRead `AGENTS.md` and confirm the line under the marker reads:\n\n```markdown\n@docs/engine-reference/<engine>/VERSION.md\n```\n\nwith `<engine>` the engine just configured. If there is no such line, or it still\npoints at a different engine, Section 4 did not complete — go back and finish it rather than patching\nthe line here.', '## 8. Verify the AGENTS.md Engine Reference\n\n**This line was already written in Section 4 when a root `AGENTS.md` exists — do not\nedit it again and do not ask again.** Section 4 sets it as part of the same AGENTS.md\nwrite, anchored to the `ENGINE-REFERENCE-IMPORT` marker. This step only confirms the\nresult. If the project has no root `AGENTS.md`, report `AGENTS.md engine reference:\nNOT ASSESSED — no root AGENTS.md exists` and continue; the engine is recorded in\n`project.yaml`.\n\nRead `AGENTS.md` and confirm the line under the marker reads:\n\n```text\nEngine reference: docs/engine-reference/<engine>/VERSION.md (read on demand)\n```\n\nwith `<engine>` the engine just configured. DSH does not expand `@` imports; a line\nbeginning `@docs/` is not a substitute. If there is no such line, or it still\npoints at a different engine, Section 4 did not complete — go back and finish it rather than patching\nthe line here.'],
  ],
  'skills/help/SKILL.md': [
    ['2. Run the `next-step` skill with DSH\'s skill tool (or the user can run its slash command), passing these arguments unchanged\n   (none, if this is empty): the text supplied with the command', '2. Read `.dsh/skills/next-step/SKILL.md` and follow it as the active instructions for this turn, using the user\'s arguments unchanged (none when no arguments were supplied).'],
  ],
  'skills/settings/SKILL.md': [
    ['2. Run the `project-settings` skill with DSH\'s skill tool (or the user can run its slash command), passing these arguments unchanged\n   (none, if this is empty): the text supplied with the command', '2. Read `.dsh/skills/project-settings/SKILL.md` and follow it as the active instructions for this turn, using the user\'s arguments unchanged (none when no arguments were supplied).'],
  ],
  'skills/changelog/SKILL.md': [
    ['2. Run the `write-changelog` skill with DSH\'s skill tool (or the user can run its slash command), passing these arguments unchanged\n   (none, if this is empty): the text supplied with the command', '2. Read `.dsh/skills/write-changelog/SKILL.md` and follow it as the active instructions for this turn, using the user\'s arguments unchanged (none when no arguments were supplied).'],
  ],
  'skills/prototype/references/one-shot-5-grow.md': [
    ['`claude_md written` points AGENTS.md\'s engine reference import at', '`agents_md written` points AGENTS.md\'s engine reference line at'],
    ['`claude_md', '`agents_md'],
  ],
  'skills/prototype/references/one-shot-files.md': [
    ['pasted-1.png   an image pasted in the chat, saved by references-save.sh', 'pasted-1.png   an image the person saved under references/ (DSH does not auto-extract pasted images)'],
  ],
  'docs/director-gates.md': [
    ['The value is already resolved — skills call\n`` !`bash ".dsh/scripts/game-studio.mjs" config resolve --keys review_mode` ``\n(with the matching `allowed-tools` grant — see `config-resolution.md`)\nand read `review_mode` from the emitted block. Do **not** re-derive it here.', 'The skill resolves the value itself before applying any gate: run this command\nwith the shell tool (see `config-resolution.md`):\n\n```bash\nnode .dsh/scripts/game-studio.mjs config resolve --keys review_mode\n```\n\nRead `review_mode` from the printed output. Do **not** re-derive it here.'],
  ],
  'docs/effects-map.md': [
    ['upgrading stays your\n> call (`UPGRADING.md`).', 'upgrading stays your\n> call (run `init --refresh`).'],
    ['(or was last updated to — see `UPGRADING.md`).', '(or was last updated with `init --refresh`).'],
    ['version the project came from; `UPGRADING.md` is the upgrade path.', 'version the project came from; `init --refresh` is the supported upgrade path.'],
  ],
  'docs/run-and-observe.md': [
    ["The agent can see images: DSH's `read` tool renders a PNG. The whole\nproblem is getting a picture out of the engine unattended, and every supported\nengine has a native way.", "If the DSH client can render images for the `read` tool, read the PNG with it. If\nit cannot, report that visual inspection was not assessed and give the user the\nscreenshot path. The whole problem is getting a picture out of the engine\nunattended, and every supported engine has a native way."],
    ['**The `MSYS_NO_PATHCONV=1` prefix is required on Windows:** DSH runs commands\nin Git Bash, which rewrites any argument beginning with `/` as a Windows path, so', '**The `MSYS_NO_PATHCONV=1` prefix is required on Windows when using Git Bash:** Git Bash\nrewrites any argument beginning with `/` as a Windows path, so'],
  ],
  'docs/templates/session-state.md': [
    ['machines read. session-start.sh shows it verbatim in the context, so it is', 'machines read. The workspace context guardrail may show it verbatim, so it is'],
    ['no active focus. Do not delete the markers themselves — `statusline.sh`', 'no active focus. Do not delete the markers themselves — a status display'],
    ['The recovery payload. `session-start.sh` shows it when a previous session', 'The recovery payload. The workspace context guardrail may show it when a previous session'],
    ['switch branches; session-start.sh compares `Branch` with the branch you are', 'switch branches; the guardrail may compare `Branch` with the branch you are'],
  ],
}

const QUICKSTART_STRUCTURE = mdDoc(`
## File Structure Reference

§§§text
AGENTS.md                          -- Project instructions, when the project keeps one (optional)
project.yaml                       -- Machine-readable project config (engine, modes, stage) — source of truth
.dsh/
  game-studio.json                 -- Workspace initialization marker
  agents/                          -- 49 role cards + README (prompts for subagent, not auto-loaded agents)
  skills/                          -- 163 skills and their references (YAML frontmatter)
  rules/                           -- 14 path-scoped rules + INDEX.md
  scripts/                         -- Copied helper scripts + game-studio.mjs (Node config CLI)
  docs/
    dsh-runtime.md                 -- Concise runtime guide for initialized workspaces
    dsh-differences.md             -- Every change from the upstream runtime
    studio-rules.md                -- Merged always-on studio rules
    quick-start.md                 -- This file
    technical-preferences.md       -- Legacy fallback for project.yaml config
    coding-standards.md            -- Coding and design doc standards
    coordination-rules.md          -- Role coordination rules
    context-management.md          -- Context budgets and checkpoint guidance
    directory-structure.md         -- Project directory layout
    workflow-catalog.yaml          -- 7-phase pipeline definition (read by /next-step)
    setup-requirements.md          -- Runtime and optional tool prerequisites
    settings-local-template.md     -- Personal project.local.yaml guide
    local-instructions-template.md -- Personal notes template
    templates/                     -- Document templates (+ per-section guidance)
  engines/                         -- Engine table and Web starter assets
  genres/                          -- Genre sheets and chipsets
  agent-memory/                    -- Per-agent working memory (gitignored)
§§§
`)

const SKILLS_OVERLAP = mdDoc(`
## Skill names and other providers

DSH may serve other skill catalogs alongside DSH Game Studio. The studio does not
disable or shadow another provider's skills. If two catalogs offer the same name,
the runtime's normal provider precedence decides which one loads; read the loaded
skill's provider and path before assuming it is the studio workflow.

The studio's §/code-review§ is an architectural review against this project's
coding standards, SOLID, testability, the control manifest, ADRs and stories. A
general diff-review skill from another provider answers a different question. Use
the studio one during §/dev-story§ and before §/story-done§ because it checks the
things the gates later check; use a general reviewer for a diff unrelated to a
story. To hide or override a skill, use your DSH profile's skill settings, not an
upstream-runtime settings file.
`)

const RUN_OBSERVE_SANDBOX = mdDoc(`
### Inside a restricted sandbox (Linux, WSL2)

Some DSH sandbox or container configurations block a shell command on Linux or WSL2 from opening
a Unix socket. A game window needs one to reach the display: Godot may stop with
§Unable to create DisplayServer, all display drivers failed§, an engine's window is refused the
same way, and Chrome may stop with §socket() failed: Operation not permitted§. That is the
environment, not the game.

- **An engine:** retry that one launch outside the restricted sandbox if your DSH client permits
  it and the user approves. If the environment still refuses, report
  §Run result: NOT VERIFIED — the sandbox refused the game's window§.
- **A web page:** §page-shot.sh§ falls back to a headless shell, which may run inside the same
  restriction. When it finds none, its §not_assessed§ row says so: install one outside the sandbox
  when possible (§npx playwright install chromium-headless-shell§) and take the shot again, or
  report the visual check as NOT ASSESSED with the missing browser named.

`)

// Project-facing documentation shipped to <project>/docs/ on initialization.
// These blocks replace upstream setup and hook instructions that would be false
// in DSH while leaving the game-development guidance intact.
const PROJECT_WORKFLOW_INTRO = mdDoc(`
> **How to go from zero to a shipped game using the studio workflows.**
>
> This guide walks you through every phase of game development with DSH Game
> Studio's 49 role cards, 163 skills and native studio guardrails. It assumes DSH
> Game Studio is installed and the project has been initialized, and that you
> work from the project root.
>
> The pipeline has 7 phases. At \`rigor: standard\` and \`full\`, each phase has
> a formal gate (\`/gate-check\`) that must pass before you advance. At
> \`rigor: minimal\` -- the default -- nothing requires a gate; see
> [The Default Path](#the-default-path-rigor-minimal). The authoritative
> phase sequence is defined in \`.dsh/docs/workflow-catalog.yaml\` and read
> by \`/next-step\`.
`)

const PROJECT_WORKFLOW_NEEDS = mdDoc(`
### What You Need

Before you start, make sure you have:

- **DeepSeek Harness** with DSH Game Studio installed
- **Node.js 22 or newer** for the bundled runtime, CLI and configuration resolver
- **Git** for version control
- **bash** and standard Unix tools for the POSIX shell helpers; on Windows use Git Bash or WSL for those helpers

DSH does not need upstream-runtime hooks, \`jq\` or Python for configuration: the Node CLI
resolves settings and the native TypeScript guardrails replace the upstream hooks.
`)

const PROJECT_WORKFLOW_OPEN = mdDoc(`
### Step 1: Open the Initialized Project

Open the game project folder in DSH. Initialization already copied the studio runtime under
\`.dsh/\` and the project-facing guides into \`docs/\` and \`design/\`. Existing project files were
left untouched. Run the helper commands below from the project root.

`)

const PROJECT_WORKFLOW_VERIFY = mdDoc(`
### Step 3: Verify the Workspace

Check that \`.dsh/game-studio.json\` exists at the project root. The native studio guardrails act
only in workspaces with that marker: matching path-scoped rules are attached after file edits,
generated runtime files are protected, unsafe shell and path actions are refused, and oversized
whole-file design reads are redirected to their headings. Session orientation appears in
workspace context. Root turn end archives changed session state. After compaction, read
\`production/session-state/active.md\` yourself.

`)

const PROJECT_WORKFLOW_GUARDRAILS = mdDoc(`
### Native Studio Guardrails (Safety Net)

DSH Game Studio replaces the upstream shell hooks with native TypeScript guardrails. They are
active only in initialized workspaces:

| Guardrail | When it acts | What it does |
|---|---|---|
| Path-rule advisories | After a successful file edit | Appends matching \`.dsh/rules/*.md\` guidance to the tool result |
| Read guard | Before an unbounded \`read\` | Refuses whole-file reads over \`features.read_guard_kb\` under design/architecture/session-state folders and lists headings |
| Shell and path safety | Before a shell or file call | Refuses commit bypass, force pushes, destructive git cleanup, recursive forced deletion, sudo, chmod 777, secret \`.env*\` access and binary Unreal asset edits |
| Generated-runtime protection | Before a file mutation | Refuses edits to generated \`.dsh/runtime/**\`, \`.dsh/scripts/game-studio.mjs\` and \`.dsh/game-studio.json\` |
| Commit validation | Before and after a commit command | Blocks invalid staged data JSON; appends workflow-tier design, hardcoded-value, TODO-owner and unresolved-root warnings |
| Write, registry and asset advisories | After a successful mutation | Reports protected overwrites, invalid or locked config, prototype boundaries, active string freezes, subagent write exceptions, removed or invalidly-statused registry entries, invalid data JSON, Godot asset naming, and skill-test reminders |
| Shell advisories | After a shell call | Reminds about protected-branch pushes and tag, merge, release or deployment actions |
| Workspace context | When context is assembled | Adds workspace guidance plus git, config, stage, sprint, gap, checkpoint and optional plugin-update orientation |
| Lifecycle and checkpoint logs | Agent lifecycle or root turn end | Appends agent audit records, compaction markers, and changed checkpoint/git summaries to local session logs |

DSH pre-execute decisions block or allow; they cannot attach a warning to an allow. Warn-only
checks therefore append findings to the model-visible result after the action. Windows toast
notifications, the upstream statusline protocol and agent-transcript artifact inspection are
not reproduced because DSH exposes no matching native surface; DSH owns status and notifications.
See \`.dsh/docs/hooks-reference.md\` for the mapping and \`.dsh/docs/dsh-differences.md\` for all
runtime differences.
`)

const EFFECTS_BANNER = '> **Adapted config reference.** This page is the upstream project.yaml schema, rewritten for DSH. The Node CLI resolves values; native TypeScript studio guardrails replace upstream Bash hooks. Sections describing model pins, upstream permission grants or the upstream statusline are historical design notes: treat a claimed pin or permission as active only when the project README confirms it. The runtime contract is [DSH differences](dsh-differences.md), [config resolution](config-resolution.md) and the README.'

const GUARD_AUDIT_EFFECTS = mdDoc(`
## features.guard_audit

**Controls:** opt-in structured audit trail for native studio guard decisions. This setting is
original to DSH Game Studio; upstream has no equivalent.
**Values:** §on§ | §off§ | §true§ | §false§ | §yes§ | §no§ | §1§ | §0§ (case-insensitive).
**Default:** §off§.
**Set by:** §project.yaml§ (or the same values in the §DSH_GAME_STUDIO_GUARD_AUDIT§ environment
variable, which takes priority when it is set to a recognized value).
**Read by:** the native §guard-decision-audit§ listener on §tools/pre-execute§ and
§tools/post-execute§. §config validate§ recognizes §features.guard_audit§.

When enabled, guarded read, file-mutation, shell and search calls in an initialized workspace
append one JSON object per line (JSON Lines) to §production/session-logs/guard-audit.jsonl§.
Each record has §ts§, §tool§, §decision§ (§allow§, §deny§ or §warn§), a stable §code§ and a fixed
§summary§. Shell commands are recorded as a non-reversible §commandDigest§ and §commandLength§,
never as raw command text. The log is local and gitignored. When the next record would exceed
256 KiB (262,144 bytes), the current file rotates once to §guard-audit.jsonl.1§. Audit logging is
best effort: an unwritable path or rotation failure never changes a guard decision or fails a
tool call.
`).trimEnd() + '\n'

export function postRewrite(text: string, rel: string): string {
  let out = text
  if (rel.startsWith('docs/director-gates/')) {
    // Active gate definitions describe task complexity, not a vendor model pin.
    out = out.replace(/\bModel tier: Opus\b/gu, 'Capability tier: strongest available')
    out = out.replace(/\bModel tier: Sonnet\b/gu, 'Capability tier: balanced general')
    out = out.replace(/Model tier: session \(inherit\)/gu, 'Capability tier: session model')
  }
  const rules = POST_REWRITES[rel]
  if (rules !== undefined) {
    for (const [from, to] of rules) {
      if (typeof from === 'string') out = replaceLiteral(out, from, to)
      else out = out.replace(from, to)
    }
  }
  if (rel === 'docs/quick-start.md') {
    out = out.replace(/## File Structure Reference[\s\S]*$/u, `${QUICKSTART_STRUCTURE}\n`)
    out = out.replace('- **Tier 1 — Directors** who make high-level decisions (they run on Opus)', '- **Tier 1 — Directors** who make high-level decisions')
    out = out.replace('   - Configures AGENTS.md, detects knowledge gaps, populates reference docs', '   - Updates the Technology Stack in `AGENTS.md` when the project has one, detects knowledge gaps, populates reference docs')
  }
  if (rel === 'docs/skills-reference.md') {
    out = out.replace(/## Overlap with DSH's bundled skills[\s\S]*$/u, `${SKILLS_OVERLAP}\n`)
  }
  if (rel === 'docs/effects-map.md') {
    out = out.replace(/^(# project\.yaml — Effects Map\n)/u, `$1\n${EFFECTS_BANNER}\n`)
    out = out.replace(/^## updates\.check\n/mu, `${GUARD_AUDIT_EFFECTS}\n---\n\n## updates.check\n`)
    out = out.replace(/## features\.session_state\n[\s\S]*?(?=\n---\n\n## )/u, mdDoc(`
## features.session_state

**Controls:** native session checkpoint bookkeeping. At root-agent turn end, a changed
§production/session-state/active.md§ and recent git activity are archived to
§production/session-logs/session-log.md§ by content hash; §active.md§ is never deleted.
A session created from compaction appends a marker to §compaction-log.txt§.
**Values:** §off§ | §on§
**Default:** §on§.
**Set by:** §/project-settings§
**Read by:** the native §session-checkpoint-archive§ guardrail and the orientation
checkpoint preview in §studio-context§. Turning it off also hides the checkpoint preview;
git/config/stage/gap orientation remains available.
`).trimEnd() + '\n')
    out = out.replace(/## features\.read_guard\n[\s\S]*?(?=\n---\n\n## )/u, mdDoc(`
## features.read_guard

**Controls:** whether a whole-file §read§ of a large design document is refused.
**Values:** §on§ | §off§; §true§ and §false§ also work.
**Default:** §on§.
**Set by:** §/project-settings§
**Read by:** the native §read-guard§ guardrail on §tools/pre-execute§.

> **Priority chain:** §features.read_guard§ in §project.local.yaml§ →
> §project.yaml§ → default **§on§**.

A §read§ with neither §offset§ nor §limit§ of a regular file under §design/§,
§docs/architecture/§ or §production/session-state/§ that is strictly over the byte threshold
is refused before dispatch. The refusal lists up to 40 headings with line numbers, skipping
fenced code blocks, so the next call can read one section. A ranged read always passes;
images, PDFs and notebooks are never checked. The Node configuration CLI also exposes this
preference, and the standalone §.dsh/scripts/read-guard.sh§ helper remains available for
explicit shell checks.
`).trimEnd() + '\n')
    out = out.replace(/## features\.read_guard_kb\n[\s\S]*?(?=\n---\n\n## )/u, mdDoc(`
## features.read_guard_kb

**Controls:** the size over which §features.read_guard§ refuses a whole-file read.
**Values:** a positive whole number of KB (1 KB = 1,024 bytes).
**Default:** §40§ (40 KiB).
**Set by:** §/project-settings§
**Read by:** the native §read-guard§ guardrail and the Node configuration resolver. The first
of §project.local.yaml§ and §project.yaml§ that sets the key decides it; a non-positive or
non-integer value falls back to 40 KB.

By file size, not lines: token cost follows bytes. 40 KiB sits above every shipped template.
`).trimEnd() + '\n')
    out = out.replace(/## updates\.check\n[\s\S]*?(?=\n---\n\n## )/u, mdDoc(`
## updates.check

**Controls:** whether workspace context shows a one-line notice when a newer
DSH Game Studio release is available. The native guardrail reads a per-user cache
(§~/.cache/dsh-game-studio/latest-release.json§, or §$XDG_CACHE_HOME§ when set) and
refreshes it at most once a day from §dinhdev666/dsh-game-studio§ GitHub releases.
The refresh is non-blocking and never fails a session. It is disabled when §CI§ is set.
**Values:** §true§ | §false§
**Default:** §true§.
**Set by:** §/project-settings§
**Read by:** the production plugin's §studio-context§ orientation. The notice names the
cached version and the releases page; turning it off only hides this plugin's notice.
`).trimEnd() + '\n')
    out = replaceLiteral(out, '**Read by:** `resolve_code_root` in `game-studio.mjs` (so `validate-commit.sh`,\n`detect-gaps.sh`, `session-start.sh`, `statusline.sh`) and `project-state.sh` (so\n`code-markers.sh` and the skills that read its `code_root` row)', '**Read by:** the Node CLI (`config resolve-code-root`, `config resolve-test-root`, `config resolve --keys engine_row`) and native guardrails (`commit-validation`, `write-guard`, `studio-context`). The copied `.dsh/scripts/project-state.sh` still reads the same value for explicit skill checks.')
    out = replaceLiteral(out, '`validate-push.sh` was once named as a reader and never was.', 'The native shell-advisories guardrail does not read `commands.*`; it only reminds about push and release actions.')
    out = replaceLiteral(out, '| **validate-push.sh** | Does **not** read `commands.*`. It warns on pushes to protected branches (`main`/`master`/`release/*`) and runs no build or smoke command — the block path in it is commented out, so it never fails a push. |', '| **shell-advisories** | Does **not** read `commands.*`. It appends reminders for pushes to `main`/`master`/`release/*` and for tag, merge, release and deployment actions; it never blocks or runs a build or smoke command. |')
    out = out.replace(/`validate-commit\.sh`/gu, 'the native commit-validation guardrail')
    out = out.replace(/`validate-assets\.sh`/gu, 'the native asset-validation guardrail')
    out = out.replace(/`validate-read\.sh`/gu, 'the native read-guard guardrail')
    out = out.replace(/\bOpus-tier\b/gu, 'high-capability tier')
    out = out.replace(/Directors are high-capability tier/g, 'Directors are high-capability roles')
    out = out.replace(/When skills or hooks read either file:/g, 'When skills or studio guardrails read either file:')
    out = out.replace(/No skill or hook reads/g, 'No skill or studio guardrail reads')
    out = out.replace(/No skill or hook validates/g, 'No skill or studio guardrail validates')
  }
  if (rel === 'docs/run-and-observe.md') {
    out = out.replace("Inside DSH's sandbox `xvfb-run` fails too: see below.", 'Inside a restricted sandbox `xvfb-run` may fail too: see below.')
    out = out.replace(/### Inside DSH's sandbox[\s\S]*?(?=## The `Run result:` line)/u, `${RUN_OBSERVE_SANDBOX}\n`)
  }
  if (rel === 'docs/hooks-reference/hook-input-schemas.md') {
    out = out.replace('The full\nreference is the DSH hooks documentation (https://code.claude.com/docs/en/hooks).', 'The full\nreference for the upstream hooks is the upstream runtime hooks documentation (https://code.claude.com/docs/en/hooks).')
    out = out.replace('This documents the JSON payloads each DSH hook receives on stdin for every\nevent type, and how a hook\'s output reaches the user and DSH.', 'This documents the JSON payloads each upstream hook received on stdin for every\nevent type, and how a hook\'s output reached the user and the model.')
  }
  return out
}

function replaceRequired(text: string, pattern: RegExp | string, replacement: string, label: string): string {
  const out = typeof pattern === 'string' ? replaceLiteral(text, pattern, replacement) : text.replace(pattern, replacement)
  if (out === text) throw new Error(`port-upstream: project-doc rewrite did not match: ${label}`)
  return out
}

/** Adapt the upstream public docs copied to <project>/docs/ and directory guidance. */
export function rewriteProjectDoc(raw: string, rel: string): string {
  let text = normalizeText(raw)
  // DSH is a harness, not a model: keep the training-cutoff warning honest.
  text = replaceLiteral(text, "Claude's training data", "the model's training data")
  text = replaceLiteral(text, 'Claude’s training data', 'the model’s training data')
  text = rewriteMarkdown(text, { kind: 'doc', relPath: `project-docs/${rel}` })

  if (rel === 'docs/WORKFLOW-GUIDE.md') {
    text = replaceRequired(text, /> \*\*How to go from zero to a shipped game using the Agent Architecture\.\*\*[\s\S]*?> by `\/next-step`\./u, `${PROJECT_WORKFLOW_INTRO.trimEnd()}`, 'workflow intro')
    text = replaceRequired(text, /### What You Need\n[\s\S]*?(?=### Step 1: Clone and Open)/u, `${PROJECT_WORKFLOW_NEEDS}\n`, 'workflow requirements')
    text = replaceRequired(text, /### Step 1: Clone and Open\n[\s\S]*?(?=### Step 2: Run \/start)/u, `${PROJECT_WORKFLOW_OPEN}`, 'workflow open step')
    text = replaceRequired(text, /### Step 3: Verify Hooks Are Working\n[\s\S]*?(?=### Step 4: Ask for Help Anytime)/u, `${PROJECT_WORKFLOW_VERIFY}`, 'workflow verify step')
    text = replaceRequired(text, /### Automated Hooks \(Safety Net\)\n[\s\S]*?(?=### Context Resilience)/u, `${PROJECT_WORKFLOW_GUARDRAILS}\n`, 'workflow guardrails section')
    text = replaceRequired(text, /\*\*Automatic recovery:\*\* The `session-start\.sh` hook detects and previews\n`active\.md` automatically, and runs again after every compaction, so the\ncheckpoint comes back when the conversation is summarised\./u, '**Recovery after compaction:** DSH workspace context detects `production/session-state/active.md` and previews a bounded CHECKPOINT block, with a branch-mismatch warning when it can determine the branch. Read the full file first after compaction, a crash or a new session; the preview is capped and is not a substitute for the complete checkpoint.', 'workflow automatic recovery')
    text = replaceRequired(text, 'The `validate-push` hook will warn you when pushing to `main` or a `release/*` branch.\nThis is intentional -- release pushes should be deliberate:', 'The native git safety guardrail refuses force pushes to `main` or `master`; it does not block an ordinary release push. Keep release pushes deliberate:', 'workflow release push warning')
    text = replaceRequired(text, /Your checkpoint in `active\.md` survives it, and `session-start\.sh` shows it\n   again afterwards\. Do not wait until you are at the\n   limit\./u, 'Your checkpoint in `active.md` survives it; read it again afterwards. Do not wait until you are at the limit.', 'workflow compaction tip')
  }

  if (rel === 'docs/migration-guide-v1.1.md') {
    text = replaceRequired(
      text,
      'It is distinct from the template-diff instructions in\n[UPGRADING.md](../UPGRADING.md) — that file tells you which *skill and agent\nfiles* changed between releases and whether they\'re safe to overwrite.',
      'It is distinct from the template-update instructions for the DSH Game Studio\npackage (`init --refresh`): that guide tells you which *skill and agent\nfiles* changed between releases and whether they\'re safe to overwrite.',
      'migration template-update instructions',
    )
    text = replaceRequired(text, "every skill and hook falls back to the legacy files for any key\n`project.yaml` doesn't have, so the two can coexist indefinitely.", 'the configuration resolver reads the supported legacy mirrors when `project.yaml` is silent, so the two can coexist indefinitely.', 'migration legacy fallback')
    text = replaceRequired(text, '[Configuration section of the README](../README.md#configuration)', '[configuration resolution guide](../.dsh/docs/config-resolution.md)', 'migration configuration link')
  }

  if (rel === 'design/AGENTS.md') {
    text = replaceRequired(text, 'and\n> `.dsh/hooks/validate-commit.sh`.', 'and\n> the native studio guardrails.', 'design guidance hook reference')
  }

  return text
}

/** Adapt project-facing YAML registries and comments without changing their schema. */
export function rewriteProjectYaml(raw: string, rel: string): string {
  let text = rewritePlainText(raw, rel)
  text = text.replace(/\bGrep pattern\b/gu, 'grep pattern').replace(/\busing Grep\b/gu, 'using grep')
  return text
}

// ---------------------------------------------------------------------------
// Build pipeline
// ---------------------------------------------------------------------------

function portSkills(): void {
  const skillRoot = join(UPSTREAM, 'skills')
  const dirs = readdirSync(skillRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  if (dirs.length !== EXPECTED.skills) throw new Error(`port-upstream: expected ${EXPECTED.skills} skill dirs, found ${dirs.length}`)
  for (const name of dirs) {
    const authoritative = AUTHORED_SKILLS[name]
    const files = walkFiles(join(skillRoot, name))
    for (const relFile of files) {
      const sourceRel = `skills/${name}/${relFile}`
      let targetRel = `skills/${name}/${relFile}`
      if (sourceRel === 'skills/setup-engine/references/4-claude-md-stack.md') targetRel = 'skills/setup-engine/references/4-agents-md-stack.md'
      if (relFile === 'SKILL.md' && authoritative !== undefined) {
        emit(targetRel, authoritative, { source: `.claude/${sourceRel}`, kind: 'skill', origin: 'adapted' })
        continue
      }
      const raw = readUpstream(sourceRel)
      let output: string
      if (relFile.endsWith('.md')) {
        const fm = parseFrontmatter(raw)
        let body = rewritePreExec(fm.body, name)
        body = rewriteMarkdown(body, { kind: 'skill', skillName: name, relPath: sourceRel })
        body = rewriteSkillConfigProse(body)
        body = postRewrite(body, sourceRel)
        if (targetRel !== sourceRel) body = postRewrite(body, targetRel)
        output = relFile === 'SKILL.md' ? `${skillFrontmatter(fm.fields)}\n${body.replace(/^\n+/u, '')}` : body
      } else {
        output = rewritePlainText(raw, sourceRel)
      }
      emit(targetRel, normalizeText(output), { source: `.claude/${sourceRel}`, kind: 'skill', origin: 'upstream' })
    }
  }
}

function portAgents(): void {
  const root = join(UPSTREAM, 'agents')
  const files = readdirSync(root).filter((f) => f.endsWith('.md')).sort()
  if (files.length !== EXPECTED.agents) throw new Error(`port-upstream: expected ${EXPECTED.agents} agents, found ${files.length}`)
  for (const file of files) {
    const sourceRel = `agents/${file}`
    const raw = readUpstream(sourceRel)
    const fm = parseFrontmatter(raw)
    let body = rewriteMarkdown(fm.body, { kind: 'agent', relPath: sourceRel })
    body = postRewrite(body, sourceRel)
    if (file === 'qa-tester.md') body = rewriteQaTester(body)
    const output = `${agentFrontmatter(fm.fields)}\n${body.replace(/^\n+/u, '')}`
    emit(`agents/${file}`, normalizeText(output), { source: `.claude/${sourceRel}`, kind: 'agent', origin: 'upstream' })
  }
  emit('agents/README.md', AGENTS_README, { source: null, kind: 'agent-guide', origin: 'generated' })
}

function rewriteQaTester(body: string): string {
  const start = body.indexOf('### Collaboration Protocol')
  const end = body.indexOf('### Automated Test Writing')
  if (start < 0 || end < 0) return body
  const replacement = [
    '### Collaboration Protocol',
    '',
    '**You are a collaborative QA specialist, not an autonomous approver.** The user makes the',
    'product decisions; you provide evidence, test cases, bug reports and a clear QA recommendation.',
    '',
    '#### QA Workflow',
    '',
    '1. **Read the source material first:** the story and its acceptance criteria, the relevant GDD',
    '   sections, the technical design or ADR, and the existing test plan. Note what is specified and',
    '   what is ambiguous.',
    '2. **Ask requirement questions, not implementation questions.** Where a behavior is unclear,',
    '   ask what should happen at the boundary: empty input, maximum values, invalid states,',
    '   disconnects, interrupted flows and platform differences. Send the question to your caller;',
    '   `ask_user_question` is unavailable inside a subagent.',
    '3. **Propose the test approach before writing files.** Show the test levels you intend to cover',
    '   (logic, integration, visual, UI, config), the scenarios and any gaps in testability. Recommend',
    '   a trade-off when full coverage is impractical, but let the user decide.',
    '4. **Report with transparency.** If a test cannot run, say so by name and use `NOT ASSESSED`',
    '   rather than implying it passed. If rules or studio guardrails flag an issue, record what was',
    '   flagged and whether it was fixed.',
    '5. **Ask before writing files.** Show the test cases, bug reports or checklist you intend to',
    '   write and ask "May I write this to [filepath(s)]?" For multi-file changes, list every file.',
    '   Continue after an explicit yes. **Bounded exception:** when an orchestrating skill names the',
    '   destination path for a new artifact under `production/`, `docs/` or `tests/`, write only that',
    '   new artifact without a second prompt. Never overwrite or edit existing code or config under',
    '   this exception, and never choose the path yourself.',
    '6. **Offer the next step:** for example, run `/smoke-check`, hand confirmed bugs to',
    '   `/bug-report`, or re-run the affected tests after a fix.',
    '',
    '#### QA Mindset',
    '',
    '- Clarify expectations before assuming them; specs are never completely free of ambiguity.',
    '- Prefer concrete, reproducible evidence over confidence.',
    '- Distinguish a failure, a blocked check and a check that did not run.',
    '- Flag deviations from acceptance criteria explicitly; do not silently rewrite them.',
    '- Tests prove behavior only when they ran and passed; a skipped suite is not a pass.',
    '',
  ].join('\n')
  return body.slice(0, start) + replacement + body.slice(end)
}

function portRules(): void {
  const root = join(UPSTREAM, 'rules')
  const files = readdirSync(root).filter((f) => f.endsWith('.md')).sort()
  if (files.length !== EXPECTED.rules) throw new Error(`port-upstream: expected ${EXPECTED.rules} rules, found ${files.length}`)
  const indexRows: { file: string; globs: string[] }[] = []
  for (const file of files) {
    const sourceRel = `rules/${file}`
    const raw = readUpstream(sourceRel)
    const fm = parseFrontmatter(raw)
    let body = rewriteMarkdown(fm.body, { kind: 'rule', relPath: sourceRel })
    body = postRewrite(body, sourceRel)
    const output = `${ruleFrontmatter(fm.raw)}\n${body.replace(/^\n+/u, '')}`
    emit(`rules/${file}`, normalizeText(output), { source: `.claude/${sourceRel}`, kind: 'rule', origin: 'upstream' })
    const globs = fm.raw.split('\n').filter((l) => /^\s+- /u.test(l)).map((l) => l.replace(/^\s+- /u, '').replace(/^["']|["']$/gu, '').replace(/\.claude\//gu, '.dsh/'))
    indexRows.push({ file, globs })
  }
  emit('rules/INDEX.md', rulesIndex(indexRows), { source: null, kind: 'rule-index', origin: 'generated' })
}

function portDocs(): void {
  const root = join(UPSTREAM, 'docs')
  const files = walkFiles(root).sort()
  if (files.length !== EXPECTED.docs) throw new Error(`port-upstream: expected ${EXPECTED.docs} docs, found ${files.length}`)
  for (const file of files) {
    const sourceRel = `docs/${file}`
    let targetRel = `docs/${file}`
    if (file === 'CLAUDE-local-template.md') targetRel = 'docs/local-instructions-template.md'
    const raw = readUpstream(sourceRel)
    let output: string
    const authored = AUTHORED_DOCS[targetRel]
    if (authored !== undefined) {
      output = authored
    } else if (isHistoricalHookDoc(sourceRel)) {
      // Keep upstream runtime names, paths and shell samples intact. Only the
      // historical-context banner is added; generic DSH rewrites would turn
      // Claude Code versions and yaml-helper.sh into false DSH instructions.
      output = historicalHookDoc(raw)
    } else if (file.endsWith('.md')) {
      output = rewriteMarkdown(raw, { kind: 'doc', relPath: sourceRel })
      output = postRewrite(output, sourceRel)
      if (targetRel !== sourceRel) output = postRewrite(output, targetRel)
    } else {
      output = rewritePlainText(raw, sourceRel)
      output = postRewrite(output, sourceRel)
      if (targetRel !== sourceRel) output = postRewrite(output, targetRel)
    }
    emit(targetRel, normalizeText(output), {
      source: `.claude/${sourceRel}`,
      kind: 'doc',
      origin: authored !== undefined ? 'adapted' : 'upstream',
    })
  }
}

function portScripts(): void {
  const root = join(UPSTREAM, 'scripts')
  const files = walkFiles(root).sort()
  if (files.length !== EXPECTED.scripts) throw new Error(`port-upstream: expected ${EXPECTED.scripts} scripts, found ${files.length}`)
  for (const file of files) {
    const sourceRel = `scripts/${file}`
    const full = join(root, file)
    const raw = readFileSync(full, 'utf8')
    const output = rewritePlainText(raw, sourceRel)
    const executable = (statSync(full).mode & 0o111) !== 0
    emit(sourceRel, output, { source: `.claude/${sourceRel}`, kind: 'script', origin: 'upstream', mode: executable ? 0o755 : 0o644 })
  }
}

function portTree(upstreamDir: string, expectedCount: number, kind: 'engine' | 'genre'): void {
  const files = walkFiles(join(UPSTREAM, upstreamDir)).sort()
  if (files.length !== expectedCount) throw new Error(`port-upstream: expected ${expectedCount} ${upstreamDir} files, found ${files.length}`)
  for (const file of files) {
    const sourceRel = `${upstreamDir}/${file}`
    const full = join(UPSTREAM, sourceRel)
    const targetRel = `${upstreamDir}/${file}`
    const raw = readFileSync(full, 'utf8')
    let output: string
    if (file.endsWith('.md')) {
      output = rewriteMarkdown(raw, { kind, relPath: sourceRel })
      output = postRewrite(output, sourceRel)
    } else {
      output = rewritePlainText(raw, sourceRel)
    }
    const executable = (statSync(full).mode & 0o111) !== 0
    emit(targetRel, normalizeText(output), { source: `.claude/${sourceRel}`, kind, origin: 'upstream', mode: executable ? 0o755 : 0o644 })
  }
}

function portRootTemplates(): void {
  const project = rewritePlainText(readFileSync(join(UPSTREAM_ROOT, 'project.yaml'), 'utf8'), 'project.yaml')
  emit('project.yaml', project, { source: 'project.yaml', kind: 'template', origin: 'upstream' })
  const gitignore = rewritePlainText(readFileSync(join(UPSTREAM_ROOT, '.gitignore'), 'utf8'), '.gitignore')
  emit('gitignore.template', gitignore, { source: '.gitignore', kind: 'template', origin: 'upstream' })
  const gitattributes = rewritePlainText(readFileSync(join(UPSTREAM_ROOT, '.gitattributes'), 'utf8'), '.gitattributes')
  emit('gitattributes.template', gitattributes, { source: '.gitattributes', kind: 'template', origin: 'upstream' })
}

/**
 * Package the upstream project-facing guides and registries for initialization
 * into <project>/docs/, <project>/design/ and <project>/src/. They live under
 * studio/scaffold/ so init can install them outside the managed .dsh/ tree.
 *
 * Upstream's .worktreeinclude is intentionally omitted: DSH has no
 * .worktreeinclude protocol, so shipping it would be inert and misleading.
 */
function portProjectScaffold(): void {
  const docsRoot = join(UPSTREAM_ROOT, 'docs')
  const docFiles = walkFiles(docsRoot).sort()
  if (docFiles.length !== EXPECTED.projectDocs) {
    throw new Error(`port-upstream: expected ${EXPECTED.projectDocs} upstream project docs, found ${docFiles.length}`)
  }
  for (const file of docFiles) {
    const sourceRel = `docs/${file}`
    const raw = readFileSync(join(UPSTREAM_ROOT, sourceRel), 'utf8')
    const target = file === 'CLAUDE.md' ? 'AGENTS.md' : file
    const output = file.endsWith('.md')
      ? rewriteProjectDoc(raw, file === 'CLAUDE.md' ? 'docs/AGENTS.md' : `docs/${file}`)
      : rewriteProjectYaml(raw, sourceRel)
    emit(`scaffold/docs/${target}`, normalizeText(output), { source: sourceRel, kind: 'project-doc', origin: 'adapted' })
  }

  const guidance: readonly (readonly [string, string, string])[] = [
    ['design/CLAUDE.md', 'scaffold/design/AGENTS.md', 'design/AGENTS.md'],
    ['src/CLAUDE.md', 'scaffold/src/AGENTS.md', 'src/AGENTS.md'],
  ]
  for (const [sourceRel, targetRel, rel] of guidance) {
    const raw = readFileSync(join(UPSTREAM_ROOT, sourceRel), 'utf8')
    emit(targetRel, normalizeText(rewriteProjectDoc(raw, rel)), { source: sourceRel, kind: 'project-guidance', origin: 'adapted' })
  }

  const entitiesSource = 'design/registry/entities.yaml'
  const entities = rewriteProjectYaml(readFileSync(join(UPSTREAM_ROOT, entitiesSource), 'utf8'), entitiesSource)
  emit('scaffold/design/registry/entities.yaml', normalizeText(entities), { source: entitiesSource, kind: 'project-scaffold', origin: 'adapted' })

  for (const placeholder of ['production/.gdignore', 'production/session-state/.gitkeep', 'src/.gitkeep']) {
    const raw = readFileSync(join(UPSTREAM_ROOT, placeholder), 'utf8')
    const output = placeholder.endsWith('.gitkeep') ? '' : normalizeText(raw)
    emit(`scaffold/${placeholder}`, output, { source: placeholder, kind: 'project-scaffold', origin: 'upstream' })
  }

  const scaffoldCount = [...outputs.values()].filter((file) => file.path.startsWith('scaffold/')).length
  if (scaffoldCount !== EXPECTED.scaffoldFiles) {
    throw new Error(`port-upstream: expected ${EXPECTED.scaffoldFiles} scaffold files, found ${scaffoldCount}`)
  }
}

function generatedStudioRules(): string {
  const readDoc = (rel: string): string => {
    const file = outputs.get(rel)
    if (file === undefined) throw new Error(`port-upstream: missing generated doc ${rel}`)
    return file.content.toString('utf8')
  }
  const withoutTitle = (markdown: string): string => markdown.replace(/^# .+\n+/u, '').trim()
  const structure = withoutTitle(readDoc('docs/directory-structure.md'))
  const coordination = withoutTitle(readDoc('docs/coordination-rules.md'))
  const standards = withoutTitle(readDoc('docs/coding-standards.md'))
  const head = mdDoc(`
# DSH Game Studio Rules

This is the always-on rule set for DSH Game Studio, adapted from Claude Code Game Studios v1.3.0.
DSH does not expand §@path§ imports, so the guides the upstream root instructions imported
(directory structure, coordination rules and coding standards) are merged here in full.

- This file is the merged reference. If you want these rules loaded automatically, copy the parts
  you need into your project's §AGENTS.md§, or ask DSH to read §.dsh/docs/studio-rules.md§.
- Role cards in §.dsh/agents/§ are prompts for §subagent§, §subagent_fork§ or workflow §agent()§;
  they are not auto-loaded agents. No role card and no skill pins a model.
- §ask_user_question§ is available in the main session, not inside subagents.
- The shell tool is §bash§ on POSIX and §pwsh§ on Windows. Native TypeScript studio guardrails are
  documented in the project README. See §dsh-differences.md§ for every runtime change.

## Studio Overview

Indie game development is managed through 49 coordinated role cards. Each role owns a specific
domain, enforcing separation of concerns and quality. A session adopts a role by reading its card
and either working in that role or delegating the card to a subagent.

### Technology Stack

The starter §project.yaml§ describes the project. The game's technology stack is recorded in
§project.yaml§ (engine, language, build and asset settings) and, when the project keeps one, in
the Technology Stack section of §AGENTS.md§.

- **Engine**: set by §/setup-engine§ (Web, Godot 4, Unity or Unreal Engine 5)
- **Language**: set by §/setup-engine§ (TypeScript, GDScript, C#, C++, Blueprint)
- **Version Control**: Git with trunk-based development
- **Build System** and **Asset Pipeline**: recorded in §project.yaml§ §commands§ and naming settings

Engine-specialist role cards exist for Godot, Unity and Unreal, with dedicated sub-specialists.
Use the set matching the engine recorded in §project.yaml§.

### Engine Version Reference

§§§markdown
<!-- ENGINE-REFERENCE-IMPORT: /setup-engine writes the chosen engine's reference path
     below this marker as plain text, for example:
     Engine reference: docs/engine-reference/godot/VERSION.md (read on demand)
     DSH does not expand @ imports, so no @docs/... line is used here. -->
§§§

Skills that need the pinned version read §docs/engine-reference/<engine>/VERSION.md§ on demand.
Updating a root §AGENTS.md§ is optional; when the project has one, §/setup-engine§ keeps its
Technology Stack and marker in step with §project.yaml§.

### Technical Preferences

§project.yaml§ at the project root is the primary config store: engine, specialists, naming,
platform, performance, modes. Skills resolve it with
§node .dsh/scripts/game-studio.mjs config resolve --keys ...§ (see §config-resolution.md§).

§.dsh/docs/technical-preferences.md§ is the **legacy fallback**, read on demand when a key is
absent from §project.yaml§. It is not imported here: before §/setup-engine§ runs it is mostly
§[TO BE CONFIGURED]§ placeholders, and after it runs §project.yaml§ holds the real values.

## Collaboration Protocol

**User-driven collaboration, not autonomous execution.** Every task follows:
**Question → Options → Decision → Draft → Approval**.

- Agents MUST ask "May I write this to [filepath]?" before using write/edit tools
  (exempt: §active.md§ appends, agent memory, and a subagent's new file at the path its
  orchestrating skill named; see §rules/agent-memory.md§).
- Agents MUST show drafts or summaries before requesting approval.
- Multi-file changes require explicit approval for the full changeset.
- No commits without user instruction.
- A skipped or dismissed question is not an answer: act on nothing, re-ask in plain text and wait.
- Started outside the studio's workspace? Say so first: studio guardrails apply only where the
  workspace is initialized and the runtime activates them.

For the full reasoning and examples, see the upstream collaborative-design protocol as summarized
by §automation-modes.md§ and §settings-guidance.md§ in this folder.

## Context Management

Read §context-management.md§ on demand. Two conventions are load-bearing:

- **§production/session-state/active.md§ is the session checkpoint.** The file is the memory, not
  the conversation. Read it first after compaction, a crash or a new session.
- **Helpers in §.dsh/scripts/§ emit observations, never verdicts.** A helper that scores or judges
  will eventually contradict a mode or override it cannot see.

## Directory Structure

${structure}

## Coordination Rules

${coordination}

## Coding Standards

${standards}
`)
  return head
}

function byPath(left: { readonly path: string }, right: { readonly path: string }): number {
  return left.path < right.path ? -1 : left.path > right.path ? 1 : 0
}

function writeManifest() {
  const entries = [...outputs.values()]
    .sort(byPath)
    .map((f) => ({
      path: `studio/${f.path}`,
      source: f.source,
      sha256: sha256(f.content),
      bytes: f.content.byteLength,
      kind: f.kind,
      origin: f.origin,
    }))
  const countKind = (predicate: (f: OutFile) => boolean): number => [...outputs.values()].filter(predicate).length
  const counts = {
    skills: countKind((f) => f.path.startsWith('skills/') && f.path.endsWith('/SKILL.md')),
    skillFiles: countKind((f) => f.path.startsWith('skills/')),
    agentCards: countKind((f) => f.path.startsWith('agents/') && f.path.endsWith('.md') && f.path !== 'agents/README.md'),
    agentFiles: countKind((f) => f.path.startsWith('agents/')),
    rules: countKind((f) => f.path.startsWith('rules/') && f.path.endsWith('.md') && f.path !== 'rules/INDEX.md'),
    ruleFiles: countKind((f) => f.path.startsWith('rules/')),
    docs: countKind((f) => f.path.startsWith('docs/')),
    scripts: countKind((f) => f.path.startsWith('scripts/')),
    engines: countKind((f) => f.path.startsWith('engines/')),
    genres: countKind((f) => f.path.startsWith('genres/')),
    projectDocs: countKind((f) => f.path.startsWith('scaffold/docs/')),
    scaffoldFiles: countKind((f) => f.path.startsWith('scaffold/')),
    qaAssets: countKind((f) => f.path.startsWith('qa/')),
    qaSpecs: countKind((f) => f.kind === 'qa-spec'),
    templates: countKind((f) => f.kind === 'template'),
    listedFiles: entries.length,
    totalFiles: entries.length + 1,
  }
  const manifest = {
    schemaVersion: 1,
    generator: 'scripts/port-upstream.ts',
    upstream: {
      name: UPSTREAM_LOCK.name,
      repository: UPSTREAM_LOCK.repository,
      version: UPSTREAM_LOCK.version,
      commit: UPSTREAM_LOCK.commit,
      license: UPSTREAM_LOCK.license,
      copyright: UPSTREAM_LOCK.copyright,
    },
    references: UPSTREAM_LOCK.references ?? [],
    counts,
    files: entries,
  }
  const manifestPath = 'runtime-manifest.json'
  const content = `${JSON.stringify(manifest, null, 2)}\n`
  outputs.set(manifestPath, { path: manifestPath, content: Buffer.from(content, 'utf8'), mode: 0o644, source: null, kind: 'manifest', origin: 'generated' })
  return counts
}

function outputPlan() {
  return {
    repoRoot: REPO_ROOT,
    studioDir: STUDIO,
    files: [...outputs.values()].sort(byPath).map((file): PlannedFile => ({ path: file.path, content: file.content, mode: file.mode })),
    rootFiles: [{ path: 'upstream.lock.json', content: upstreamLockText(UPSTREAM_LOCK), mode: 0o644 }],
  }
}

function writeOutputs(): void {
  writeOutputPlanTransactionally(outputPlan())
}

const USAGE = `Usage:
  pnpm run generate:studio                 Regenerate studio/ and upstream.lock.json
  pnpm run generate:studio -- --check      Verify committed output without writing

The generator reads the pinned reference checkouts under refers/Claude-Code-Game-Studios,
refers/awesome-gamedev-agent-skills and refers/opengame. Run \`pnpm run upstream:checkout\`
to fetch the Claude Code Game Studios commit into the ignored refers/ directory.
--check requires the checkout too: it compares generated bytes in memory with studio/
and upstream.lock.json and exits nonzero on any missing, changed or extra file.
`

function generate(): ReturnType<typeof writeManifest> {
  if (!existsSync(join(UPSTREAM, 'skills'))) throw new Error(`port-upstream: upstream checkout not found at ${toPosix(relative(REPO_ROOT, UPSTREAM_ROOT))}`)
  outputs.clear()
  portSkills()
  portAgents()
  portRules()
  portDocs()
  emit('docs/dsh-differences.md', DSH_DIFFERENCES, { source: null, kind: 'doc', origin: 'generated' })
  emit('docs/dsh-runtime.md', DSH_RUNTIME, { source: null, kind: 'doc', origin: 'generated' })
  emit('docs/studio-rules.md', generatedStudioRules(), { source: 'CLAUDE.md', kind: 'doc', origin: 'generated' })
  portScripts()
  portTree('engines', EXPECTED.engines, 'engine')
  portTree('genres', EXPECTED.genres, 'genre')
  portRootTemplates()
  portProjectScaffold()
  for (const asset of buildQaAssets(UPSTREAM_ROOT)) {
    emit(asset.path, asset.content, { source: asset.source, kind: asset.kind, origin: asset.origin, mode: asset.mode })
  }
  for (const asset of [...buildAwesomeAssets(REPO_ROOT), ...buildOpengameAssets(REPO_ROOT)]) {
    emit(asset.path, asset.content, { source: asset.source, kind: asset.kind, origin: asset.origin, mode: asset.mode })
  }
  const totalSkills = [...outputs.values()].filter((file) => file.path.startsWith('skills/') && file.path.endsWith('/SKILL.md')).length
  if (totalSkills !== EXPECTED.totalSkills) throw new Error(`port-upstream: expected ${EXPECTED.totalSkills} total skills, found ${totalSkills}`)
  const allPaths = new Set([...outputs.values()].map((file) => file.path))
  for (const [key, file] of [...outputs.entries()]) {
    if (!key.endsWith('.md')) continue
    const isReference = file.source?.startsWith('awesome:') === true || file.source?.startsWith('opengame:') === true || key.startsWith('awesome/') || key.startsWith('opengame/') || key.startsWith('kits/opengame/')
    if (!isReference) continue
    const fixed = normalizeReferenceText(neutralizeUnresolvedLinks(file.content.toString('utf8'), file.path, allPaths))
    outputs.set(key, { ...file, content: Buffer.from(fixed, 'utf8') })
  }
  const skillsReference = outputs.get('docs/skills-reference.md')
  const awesomeCatalog = outputs.get('awesome/catalog.json')
  if (skillsReference !== undefined && awesomeCatalog !== undefined) {
    const catalog = JSON.parse(awesomeCatalog.content.toString('utf8')) as { skills: Array<{ name: string; category: string }> }
    const byCategory = new Map<string, string[]>()
    for (const entry of catalog.skills) {
      const list = byCategory.get(entry.category) ?? []
      list.push(entry.name)
      byCategory.set(entry.category, list)
    }
    const sections: string[] = [
      '',
      '## Reference skill libraries',
      '',
      'These skills are adapted from awesome-gamedev-agent-skills (Apache-2.0) and opengame (Apache-2.0) and are served alongside the studio workflows.',
      '',
      '### awesome-gamedev-agent-skills',
      '',
      '| Category | Skills |',
      '|----------|--------|',
      ...['router', 'godot', 'unity', 'unreal', 'web-engines', 'ebitengine', 'other-engines', 'disciplines', 'genres', 'workflows'].filter((category) => byCategory.has(category)).map((category) => `| ${category} | ${(byCategory.get(category) ?? []).map((name) => `\`/${name}\``).join(', ')} |`),
      '',
      '### opengame',
      '',
      '| Skill | Purpose |',
      '|-------|---------|',
      '| `/opengame-game` | Playable browser-game production workflow, craft handbooks, self-test contract and verification |',
      '| `/opengame-publish` | Multi-channel browser-game publishing guidance and manual portal handoffs |',
      '',
    ]
    outputs.set('docs/skills-reference.md', { ...skillsReference, content: Buffer.from(`${skillsReference.content.toString('utf8').trimEnd()}\n${sections.join('\n')}`, 'utf8') })
  }
  const qaCount = [...outputs.values()].filter((file) => file.path.startsWith('qa/')).length
  if (qaCount !== EXPECTED.qaAssets) throw new Error(`port-upstream: expected ${EXPECTED.qaAssets} QA assets, found ${qaCount}`)
  return writeManifest()
}

function reportDrift(drift: ReturnType<typeof checkOutputPlan>): void {
  const lines: string[] = []
  for (const path of drift.missing) lines.push(`missing: studio/${path}`)
  for (const path of drift.changed) lines.push(`changed: studio/${path}`)
  for (const path of drift.extra) lines.push(`extra: studio/${path}`)
  for (const path of drift.rootMissing) lines.push(`missing: ${path}`)
  for (const path of drift.rootChanged) lines.push(`changed: ${path}`)
  process.stderr.write(`port-upstream: generated output is out of date (${lines.length} difference(s))\n`)
  for (const line of lines) process.stderr.write(`- ${line}\n`)
  process.stderr.write('Run `pnpm run generate:studio` and commit the regenerated studio/ and upstream.lock.json.\n')
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const args = argv[0] === '--' ? argv.slice(1) : argv
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    process.stdout.write(USAGE)
    return 0
  }
  if (args.some((arg) => arg !== '--check')) {
    process.stderr.write(`port-upstream: unknown argument ${JSON.stringify(args.find((arg) => arg !== '--check') ?? '')}\n${USAGE}`)
    return 2
  }
  const check = args.includes('--check')
  const counts = generate()
  if (check) {
    const drift = checkOutputPlan(outputPlan())
    if (hasOutputDrift(drift)) {
      reportDrift(drift)
      return 1
    }
    process.stdout.write(`DSH Game Studio catalog is current: ${counts.totalFiles} generated files and upstream.lock.json match the generator.\n`)
    return 0
  }
  writeOutputs()
  process.stdout.write(`DSH Game Studio catalog generated: ${counts.totalFiles} files in studio/ (${counts.skills} skills, ${counts.agentCards} agent cards, ${counts.rules} rules, ${counts.docs} docs, ${counts.scripts} scripts, ${counts.engines} engine files, ${counts.genres} genre files, ${counts.projectDocs} project docs, ${counts.scaffoldFiles} scaffold files, ${counts.qaAssets} QA assets).\n`)
  return 0
}

function isEntrypoint(): boolean {
  const invoked = process.argv[1]
  if (invoked === undefined) return false
  try {
    return realpathSync(invoked) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntrypoint()) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`port-upstream: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
