#!/usr/bin/env tsx
/**
 * Validate the distributable DSH bundle without touching a DSH profile.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const FORBIDDEN = new RegExp(['deepseek', 'harness', 'game', 'studios'].join('-'), 'iu')
const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/u
const AUTHOR = 'Phạm Văn Định'
const VERSION = '1.3.0'
const PACKAGE_DESCRIPTION = 'AI-assisted game development studio for DeepSeek Harness, combining adaptable studio workflows and native DSH guardrails with a foundation for independent features.'
const SUPPORTED_LOCALES = ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'vi', 'zh'] as const

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf8')
}

const failures: string[] = []
function check(description: string, condition: boolean): void {
  if (!condition) failures.push(description)
}

const manifest = JSON.parse(read('package.json')) as Record<string, unknown>
const dsh = manifest.dsh as { bundle?: { patch?: string } } | undefined
const engines = manifest.engines as { dsh?: string; node?: string } | undefined
const exportsField = manifest.exports as Record<string, unknown> | undefined
const files = manifest.files as string[] | undefined
const bin = manifest.bin as Record<string, string> | undefined
const scripts = manifest.scripts as Record<string, string> | undefined

check('package name is dsh-game-studio', manifest.name === 'dsh-game-studio')
check(`package version is ${VERSION}`, manifest.version === VERSION)
check('package is an ESM module', manifest.type === 'module')
check('package is licensed MIT', manifest.license === 'MIT')
check(`package author is ${AUTHOR}`, manifest.author === AUTHOR)
check('package declares private false', manifest.private === false)
check('description positions DSH Game Studio as an AI-assisted studio with independent features', manifest.description === PACKAGE_DESCRIPTION && !/\bport\b/iu.test(PACKAGE_DESCRIPTION))
const keywords = manifest.keywords as string[] | undefined
for (const keyword of ['deepseek-harness', 'dsh', 'dsh-plugin', 'ai-game-development', 'game-studio', 'agent-workflows', 'typescript', 'pnpm']) {
  check(`keywords include ${keyword}`, keywords?.includes(keyword) === true)
}
check('keywords do not frame the project as a port', !keywords?.some((keyword) => /\bport\b/iu.test(keyword)))
check('DSH engine range targets the running release line', engines?.dsh === '^0.3.0-rc.4')
check('Node engine range is declared', engines?.node === '>=22')
check('packageManager is pnpm 12.29.0', manifest.packageManager === 'pnpm@12.29.0')
check('bundle patch is declared', dsh?.bundle?.patch === './cordis.patch.yml')
check('icon is exported as ./icon', exportsField?.['./icon'] === './icon.svg')
check('locale JSON is exported', exportsField?.['./locale/*.json'] === './locale/*.json')
check('runtime entry is exported', typeof exportsField?.['.'] === 'object')
check('bin points at the compiled CLI', bin?.['dsh-game-studio'] === './dist/cli.js')
check('build uses TypeScript compiler', scripts?.build?.startsWith('tsc ') === true)
check('studio generation has a forward-looking script name', scripts?.['generate:studio'] === 'tsx scripts/port-upstream.ts')
check('commit message check is scripted', scripts?.['check:commits'] === 'tsx scripts/check-commit-messages.ts')
check('scripts use pnpm rather than npm', !Object.values(scripts ?? {}).some((command) => /\bnpm\b/u.test(command)))
const installLifecycle = ['preinstall', 'install', 'postinstall', 'prepare', 'prepack']
check(
  'package has no install-time build scripts',
  !Object.keys(scripts ?? {}).some((name) => installLifecycle.includes(name)),
)

for (const required of ['dist/index.js', 'dist/cli.js', 'dist/index.d.ts', 'dist/qa/index.js', 'studio/skills', 'studio/runtime-manifest.json', 'studio/qa/ATTRIBUTION.md', 'studio/qa/catalog.json', 'studio/scaffold/docs/WORKFLOW-GUIDE.md', 'cordis.patch.yml', 'icon.svg', ...SUPPORTED_LOCALES.map((locale) => `locale/${locale}.json`), 'README.md', 'CONTRIBUTING.md', 'LICENSE', 'upstream.lock.json']) {
  check(`required packaged path exists: ${required}`, existsSync(join(ROOT, required)))
}
for (const declared of ['dist', 'studio', 'locale', 'icon.svg', 'cordis.patch.yml', 'README.md', 'CONTRIBUTING.md', 'LICENSE', 'upstream.lock.json']) {
  check(`files list includes ${declared}`, files?.includes(declared) === true)
}
check('files list excludes the removed third-party notice', files?.includes('THIRD_PARTY_NOTICES.md') === false)
check('removed third-party notice is absent', !existsSync(join(ROOT, 'THIRD_PARTY_NOTICES.md')))
check('files list excludes references', !files?.includes('refers') && !files?.includes('refers/'))
check('files list excludes tests', !files?.some((entry) => entry.startsWith('tests')))

const patch = read('cordis.patch.yml')
check('bundle patch inserts dsh-game-studio row', /id:\s*dsh-game-studio\b/u.test(patch) && /name:\s*['"]?dsh-game-studio['"]?\b/u.test(patch))

const actualLocales = readdirSync(join(ROOT, 'locale')).sort()
const expectedLocaleFiles = SUPPORTED_LOCALES.map((locale) => `${locale}.json`).sort()
check('locale directory exactly covers DSH languages plus Vietnamese', JSON.stringify(actualLocales) === JSON.stringify(expectedLocaleFiles))
const englishDescription = (JSON.parse(read('locale/en.json')) as { meta?: { description?: unknown } }).meta?.description
for (const code of SUPPORTED_LOCALES) {
  const localeText = read(`locale/${code}.json`)
  const locale = JSON.parse(localeText) as { meta?: { title?: unknown; description?: unknown; detail?: unknown } }
  check(`locale ${code} title is DSH Game Studio`, locale.meta?.title === 'DSH Game Studio')
  const description = locale.meta?.description
  check(`locale ${code} description explains capability and initialization`, typeof description === 'string' && description.length > 80 && description.includes('/start') && description.includes('.dsh'))
  check(`locale ${code} description is translated`, code === 'en' || (typeof description === 'string' && description !== englishDescription))
  check(`locale ${code} description does not frame the project as a port`, typeof description === 'string' && !/\bport\b|\bportierung\b|\bportage\b/iu.test(description))
  check(`locale ${code} does not name unrelated projects`, !FORBIDDEN.test(localeText))
  check(`locale ${code} declares no dangling detail document`, locale.meta?.detail === undefined)
}
check('English locale contains no CJK', !CJK.test(read('locale/en.json')))

const iconPath = join(ROOT, 'icon.svg')
const icon = readFileSync(iconPath)
const iconText = icon.toString('utf8')
check('icon fits the 256 KiB limit', statSync(iconPath).size <= 256 * 1024)
check('icon declares 36x36 viewBox', /<svg\b[^>]*\bwidth="36"[^>]*\bheight="36"[^>]*\bviewBox="0 0 36 36"/u.test(iconText))
check('icon is self-contained geometry', iconText.trim().startsWith('<svg') && iconText.trim().endsWith('</svg>'))
check('icon has no active or raster content', !/<(?:script|style|text|image|foreignObject|iframe|animate|set)\b/iu.test(iconText))
check('icon has no event handlers or javascript URLs', !/\son[a-z]+\s*=|javascript:/iu.test(iconText))
check('icon has no external resource URLs', !/(?:href|src)\s*=\s*["']https?:/iu.test(iconText))
const allowedTags = new Set(['svg', 'defs', 'linearGradient', 'stop', 'path', 'circle', 'g'])
for (const match of iconText.matchAll(/<\/?([A-Za-z][\w:-]*)/gu)) {
  check(`icon uses allowed element ${match[1]}`, allowedTags.has(match[1] ?? ''))
}
const ids = [...iconText.matchAll(/\bid="([^"]+)"/gu)].map((match) => match[1])
check('icon has unique, namespaced gradient ids', ids.length > 0 && new Set(ids).size === ids.length && ids.every((id) => id?.startsWith('dsh-game-studio-')))
check('icon does not draw a plugin tile background', !/<rect\b/iu.test(iconText) && !/background/u.test(iconText))
check('icon renders recognizable controller geometry', (iconText.match(/<path\b/gu) ?? []).length >= 3 && (iconText.match(/<circle\b/gu) ?? []).length >= 2)

const contributing = read('CONTRIBUTING.md')
check('CONTRIBUTING documents Conventional Commits', contributing.includes('Conventional Commits 1.0.0') && contributing.includes('<type>[optional scope][!]: <description>'))
check('CONTRIBUTING includes breaking-change and example commits', contributing.includes('BREAKING CHANGE:') && contributing.includes('feat(skills):'))
check('CONTRIBUTING requires pnpm', contributing.includes('Use [pnpm]') && contributing.includes('Do not\nuse npm'))
check('CONTRIBUTING documents local and CI commit checks', contributing.includes('pnpm run check:commits --') && contributing.includes('GitHub Actions'))
check('CONTRIBUTING does not exempt merge commits', contributing.includes('Merge commits are **not** exempt') && !contributing.includes('Merge commits are skipped'))
check('CONTRIBUTING uses the forward-looking studio generator command', contributing.includes('pnpm run generate:studio') && !contributing.includes('pnpm run port'))
check('CONTRIBUTING is English-only', !CJK.test(contributing))

const readme = read('README.md')
check('README is English-only', !CJK.test(readme))
check('README credits Claude Code Game Studios', readme.includes('Claude Code Game Studios'))
check('README positions DSH Game Studio as independent and forward-looking', readme.includes('foundation for independent, DSH-first features') && readme.includes('not limited to') && !/\bis (?:a|an independent) (?:DeepSeek Harness )?port of\b/iu.test(readme))
check('README no longer references the removed notice', !readme.includes('THIRD_PARTY_NOTICES') && !contributing.includes('THIRD_PARTY_NOTICES'))
check('README contains the requested attribution paragraph', readme.includes('## License and attribution') && readme.includes('MIT. Copyright (c) 2026 Phạm Văn Định.') && readme.includes('This project is independent of, and not affiliated with, Donchitos/Claude-Code-Game-Studios. Studio skills, role cards, rules, templates, helper scripts and the QA harness are adapted from Donchitos/Claude-Code-Game-Studios (MIT), copyright Donchitos and contributors.') && readme.includes('studio/qa/ATTRIBUTION.md'))
check('README omits the full upstream MIT license block', !readme.includes('Upstream MIT license') && !readme.includes('Copyright (c) 2026 Donchitos and contributors'))
const attribution = read('studio/qa/ATTRIBUTION.md')
check('adapted QA harness retains upstream MIT notice', attribution.includes('Copyright (c) 2026 Donchitos') && attribution.includes('Permission is hereby granted, free of charge') && attribution.includes('THE SOFTWARE IS PROVIDED "AS IS"'))
const license = read('LICENSE')
check('LICENSE is MIT with the requested author', license.startsWith('MIT License\n\nCopyright (c) 2026 Phạm Văn Định\n') && license.includes('Permission is hereby granted, free of charge'))
check('project docs do not name unrelated projects', !FORBIDDEN.test(readme) && !FORBIDDEN.test(contributing) && !FORBIDDEN.test(license) && !FORBIDDEN.test(read('AGENTS.md')))
check('README documents native runtime and limitations', readme.includes('Limitations') || readme.includes('limitations'))
check('README explains local plugin installation', /Add plugin/iu.test(readme))

const workflow = read('.github/workflows/ci.yml')
check('CI runs on pushes, pull requests, and manual dispatch', /^  push:/mu.test(workflow) && /^  pull_request:/mu.test(workflow) && /^  workflow_dispatch:/mu.test(workflow))
check('CI runs the full project check', workflow.includes('pnpm run check'))
check('CI has a dedicated commit message job', /^  commit-messages:/mu.test(workflow) && workflow.includes('pnpm run check:commits -- "$range"'))
check('CI validates pull request titles as squash commit messages', workflow.includes('PR_TITLE:') && workflow.includes('squash_title="${PR_TITLE} (#${PR_NUMBER})"') && workflow.includes('pnpm run check:commits -- --message "$squash_title"'))
check('CI reruns commit checks when a pull request title is edited', /types:\s*\n\s*- opened\s*\n\s*- synchronize\s*\n\s*- reopened\s*\n\s*- edited/u.test(workflow))
check('CI fetches complete history for commit checks', /fetch-depth: 0/u.test(workflow))
check('CI validates pull request and push ranges', workflow.includes('PR_BASE_SHA') && workflow.includes('PUSH_BEFORE_SHA') && workflow.includes('DISPATCH_RANGE'))
check('CI uses pnpm and a frozen lockfile', workflow.includes('pnpm/action-setup@v4') && workflow.includes('pnpm install --frozen-lockfile') && !/\bnpm (?:install|ci)\b/u.test(workflow))
check('CI verifies the committed runtime is current', workflow.includes('git status --porcelain -- dist'))
check('CI permissions are read-only', /permissions:\s*\n\s*contents: read/u.test(workflow))
const commitChecker = read('scripts/check-commit-messages.ts')
check('commit checker validates every commit without a merge exemption', !commitChecker.includes('merge commits skipped') && !commitChecker.includes('parents.length >= 2'))

if (failures.length > 0) {
  console.error(`Package verification failed (${failures.length}):`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exitCode = 1
} else {
  console.log('Package verification passed: manifest, exports, metadata, locales, icon, docs, attribution, and CI are consistent.')
}
