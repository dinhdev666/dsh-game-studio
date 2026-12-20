import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import type { Logger, SkillCandidate } from '../src/dsh.js'
import { createStudioSkillProvider, runtimePreamble, STUDIO_SKILL_RANK } from '../src/skills/provider.js'
import { parseSkillDocument, readFrontmatterPrefix, type FrontmatterReader } from '../src/skills/frontmatter.js'
import { isReadonlyArray, useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function fixture(): { root: string; skills: string } {
  const root = temporary.temp('dsh-game-studio-provider-')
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

  it('decodes quoted scalars only through the matching closing quote', () => {
    const double = parseSkillDocument('---\nname: sample\ndescription: "Hello world" # note\n---\nBody\n')
    assert.equal(double.ok, true)
    if (double.ok) assert.equal(double.frontmatter.description, 'Hello world')

    const single = parseSkillDocument("---\nname: sample\ndescription: 'It''s fine' # note\n---\nBody\n")
    assert.equal(single.ok, true)
    if (single.ok) assert.equal(single.frontmatter.description, "It's fine")

    const escaped = parseSkillDocument('---\nname: sample\ndescription: "A \\"quoted\\" value" # note\n---\nBody\n')
    assert.equal(escaped.ok, true)
    if (escaped.ok) assert.equal(escaped.frontmatter.description, 'A "quoted" value')
  })

  it('reads only the frontmatter prefix for catalog listing', async () => {
    const header = '---\nname: huge\ndescription: "Large body"\n---\n'
    const source = `${header}${'x'.repeat(100_000)}`
    let reads = 0
    const reader: FrontmatterReader = {
      async read(buffer, offset, length) {
        reads += 1
        const chunk = Buffer.from(source.slice(0, length), 'utf8')
        buffer.set(chunk, offset)
        return { bytesRead: chunk.byteLength }
      },
    }
    const prefix = await readFrontmatterPrefix(reader)
    assert.equal(reads, 1)
    assert.equal(prefix, header)
    assert.doesNotMatch(prefix, /xxxx/iu)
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
    assert.equal(isReadonlyArray(listed), false)
    if (isReadonlyArray(listed)) return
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
    assert.ok(!isReadonlyArray(listed))
    if (isReadonlyArray(listed)) return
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
    const root = temporary.temp('dsh-game-studio-missing-')
    const provider = createStudioSkillProvider({ skillsDir: join(root, 'studio', 'skills'), packageRoot: root })
    assert.deepEqual(await provider.list({}), { candidates: [], complete: false })
  })

  it('reports an incomplete catalog when one skill file cannot be read', async () => {
    const { root, skills } = fixture()
    mkdirSync(join(skills, 'broken', 'SKILL.md'), { recursive: true })
    const warnings: string[] = []
    const logger: Logger = { info: () => {}, warn: (message) => warnings.push(message), error: () => {} }
    const provider = createStudioSkillProvider({ skillsDir: skills, packageRoot: root, logger })
    const listed = await provider.list({})
    assert.ok(!isReadonlyArray(listed))
    if (isReadonlyArray(listed)) return
    assert.equal(listed.complete, false)
    assert.deepEqual(listed.candidates.map((entry) => entry.name), ['alpha', 'beta'])
    assert.ok(warnings.some((line) => line.includes('broken') && /cannot read|failed/u.test(line)))
  })

  it('does not list a skill whose body is empty', async () => {
    const { root, skills } = fixture()
    mkdirSync(join(skills, 'empty'), { recursive: true })
    writeFileSync(join(skills, 'empty', 'SKILL.md'), '---\nname: empty\ndescription: "No body."\n---\n')
    mkdirSync(join(skills, 'whitespace'), { recursive: true })
    writeFileSync(join(skills, 'whitespace', 'SKILL.md'), '---\nname: whitespace\ndescription: "Whitespace only."\n---\n \n\t\n')
    const warnings: string[] = []
    const provider = createStudioSkillProvider({
      skillsDir: skills,
      packageRoot: root,
      logger: { info: () => {}, warn: (message) => warnings.push(message), error: () => {} },
    })
    const listed = await provider.list({})
    assert.ok(!isReadonlyArray(listed))
    if (isReadonlyArray(listed)) return
    assert.deepEqual(listed.candidates.map((entry) => entry.name), ['alpha', 'beta'])
    assert.equal(listed.complete, true)
    assert.ok(warnings.some((line) => line.includes('empty') && /body/u.test(line)))
    assert.ok(warnings.some((line) => line.includes('whitespace') && /body/u.test(line)))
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
