import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import {
  compileRuleGlob,
  expandBraces,
  findGitSafetyViolation,
  formatRuleAdvisory,
  matchesRuleGlob,
  parseRuleDocument,
  registerStudioHooks,
  STUDIO_HOOK_CAPABILITIES,
  type HookAgentLike,
  type HookContentBlock,
  type HookListener,
  type HookPostToolDecision,
  type HookPreToolDecision,
  type HookToolExecutionLike,
  type HookToolResultLike,
  type HooksHost,
  type PromptContextContribution,
} from '../src/hooks/index.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function tempProject(prefix = 'dsh-game-studio-hooks-'): string {
  return temporary.temp(prefix)
}

function put(root: string, relativePath: string, content: string): string {
  const target = join(root, relativePath)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, content, 'utf8')
  return target
}

interface FixtureOptions {
  readonly initialized?: boolean
  readonly marker?: string
  readonly rules?: Readonly<Record<string, string>>
  readonly gitBranch?: string
}

function project(options: FixtureOptions = {}): string {
  const root = tempProject()
  if (options.initialized !== false) {
    put(root, '.dsh/game-studio.json', options.marker ?? JSON.stringify({ name: 'dsh-game-studio', schemaVersion: 1, version: '1.3.0' }))
  }
  for (const [name, content] of Object.entries(options.rules ?? {})) put(root, `.dsh/rules/${name}`, content)
  if (options.gitBranch !== undefined) put(root, '.git/HEAD', `ref: refs/heads/${options.gitBranch}\n`)
  return root
}

function rule(paths: readonly string[], body: string): string {
  return ['---', 'paths:', ...paths.map(pattern => `  - "${pattern}"`), '---', '', ...body.split('\n'), ''].join('\n')
}

interface Registration {
  readonly event: string
  readonly listener: HookListener
  active: boolean
}

interface FakeHost {
  readonly host: HooksHost
  readonly registrations: Registration[]
  readonly prompts: PromptContextContribution[]
  readonly warnings: string[]
  promptDisposed: number
}

interface FakeHostOptions {
  readonly withWorkingDirectory?: boolean
  readonly workingDirectoryGet?: (session: unknown) => string | undefined
  readonly withSystemPrompt?: boolean
  readonly contextOrder?: number
}

function fakeHost(options: FakeHostOptions = {}): FakeHost {
  const registrations: Registration[] = []
  const prompts: PromptContextContribution[] = []
  const warnings: string[] = []
  const state: FakeHost = {
    host: undefined as unknown as HooksHost,
    registrations,
    prompts,
    warnings,
    promptDisposed: 0,
  }
  const getCwd = options.workingDirectoryGet ?? ((session: unknown) => {
    const record = session as { header?: { cwd?: string } } | undefined
    return record?.header?.cwd
  })
  const systemPrompt = options.withSystemPrompt === true
    ? {
        context(contribution: PromptContextContribution): () => void {
          prompts.push(contribution)
          return () => { state.promptDisposed += 1 }
        },
        getContextOrder: (_name: string): number => options.contextOrder ?? 100,
      }
    : undefined
  ;(state as { host: HooksHost }).host = {
    on(event: string, listener: HookListener): () => void {
      const registration: Registration = { event, listener, active: true }
      registrations.push(registration)
      return () => { registration.active = false }
    },
    logger: { warn: (message: string) => { warnings.push(message) } },
    ...(options.withWorkingDirectory === false ? {} : { workingDirectory: { get: getCwd } }),
    ...(systemPrompt === undefined ? {} : { systemPrompt }),
  }
  return state
}

function activeListener(fake: FakeHost, event: string): HookListener {
  const registration = fake.registrations.find(item => item.event === event && item.active)
  assert.ok(registration, `expected active listener for ${event}`)
  return registration!.listener
}

function fakeAgent(root: string, id = 'session-1'): HookAgentLike {
  return { id, session: { id, header: { cwd: root } } }
}

function call(agent: HookAgentLike, name: string, args: unknown): HookToolExecutionLike {
  return { name, arguments: args, agent, signal: new AbortController().signal }
}

function success(value: unknown, content: HookContentBlock[]): HookToolResultLike {
  return { isError: false, value, content }
}

async function runPre(
  fake: FakeHost,
  exec: HookToolExecutionLike,
  downstream: HookPreToolDecision = { kind: 'allow' },
): Promise<{ decision: HookPreToolDecision; nextCalls: number }> {
  let nextCalls = 0
  const listener = activeListener(fake, 'tools/pre-execute') as (exec: unknown, next: () => Promise<HookPreToolDecision>) => Promise<HookPreToolDecision>
  const decision = await listener(exec, async () => {
    nextCalls += 1
    return downstream
  })
  return { decision, nextCalls }
}

async function runPost(
  fake: FakeHost,
  exec: HookToolExecutionLike,
  result: HookToolResultLike,
  downstream: HookPostToolDecision = { kind: 'accept' },
): Promise<{ decision: HookPostToolDecision; nextCalls: number }> {
  let nextCalls = 0
  const listener = activeListener(fake, 'tools/post-execute') as (
    exec: unknown,
    result: unknown,
    next: () => Promise<HookPostToolDecision>,
  ) => Promise<HookPostToolDecision>
  const decision = await listener(exec, result, async () => {
    nextCalls += 1
    return downstream
  })
  return { decision, nextCalls }
}

function appendedText(decision: HookPostToolDecision): string {
  assert.equal(decision.kind, 'accept')
  const content = decision.kind === 'accept' ? decision.content ?? [] : []
  const last = content[content.length - 1]
  assert.equal(last?.type, 'text')
  return last?.text ?? ''
}

describe('studio path-scoped rule parsing and matching', () => {
  it('reads block, inline, comment, and scalar paths from frontmatter', () => {
    const block = parseRuleDocument([
      '---',
      'description: ignored',
      'paths:',
      '  - "src/gameplay/**" # gameplay',
      "  - 'src/ai/**'",
      '  - Assets/**/{AI,Ai,ai}/**/*.cs',
      '---',
      '',
      '# Gameplay rules',
      'Use data files.',
    ].join('\n'))
    assert.deepEqual(block?.patterns, ['src/gameplay/**', 'src/ai/**', 'Assets/**/{AI,Ai,ai}/**/*.cs'])
    assert.equal(block?.body, '# Gameplay rules\nUse data files.')

    const inline = parseRuleDocument('---\npaths: ["src/**", \'lib/*.ts\', "a,b.ts"]\n---\nInline body\n')
    assert.deepEqual(inline?.patterns, ['src/**', 'lib/*.ts', 'a,b.ts'])
    assert.equal(inline?.body, 'Inline body')

    const scalar = parseRuleDocument('\uFEFF---\r\npaths: "docs/**/*.md"\r\n---\r\nScalar body\r\n')
    assert.deepEqual(scalar?.patterns, ['docs/**/*.md'])
    assert.equal(scalar?.body, 'Scalar body')

    assert.equal(parseRuleDocument('# no frontmatter\npaths: ["src/**"]\n'), undefined)
  })

  it('matches star, globstar, brace alternatives, and nested brace groups', () => {
    assert.equal(matchesRuleGlob('src/gameplay/**', 'src/gameplay/player.ts'), true)
    assert.equal(matchesRuleGlob('src/gameplay/**', 'src/gameplay/core/combat/damage.ts'), true)
    assert.equal(matchesRuleGlob('src/gameplay/**', 'src/gameplayx/player.ts'), false)
    assert.equal(matchesRuleGlob('assets/data/**/*.json', 'assets/data/config.json'), true)
    assert.equal(matchesRuleGlob('assets/data/**/*.json', 'assets/data/units/hero.json'), true)
    assert.equal(matchesRuleGlob('assets/data/**/*.json', 'assets/data/units/hero.ts'), false)
    assert.equal(matchesRuleGlob('**/*.gdshader', 'shaders/water.gdshader'), true)
    assert.equal(matchesRuleGlob('**/*.gdshader', 'water.gdshader'), true)
    assert.equal(matchesRuleGlob('**/*.gdshader', 'shaders/water.gdshader.txt'), false)
    assert.equal(matchesRuleGlob('*.md', 'README.md'), true)
    assert.equal(matchesRuleGlob('*.md', 'docs/README.md'), false)

    const unity = 'Assets/**/{AI,Ai,ai}/**/*.cs'
    assert.equal(matchesRuleGlob(unity, 'Assets/AI/Brain.cs'), true)
    assert.equal(matchesRuleGlob(unity, 'Assets/Scripts/ai/Combat/Brain.cs'), true)
    assert.equal(matchesRuleGlob(unity, 'Assets/Scripts/Core/AI.cs'), false)

    const cpp = 'Source/**/{Gameplay,gameplay}/**/*.{h,cpp}'
    assert.equal(matchesRuleGlob(cpp, 'Source/Gameplay/Actor.cpp'), true)
    assert.equal(matchesRuleGlob(cpp, 'Source/Game/Gameplay/AI/Brain.h'), true)
    assert.equal(matchesRuleGlob(cpp, 'Source/Game/Gameplay/AI/Brain.hpp'), false)

    assert.deepEqual(expandBraces('src/**/*.{test,spec}.{ts,tsx}'), [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'src/**/*.spec.ts',
      'src/**/*.spec.tsx',
    ])
    assert.equal(compileRuleGlob('src/{a,{b,c}}/*.ts').test('src/b/x.ts'), true)
    assert.equal(compileRuleGlob('src/{a,{b,c}}/*.ts').test('src/d/x.ts'), false)
  })
})

describe('rule advisories after file edits', () => {
  it('appends matching rule text without changing the original model-visible result', async () => {
    const root = project({
      rules: {
        'gameplay-code.md': rule(['src/gameplay/**'], 'ALL gameplay values must come from data files.'),
        'data-files.md': rule(['assets/data/**/*.json'], 'All data JSON files must be valid.'),
      },
    })
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const file = join(root, 'src/gameplay/player.ts')
    const originalContent: HookContentBlock[] = [{ type: 'text', text: `<path>${file}</path>\n<content>\nCreated file\n</content>` }]
    const result = success({ path: file, operation: 'create', before: null, after: 'x' }, originalContent)
    Object.freeze(originalContent)
    Object.freeze(originalContent[0])
    Object.freeze(result)
    const exec = call(fakeAgent(root), 'write', { file_path: file, content: 'x' })

    const { decision, nextCalls } = await runPost(fake, exec, result)
    assert.equal(nextCalls, 1)
    assert.equal(decision.kind, 'accept')
    if (decision.kind !== 'accept') return
    assert.equal(decision.content?.length, 2)
    assert.deepEqual(decision.content?.[0], originalContent[0])
    assert.equal(originalContent.length, 1)
    const text = appendedText(decision)
    assert.match(text, /<game-studio-rule-advisory>/)
    assert.match(text, /\.dsh\/rules\/gameplay-code\.md/)
    assert.match(text, /Changed files: src\/gameplay\/player\.ts/)
    assert.match(text, /ALL gameplay values must come from data files\./)
    assert.doesNotMatch(text, /All data JSON files must be valid\./)
  })

  it('uses canonical result paths for edit and deduplicates rules and files across apply_patch', async () => {
    const root = project({
      rules: {
        'gameplay-code.md': rule(['src/gameplay/**'], 'Gameplay body.'),
        'data-files.md': rule(['assets/data/**/*.json', 'data/**/*.json'], 'Data body.'),
        'all-code.md': rule(['**/*.ts'], 'All TypeScript body.'),
      },
    })
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const agent = fakeAgent(root)
    const gameplay = join(root, 'src/gameplay/player.ts')
    const data = join(root, 'assets/data/units.json')
    const other = join(root, 'README.md')
    const outside = join(tempProject('dsh-game-studio-outside-'), 'src/gameplay/outside.ts')

    const edit = await runPost(
      fake,
      call(agent, 'edit', { file_path: 'src/gameplay/player.ts', old_string: 'a', new_string: 'b' }),
      success({ path: gameplay, before: 'a', after: 'b' }, [{ type: 'text', text: 'The file has been updated successfully.' }]),
    )
    const editText = appendedText(edit.decision)
    assert.match(editText, /gameplay-code\.md[\s\S]*src\/gameplay\/player\.ts/)
    assert.match(editText, /all-code\.md[\s\S]*src\/gameplay\/player\.ts/)
    assert.doesNotMatch(editText, /data-files\.md/)

    const patch = await runPost(
      fake,
      call(agent, 'apply_patch', { input: '*** Begin Patch\n*** Update File: src/ignored.ts\n*** End Patch' }),
      success({
        phase: 'commit',
        affectedPaths: [gameplay, data, gameplay, outside, other],
        operations: [
          { status: 'completed', changes: [{ path: gameplay }, { path: data }, { path: gameplay }] },
          { status: 'skipped', changes: [{ path: other }] },
        ],
      }, [{ type: 'text', text: 'Success. Updated the following files:\nM src/gameplay/player.ts' }]),
    )
    const patchText = appendedText(patch.decision)
    assert.equal((patchText.match(/Rule: \.dsh\/rules\/gameplay-code\.md/g) ?? []).length, 1)
    assert.equal((patchText.match(/Rule: \.dsh\/rules\/data-files\.md/g) ?? []).length, 1)
    assert.equal((patchText.match(/Rule: \.dsh\/rules\/all-code\.md/g) ?? []).length, 1)
    assert.match(patchText, /gameplay-code\.md\nChanged files: src\/gameplay\/player\.ts\n/)
    assert.match(patchText, /data-files\.md\nChanged files: assets\/data\/units\.json\n/)
    assert.doesNotMatch(patchText, /outside\.ts/)
    assert.doesNotMatch(patchText, /README\.md/)
    assert.doesNotMatch(patchText, /src\/ignored\.ts/)
  })

  it('handles mutating str_replace_editor calls and ignores view, reads, failures, and unmatched paths', async () => {
    const root = project({ rules: { 'all-ts.md': rule(['**/*.ts'], 'All TS rule.') } })
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const agent = fakeAgent(root)
    const file = join(root, 'src/player.ts')

    const created = await runPost(
      fake,
      call(agent, 'str_replace_editor', { command: 'create', path: file, file_text: 'x' }),
      success(`New file created successfully at: ${file}`, [{ type: 'text', text: `New file created successfully at: ${file}` }]),
    )
    assert.match(appendedText(created.decision), /All TS rule\./)

    const readme = join(root, 'README.md')
    for (const [exec, result] of [
      [call(agent, 'str_replace_editor', { command: 'view', path: file }), success('file view', [{ type: 'text', text: 'file view' }])],
      [call(agent, 'read', { file_path: file }), success({ lines: [] }, [{ type: 'text', text: 'read' }])],
      [call(agent, 'grep', { pattern: 'x', path: file }), success({ matches: [] }, [{ type: 'text', text: 'grep' }])],
      [call(agent, 'write', { file_path: readme, content: 'x' }), success({ path: readme }, [{ type: 'text', text: 'updated' }])],
      [call(agent, 'bash', { command: 'echo hi', description: 'say hi' }), success({ stdout: 'hi' }, [{ type: 'text', text: 'hi' }])],
    ] as const) {
      const { decision, nextCalls } = await runPost(fake, exec, result)
      assert.equal(nextCalls, 1)
      assert.deepEqual(decision, { kind: 'accept' })
    }

    const failed = await runPost(fake, call(agent, 'write', { file_path: file, content: 'x' }), {
      isError: true,
      content: [{ type: 'text', text: 'Error: denied' }],
      error: { message: 'denied' },
    })
    assert.deepEqual(failed.decision, { kind: 'accept' })
  })

  it('preserves downstream content and leaves value replacements and blocks untouched', async () => {
    const root = project({ rules: { 'all-ts.md': rule(['**/*.ts'], 'All TS rule.') } })
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const agent = fakeAgent(root)
    const file = join(root, 'src/player.ts')
    const exec = call(agent, 'write', { file_path: file, content: 'x' })
    const result = success({ path: file }, [{ type: 'text', text: 'original' }])

    const replacedContent: HookPostToolDecision = { kind: 'accept', content: [{ type: 'text', text: 'downstream replacement' }] }
    const enriched = await runPost(fake, exec, result, replacedContent)
    assert.equal(enriched.decision.kind, 'accept')
    if (enriched.decision.kind === 'accept') {
      assert.deepEqual(enriched.decision.content?.[0], { type: 'text', text: 'downstream replacement' })
      assert.match(enriched.decision.content?.[1]?.text ?? '', /All TS rule\./)
    }

    const replacedValue: HookPostToolDecision = { kind: 'accept', value: { path: file } }
    const valueOutcome = await runPost(fake, exec, result, replacedValue)
    assert.equal(valueOutcome.decision, replacedValue)

    const blocked: HookPostToolDecision = { kind: 'block', feedback: [{ type: 'text', text: 'blocked elsewhere' }] }
    const blockedOutcome = await runPost(fake, exec, result, blocked)
    assert.equal(blockedOutcome.decision, blocked)
  })

  it('ignores uninitialized projects and invalid markers, and isolates multiple workspaces', async () => {
    const rulesA = { 'gameplay-code.md': rule(['src/gameplay/**'], 'Workspace A gameplay rule.') }
    const rulesB = { 'gameplay-code.md': rule(['src/gameplay/**'], 'Workspace B gameplay rule.'), 'all.md': rule(['**/*.ts'], 'Workspace B all rule.') }
    const rootA = project({ rules: rulesA })
    const rootB = project({ rules: rulesB })
    const rootUninitialized = project({ initialized: false, rules: { 'all.md': rule(['**/*.ts'], 'Should never appear.') } })
    const rootInvalid = project({ marker: JSON.stringify({ name: 'other-tool', version: '1.0.0' }), rules: { 'all.md': rule(['**/*.ts'], 'Invalid marker rule.') } })
    const cwds = new Map<string, string>([
      ['a', rootA],
      ['b', rootB],
      ['u', rootUninitialized],
      ['i', rootInvalid],
    ])
    const fake = fakeHost({ workingDirectoryGet: session => cwds.get((session as { id?: string }).id ?? '') })
    registerStudioHooks(fake.host)

    const editFor = async (id: string, root: string): Promise<HookPostToolDecision> => {
      const file = join(root, 'src/gameplay/player.ts')
      const { decision } = await runPost(
        fake,
        call(fakeAgent(root, id), 'write', { file_path: file, content: 'x' }),
        success({ path: file }, [{ type: 'text', text: 'updated' }]),
      )
      return decision
    }

    const textA = appendedText(await editFor('a', rootA))
    assert.match(textA, /Workspace A gameplay rule\./)
    assert.doesNotMatch(textA, /Workspace B/)

    const textB = appendedText(await editFor('b', rootB))
    assert.match(textB, /Workspace B gameplay rule\./)
    assert.match(textB, /Workspace B all rule\./)
    assert.doesNotMatch(textB, /Workspace A/)

    for (const [id, root] of [['u', rootUninitialized], ['i', rootInvalid]] as const) {
      const { decision, nextCalls } = await runPost(
        fake,
        call(fakeAgent(root, id), 'write', { file_path: join(root, 'src/player.ts'), content: 'x' }),
        success({ path: join(root, 'src/player.ts') }, [{ type: 'text', text: 'updated' }]),
      )
      assert.equal(nextCalls, 1)
      assert.deepEqual(decision, { kind: 'accept' })
    }
  })
})

describe('shell and git safety guard', () => {
  const safeCommitCommands = [
    'git status',
    'git commit -m "normal message"',
    'git commit -am "allow"',
    'git commit -m "--no-verify is bad"',
    'git commit -- --no-verify',
    'git commit -Skey -m "signed"',
    'echo "git commit --no-verify"',
    'grep -n --no-verify README.md',
    'pnpm test',
    'git add -A && git diff --cached',
  ]

  for (const command of safeCommitCommands) {
    it(`allows ordinary command: ${command}`, async () => {
      const root = project({ gitBranch: 'main' })
      const fake = fakeHost()
      registerStudioHooks(fake.host)
      const { decision, nextCalls } = await runPre(fake, call(fakeAgent(root), 'bash', { command, description: 'run' }))
      assert.deepEqual(decision, { kind: 'allow' })
      assert.equal(nextCalls, 1)
    })
  }

  for (const command of [
    'git commit --no-verify -m "bypass"',
    'git commit --no-verify',
    'git commit -n -m "short bypass"',
    'git commit -am "fix" --no-verify',
    'git commit -an -m "short cluster"',
    'git add -A && git commit --no-verify -m "chained"',
    'pwd; git commit --no-verify -m "after semicolon"',
    'git commit -m "$MSG" --no-verify',
    'env GIT_DIR=.git git commit --no-verify -m "env prefix"',
    'GIT_DIR=.git git commit --no-verify -m "assignment prefix"',
    '/usr/bin/git commit --no-verify -m "absolute git"',
    'sudo git commit --no-verify -m "sudo prefix"',
    'bash -c \'git commit --no-verify -m "nested shell"\'',
    'bash -lc "git commit --no-verify -m \\"nested login shell\\""',
    'eval "git commit --no-verify -m nested-eval"',
  ]) {
    it(`denies no-verify commit: ${command}`, async () => {
      const root = project({ gitBranch: 'main' })
      const fake = fakeHost()
      registerStudioHooks(fake.host)
      const { decision, nextCalls } = await runPre(fake, call(fakeAgent(root), 'bash', { command, description: 'commit' }))
      assert.equal(nextCalls, 0)
      assert.equal(decision.kind, 'deny')
      if (decision.kind !== 'deny') return
      assert.equal(decision.info?.code, 'STUDIO_GIT_COMMIT_NO_VERIFY')
      assert.match(decision.reason, /--no-verify/)
      assert.match(decision.reason, /repository hooks/)
    })
  }

  for (const command of [
    'git push --force origin main',
    'git push origin main --force',
    'git push -f origin main',
    'git push -fu origin main',
    'git push --force-with-lease origin main',
    'git push --force-with-lease=main:abc origin main',
    'git push --force origin master',
    'git push origin +main',
    'git push origin +HEAD:main',
    'git push --force origin feature:main',
    'git push --force origin refs/heads/main',
    'git push --force origin HEAD:refs/heads/master',
    'git add . && git push -f origin main',
    'cd subdir && git push --force origin main',
    'git -C subdir push --force origin main',
    'bash -c "git push --force origin main"',
    'git --no-pager push --force origin main',
  ]) {
    it(`denies force push to protected branch: ${command}`, async () => {
      const root = project({ gitBranch: 'main' })
      mkdirSync(join(root, 'subdir'))
      const fake = fakeHost()
      registerStudioHooks(fake.host)
      const { decision, nextCalls } = await runPre(fake, call(fakeAgent(root), 'bash', { command, description: 'push' }))
      assert.equal(nextCalls, 0)
      assert.equal(decision.kind, 'deny')
      if (decision.kind !== 'deny') return
      assert.equal(decision.info?.code, 'STUDIO_GIT_FORCE_PUSH')
      assert.match(decision.reason, /force-push/)
      assert.match(decision.reason, /main|master/)
    })
  }

  for (const command of [
    'git push origin main',
    'git push origin master',
    'git push origin feature:main',
    'echo "git push --force origin main"',
    'bash -c "$DEPLOY_COMMAND"',
    'git commit -m "mention git push --force origin main"',
  ]) {
    it(`allows non-force push or mentioned text: ${command}`, async () => {
      const root = project({ gitBranch: 'main' })
      const fake = fakeHost()
      registerStudioHooks(fake.host)
      const { decision, nextCalls } = await runPre(fake, call(fakeAgent(root), 'bash', { command, description: 'push' }))
      assert.deepEqual(decision, { kind: 'allow' })
      assert.equal(nextCalls, 1)
    })
  }

  for (const command of [
    'git push --force origin feature',
    'git push --force origin main:feature',
    'git push origin +feature/main',
    'git push --force-with-lease origin feature',
    'git push --force origin $BRANCH',
  ]) {
    it(`denies any other force push: ${command}`, async () => {
      const root = project({ gitBranch: 'main' })
      const fake = fakeHost()
      registerStudioHooks(fake.host)
      const { decision, nextCalls } = await runPre(fake, call(fakeAgent(root), 'bash', { command, description: 'force push' }))
      assert.equal(nextCalls, 0)
      assert.equal(decision.kind, 'deny')
      if (decision.kind !== 'deny') return
      assert.equal(decision.info?.code, 'STUDIO_GIT_FORCE_PUSH')
    })
  }

  it('uses the current branch when no refspec is supplied', async () => {
    const mainRoot = project({ gitBranch: 'main' })
    const featureRoot = project({ gitBranch: 'feature/ui' })
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const main = await runPre(fake, call(fakeAgent(mainRoot), 'bash', { command: 'git push --force', description: 'force push' }))
    assert.equal(main.decision.kind, 'deny')
    assert.match(main.decision.kind === 'deny' ? main.decision.reason : '', /"main"/)

    const head = await runPre(fake, call(fakeAgent(mainRoot), 'bash', { command: 'git push --force origin HEAD', description: 'force HEAD' }))
    assert.equal(head.decision.kind, 'deny')

    for (const command of ['git push --force', 'git push -f origin', 'git push --force origin HEAD']) {
      const denied = await runPre(fake, call(fakeAgent(featureRoot), 'bash', { command, description: 'force feature' }))
      assert.equal(denied.decision.kind, 'deny')
      assert.equal(denied.nextCalls, 0)
    }
  })

  it('handles cd, subshells, tool workdir, -C, comments, and heredocs conservatively', async () => {
    const root = project({ gitBranch: 'main' })
    const outside = tempProject('dsh-game-studio-outside-')
    mkdirSync(join(root, 'nested'))
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const agent = fakeAgent(root)

    const insideSubdir = await runPre(fake, call(agent, 'bash', { command: 'cd nested && git commit --no-verify -m x', description: 'commit' }))
    assert.equal(insideSubdir.decision.kind, 'deny')

    for (const command of [
      `cd ${JSON.stringify(outside)} && git push --force origin main`,
      `(cd ${JSON.stringify(outside)} && git commit --no-verify -m x) && git status`,
      `git -C ${JSON.stringify(outside)} push --force origin main`,
      `git -C ${JSON.stringify(outside)} commit --no-verify -m x`,
    ]) {
      const outcome = await runPre(fake, call(agent, 'bash', { command, description: 'other repo' }))
      assert.deepEqual(outcome.decision, { kind: 'allow' }, command)
    }

    const trailingComment = await runPre(fake, call(agent, 'bash', { command: 'git push --force origin main # comment only', description: 'push' }))
    assert.equal(trailingComment.decision.kind, 'deny')

    const outsideWorkdir = await runPre(fake, call(agent, 'bash', { command: 'git push --force origin main', workdir: outside, description: 'outside' }))
    assert.deepEqual(outsideWorkdir.decision, { kind: 'allow' })

    const backInside = await runPre(fake, call(agent, 'bash', {
      command: `cd ${JSON.stringify(root)} && git commit --no-verify -m x`,
      workdir: outside,
      description: 'return to project',
    }))
    assert.equal(backInside.decision.kind, 'deny')

    const gitDirInside = await runPre(fake, call(agent, 'bash', {
      command: `git -C ${JSON.stringify(outside)} status && git -C ${JSON.stringify(root)} commit --no-verify -m x`,
      description: 'two repos',
    }))
    assert.equal(gitDirInside.decision.kind, 'deny')

    const comments = await runPre(fake, call(agent, 'bash', {
      command: '# git push --force origin main\ngit status',
      description: 'comment',
    }))
    assert.deepEqual(comments.decision, { kind: 'allow' })

    const heredocText = await runPre(fake, call(agent, 'bash', {
      command: 'cat > notes.md <<\'EOF\'\ngit commit --no-verify\ngit push --force origin main\nEOF\ngit status',
      description: 'write notes',
    }))
    assert.deepEqual(heredocText.decision, { kind: 'allow' })

    const heredocInterpreter = await runPre(fake, call(agent, 'bash', {
      command: 'bash <<EOF\ngit commit --no-verify -m x\nEOF',
      description: 'run script',
    }))
    assert.deepEqual(heredocInterpreter.decision, { kind: 'allow' })
  })

  it('recognizes PowerShell commands, call operator, and pwsh -Command wrappers', async () => {
    const root = project({ gitBranch: 'main' })
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const agent = fakeAgent(root)

    for (const command of [
      'git commit --no-verify -m "bypass"',
      '& git push --force origin main',
      'git add .; git push -f origin main',
      'pwsh -NoProfile -Command "git commit --no-verify -m bypass"',
      'pwsh -Command "git push --force origin main"',
      'git commit -m \'--no-verify\' --no-verify',
    ]) {
      const outcome = await runPre(fake, call(agent, 'pwsh', { command, description: 'run' }))
      assert.equal(outcome.decision.kind, 'deny', command)
    }

    for (const command of [
      'Write-Output "git push --force origin main"',
      'git commit -m "normal"',
      "git commit -m '--no-verify'",
      'git push origin main',
    ]) {
      const outcome = await runPre(fake, call(agent, 'pwsh', { command, description: 'run' }))
      assert.deepEqual(outcome.decision, { kind: 'allow' }, command)
    }
    for (const command of ['git push --force origin feature', 'git push --force origin $branch']) {
      const outcome = await runPre(fake, call(agent, 'pwsh', { command, description: 'run' }))
      assert.equal(outcome.decision.kind, 'deny', command)
    }
  })

  it('ignores uninitialized workspaces, invalid markers, and unrelated tools', async () => {
    const uninitialized = project({ initialized: false, gitBranch: 'main' })
    const invalid = project({ marker: '{"name":"other","version":"1"}', gitBranch: 'main' })
    const initialized = project({ gitBranch: 'main' })
    const fake = fakeHost()
    registerStudioHooks(fake.host)

    for (const root of [uninitialized, invalid]) {
      for (const [tool, args] of [
        ['bash', { command: 'git commit --no-verify -m x', description: 'commit' }],
        ['bash', { command: 'git push --force origin main', description: 'push' }],
        ['pwsh', { command: 'git push --force origin main', description: 'push' }],
        ['write', { file_path: join(root, '.dsh/runtime/cli.js'), content: 'x' }],
      ] as const) {
        const outcome = await runPre(fake, call(fakeAgent(root), tool, args))
        assert.deepEqual(outcome.decision, { kind: 'allow' })
        assert.equal(outcome.nextCalls, 1)
      }
    }

    const agent = fakeAgent(initialized)
    for (const [tool, args] of [
      ['read', { file_path: join(initialized, '.dsh/runtime/cli.js') }],
      ['glob', { pattern: '**/*.ts' }],
      ['grep', { pattern: 'git commit --no-verify' }],
      ['write', { file_path: join(initialized, 'src/app.ts'), content: 'x' }],
    ] as const) {
      const outcome = await runPre(fake, call(agent, tool, args))
      assert.deepEqual(outcome.decision, { kind: 'allow' })
      assert.equal(outcome.nextCalls, 1)
    }
  })

  it('falls back to the durable session cwd when the working-directory service is absent', async () => {
    const root = project({ gitBranch: 'main' })
    const fake = fakeHost({ withWorkingDirectory: false })
    registerStudioHooks(fake.host)
    const { decision } = await runPre(fake, call(fakeAgent(root), 'bash', { command: 'git push --force origin main', description: 'push' }))
    assert.equal(decision.kind, 'deny')
    assert.equal((await runPre(fake, call(fakeAgent(project({ initialized: false, gitBranch: 'main' })), 'bash', { command: 'git push --force origin main', description: 'push' }))).decision.kind, 'allow')
  })

  it('returns another hook’s downstream pre-execute decision when allowed', async () => {
    const root = project({ gitBranch: 'main' })
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const downstream: HookPreToolDecision = { kind: 'ask', reason: 'approval needed' }
    const allowed = await runPre(fake, call(fakeAgent(root), 'bash', { command: 'git status', description: 'status' }), downstream)
    assert.equal(allowed.decision, downstream)
    assert.equal(allowed.nextCalls, 1)
  })

  it('exposes pure git checks for direct use', () => {
    const root = project({ gitBranch: 'main' })
    assert.equal(findGitSafetyViolation('git commit --no-verify', 'bash', { workspaceRoot: root })?.kind, 'commit-no-verify')
    assert.equal(findGitSafetyViolation('git push -f origin main', 'bash', { workspaceRoot: root })?.kind, 'force-push-protected')
    assert.equal(findGitSafetyViolation('git push -f origin feature', 'bash', { workspaceRoot: root })?.kind, 'force-push')
    assert.equal(findGitSafetyViolation('echo git push -f origin main', 'bash', { workspaceRoot: root }), undefined)
  })
})

describe('generated runtime file guard', () => {
  it('denies file-tool writes, edits, patches, and editor mutations to managed runtime files', async () => {
    const root = project()
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const agent = fakeAgent(root)

    const attempts: Array<readonly [string, Record<string, unknown>]> = [
      ['write', { file_path: '.dsh/runtime/cli.js', content: 'x' }],
      ['write', { file_path: join(root, '.dsh/runtime/workspace/init.js'), content: 'x' }],
      ['edit', { file_path: '.dsh/scripts/game-studio.mjs', old_string: 'a', new_string: 'b' }],
      ['edit', { file_path: '.dsh/game-studio.json', old_string: 'a', new_string: 'b' }],
      ['write', { file_path: 'src/../.dsh/runtime/cli.js', content: 'x' }],
      ['str_replace_editor', { command: 'str_replace', path: '.dsh/runtime/cli.js', old_str: 'a', new_str: 'b' }],
      ['str_replace_editor', { command: 'create', path: '.dsh/scripts/game-studio.mjs', file_text: 'x' }],
      ['apply_patch', { input: '*** Begin Patch\n*** Update File: src/app.ts\n@@\n-a\n+b\n*** Update File: .dsh/runtime/cli.js\n@@\n-x\n+y\n*** End Patch' }],
      ['apply_patch', { input: '*** Begin Patch\n*** Delete File: .dsh/scripts/game-studio.mjs\n*** End Patch' }],
      ['apply_patch', { input: '*** Begin Patch\n*** Update File: src/app.ts\n*** Move to: .dsh/runtime/moved.js\n*** End Patch' }],
    ]
    for (const [tool, args] of attempts) {
      const outcome = await runPre(fake, call(agent, tool, args))
      assert.equal(outcome.nextCalls, 0, `${tool} should not reach dispatch`)
      assert.equal(outcome.decision.kind, 'deny', `${tool} ${JSON.stringify(args)}`)
      if (outcome.decision.kind !== 'deny') continue
      assert.equal(outcome.decision.info?.code, 'STUDIO_PROTECTED_RUNTIME')
      assert.match(outcome.decision.reason, /init --refresh/)
      assert.match(outcome.decision.reason, /\.dsh\/(runtime|scripts|game-studio\.json)/)
    }
  })

  it('allows editable studio assets, normal files, view commands, and content that only mentions a header', async () => {
    const root = project()
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const agent = fakeAgent(root)
    const allowed: Array<readonly [string, Record<string, unknown>]> = [
      ['write', { file_path: '.dsh/rules/custom.md', content: 'x' }],
      ['write', { file_path: '.dsh/skills/my-skill/SKILL.md', content: 'x' }],
      ['edit', { file_path: '.dsh/runtime-notes.md', old_string: 'a', new_string: 'b' }],
      ['write', { file_path: 'src/app.ts', content: 'x' }],
      ['str_replace_editor', { command: 'view', path: '.dsh/runtime/cli.js' }],
      ['apply_patch', { input: '*** Begin Patch\n*** Add File: docs/notes.md\n+*** Update File: .dsh/runtime/cli.js\n*** End Patch' }],
    ]
    for (const [tool, args] of allowed) {
      const outcome = await runPre(fake, call(agent, tool, args))
      assert.deepEqual(outcome.decision, { kind: 'allow' }, `${tool} ${JSON.stringify(args)}`)
      assert.equal(outcome.nextCalls, 1)
    }
  })

  it('ignores managed-looking paths outside initialized workspaces and outside the project', async () => {
    const uninitialized = project({ initialized: false })
    const root = project()
    const outside = project()
    const fake = fakeHost()
    registerStudioHooks(fake.host)
    const agent = fakeAgent(root)

    for (const [targetRoot, tool, args] of [
      [uninitialized, 'write', { file_path: '.dsh/runtime/cli.js', content: 'x' }],
      [root, 'write', { file_path: join(outside, '.dsh/runtime/cli.js'), content: 'x' }],
      [root, 'edit', { file_path: join(outside, '.dsh/scripts/game-studio.mjs'), old_string: 'a', new_string: 'b' }],
    ] as const) {
      const outcome = await runPre(fake, call(targetRoot === root ? agent : fakeAgent(uninitialized), tool, args))
      assert.deepEqual(outcome.decision, { kind: 'allow' })
      assert.equal(outcome.nextCalls, 1)
    }
  })

  it('can be disabled by options without disabling git safety', async () => {
    const root = project({ gitBranch: 'main' })
    const fake = fakeHost()
    registerStudioHooks(fake.host, { generatedFileGuard: false })
    const write = await runPre(fake, call(fakeAgent(root), 'write', { file_path: '.dsh/runtime/cli.js', content: 'x' }))
    assert.deepEqual(write.decision, { kind: 'allow' })
    const git = await runPre(fake, call(fakeAgent(root), 'bash', { command: 'git push --force origin main', description: 'push' }))
    assert.equal(git.decision.kind, 'deny')
  })
})

describe('studio context, lifecycle audit, and teardown', () => {
  it('lists every implemented hook and event in the capability manifest', () => {
    const ids = STUDIO_HOOK_CAPABILITIES.map(capability => capability.id)
    assert.deepEqual(ids, [
      'rule-advisories', 'read-guard', 'git-safety', 'sensitive-path-guard', 'generated-runtime-guard',
      'commit-validation', 'write-guard', 'registry-guard', 'asset-validation', 'skill-change-advisories',
      'shell-advisories', 'studio-context', 'agent-audit-log', 'session-checkpoint-archive', 'guard-decision-audit',
    ])
    assert.ok(STUDIO_HOOK_CAPABILITIES.every(capability => capability.scope === 'initialized-project'))
    const events = new Set<string>(STUDIO_HOOK_CAPABILITIES.flatMap(capability => [...capability.events]))
    for (const event of ['tools/post-execute', 'tools/pre-execute', 'systemPrompt.context', 'agent/created', 'agent/disposed']) {
      assert.equal(events.has(event), true, event)
    }
  })

  it('registers a scoped runtime context contribution only for initialized sessions', () => {
    const root = project()
    const uninitialized = project({ initialized: false })
    const cwdBySession = new Map<string, string>([
      ['studio', root],
      ['plain', uninitialized],
      ['moved', root],
    ])
    const fake = fakeHost({ withSystemPrompt: true, contextOrder: 100, workingDirectoryGet: session => cwdBySession.get((session as { id?: string }).id ?? '') })
    const dispose = registerStudioHooks(fake.host)
    assert.equal(fake.prompts.length, 1)
    assert.equal(fake.registrations.filter(item => item.active).length, 5)
    const contribution = fake.prompts[0]!
    assert.equal(contribution.name, 'game-studio-workspace')
    assert.equal(contribution.order, 101)
    assert.equal(contribution.interpolate, false)
    assert.equal(typeof contribution.text, 'function')
    const render = contribution.text as (context: { session?: unknown; agent?: unknown }) => string

    const initializedText = render({ session: { id: 'studio', header: { cwd: root } } })
    assert.match(initializedText, /<game-studio-workspace>/)
    assert.match(initializedText, /\.dsh\/rules\/\*\.md/)
    assert.match(initializedText, /\.dsh\/skills\/<name>\/SKILL\.md/)
    assert.match(initializedText, /game-studio\.mjs/)
    assert.match(initializedText, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    assert.match(initializedText, /<\/game-studio-workspace>/)

    assert.equal(render({ session: { id: 'plain', header: { cwd: uninitialized } } }), '')
    assert.equal(render({}), '')
    // The working-directory service's committed directory wins over the original header.
    assert.match(render({ session: { id: 'moved', header: { cwd: uninitialized } } }), /<game-studio-workspace>/)

    dispose()
    assert.equal(fake.promptDisposed, 1)
  })

  it('supports hosts without optional services and attaches a working-directory service from the agent context', async () => {
    const root = project({ gitBranch: 'main' })
    const bare = fakeHost({ withWorkingDirectory: false })
    assert.doesNotThrow(() => {
      const dispose = registerStudioHooks(bare.host)
      dispose()
    })
    assert.equal(bare.registrations.length, 5)
    assert.equal(bare.registrations.every(item => !item.active), true)

    // The host has no global service; the agent scope owns the working directory.
    const scoped = fakeHost({ withWorkingDirectory: false, withSystemPrompt: true })
    registerStudioHooks(scoped.host)
    const agent: HookAgentLike = {
      id: 'scoped-agent',
      session: { id: 'scoped-agent', header: { cwd: '/nonexistent' } },
      ctx: { workingDirectory: { get: () => root } },
    }
    const pre = await runPre(scoped, call(agent, 'bash', { command: 'git commit --no-verify -m x', description: 'commit' }))
    assert.equal(pre.decision.kind, 'deny')
    const contribution = scoped.prompts[0]!
    const render = contribution.text as (context: { session?: unknown; agent?: unknown }) => string
    assert.match(render({ session: agent.session, agent }), /game-studio-workspace/)
  })

  it('writes concise agent lifecycle records only inside initialized project logs', () => {
    const rootA = project()
    const rootB = project()
    const uninitialized = project({ initialized: false })
    const cwdBySession = new Map<string, string>([
      ['session-a', rootA],
      ['session-b', rootB],
      ['session-u', uninitialized],
    ])
    const fixed = new Date(2026, 11, 19, 13, 15, 0)
    const fake = fakeHost({ workingDirectoryGet: session => cwdBySession.get((session as { id?: string }).id ?? '') })
    const dispose = registerStudioHooks(fake.host, { now: () => fixed })
    const created = activeListener(fake, 'agent/created')
    const disposed = activeListener(fake, 'agent/disposed')

    assert.equal(created({ agent: fakeAgent(rootA, 'session-a'), source: 'startup' }), undefined)
    assert.equal(disposed({ agent: fakeAgent(rootA, 'session-a') }), undefined)
    assert.equal(created({ agent: fakeAgent(uninitialized, 'session-u'), source: 'startup' }), undefined)
    assert.equal(disposed({ agent: fakeAgent(uninitialized, 'session-u') }), undefined)

    const logA = join(rootA, 'production/session-logs/agent-audit.log')
    assert.equal(readFileSync(logA, 'utf8'), '20261219_131500 | session-a | Agent created (startup)\n20261219_131500 | session-a | Agent disposed\n')
    assert.equal(existsSync(join(rootB, 'production/session-logs/agent-audit.log')), false)
    assert.equal(existsSync(join(uninitialized, 'production')), false)

    assert.equal(created({ agent: fakeAgent(rootB, 'session-b'), source: 'resume' }), undefined)
    assert.equal(readFileSync(join(rootB, 'production/session-logs/agent-audit.log'), 'utf8'), '20261219_131500 | session-b | Agent created (resume)\n')
    assert.equal(readFileSync(logA, 'utf8').includes('session-b'), false)

    // Malformed payloads and uninitialized agents are harmless no-ops.
    assert.equal(created({}), undefined)
    assert.equal(disposed({}), undefined)
    assert.equal(created({ agent: fakeAgent(uninitialized, 'session-u'), source: 'startup' }), undefined)
    dispose()
  })

  it('contains audit-log write failures and reports them through the logger', () => {
    const root = project()
    put(root, 'production', 'not a directory')
    const fake = fakeHost()
    registerStudioHooks(fake.host, { now: () => new Date(2026, 0, 2, 3, 4, 5) })
    const created = activeListener(fake, 'agent/created')
    assert.doesNotThrow(() => created({ agent: fakeAgent(root, 'session-a'), source: 'startup' }))
    assert.equal(fake.warnings.some(message => message.includes('agent audit log skipped')), true)
  })

  it('disposes tool listeners idempotently and honors feature switches', async () => {
    const fake = fakeHost({ withSystemPrompt: true })
    const dispose = registerStudioHooks(fake.host, {
      ruleAdvisories: false,
      gitSafety: false,
      generatedFileGuard: false,
      studioContext: false,
      agentAuditLog: false,
      readGuard: false,
      writeGuard: false,
      registryGuard: false,
      assetValidation: false,
      skillChangeAdvisories: false,
      shellAdvisories: false,
      commitValidation: false,
      sensitivePaths: false,
      orientation: false,
      sessionStop: false,
    })
    assert.equal(fake.registrations.length, 0)
    assert.equal(fake.prompts.length, 0)
    dispose()
    assert.equal(fake.promptDisposed, 0)

    const enabled = fakeHost({ withSystemPrompt: true, contextOrder: 200 })
    const stop = registerStudioHooks(enabled.host)
    assert.equal(enabled.prompts[0]?.order, 201)
    assert.equal(enabled.registrations.length, 5)
    assert.equal(enabled.registrations.every(item => item.active), true)
    stop()
    assert.equal(enabled.registrations.every(item => !item.active), true)
    assert.equal(enabled.promptDisposed, 1)
    assert.doesNotThrow(() => stop())
    assert.equal(enabled.promptDisposed, 1)

    // Re-registering does not reuse disposed state or leak registrations.
    const second = fakeHost({ withSystemPrompt: true })
    const stopSecond = registerStudioHooks(second.host)
    assert.equal(second.registrations.filter(item => item.active).length, 5)
    stopSecond()
    assert.equal(second.registrations.every(item => !item.active), true)
  })

  it('contains registration failures and still returns a disposer', () => {
    const warnings: string[] = []
    const host: HooksHost = {
      on() {
        throw new Error('scope closed')
      },
      logger: { warn: (message: string) => { warnings.push(message) } },
    }
    let dispose: (() => void) | undefined
    assert.doesNotThrow(() => { dispose = registerStudioHooks(host) })
    assert.equal(typeof dispose, 'function')
    assert.equal(warnings.filter(message => message.includes('could not register')).length, 5)
    assert.doesNotThrow(() => dispose?.())
  })

  it('formats an advisory directly without losing rule body text', () => {
    const text = formatRuleAdvisory([{ rule: { name: 'x.md', relPath: '.dsh/rules/x.md', patterns: ['src/**'], body: '# Rule\nBody line.' }, files: ['src/a.ts'] }])
    assert.match(text, /^<game-studio-rule-advisory>/m)
    assert.match(text, /Rule: \.dsh\/rules\/x\.md/)
    assert.match(text, /Changed files: src\/a\.ts/)
    assert.match(text, /# Rule\nBody line\./)
    assert.match(text, /<\/game-studio-rule-advisory>$/)
  })
})
