import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { runGameCli } from '../src/game/cli.js'
import { validateTriggerEvals } from '../src/qa/triggers.js'
import { runQaCli } from '../src/qa/index.js'
import { initializeWorkspace } from '../src/workspace/init.js'
import { parseSkillDocument } from '../src/skills/frontmatter.js'
import { loadUpstreamLock, REFERENCE_METADATA } from '../scripts/lib/upstream-meta.js'

const REPO = resolve(import.meta.dirname, '..')
const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function read(rel: string): string {
  return readFileSync(join(REPO, rel), 'utf8')
}

function invokeGame(argv: readonly string[], cwd = REPO): { code: number; out: string; err: string } {
  let out = ''
  let err = ''
  const code = runGameCli(argv, { cwd, stdout: (text) => { out += text }, stderr: (text) => { err += text } })
  return { code, out, err }
}

function gameFixture(): string {
  const root = temp('dsh-ref-game-')
  mkdirSync(join(root, 'assets'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><script src="./game.js"></script></body></html>\n')
  writeFileSync(join(root, 'style.css'), 'body { margin: 0; }\n')
  writeFileSync(join(root, 'game.js'), 'window.__omGame = { getState() { return {}; }, getStats() { return {}; }, sendAction() {}, runSelfTests() { return { boot: { pass: true } }; } };\n')
  writeFileSync(join(root, 'assets', 'cover.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))
  writeFileSync(join(root, 'game.json'), JSON.stringify({ title: 'Fixture', status: 'ready' }))
  writeFileSync(join(root, 'tuning.json'), JSON.stringify({ speed: 3, jump: { default: 8, min: 4, max: 12 } }))
  return root
}

describe('multi-reference catalog integration', () => {
  it('pins all three reference projects and records them in manifest and lock', () => {
    const manifest = JSON.parse(read('studio/runtime-manifest.json')) as { counts: Record<string, number>; references: Array<{ name: string; commit: string }> }
    assert.equal(manifest.counts.skills, 163)
    assert.equal(manifest.counts.skillFiles, 485)
    assert.equal(manifest.references.length, 2)
    assert.deepEqual(manifest.references.map((entry) => entry.name), ['awesome-gamedev-agent-skills', 'opengame'])
    const lock = loadUpstreamLock(REPO)
    assert.deepEqual(lock.references, REFERENCE_METADATA)
    assert.equal(REFERENCE_METADATA.every((entry) => entry.license === 'Apache-2.0'), true)
  })

  it('ships adapted router, game-loop, playtest, opengame skills and runtime kits', () => {
    for (const skill of ['router', 'game-loop', 'web-game-playtest', 'game-visuals', 'game-feel', 'create-game-assets', 'save-systems', 'godot-gdscript', 'unity-csharp-scripting', 'unreal-blueprints', 'phaser-core', 'opengame-game', 'opengame-publish']) {
      const path = join(REPO, 'studio/skills', skill, 'SKILL.md')
      assert.ok(existsSync(path), `missing skill ${skill}`)
      const parsed = parseSkillDocument(readFileSync(path, 'utf8'))
      assert.equal(parsed.ok, true, `invalid skill ${skill}`)
      if (parsed.ok) assert.ok(parsed.frontmatter.description.length > 10)
    }
    assert.ok(read('studio/skills/router/SKILL.md').includes('godot-2d-movement'))
    assert.ok(read('studio/skills/game-loop/SKILL.md').includes('.dsh/skills/game-loop/scripts/game_loop.mjs'))
    assert.ok(read('studio/skills/web-game-playtest/SKILL.md').includes('.dsh/skills/web-game-playtest/scripts/playtest.mjs'))
    assert.ok(existsSync(join(REPO, 'studio/skills/game-loop/scripts/game_loop.mjs')))
    assert.ok(existsSync(join(REPO, 'studio/skills/web-game-playtest/scripts/playtest.mjs')))
    assert.ok(existsSync(join(REPO, 'studio/skills/godot-nodes-scenes/scripts/check_godot_project.py')))
    assert.ok(existsSync(join(REPO, 'studio/kits/opengame/vendor/GameFeel.js')))
    assert.ok(existsSync(join(REPO, 'studio/kits/opengame/arcade-2d/kits/OneHandInput.js')))
    assert.equal(existsSync(join(REPO, 'studio/skills/opengame-game/agents/openai.yaml')), false)
    assert.equal(read('studio/skills/opengame-game/SKILL.md').includes('OpenGame MCP host'), true)
    assert.ok(read('studio/awesome/catalog.json').includes('godot-gdscript'))
    assert.ok(read('studio/opengame/catalog.json').includes('opengame-game'))
    assert.ok(read('studio/docs/skills-reference.md').includes('/router'))
    assert.ok(read('studio/docs/skills-reference.md').includes('/opengame-game'))
  })

  it('ports the Game Loop helper to Node and runs its help', () => {
    const result = spawnSync(process.execPath, [join(REPO, 'studio/skills/game-loop/scripts/game_loop.mjs'), '--help'], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /game-loop/u)
    assert.equal(read('studio/skills/game-loop/references/checkpoints.md').includes('python3'), false)
    const guide = read('studio/skills/game-loop/references/checkpoints.md')
    assert.ok(guide.includes('.game-loop/runs/run-01'))
    assert.ok(guide.includes('mkdir -p .game-loop/runs'))
    assert.equal(/\b(?:start|keep|discard|finish|export|status) run-\d+/u.test(guide), false)
  })

  it('rewrites cross-skill Godot helper paths to project-root-resolvable paths', () => {
    for (const skill of ['godot-2d-movement', 'godot-csharp', 'godot-gdscript', 'godot-physics']) {
      const text = read(`studio/skills/${skill}/SKILL.md`)
      assert.ok(text.includes('.dsh/skills/godot-nodes-scenes/scripts/check_godot_project.py'), skill)
      assert.equal(text.includes('../godot-nodes-scenes/scripts/check_godot_project.py'), false, skill)
      assert.equal(/`scripts\/check_godot_project\.py/u.test(text), false, skill)
    }
    const awesomeReadme = read('studio/awesome/README.md')
    assert.equal(awesomeReadme.includes('qa triggers --check'), false)
    assert.ok(awesomeReadme.includes('qa triggers'))
    const godotMovement = read('studio/skills/godot-2d-movement/SKILL.md')
    assert.ok(godotMovement.includes('relative to the project root'))
    assert.equal(godotMovement.includes("relative to this skill's folder"), false)
  })

  it('validates all 412 adapted trigger prompts and coverage', () => {
    const report = validateTriggerEvals(REPO, 'studio')
    assert.equal(report.ok, true, report.issues.join('; '))
    assert.equal(report.total, 412)
    assert.equal(report.skills, 82)
    assert.deepEqual(report.counts, { should: 258, 'near-miss': 94, combo: 37, none: 23 })
    const root = temp('dsh-triggers-bad-')
    mkdirSync(join(root, 'studio'), { recursive: true })
    cpSync(join(REPO, 'studio/awesome'), join(root, 'studio/awesome'), { recursive: true })
    cpSync(join(REPO, 'studio/skills'), join(root, 'studio/skills'), { recursive: true })
    const triggers = JSON.parse(readFileSync(join(root, 'studio/awesome/triggers.json'), 'utf8')) as Array<{ id: string }>
    writeFileSync(join(root, 'studio/awesome/triggers.json'), JSON.stringify(triggers.filter((entry) => !entry.id.startsWith('ai-behavior-trees-utility-ai.'))))
    const broken = validateTriggerEvals(root, 'studio')
    assert.equal(broken.ok, false)
    assert.ok(broken.issues.some((issue) => issue.includes('should prompts')))
    assert.ok(broken.issues.some((issue) => issue.includes('near-miss prompt')))
  })

  it('serves qa triggers through the CLI in package and workspace scopes', () => {
    let out = ''
    let err = ''
    const code = runQaCli(['qa', 'triggers', '--scope', 'package', '--json'], {
      packageRoot: REPO, cwd: REPO,
      stdout: (text) => { out += text }, stderr: (text) => { err += text },
    })
    assert.equal(code, 0, err)
    const report = JSON.parse(out) as { ok: boolean; total: number }
    assert.equal(report.ok, true)
    assert.equal(report.total, 412)
    const target = temp('dsh-triggers-workspace-')
    initializeWorkspace({ target, packageRoot: REPO })
    out = ''
    err = ''
    const workspace = runQaCli(['qa', 'triggers', '--scope', 'workspace', '--json'], {
      packageRoot: REPO, cwd: target,
      stdout: (text) => { out += text }, stderr: (text) => { err += text },
    })
    assert.equal(workspace, 0, err)
    assert.equal((JSON.parse(out) as { ok: boolean }).ok, true)
  })
})

describe('native game verification CLI', () => {
  it('checks a passing browser game and writes/verifies provenance', () => {
    const root = gameFixture()
    const check = invokeGame(['check', root, '--strict', '--json'])
    assert.equal(check.code, 0, check.err + check.out)
    const report = JSON.parse(check.out) as { ok: boolean; issues: Array<{ code: string }> }
    assert.equal(report.ok, true)
    assert.deepEqual(report.issues, [])
    const written = invokeGame(['provenance', root, '--write', '--json'])
    assert.equal(written.code, 0, written.err)
    const provenance = JSON.parse(written.out) as { ok: boolean; files: Array<{ path: string }> }
    assert.equal(provenance.ok, true)
    assert.ok(provenance.files.some((entry) => entry.path === 'index.html'))
    assert.ok(existsSync(join(root, 'provenance.json')))
    const verified = invokeGame(['provenance', root, '--json'])
    assert.equal(verified.code, 0, verified.err)
    writeFileSync(join(root, 'game.js'), 'window.__omGame = {};\n')
    const changed = invokeGame(['provenance', root, '--json'])
    assert.equal(changed.code, 1)
    assert.ok((JSON.parse(changed.out) as { issues: Array<{ code: string }> }).issues.some((issue) => issue.code === 'PROV001'))
  })

  it('reports external dependency and ad SDK findings through the CLI', () => {
    const root = gameFixture()
    writeFileSync(join(root, 'index.html'), '<!doctype html><html><head><script src="https://cdn.example.test/game.js"></script></head><body></body></html>\n')
    writeFileSync(join(root, 'game.js'), 'wx.createRewardedVideoAd({});\n')
    const result = invokeGame(['check', root, '--json'])
    assert.equal(result.code, 1)
    const report = JSON.parse(result.out) as { ok: boolean; issues: Array<{ code: string }> }
    assert.equal(report.ok, false)
    const codes = report.issues.map((issue) => issue.code)
    assert.ok(codes.includes('OFFLINE001'))
    assert.ok(codes.includes('AD001'))
    const madeUp = invokeGame(['check', '--bogus'])
    assert.equal(madeUp.code, 2)
    assert.match(madeUp.err, /bogus/u)
  })
})
