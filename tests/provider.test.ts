import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import type { Logger, SkillCandidate } from '../src/dsh.js'
import { createStudioSkillProvider, runtimePreamble, STUDIO_SKILL_RANK } from '../src/skills/provider.js'
import { parseSkillDocument } from '../src/skills/frontmatter.js'

const temporary: string[] = []
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fixture(): { root: string; skills: string } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-game-studio-provider-'))
  temporary.push(root)
  const skills = join(root, 'studio', 'skills')
  mkdirSync(join(skills, 'alpha'), { recursive: true })
  mkdirSync(join(skills, 'beta'), { recursive: true })
  mkdirSync(join(skills, 'invalid'), { recursive: true })
  writeFileSync(join(skills, 'alpha', 'SKILL.md'), [
    '---',
    'name: alpha',
    'description: "First packaged skill."',
    'user-invocable: true',
    '---',
    '',
    '# Alpha',
    '',
    'Body of alpha.',
    '',
  ].join('\n'))
  writeFileSync(join(skills, 'beta', 'SKILL.md'), [
    '---',
    'name: beta',
    'description: Second packaged skill.',
    'whenToUse: When testing private skills',
    'disable-model-invocation: true',
    'user-invocable: false',
    '---',
    '',
    'Body of beta.',
    '',
  ].join('\n'))
  writeFileSync(join(skills, 'invalid', 'SKILL.md'), '---\nname: Invalid Name\ndescription: nope\n---\nBody\n')
  return { root, skills }
}

describe('packaged skill frontmatter', () => {
  it('accepts quoted descriptions and rejects malformed names', () => {
    const valid = parseSkillDocument('---\nname: sample\ndescription: "A colon: and a \\"quote\\""\n---\nBody\n')
    assert.equal(valid.ok, true)
    if (valid.ok) assert.equal(valid.frontmatter.description, 'A colon: and a "quote"')
    const invalid = parseSkillDocument('---\nname: Not Valid\ndescription: x\n---\nBody\n')
    assert.equal(invalid.ok, false)
  })
})

describe('native studio skill provider', () => {
  it('lists sorted valid skills with DSH invocation policy and rank', async () => {
    const { root, skills } = fixture()
    const warnings: string[] = []
    const logger: Logger = { info: () => {}, warn: (message) => warnings.push(message), error: () => {} }
    const provider = createStudioSkillProvider({ skillsDir: skills, packageRoot: root, logger })
    assert.equal(provider.name, 'dsh-game-studio')
    const listed = await provider.list({})
    assert.equal(Array.isArray(listed), false)
    if (Array.isArray(listed)) return
    assert.equal(listed.complete, true)
    assert.deepEqual(listed.candidates.map((entry) => entry.name), ['alpha', 'beta'])
    const alpha = listed.candidates[0]
    const beta = listed.candidates[1]
    assert.ok(alpha !== undefined && beta !== undefined)
    assert.equal(alpha.rank, STUDIO_SKILL_RANK)
    assert.deepEqual(alpha.invocation, { modelInvocable: true, userInvocable: true })
    assert.deepEqual(beta.invocation, { modelInvocable: false, userInvocable: false })
    assert.equal(beta.whenToUse, 'When testing private skills')
    assert.equal(alpha.source, 'custom')
    assert.equal(alpha.resourceBase?.kind, 'directory')
    assert.ok(warnings.some((line) => line.includes('invalid skill name')))
  })

  it('loads the full body on demand with a packaged runtime preamble', async () => {
    const { root, skills } = fixture()
    const provider = createStudioSkillProvider({ skillsDir: skills, packageRoot: root })
    const listed = await provider.list({})
    assert.ok(!Array.isArray(listed))
    if (Array.isArray(listed)) return
    const candidate = listed.candidates.find((entry) => entry.name === 'alpha')
    assert.ok(candidate !== undefined)
    const loaded = await provider.get(candidate, {})
    assert.ok(loaded !== undefined)
    assert.equal(loaded.content, `${runtimePreamble(root, 'alpha')}\n\n# Alpha\n\nBody of alpha.\n`)
    assert.match(loaded.content, /init --target \./u)
    assert.match(loaded.content, /dist\/cli\.js/u)
    assert.doesNotMatch(loaded.content, /^---/u)
  })

  it('reports an incomplete catalog for an unreadable root', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-game-studio-missing-'))
    temporary.push(root)
    const provider = createStudioSkillProvider({ skillsDir: join(root, 'studio', 'skills'), packageRoot: root })
    assert.deepEqual(await provider.list({}), { candidates: [], complete: false })
  })

  it('honors aborts and rejects locators outside the packaged skills root', async () => {
    const { root, skills } = fixture()
    const provider = createStudioSkillProvider({ skillsDir: skills, packageRoot: root })
    const controller = new AbortController()
    controller.abort()
    assert.deepEqual(await provider.list({ signal: controller.signal }), { candidates: [], complete: false })
    const forged = {
      name: 'escape',
      description: 'escape',
      invocation: { modelInvocable: true, userInvocable: true },
      source: 'custom',
      provider: 'dsh-game-studio',
      rank: 1,
      locator: { directory: root, path: join(root, 'SKILL.md') },
    } satisfies SkillCandidate
    assert.equal(await provider.get(forged, {}), undefined)
  })
})
