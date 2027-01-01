/**
 * Adapt selected opengame game-production and publishing skills plus offline
 * runtime kits for DSH Game Studio.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { walkFiles } from './lib/fs-tree.js'
import { normalizeReferenceText, parseReferenceFrontmatter, renderReferenceSkill, rewriteBundledScriptPaths, rewriteReferenceDshTokens, type ReferenceOutFile } from './lib/reference-content.js'

const SOURCE_ROOT = 'refers/opengame'

function copySkill(repoRoot: string, sourceRel: string, targetName: string, adaptation: string): ReferenceOutFile[] {
  const root = join(repoRoot, SOURCE_ROOT)
  const dir = join(root, ...sourceRel.split('/'))
  const out: ReferenceOutFile[] = []
  const files = walkFiles(dir)
  const scripts = files.filter((file) => file.startsWith('scripts/')).map((file) => file.slice('scripts/'.length))
  for (const rel of files) {
    if (rel === 'agents/openai.yaml') continue
    const sourceRelFile = `${sourceRel}/${rel}`
    const data = readFileSync(join(root, ...sourceRelFile.split('/')))
    const targetRel = `skills/${targetName}/${rel}`
    if (rel === 'SKILL.md') {
      const parsed = parseReferenceFrontmatter(data.toString('utf8'))
      let body = rewriteReferenceDshTokens(parsed.body)
      body = rewriteBundledScriptPaths(body, targetName, scripts)
      body = `> **DSH adaptation.** ${adaptation}\n\n${body.replace(/^\n+/u, '')}`
      const rendered = renderReferenceSkill(parsed.fields, body, targetName)
      out.push({ path: targetRel, content: Buffer.from(normalizeReferenceText(rendered), 'utf8'), mode: 0o644, source: `opengame:${sourceRelFile}`, kind: 'skill', origin: 'adapted' })
    } else if (rel.endsWith('.md')) {
      const body = rewriteReferenceDshTokens(data.toString('utf8'))
      out.push({ path: targetRel, content: Buffer.from(normalizeReferenceText(body), 'utf8'), mode: 0o644, source: `opengame:${sourceRelFile}`, kind: 'skill', origin: 'adapted' })
    } else {
      out.push({ path: targetRel, content: data, mode: rel.startsWith('scripts/') ? 0o755 : 0o644, source: `opengame:${sourceRelFile}`, kind: 'skill', origin: 'upstream' })
    }
  }
  return out
}

function copyKits(repoRoot: string): ReferenceOutFile[] {
  const root = join(repoRoot, SOURCE_ROOT, 'templates', 'game-kits')
  const out: ReferenceOutFile[] = []
  const kitDirs = [
    ['vendor', 'vendor'],
    ['arcade-2d/kits', 'arcade-2d/kits'],
  ] as const
  for (const [sourceDir, targetDir] of kitDirs) {
    const dir = join(root, ...sourceDir.split('/'))
    if (!existsSync(dir)) continue
    for (const rel of walkFiles(dir)) {
      const data = readFileSync(join(dir, ...rel.split('/')))
      out.push({
        path: `kits/opengame/${targetDir}/${rel}`,
        content: data,
        mode: /\.(?:mjs|js|sh)$/u.test(rel) ? 0o755 : 0o644,
        source: `opengame:templates/game-kits/${sourceDir}/${rel}`,
        kind: 'runtime-kit',
        origin: 'upstream',
      })
    }
  }
  return out
}

export function buildOpengameAssets(repoRoot: string): ReferenceOutFile[] {
  const root = join(repoRoot, SOURCE_ROOT)
  if (!existsSync(join(root, 'skills-v2', 'game', 'SKILL.md'))) throw new Error(`port-opengame: reference checkout not found at ${SOURCE_ROOT}`)
  const out: ReferenceOutFile[] = []
  out.push(...copySkill(
    repoRoot,
    'skills-v2/game',
    'opengame-game',
    'This skill adapts opengame\'s playable browser-game workflow to native DSH tools. There is no OpenGame MCP host or paid media gateway in DSH: use the DSH read/write/edit/bash/web tools, procedural art or user-supplied assets, and run verification with `node .dsh/scripts/game-studio.mjs game check <game-dir>` and `game provenance <game-dir>`. The `window.__omGame` self-test hook and tiered references remain the contract.',
  ))
  out.push(...copySkill(
    repoRoot,
    'skills-v2/publish',
    'opengame-publish',
    'This skill adapts opengame\'s browser-game publishing guidance to DSH. There is no automatic market or channel publish tool: export or copy the verified build, isolate channel adapters, and hand off manual portal steps honestly. Ask before publishing or spending. Verify first with `node .dsh/scripts/game-studio.mjs game check <game-dir>` and `game provenance <game-dir>`.',
  ))
  out.push(...copyKits(repoRoot))
  for (const rel of ['LICENSE']) {
    const source = join(root, ...rel.split('/'))
    if (!existsSync(source)) continue
    const target = rel === 'LICENSE' ? 'opengame/LICENSE' : `opengame/${rel}`
    out.push({ path: target, content: readFileSync(source), mode: 0o644, source: `opengame:${rel}`, kind: 'reference-metadata', origin: 'upstream' })
  }
  const catalog = {
    schemaVersion: 1,
    upstream: {
      name: 'opengame',
      repository: 'https://github.com/nexu-io/opengame',
      version: '0.0.1',
      commit: '8b497f8fa76efedcfa763bd20bb793b12366e5a9',
      license: 'Apache-2.0',
      copyright: 'Copyright 2026 the opengame contributors',
    },
    skills: [
      { name: 'opengame-game', source: 'skills-v2/game', references: walkFiles(join(root, 'skills-v2', 'game', 'references')).length },
      { name: 'opengame-publish', source: 'skills-v2/publish', references: walkFiles(join(root, 'skills-v2', 'publish', 'references')).length },
    ],
    kits: ['vendor', 'arcade-2d/kits'],
  }
  out.push({ path: 'opengame/catalog.json', content: Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`, 'utf8'), mode: 0o644, source: null, kind: 'reference-catalog', origin: 'generated' })
  return out
}
