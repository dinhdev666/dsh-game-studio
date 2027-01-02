/**
 * Adapt the awesome-gamedev-agent-skills catalog for DSH Game Studio.
 *
 * The upstream categories are flattened into native DSH skill folders under
 * studio/skills/<name>. Claude/Codex-only UI metadata and plugin manifests are
 * intentionally skipped; trigger evals and provenance metadata are shipped
 * under studio/awesome/.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { compareCodepoint, walkFiles } from './lib/fs-tree.js'
import { normalizeReferenceText, parseReferenceFrontmatter, renderReferenceSkill, rewriteBundledScriptPaths, rewriteReferenceDshTokens, type ReferenceOutFile } from './lib/reference-content.js'

const SOURCE_ROOT = 'refers/awesome-gamedev-agent-skills'

interface SkillInfo {
  readonly name: string
  readonly category: string
  readonly sourceDir: string
  readonly files: readonly string[]
}

function skillDirs(repoRoot: string): SkillInfo[] {
  const root = join(repoRoot, SOURCE_ROOT)
  const skillsRoot = join(root, 'skills')
  const skills: SkillInfo[] = []
  // Enumerate the two directory levels explicitly to preserve source categories.
  const categoryNames = [...new Set(walkFiles(skillsRoot).filter((file) => file.endsWith('/SKILL.md')).map((file) => file.split('/')[0] ?? ''))].sort()
  for (const category of categoryNames) {
    const dirs = walkFiles(join(skillsRoot, category)).filter((file) => file.endsWith('/SKILL.md'))
    for (const file of dirs) {
      const relDir = file.slice(0, -'/SKILL.md'.length)
      if (relDir.includes('/')) continue
      const path = join(skillsRoot, category, relDir)
      skills.push({ name: relDir, category, sourceDir: `skills/${category}/${relDir}`, files: walkFiles(path).sort() })
    }
  }
  const routerRoot = join(root, 'router')
  skills.push({ name: 'router', category: 'router', sourceDir: 'router', files: walkFiles(routerRoot).sort() })
  return skills.sort((left, right) => compareCodepoint(left.name, right.name))
}

function rewriteSkillBody(
  text: string,
  skillName: string,
  scripts: readonly string[],
  hasScripts: boolean,
  scriptOwners: ReadonlyMap<string, string>,
): string {
  let out = rewriteReferenceDshTokens(text)
  out = rewriteBundledScriptPaths(out, skillName, scripts, scriptOwners)
  if (skillName === 'game-loop') {
    out = out.replace(/python3? scripts\/game_loop\.py/gu, 'node .dsh/skills/game-loop/scripts/game_loop.mjs')
    out = out.replace(/scripts\/game_loop\.py/gu, 'scripts/game_loop.mjs')
    out = out.replace(/Python 3\.10\+/gu, 'Node.js 22+')
    out = out.replace(/Node\.js 22\+ \(`python3` where appropriate\)\./gu, 'Node.js 22+.')
    out = out.replace(/python3? /gu, 'node ')
    out = out.replace(/\b(start|keep|discard|finish|export|status)\s+run-(\d+)/gu, '$1 .game-loop/runs/run-$2')
    out = out.replace(
      "Choose a new private folder in persistent local scratch space, outside the game's build, exports\nand source control. Its parent must exist.",
      "Choose a new private folder inside the self-ignored `.game-loop/runs/` directory, outside the game's build, exports\nand source control. Run `mkdir -p .game-loop/runs` once first; the run folder's parent must exist.",
    )
    out = out.replace(
      /(```bash\n)(node \.dsh\/skills\/game-loop\/scripts\/game_loop\.mjs start \.game-loop\/runs\/run-01)/u,
      '$1mkdir -p .game-loop/runs\n$2',
    )
  }
  if (skillName === 'router') {
    out = out.replace(/In a flat install look for `<name>\/SKILL\.md`\./gu, 'In DSH, find the skill under `.dsh/skills/<name>/SKILL.md`; the installed catalog is served by the native skill provider.')
  }
  out = out.replace(/relative to this skill's folder/gu, 'relative to the project root')
  out = out.replace(/relative to this skill folder/gu, 'relative to the project root')
  out = out.replace(/relative to this skill directory/gu, 'relative to the project root')
  const notes: string[] = []
  if (hasScripts || skillName === 'router' || skillName === 'game-loop' || skillName === 'web-game-playtest') {
    const extra = skillName === 'game-loop' ? ' The journal helper is a native Node port.' : scripts.some((script) => script.endsWith('.py')) ? ' Python helpers require Python 3.10+.' : ''
    notes.push('> **DSH adaptation.** In an initialized workspace this skill lives at `.dsh/skills/' + skillName + '/`. Read references relative to that folder and invoke bundled helpers by their `.dsh/skills/' + skillName + '/scripts/` path.' + extra + ' Browser playtests require Playwright installed in the game project. DSH has no upstream plugin installer or session-start hook.')
  }
  if (notes.length > 0) out = `${notes.join('\n')}\n\n${out.replace(/^\n+/u, '')}`
  return out
}

export function buildAwesomeAssets(repoRoot: string): ReferenceOutFile[] {
  const root = join(repoRoot, SOURCE_ROOT)
  if (!existsSync(join(root, 'skills'))) throw new Error(`port-awesome: reference checkout not found at ${SOURCE_ROOT}`)
  const out: ReferenceOutFile[] = []
  const catalog: Array<{ name: string; category: string; source: string }> = []
  const skills = skillDirs(repoRoot)
  const scriptOwners = new Map<string, string>()
  for (const skill of skills) {
    for (const file of skill.files) {
      if (file.startsWith('scripts/') && !file.endsWith('/')) scriptOwners.set(file.slice('scripts/'.length), skill.name)
    }
  }
  for (const skill of skills) {
    catalog.push({ name: skill.name, category: skill.category, source: `${skill.sourceDir}/SKILL.md` })
    const scripts = skill.files.filter((file) => file.startsWith('scripts/') && !file.endsWith('/')).map((file) => file.slice('scripts/'.length))
    for (const rel of skill.files) {
      if (rel === 'agents/openai.yaml') continue
      const sourceRel = `${skill.sourceDir}/${rel}`
      const sourcePath = join(root, ...sourceRel.split('/'))
      const raw = readFileSync(sourcePath)
      const targetRel = `skills/${skill.name}/${rel}`
      if (rel === 'SKILL.md') {
        const parsed = parseReferenceFrontmatter(raw.toString('utf8'))
        const body = rewriteSkillBody(parsed.body, skill.name, scripts, scripts.length > 0, scriptOwners)
        const rendered = renderReferenceSkill(parsed.fields, body, skill.name)
        out.push({ path: targetRel, content: Buffer.from(normalizeReferenceText(rendered), 'utf8'), mode: 0o644, source: `awesome:${sourceRel}`, kind: 'skill', origin: 'adapted' })
        continue
      }
      if (rel.endsWith('.md')) {
        let body = rewriteSkillBody(raw.toString('utf8'), skill.name, scripts, scripts.length > 0, scriptOwners)
        out.push({ path: targetRel, content: Buffer.from(normalizeReferenceText(body), 'utf8'), mode: 0o644, source: `awesome:${sourceRel}`, kind: 'skill', origin: 'adapted' })
        continue
      }
      if (skill.name === 'game-loop' && rel === 'scripts/game_loop.py') {
        const authored = join(repoRoot, 'scripts', 'authored', 'game-loop.mjs')
        if (existsSync(authored)) {
          const code = readFileSync(authored)
          out.push({ path: 'skills/game-loop/scripts/game_loop.mjs', content: code, mode: 0o755, source: `awesome:${sourceRel}`, kind: 'script', origin: 'adapted' })
        }
        continue
      }
      out.push({
        path: targetRel,
        content: raw,
        mode: rel.startsWith('scripts/') && /\.(?:mjs|js|sh)$/u.test(rel) ? 0o755 : (raw.length > 0 && rel.startsWith('scripts/') ? 0o644 : 0o644),
        source: `awesome:${sourceRel}`,
        kind: rel.startsWith('scripts/') ? 'script' : rel.startsWith('assets/') ? 'skill-asset' : 'skill',
        origin: 'upstream',
      })
    }
  }

  // Provenance and trigger evals under studio/awesome/.
  const metadataFiles = ['LICENSE', 'NOTICE', 'evals/triggers.json']
  for (const rel of metadataFiles) {
    const sourcePath = join(root, ...rel.split('/'))
    if (!existsSync(sourcePath)) continue
    const data = readFileSync(sourcePath)
    const target = rel.startsWith('evals/') ? `awesome/${rel.slice('evals/'.length)}` : `awesome/${basename(rel)}`
    out.push({
      path: target,
      content: rel.endsWith('.json') ? Buffer.from(normalizeReferenceText(data.toString('utf8')), 'utf8') : data,
      mode: 0o644,
      source: `awesome:${rel}`,
      kind: 'reference-metadata',
      origin: 'upstream',
    })
  }
  const catalogData = {
    schemaVersion: 1,
    upstream: {
      name: 'awesome-gamedev-agent-skills',
      repository: 'https://github.com/gamedev-skills/awesome-gamedev-agent-skills',
      version: '3.1.0+unreleased',
      commit: '1963ef1e45628f2e7ade9acf23ef5f2cb09c0c74',
      license: 'Apache-2.0',
      copyright: 'Copyright 2026 Abhishek Barali and the awesome-gamedev-agent-skills contributors',
    },
    counts: { skills: catalog.filter((entry) => entry.name !== 'router').length, router: 1, total: catalog.length },
    skills: catalog,
  }
  const catalogText = `${JSON.stringify(catalogData, null, 2)}\n`
  out.push({ path: 'awesome/catalog.json', content: Buffer.from(catalogText, 'utf8'), mode: 0o644, source: null, kind: 'reference-catalog', origin: 'generated' })
  const triggers = JSON.parse(readFileSync(join(root, 'evals', 'triggers.json'), 'utf8')) as unknown[]
  const readme = [
    '# awesome-gamedev-agent-skills reference catalog',
    '',
    'This directory carries adapted provenance and routing-evaluation data for the',
    'awesome-gamedev-agent-skills catalog used by DSH Game Studio.',
    '',
    `- Skills: ${catalogData.counts.skills}`,
    '- Router: `router`',
    `- Trigger prompts: ${Array.isArray(triggers) ? triggers.length : 0}`,
    '- Upstream repository: https://github.com/gamedev-skills/awesome-gamedev-agent-skills',
    '',
    'The adapted skills live in `.dsh/skills/<name>/` after workspace initialization.',
    'The trigger prompts in `triggers.json` validate description-based selection coverage',
    'offline with `node .dsh/scripts/game-studio.mjs qa triggers` and can be scored',
    'against a host judge. Upstream install commands, Claude plugin manifests and Codex',
    'UI metadata are intentionally not shipped; DSH serves the skills through its native',
    'skill provider.',
    '',
  ].join('\n')
  out.push({ path: 'awesome/README.md', content: Buffer.from(readme, 'utf8'), mode: 0o644, source: null, kind: 'reference-guide', origin: 'generated' })
  return out
}
