#!/usr/bin/env tsx
/**
 * Validate the generated DSH Game Studio content pack and its manifest.
 *
 * The verifier intentionally allows a small number of documented historical
 * exceptions:
 * - docs/dsh-differences.md may name `.claude/`, `CLAUDE.md`, upstream env
 *   switches and `subagent_type` when explaining what changed.
 * - Claude Code Game Studios is allowed as upstream provenance in provenance
 *   lines of generated docs and role-card guidance.
 * - scripts/compat-inventory.sh is an upstream compatibility scanner retained
 *   as a maintenance helper; its literal detection tokens are data, not runtime
 *   instructions. Other scripts are not scanned for model instructions.
 * - The runtime manifest records upstream source paths such as `.claude/...`.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findBrokenRelativeLinks, findUnshippedRootReferences } from './lib/content-checks.js'
import { sha256, walkFiles } from './lib/fs-tree.js'
import { loadUpstreamLock, UPSTREAM_METADATA } from './lib/upstream-meta.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const STUDIO = join(REPO_ROOT, 'studio')
const UPSTREAM = process.env.DSH_GAME_STUDIO_UPSTREAM_DIR ?? join(REPO_ROOT, 'refers', 'Claude-Code-Game-Studios', '.claude')

const EXPECTED = {
  skills: 163,
  agents: 49,
  rules: 14,
  scripts: 54,
  docs: 134,
  engines: 28,
  genres: 74,
  projectDocs: 60,
  scaffoldFiles: 66,
} as const

const issues: string[] = []
const notes: string[] = []

function fail(message: string): void {
  issues.push(message)
}

function note(message: string): void {
  notes.push(message)
}

// Built at runtime so this tracked verifier never embeds the forbidden names.
const FORBIDDEN_PORT_NAMES = new RegExp(
  [['deepseek', 'harness', 'game', 'studios'].join('-'), ['D', 'S', 'G', 'S'].join('')].join('|'),
  'u',
)

function readText(path: string, label: string): string | undefined {
  try {
    const raw = readFileSync(path)
    if (raw.includes(0)) {
      fail(`${label}: contains NUL bytes (not a text file)`)
      return undefined
    }
    const text = raw.toString('utf8')
    if (text.includes('\r')) fail(`${label}: contains CR characters; generated text must be LF`)
    if (text.startsWith('\uFEFF')) fail(`${label}: starts with a UTF-8 BOM`)
    if (/\uFFFD/u.test(text)) fail(`${label}: is not valid UTF-8`)
    if (/[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/u.test(text)) fail(`${label}: contains CJK or full-width characters`)
    return text
  } catch (error) {
    fail(`${label}: cannot read (${error instanceof Error ? error.message : String(error)})`)
    return undefined
  }
}

function walk(root: string): string[] {
  return walkFiles(root, true)
}

function stripFenced(text: string): string {
  return text.replace(/```[\s\S]*?```/gu, '')
}

function isHistoricalHookDoc(rel: string): boolean {
  return rel.startsWith('docs/hooks-reference/')
}

function frontmatter(text: string, label: string): { raw: string; keys: string[]; fields: Map<string, string> } {
  const match = /^---\n([\s\S]*?)\n---\n?/u.exec(text)
  if (match === null) {
    fail(`${label}: missing YAML frontmatter`)
    return { raw: '', keys: [], fields: new Map() }
  }
  const raw = match[1] ?? ''
  const keys: string[] = []
  const fields = new Map<string, string>()
  for (const line of raw.split('\n')) {
    if (line.length === 0 || /^\s/u.test(line) || line.startsWith('-') || line.startsWith('#')) continue
    const colon = line.indexOf(':')
    if (colon <= 0) {
      fail(`${label}: frontmatter line is not key: value: ${line.slice(0, 80)}`)
      continue
    }
    const key = line.slice(0, colon).trim()
    keys.push(key)
    fields.set(key, line.slice(colon + 1).trim())
  }
  return { raw, keys, fields }
}

function checkSkillFrontmatter(path: string, rel: string, expectedName: string): void {
  const text = readText(path, rel)
  if (text === undefined) return
  const fm = frontmatter(text, rel)
  const allowed = new Set(['name', 'description', 'whenToUse', 'user-invocable', 'disable-model-invocation', 'metadata'])
  for (const key of fm.keys) if (!allowed.has(key)) fail(`${rel}: frontmatter key not allowed in DSH pack: ${key}`)
  for (const required of ['name', 'description']) if (!fm.fields.get(required)) fail(`${rel}: frontmatter is missing ${required}`)
  if (fm.fields.get('name') !== expectedName) fail(`${rel}: frontmatter name ${JSON.stringify(fm.fields.get('name'))} does not match directory ${expectedName}`)
  if (fm.fields.has('user-invocable') && !/^(true|false)$/u.test(fm.fields.get('user-invocable') ?? '')) fail(`${rel}: user-invocable must be true or false`)
  if (fm.fields.has('disable-model-invocation') && !/^(true|false)$/u.test(fm.fields.get('disable-model-invocation') ?? '')) fail(`${rel}: disable-model-invocation must be true or false`)
}

function checkAgentFrontmatter(path: string, rel: string, expectedName: string): void {
  const text = readText(path, rel)
  if (text === undefined) return
  const fm = frontmatter(text, rel)
  const allowed = new Set(['name', 'description'])
  for (const key of fm.keys) if (!allowed.has(key)) fail(`${rel}: role-card frontmatter must be name/description only (found ${key})`)
  if (fm.fields.get('name') !== expectedName) fail(`${rel}: frontmatter name does not match file name ${expectedName}`)
  if (!fm.fields.get('description')) fail(`${rel}: role card is missing description`)
}

function checkSkillDirectories(): void {
  const root = join(STUDIO, 'skills')
  const dirs = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : []
  if (dirs.length !== EXPECTED.skills) fail(`skills: expected ${EXPECTED.skills} directories, found ${dirs.length}`)
  for (const name of dirs) {
    const rel = `studio/skills/${name}/SKILL.md`
    if (!existsSync(join(root, name, 'SKILL.md'))) {
      fail(`${rel}: missing`)
      continue
    }
    checkSkillFrontmatter(join(root, name, 'SKILL.md'), rel, name)
  }
  // The manifest hash check always covers packaged files. When the ignored
  // upstream checkout is available locally, also compare against its tree.
  if (existsSync(UPSTREAM)) {
    const upstreamSkills = join(UPSTREAM, 'skills')
    for (const name of readdirSync(upstreamSkills, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
      for (const file of walk(join(upstreamSkills, name))) {
        const mapped = file === 'references/4-claude-md-stack.md' ? 'references/4-agents-md-stack.md' : file
        const target = `studio/skills/${name}/${mapped}`
        if (!existsSync(join(STUDIO, 'skills', name, mapped))) fail(`${target}: upstream skill auxiliary file is missing (source ${file})`)
      }
    }
  } else note('ignored upstream checkout not present; auxiliary skill parity was verified from the packaged manifest only')
}

function checkAgents(): void {
  const root = join(STUDIO, 'agents')
  const files = existsSync(root) ? readdirSync(root).filter((f) => f.endsWith('.md')) : []
  const cards = files.filter((f) => f !== 'README.md')
  if (cards.length !== EXPECTED.agents) fail(`agents: expected ${EXPECTED.agents} role cards, found ${cards.length}`)
  for (const file of cards) checkAgentFrontmatter(join(root, file), `studio/agents/${file}`, file.replace(/\.md$/u, ''))
  const readme = join(root, 'README.md')
  if (!existsSync(readme)) fail('studio/agents/README.md: missing')
  else {
    const text = readText(readme, 'studio/agents/README.md')
    if (text !== undefined) {
      for (const required of ['prompts, not auto-loaded agents', 'subagent', 'subagent_fork', 'ask_user_question']) {
        if (!text.includes(required)) fail(`studio/agents/README.md: delegation convention is missing ${JSON.stringify(required)}`)
      }
      if (text.includes('subagent_type:')) fail('studio/agents/README.md: unresolved subagent_type selector')
    }
  }
}

function checkRules(): void {
  const root = join(STUDIO, 'rules')
  const files = existsSync(root) ? readdirSync(root).filter((f) => f.endsWith('.md')) : []
  const ruleFiles = files.filter((f) => f !== 'INDEX.md')
  if (ruleFiles.length !== EXPECTED.rules) fail(`rules: expected ${EXPECTED.rules} rule files, found ${ruleFiles.length}`)
  const index = join(root, 'INDEX.md')
  const indexText = existsSync(index) ? readText(index, 'studio/rules/INDEX.md') : undefined
  if (indexText === undefined) fail('studio/rules/INDEX.md: missing')
  for (const file of ruleFiles) {
    const rel = `studio/rules/${file}`
    const text = readText(join(root, file), rel)
    if (text === undefined) continue
    const fm = frontmatter(text, rel)
    if (!fm.raw.includes('paths:')) fail(`${rel}: missing paths: frontmatter`)
    const globs = fm.raw.split('\n').filter((line) => /^\s+- /u.test(line))
    if (globs.length === 0) fail(`${rel}: paths: has no globs`)
    if (indexText !== undefined && !indexText.includes(`(${file})`)) fail(`studio/rules/INDEX.md: does not list ${file}`)
  }
}

function checkDocs(): void {
  const root = join(STUDIO, 'docs')
  const files = walk(root)
  if (files.length < EXPECTED.docs) fail(`docs: expected at least ${EXPECTED.docs} mirrored document files, found ${files.length}`)
  const required = ['dsh-differences.md', 'dsh-runtime.md', 'studio-rules.md', 'local-instructions-template.md']
  for (const file of required) if (!existsSync(join(root, file))) fail(`studio/docs/${file}: missing generated document`)
  if (existsSync(UPSTREAM)) {
    const upstreamDocs = walk(join(UPSTREAM, 'docs'))
    for (const source of upstreamDocs) {
      const target = source === 'CLAUDE-local-template.md' ? 'local-instructions-template.md' : source
      if (!existsSync(join(root, target))) fail(`studio/docs/${target}: upstream doc is missing`)
    }
  } else note('ignored upstream checkout not present; upstream docs parity was verified from the packaged manifest only')
  const runtime = existsSync(join(root, 'dsh-runtime.md')) ? readText(join(root, 'dsh-runtime.md'), 'studio/docs/dsh-runtime.md') : undefined
  if (runtime !== undefined) {
    for (const requiredText of ['config resolve', 'ask_user_question', 'role cards', 'AGENTS.md', 'guardrails']) {
      if (!runtime.includes(requiredText)) fail(`studio/docs/dsh-runtime.md: missing required runtime guidance: ${requiredText}`)
    }
  }
  const differences = existsSync(join(root, 'dsh-differences.md')) ? readText(join(root, 'dsh-differences.md'), 'studio/docs/dsh-differences.md') : undefined
  if (differences !== undefined) {
    for (const requiredText of ['native provider', 'subagent_fork', 'model', 'guardrails', 'AGENTS.md', 'ask_user_question', 'pwsh']) {
      if (!differences.includes(requiredText)) fail(`studio/docs/dsh-differences.md: missing required difference: ${requiredText}`)
    }
  }

  // Upstream hook reference pages are historical evidence, not adapted DSH
  // instructions. Keep their original names and shell samples intact.
  const hookRoot = join(root, 'hooks-reference')
  if (existsSync(hookRoot)) {
    for (const file of walk(hookRoot)) {
      if (!file.endsWith('.md')) continue
      const rel = `studio/docs/hooks-reference/${file}`
      const text = readText(join(hookRoot, file), rel)
      if (text === undefined) continue
      if (!text.includes('retained verbatim from upstream')) fail(`${rel}: missing historical-context banner`)
      if (!text.includes('[DSH differences](../dsh-differences.md)')) fail(`${rel}: historical banner must link ../dsh-differences.md`)
      if (text.includes('DSH 2.1.')) fail(`${rel}: historical document claims a DSH version that does not exist`)
      if (text.includes('.dsh/scripts/game-studio.mjs')) fail(`${rel}: historical sample was rewritten to an invalid game-studio.mjs dependency`)
    }
  } else {
    fail('studio/docs/hooks-reference: historical reference directory is missing')
  }
  const checkHistorical = (rel: string, required: readonly string[], forbidden: readonly string[]): void => {
    const text = readText(join(root, rel), `studio/docs/${rel}`)
    if (text === undefined) return
    for (const phrase of required) if (!text.includes(phrase)) fail(`studio/docs/${rel}: historical upstream phrase was lost: ${phrase}`)
    for (const phrase of forbidden) if (text.includes(phrase)) fail(`studio/docs/${rel}: historical page contains a false DSH rewrite: ${phrase}`)
  }
  checkHistorical(
    'hooks-reference/hook-input-schemas.md',
    ['Claude Code 2.1.63', 'via the `Agent` tool', '.claude/hooks/yaml-helper.sh', 'hook_warn'],
    ['DSH 2.1.63', 'via the `subagent` tool (named `Task`', '.dsh/scripts/game-studio.mjs', 'Given to DSH next to the tool result'],
  )
  checkHistorical(
    'hooks-reference/pre-commit-code-quality.md',
    ['.claude/hooks/yaml-helper.sh', 'resolve_code_root', 'code_root_filter'],
    ['.dsh/scripts/game-studio.mjs', '.dsh/hooks/'],
  )

  // Active guardrail documentation must not promise checks the runtime does not ship.
  const hooksReference = readText(join(root, 'hooks-reference.md'), 'studio/docs/hooks-reference.md')
  if (hooksReference !== undefined) {
    for (const stale of [
      'file and path checks before a write or commit;',
      'configuration and schema observations;',
      'session-state and checkpoint reminders;',
      'asset and registry observations where the project enables them.',
      'the runtime prefix normalized to',
      'The active native guardrails are deliberately narrow',
      'Upstream\'s read guard, write checks, registry checks, asset validation and session-start/stop',
      'Five native TypeScript studio guardrails listed above',
    ]) {
      if (hooksReference.includes(stale)) fail(`studio/docs/hooks-reference.md: promises an unimplemented broad guardrail: ${stale}`)
    }
    for (const guardrail of ['Path-rule advisories', 'Read guard', 'Shell and path safety', 'Generated-runtime protection', 'Commit validation', 'Write guard', 'Registry guard', 'Asset validation', 'Skill-change advisories', 'Shell advisories', 'Workspace context', 'Lifecycle audit', 'Session checkpoint archive']) {
      if (!hooksReference.includes(guardrail)) fail(`studio/docs/hooks-reference.md: missing active guardrail description: ${guardrail}`)
    }
  }
}

function checkProjectScaffold(): void {
  const root = join(STUDIO, 'scaffold')
  if (!existsSync(root)) {
    fail('studio/scaffold: project-facing scaffold is missing')
    return
  }
  const files = walk(root)
  if (files.length !== EXPECTED.scaffoldFiles) fail(`studio/scaffold: expected ${EXPECTED.scaffoldFiles} files, found ${files.length}`)
  const projectDocs = files.filter((file) => file.startsWith('docs/'))
  if (projectDocs.length !== EXPECTED.projectDocs) fail(`studio/scaffold/docs: expected ${EXPECTED.projectDocs} upstream project docs, found ${projectDocs.length}`)
  const required = [
    'docs/AGENTS.md',
    'docs/WORKFLOW-GUIDE.md',
    'docs/COLLABORATIVE-DESIGN-PRINCIPLE.md',
    'docs/WORKFLOW-GUIDE.md',
    'docs/migration-guide-v1.1.md',
    'docs/skill-flow-diagrams.md',
    'docs/engine-reference/README.md',
    'docs/registry/architecture.yaml',
    'docs/architecture/tr-registry.yaml',
    'design/AGENTS.md',
    'design/registry/entities.yaml',
    'src/AGENTS.md',
  ]
  for (const file of required) if (!existsSync(join(root, file))) fail(`studio/scaffold/${file}: missing project-facing scaffold file`)
  if (existsSync(join(STUDIO, '.worktreeinclude')) || files.includes('.worktreeinclude')) fail('studio: .worktreeinclude must not be shipped; DSH does not read it')

  for (const file of files) {
    if (!file.endsWith('.md') && !file.endsWith('.yaml')) continue
    const rel = `studio/scaffold/${file}`
    const text = readText(join(root, file), rel)
    if (text === undefined) continue
    if (text.includes('.claude/') || text.includes('CLAUDE.md') || text.includes('.claude')) fail(`${rel}: unresolved Claude path in project-facing scaffold`)
    if (/\]\(\.\.\/(?:README|UPGRADING|CHANGELOG)\.md/u.test(text)) fail(`${rel}: relative link points outside the initialized project`)
    if (/^@docs\//mu.test(text)) fail(`${rel}: uses an @ import, which DSH does not expand`)
  }

  const workflow = readText(join(root, 'docs', 'WORKFLOW-GUIDE.md'), 'studio/scaffold/docs/WORKFLOW-GUIDE.md')
  if (workflow !== undefined) {
    for (const stale of ['75 slash commands', '15 automated hooks', 'Verify Hooks Are Working', 'hooks are working', '.dsh/settings.json', 'Python 3** (required', 'jq** (optional']) {
      if (workflow.includes(stale)) fail(`studio/scaffold/docs/WORKFLOW-GUIDE.md: still describes the upstream runtime: ${stale}`)
    }
    for (const requiredText of ['Native Studio Guardrails', 'Path-rule advisories', 'Read guard', 'Shell and path safety', 'Generated-runtime protection', 'Commit validation', 'Write, registry and asset advisories', 'Shell advisories', 'Workspace context', 'Lifecycle and checkpoint logs', 'Open the Initialized Project']) {
      if (!workflow.includes(requiredText)) fail(`studio/scaffold/docs/WORKFLOW-GUIDE.md: missing adapted guidance: ${requiredText}`)
    }
  }
  const migration = readText(join(root, 'docs', 'migration-guide-v1.1.md'), 'studio/scaffold/docs/migration-guide-v1.1.md')
  if (migration !== undefined && !migration.includes('../.dsh/docs/config-resolution.md')) fail('studio/scaffold/docs/migration-guide-v1.1.md: missing working configuration guide link')

  const gitignore = readText(join(STUDIO, 'gitignore.template'), 'studio/gitignore.template')
  if (gitignore !== undefined) {
    for (const stale of ['.dsh/settings.local.json', '.dsh/worktrees/', 'claude --worktree']) {
      if (gitignore.includes(stale)) fail(`studio/gitignore.template: still ignores or references a nonexistent DSH file: ${stale}`)
    }
    for (const real of ['project.local.yaml', '.dsh/agent-memory/', 'production/session-state/', 'production/session-logs/', 'AGENTS.local.md']) {
      if (!gitignore.includes(real)) fail(`studio/gitignore.template: missing real project-local path: ${real}`)
    }
  }
  const gitattributes = readText(join(STUDIO, 'gitattributes.template'), 'studio/gitattributes.template')
  if (gitattributes !== undefined) {
    for (const stale of ['.dsh/hooks/', '.worktreeinclude', 'DSH reads']) {
      if (gitattributes.includes(stale)) fail(`studio/gitattributes.template: contains false DSH worktree or hook claim: ${stale}`)
    }
    for (const real of ['*.sh text eol=lf', '*.awk text eol=lf', '.dsh/**/*.md text eol=lf']) {
      if (!gitattributes.includes(real)) fail(`studio/gitattributes.template: missing useful line-ending rule: ${real}`)
    }
  }
}

function checkDocumentationLinks(): void {
  const files = new Map<string, string>()
  for (const file of walk(STUDIO)) {
    if (!file.startsWith('scaffold/') && !file.endsWith('.md')) files.set(file, '')
  }
  for (const file of walk(STUDIO).filter((path) => path.endsWith('.md'))) {
    const text = readText(join(STUDIO, file), `studio/${file}`)
    if (text !== undefined) files.set(file, text)
  }
  // Scaffold links are project-relative after initialization, not studio-relative.
  const studioFiles = new Map([...files].filter(([file]) => !file.startsWith('scaffold/')))
  for (const issue of findBrokenRelativeLinks(studioFiles)) {
    fail(`studio/${issue.file}: relative link target does not exist: ${issue.target}`)
  }
  for (const [file, text] of files) {
    const references = findUnshippedRootReferences(text)
    if (references.length > 0) {
      fail(`studio/${file}: references ${[...new Set(references)].join(', ')}, which the package does not ship at the project root`)
    }
  }
}

function checkInventoryCounts(): void {
  const counts: [string, number][] = [
    ['skills', existsSync(join(STUDIO, 'skills')) ? readdirSync(join(STUDIO, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).length : 0],
    ['agents', existsSync(join(STUDIO, 'agents')) ? readdirSync(join(STUDIO, 'agents')).filter((f) => f.endsWith('.md') && f !== 'README.md').length : 0],
    ['rules', existsSync(join(STUDIO, 'rules')) ? readdirSync(join(STUDIO, 'rules')).filter((f) => f.endsWith('.md') && f !== 'INDEX.md').length : 0],
    ['scripts', walk(join(STUDIO, 'scripts')).length],
    ['engines', walk(join(STUDIO, 'engines')).length],
    ['genres', walk(join(STUDIO, 'genres')).length],
    ['projectDocs', existsSync(join(STUDIO, 'scaffold', 'docs')) ? walk(join(STUDIO, 'scaffold', 'docs')).length : 0],
    ['scaffoldFiles', existsSync(join(STUDIO, 'scaffold')) ? walk(join(STUDIO, 'scaffold')).length : 0],
  ]
  for (const [label, actual] of counts) {
    const expected = EXPECTED[label as keyof typeof EXPECTED]
    if (expected !== undefined && actual !== expected) fail(`${label}: expected ${expected} files, found ${actual}`)
  }
}

function checkRuntimeInstructions(): void {
  const skillFiles = walk(join(STUDIO, 'skills')).filter((f) => f.endsWith('.md')).map((f) => `skills/${f}`)
  const agentFiles = walk(join(STUDIO, 'agents')).filter((f) => f.endsWith('.md')).map((f) => `agents/${f}`)
  for (const file of [...skillFiles, ...agentFiles]) {
    const rel = `studio/${file}`
    const text = readText(join(STUDIO, file), rel)
    if (text === undefined) continue
    const body = stripFenced(text)
    if (/^!`/mu.test(body)) fail(`${rel}: contains a literal pre-execute line`)
    if (text.includes('$ARGUMENTS')) fail(`${rel}: contains unresolved $ARGUMENTS`)
    if (text.includes('${CLAUDE_SKILL_DIR}')) fail(`${rel}: contains unresolved ${'${CLAUDE_SKILL_DIR}'}`)
    if (text.includes('subagent_type:')) fail(`${rel}: contains unresolved subagent_type selector`)
    if (text.includes('yaml-helper')) fail(`${rel}: calls or names the removed yaml-helper`)
    if (text.includes('.dsh/hooks')) fail(`${rel}: points at .dsh/hooks, which the pack does not ship`)
    if (text.includes('.claude/')) fail(`${rel}: contains a .claude/ path`)
    if (/bash\s+["']?\.dsh\/scripts\/game-studio\.mjs/u.test(text)) fail(`${rel}: invokes the Node CLI through bash`)
    if (/CLAUDE_|AskUserQuestion|TodoWrite|WebSearch|WebFetch|TaskCreate|TaskGet|TaskUpdate|TaskList/u.test(text)) fail(`${rel}: contains an upstream Claude-only token`)
    if (/(?:^|\n)\s*(?:allowed-tools|argument-hint|model):/u.test(text)) fail(`${rel}: contains an upstream frontmatter key in the body`)
    if (/\b(?:this|the) skill['’]s permission grant\b|\bpermission grant matches\b/iu.test(text)) fail(`${rel}: claims a Claude permission grant that DSH does not provide`)
    if (file === 'skills/next-step/SKILL.md' && !text.includes('DSH does not pre-approve commands for a skill')) fail(`${rel}: missing DSH approval guidance for artifact-check`)
  }

  const docFiles = walk(join(STUDIO, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)
  for (const file of docFiles) {
    const historical = isHistoricalHookDoc(file)
    if (file === 'docs/dsh-differences.md') continue // documented historical comparison
    const rel = `studio/${file}`
    const text = readText(join(STUDIO, file), rel)
    if (text === undefined) continue
    if (!historical && file !== 'docs/hooks-reference.md' && text.includes('.claude/')) fail(`${rel}: contains a .claude/ path (allowed only in provenance or historical hook reference)`)
    if (text.includes('${CLAUDE_SKILL_DIR}')) fail(`${rel}: contains unresolved ${'${CLAUDE_SKILL_DIR}'}`)
    if (/\$ARGUMENTS/u.test(text)) fail(`${rel}: contains unresolved $ARGUMENTS`)
    if (/bash\s+["']?\.dsh\/scripts\/game-studio\.mjs/u.test(text)) fail(`${rel}: invokes the Node CLI through bash`)
    if (text.includes('.dsh/hooks/yaml-helper.sh')) fail(`${rel}: calls the removed yaml-helper hook`)
    if (!historical && /\bModel tier:\s*(?:Opus|Sonnet|Haiku|session)\b/iu.test(text)) fail(`${rel}: active document still presents an upstream model tier as configuration`)
    if (file.startsWith('docs/director-gates/') && /\b(?:Opus|Sonnet|Haiku)\b/u.test(text)) fail(`${rel}: active gate definition names a vendor model tier`)
  }

  const ruleFiles = walk(join(STUDIO, 'rules')).filter((f) => f.endsWith('.md')).map((f) => `rules/${f}`)
  for (const file of ruleFiles) {
    const rel = `studio/${file}`
    const text = readText(join(STUDIO, file), rel)
    if (text === undefined) continue
    if (text.includes('.claude/')) fail(`${rel}: contains a .claude/ path`)
  }

  // All concrete script references in skills must resolve.
  const scriptRoot = join(STUDIO, 'scripts')
  const bundledScripts = new Map<string, string>()
  for (const file of walk(join(STUDIO, 'skills'))) {
    const match = /^([^/]+)\/scripts\/(.+)$/u.exec(file)
    if (match?.[1] !== undefined && match[2] !== undefined) bundledScripts.set(match[2], match[1])
  }
  const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  for (const file of skillFiles) {
    const text = readText(join(STUDIO, file), `studio/${file}`)
    if (text === undefined) continue
    for (const match of text.matchAll(/\.dsh\/scripts\/([A-Za-z0-9._-]+)/gu)) {
      const name = match[1] ?? ''
      if (name === 'game-studio.mjs') continue // installed by workspace initialization
      if (!existsSync(join(scriptRoot, name))) fail(`studio/${file}: references missing helper .dsh/scripts/${name}`)
    }
    for (const match of text.matchAll(/\.dsh\/skills\/([a-z0-9-]+)\/scripts\/([A-Za-z0-9._/-]+)/gu)) {
      const skill = match[1] ?? ''
      const script = match[2] ?? ''
      if (!existsSync(join(STUDIO, 'skills', skill, 'scripts', script))) {
        fail(`studio/${file}: references missing bundled helper .dsh/skills/${skill}/scripts/${script}`)
      }
    }
    const bodyWithoutAbsolute = stripFenced(text).replace(/\.dsh\/skills\/[a-z0-9-]+\/scripts\/[A-Za-z0-9_.\/-]+/gu, '')
    for (const [script, owner] of bundledScripts) {
      const escaped = escapeRegExp(script)
      const sibling = new RegExp(`(?:\\.\\.\\/)+${escapeRegExp(owner)}\\/scripts\\/${escaped}`, 'u')
      const bare = new RegExp(`(?:^|[^A-Za-z0-9_./-])(?:\\.\\/)?scripts\\/${escaped}`, 'u')
      if (sibling.test(bodyWithoutAbsolute) || bare.test(bodyWithoutAbsolute)) {
        fail(`studio/${file}: unresolved relative script reference to ${script}; use .dsh/skills/${owner}/scripts/${script}`)
      }
    }
  }

  // The forbidden reference-port identifiers must not appear anywhere tracked.
  for (const file of walk(STUDIO)) {
    const text = readText(join(STUDIO, file), `studio/${file}`)
    if (text !== undefined && FORBIDDEN_PORT_NAMES.test(text)) fail(`studio/${file}: contains a forbidden reference-port identifier`)
  }
  const lock = readText(join(REPO_ROOT, 'upstream.lock.json'), 'upstream.lock.json')
  if (lock !== undefined && FORBIDDEN_PORT_NAMES.test(lock)) fail('upstream.lock.json: contains a forbidden reference-port identifier')
  const generator = readText(join(REPO_ROOT, 'scripts', 'port-upstream.ts'), 'scripts/port-upstream.ts')
  if (generator !== undefined && FORBIDDEN_PORT_NAMES.test(generator)) fail('scripts/port-upstream.ts: contains a forbidden reference-port identifier')
  // This verifier's own source is not scanned for the two names: building the
  // matcher at runtime above keeps them out of the file without self-reference.
}

function checkManifest(): void {
  const manifestPath = join(STUDIO, 'runtime-manifest.json')
  const text = readText(manifestPath, 'studio/runtime-manifest.json')
  if (text === undefined) return
  let manifest: Record<string, unknown>
  try {
    manifest = JSON.parse(text) as Record<string, unknown>
  } catch (error) {
    fail(`studio/runtime-manifest.json: invalid JSON (${error instanceof Error ? error.message : String(error)})`)
    return
  }
  const files = manifest.files
  if (!Array.isArray(files)) {
    fail('studio/runtime-manifest.json: files must be an array')
    return
  }
  const paths: string[] = []
  let previous = ''
  for (const entry of files) {
    if (typeof entry !== 'object' || entry === null) {
      fail('studio/runtime-manifest.json: non-object file entry')
      continue
    }
    const record = entry as Record<string, unknown>
    const path = record.path
    const source = record.source
    const hash = record.sha256
    const bytes = record.bytes
    if (typeof path !== 'string' || !path.startsWith('studio/')) {
      fail('studio/runtime-manifest.json: file entry path must be studio/-relative')
      continue
    }
    if (path < previous) fail(`studio/runtime-manifest.json: files are not sorted at ${path}`)
    previous = path
    paths.push(path)
    if (source !== null && (typeof source !== 'string' || source.startsWith('/') || source.includes('..'))) fail(`studio/runtime-manifest.json: source must be a relative upstream path or null at ${path}`)
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/u.test(hash)) fail(`studio/runtime-manifest.json: invalid sha256 at ${path}`)
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 0) fail(`studio/runtime-manifest.json: invalid byte count at ${path}`)
    const full = join(STUDIO, path.slice('studio/'.length))
    if (!existsSync(full)) {
      fail(`studio/runtime-manifest.json: listed file is missing: ${path}`)
      continue
    }
    const data = readFileSync(full)
    if (sha256(data) !== hash) fail(`studio/runtime-manifest.json: sha256 mismatch at ${path}`)
    if (data.byteLength !== bytes) fail(`studio/runtime-manifest.json: byte count mismatch at ${path}`)
  }
  const actual = walk(STUDIO).map((p) => `studio/${p}`).filter((p) => p !== 'studio/runtime-manifest.json').sort()
  const listed = paths.slice().sort()
  if (actual.join('\n') !== listed.join('\n')) {
    const missing = actual.filter((p) => !listed.includes(p))
    const extra = listed.filter((p) => !actual.includes(p))
    if (missing.length > 0) fail(`studio/runtime-manifest.json: not listing ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}`)
    if (extra.length > 0) fail(`studio/runtime-manifest.json: lists missing ${extra.slice(0, 5).join(', ')}${extra.length > 5 ? ` and ${extra.length - 5} more` : ''}`)
  }
  const counts = manifest.counts
  if (typeof counts !== 'object' || counts === null) fail('studio/runtime-manifest.json: counts must be an object')
  else {
    const c = counts as Record<string, unknown>
    if (c.skills !== EXPECTED.skills) fail(`studio/runtime-manifest.json: skills count ${String(c.skills)} != ${EXPECTED.skills}`)
    if (c.agentCards !== EXPECTED.agents) fail(`studio/runtime-manifest.json: agentCards count ${String(c.agentCards)} != ${EXPECTED.agents}`)
    if (c.rules !== EXPECTED.rules) fail(`studio/runtime-manifest.json: rules count ${String(c.rules)} != ${EXPECTED.rules}`)
    if (c.projectDocs !== EXPECTED.projectDocs) fail(`studio/runtime-manifest.json: projectDocs count ${String(c.projectDocs)} != ${EXPECTED.projectDocs}`)
    if (c.scaffoldFiles !== EXPECTED.scaffoldFiles) fail(`studio/runtime-manifest.json: scaffoldFiles count ${String(c.scaffoldFiles)} != ${EXPECTED.scaffoldFiles}`)
    if (c.totalFiles !== actual.length + 1) fail(`studio/runtime-manifest.json: totalFiles ${String(c.totalFiles)} != ${actual.length + 1}`)
  }
  if (text.includes('/Users/') || text.includes('/home/') || /20\d\d-\d\d-\d\dT/u.test(text)) fail('studio/runtime-manifest.json: contains a local absolute path or timestamp')
  const lockPath = join(REPO_ROOT, 'upstream.lock.json')
  const lockText = readText(lockPath, 'upstream.lock.json')
  if (lockText === undefined) return
  try {
    const lock = loadUpstreamLock(REPO_ROOT)
    if (JSON.stringify(lock) !== JSON.stringify(UPSTREAM_METADATA)) {
      fail('upstream.lock.json: metadata differs from the canonical values in scripts/lib/upstream-meta.ts')
    }
    const upstream = typeof manifest.upstream === 'object' && manifest.upstream !== null ? manifest.upstream as Record<string, unknown> : {}
    for (const key of ['name', 'repository', 'version', 'commit', 'license', 'copyright'] as const) {
      if (upstream[key] !== lock[key]) fail(`studio/runtime-manifest.json: upstream.${key} does not match upstream.lock.json`)
    }
    const manifestReferences = Array.isArray(manifest.references) ? manifest.references : []
    if (JSON.stringify(manifestReferences) !== JSON.stringify(lock.references ?? [])) fail('studio/runtime-manifest.json: references do not match upstream.lock.json')
    if (lockText.includes('/Users/') || lockText.includes('/home/')) fail('upstream.lock.json: contains a local absolute path')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    fail(message.startsWith('upstream.lock.json:') ? message : `upstream.lock.json: ${message}`)
  }
}

function checkReferenceCatalogs(): void {
  const readJson = (rel: string): unknown => {
    const text = readText(join(STUDIO, rel), `studio/${rel}`)
    if (text === undefined) return undefined
    try { return JSON.parse(text) } catch (error) { fail(`studio/${rel}: invalid JSON (${error instanceof Error ? error.message : String(error)})`); return undefined }
  }
  const awesome = readJson('awesome/catalog.json') as { counts?: { skills?: number; router?: number; total?: number }; skills?: Array<{ name?: unknown }> } | undefined
  if (awesome === undefined) fail('studio/awesome/catalog.json: missing')
  else {
    if (awesome.counts?.skills !== 82 || awesome.counts?.router !== 1 || awesome.counts?.total !== 83) fail('studio/awesome/catalog.json: unexpected awesome skill counts')
    const listed = Array.isArray(awesome.skills) ? awesome.skills : []
    if (listed.length !== 83) fail(`studio/awesome/catalog.json: expected 83 skill entries, found ${listed.length}`)
    for (const entry of listed) {
      const name = entry.name
      if (typeof name !== 'string' || !existsSync(join(STUDIO, 'skills', name, 'SKILL.md'))) fail(`studio/awesome/catalog.json: skill ${String(name)} is missing`)
    }
  }
  const triggers = readJson('awesome/triggers.json') as unknown
  if (!Array.isArray(triggers)) fail('studio/awesome/triggers.json: must be an array')
  else {
    if (triggers.length !== 412) fail(`studio/awesome/triggers.json: expected 412 prompts, found ${triggers.length}`)
    const ids = new Set<string>()
    for (const [index, entry] of triggers.entries()) {
      if (typeof entry !== 'object' || entry === null) { fail(`studio/awesome/triggers.json: entry ${index} is not an object`); continue }
      const record = entry as Record<string, unknown>
      if (typeof record.id !== 'string' || record.id.length === 0) fail(`studio/awesome/triggers.json: entry ${index} missing id`)
      else if (ids.has(record.id)) fail(`studio/awesome/triggers.json: duplicate id ${record.id}`)
      else ids.add(record.id)
      if (typeof record.prompt !== 'string' || record.prompt.trim().length === 0) fail(`studio/awesome/triggers.json: entry ${index} missing prompt`)
      if (typeof record.kind !== 'string' || !['should', 'near-miss', 'combo', 'none'].includes(record.kind)) fail(`studio/awesome/triggers.json: entry ${index} invalid kind`)
      if (!Array.isArray(record.expected)) fail(`studio/awesome/triggers.json: entry ${index} expected must be an array`)
    }
  }
  const opengame = readJson('opengame/catalog.json') as { skills?: Array<{ name?: unknown }> } | undefined
  if (opengame === undefined) fail('studio/opengame/catalog.json: missing')
  else {
    for (const skill of ['opengame-game', 'opengame-publish']) {
      if (!existsSync(join(STUDIO, 'skills', skill, 'SKILL.md'))) fail(`studio/skills/${skill}/SKILL.md: missing adapted opengame skill`)
      if (!Array.isArray(opengame.skills) || !opengame.skills.some((entry) => entry.name === skill)) fail(`studio/opengame/catalog.json: missing ${skill}`)
    }
  }
  for (const kit of ['kits/opengame/vendor/GameFeel.js', 'kits/opengame/arcade-2d/kits/OneHandInput.js']) {
    if (!existsSync(join(STUDIO, kit))) fail(`studio/${kit}: missing adapted opengame runtime kit`)
  }
}

function checkPlainContent(): void {
  // Every emitted text file is UTF-8 LF and free of CJK, not just Markdown.
  for (const file of walk(STUDIO)) {
    if (file === 'runtime-manifest.json') continue
    readText(join(STUDIO, file), `studio/${file}`)
  }
  const lockPath = join(REPO_ROOT, 'upstream.lock.json')
  if (existsSync(lockPath)) readText(lockPath, 'upstream.lock.json')
}

function main(): void {
  if (!existsSync(STUDIO)) {
    process.stderr.write('verify-content: studio/ does not exist; run `pnpm run generate:studio` first\n')
    process.exitCode = 1
    return
  }
  checkSkillDirectories()
  checkAgents()
  checkRules()
  checkDocs()
  checkDocumentationLinks()
  checkProjectScaffold()
  checkInventoryCounts()
  checkRuntimeInstructions()
  checkManifest()
  checkReferenceCatalogs()
  checkPlainContent()

  note('Allowed exceptions: historical .claude/ and subagent_type mentions in docs/dsh-differences.md, docs/hooks-reference.md and the verbatim upstream pages under docs/hooks-reference/; Claude Code Game Studios provenance lines; compat-inventory.sh detection tokens (a maintenance scanner, not runtime instructions); .claude/ source paths in runtime-manifest.json.')
  if (issues.length > 0) {
    process.stderr.write(`verify-content: ${issues.length} defect(s)\n`)
    for (const issue of issues) process.stderr.write(`- ${issue}\n`)
    process.exitCode = 1
    return
  }
  process.stdout.write(`verify-content: PASS (${EXPECTED.skills} skills, ${EXPECTED.agents} role cards, ${EXPECTED.rules} rules, ${EXPECTED.docs}+ docs, ${EXPECTED.scripts} helper scripts)\n`)
  for (const message of notes) process.stdout.write(`note: ${message}\n`)
}

main()
