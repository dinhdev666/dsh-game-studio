#!/usr/bin/env tsx
/**
 * Validate commit messages against the standard documented in CONTRIBUTING.md.
 *
 * Usage:
 *   pnpm run check:commits -- <git-revision-range>
 *   pnpm run check:commits -- --message "<commit message>"
 * Example: pnpm run check:commits -- origin/main..HEAD
 *
 * The final revision is included when a single revision is supplied.
 * Every commit is validated, including merge commits. The message form is
 * used by CI to validate a pull request title before it becomes a squash commit.
 */

import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const ALLOWED_TYPES = [
  'feat',
  'fix',
  'docs',
  'refactor',
  'test',
  'perf',
  'build',
  'ci',
  'chore',
  'revert',
] as const

export const MAX_HEADER_LENGTH = 72
export const MAX_LINE_LENGTH = 72

const HEADER_PATTERN = /^([a-z]+)(?:\(([a-z0-9][a-z0-9-]*)\))?(!)?: (.+)$/u
const BREAKING_FOOTER = 'BREAKING CHANGE:'

export interface CommitIssue {
  readonly code: string
  readonly message: string
}

export interface CommitValidation {
  readonly valid: boolean
  readonly type?: string
  readonly scope?: string
  readonly breaking: boolean
  readonly issues: readonly CommitIssue[]
}

/**
 * Validate one full commit message (header, optional body and footers).
 * Merge commits use the same rules as every other commit.
 */
export function validateCommitMessage(message: string): CommitValidation {
  const normalized = message.replace(/\r\n?/gu, '\n').replace(/\n+$/u, '')
  const lines = normalized.split('\n')
  const header = lines[0] ?? ''
  const issues: CommitIssue[] = []
  const match = HEADER_PATTERN.exec(header)
  let type: string | undefined
  let scope: string | undefined
  let breaking = false

  if (match === null) {
    issues.push({
      code: 'header-format',
      message: 'header must match "<type>(<scope>)!: <lowercase description>" with the colon followed by one space',
    })
  } else {
    type = match[1]
    scope = match[2]
    breaking = match[3] === '!'
    const description = match[4] ?? ''
    if (type === undefined || !(ALLOWED_TYPES as readonly string[]).includes(type)) {
      issues.push({
        code: 'type',
        message: `type "${type ?? ''}" is not allowed; use one of ${ALLOWED_TYPES.join(', ')}`,
      })
    }
    if (!/^[a-z0-9]/u.test(description)) {
      issues.push({ code: 'description-case', message: 'description must start with a lowercase letter or digit' })
    }
    if (description.endsWith('.')) {
      issues.push({ code: 'description-period', message: 'description must not end with a period' })
    }
  }

  if (header.length > MAX_HEADER_LENGTH) {
    issues.push({
      code: 'header-length',
      message: `header is ${header.length} characters; maximum is ${MAX_HEADER_LENGTH}`,
    })
  }
  if (/[ \t]+$/u.test(header)) {
    issues.push({ code: 'header-whitespace', message: 'header must not end with whitespace' })
  }

  if (lines.length > 1) {
    if (lines[1] !== '' || lines[2] === undefined || lines[2] === '') {
      issues.push({
        code: 'body-separation',
        message: 'separate the header from the body with exactly one blank line',
      })
    }
  }

  const breakingFooters = lines.filter((line) => line.startsWith(BREAKING_FOOTER))
  if (breaking && breakingFooters.length === 0) {
    issues.push({
      code: 'breaking-footer',
      message: 'a "!" header requires a footer starting with "BREAKING CHANGE:"',
    })
  }
  if (!breaking && breakingFooters.length > 0) {
    issues.push({
      code: 'breaking-marker',
      message: 'a "BREAKING CHANGE:" footer requires "!" before the colon in the header',
    })
  }
  for (const footer of breakingFooters) {
    if (footer.slice(BREAKING_FOOTER.length).trim().length === 0) {
      issues.push({
        code: 'breaking-description',
        message: 'the "BREAKING CHANGE:" footer must describe what breaks and how to migrate',
      })
    }
  }

  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const lineNumber = index + 1
    if (line.length > MAX_LINE_LENGTH) {
      issues.push({
        code: 'line-length',
        message: `line ${lineNumber} is ${line.length} characters; wrap lines at ${MAX_LINE_LENGTH}`,
      })
    }
    if (/[ \t]+$/u.test(line)) {
      issues.push({ code: 'line-whitespace', message: `line ${lineNumber} must not end with whitespace` })
    }
  }

  return {
    valid: issues.length === 0,
    ...(type === undefined ? {} : { type }),
    ...(scope === undefined ? {} : { scope }),
    breaking,
    issues,
  }
}

export interface CollectedCommit {
  readonly sha: string
  readonly parents: readonly string[]
  readonly message: string
}

export interface GitResult {
  readonly ok: boolean
  readonly stdout: string
  readonly stderr: string
}

/** Injected Git runner used by tests to prove batching without a real repository. */
export type GitReader = (args: readonly string[], cwd: string) => GitResult

/** Bound large histories: one batch pass must not truncate at Node's 1 MiB default. */
const GIT_MAX_BUFFER = 64 * 1024 * 1024
/** NUL cannot appear in a Git commit message, so it safely separates fields. */
const COMMIT_LOG_FORMAT = '%H%x00%P%x00%B'

function git(args: readonly string[], cwd: string): GitResult {
  const result = spawnSync('git', [...args], { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER })
  if (result.error !== undefined) throw result.error
  return { ok: result.status === 0, stdout: result.stdout ?? '', stderr: (result.stderr ?? '').trim() }
}

/**
 * Read commits in a revision range, oldest first. An unborn repository with
 * a literal HEAD request has no commits to check and returns an empty list.
 * One `git log -z` pass collects every SHA, parent list and message, avoiding
 * a separate `git show` process per commit on large histories.
 */
export function collectCommits(range: string, cwd = process.cwd(), reader: GitReader = git): CollectedCommit[] {
  if (range.length === 0 || range.startsWith('-')) throw new Error(`invalid revision range: ${JSON.stringify(range)}`)
  const log = reader(['log', '-z', '--reverse', '--parents', `--format=${COMMIT_LOG_FORMAT}`, range, '--'], cwd)
  if (!log.ok) {
    if (range === 'HEAD' && /(?:unknown|bad) revision|does not have any commits yet/iu.test(log.stderr)) return []
    throw new Error(`git log failed for ${range}: ${log.stderr}`)
  }
  const commits: CollectedCommit[] = []
  const fields = log.stdout.split('\0')
  // The record terminator leaves one trailing empty field after the last commit.
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const sha = (fields[index] ?? '').trim()
    if (sha.length === 0) continue
    const parents = (fields[index + 1] ?? '').trim().split(/\s+/u).filter((parent) => parent.length > 0)
    const message = fields[index + 2] ?? ''
    commits.push({ sha, parents, message })
  }
  return commits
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

function main(argv: readonly string[]): number {
  // pnpm forwards the conventional `--` separator to the script in argv.
  const args = argv[0] === '--' ? argv.slice(1) : argv
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    process.stdout.write('Usage:\n  pnpm run check:commits -- <git-revision-range>\n  pnpm run check:commits -- --message "<commit message>"\n')
    return 0
  }
  if (args[0] === '--message') {
    const message = args[1]
    if (args.length !== 2 || message === undefined || message.trim().length === 0) {
      process.stderr.write('check-commit-messages: --message needs exactly one non-empty commit message\n')
      return 2
    }
    const subject = (message.split(/\r?\n/u)[0] ?? '').trim()
    const result = validateCommitMessage(message)
    if (result.valid) {
      process.stdout.write(`PASS message: ${subject}\nCommit message check: message passed.\n`)
      return 0
    }
    process.stderr.write(`FAIL message: ${subject}\n`)
    for (const issue of result.issues) process.stderr.write(`  - [${issue.code}] ${issue.message}\n`)
    process.stderr.write('Commit message check: message failed.\n')
    return 1
  }
  if (args.length !== 1 || args[0] === undefined) {
    process.stderr.write('check-commit-messages: pass one Git revision range or --message "<commit message>"\n')
    return 2
  }
  const range = args[0]
  let commits: CollectedCommit[]
  try {
    commits = collectCommits(range, process.cwd())
  } catch (error) {
    process.stderr.write(`check-commit-messages: ${error instanceof Error ? error.message : String(error)}\n`)
    return 2
  }
  if (commits.length === 0) {
    process.stdout.write(`No commits to check in ${range}.\n`)
    return 0
  }
  let passed = 0
  let failed = 0
  for (const commit of commits) {
    const short = commit.sha.slice(0, 8)
    const subject = (commit.message.split(/\r?\n/u)[0] ?? '').trim()
    const result = validateCommitMessage(commit.message)
    if (result.valid) {
      passed += 1
      process.stdout.write(`PASS ${short} ${subject}\n`)
      continue
    }
    failed += 1
    process.stderr.write(`FAIL ${short} ${subject}\n`)
    for (const issue of result.issues) process.stderr.write(`  - [${issue.code}] ${issue.message}\n`)
  }
  const summary = `Commit message check: ${passed} passed, ${failed} failed.\n`
  if (failed > 0) {
    process.stderr.write(summary)
    return 1
  }
  process.stdout.write(summary)
  return 0
}

if (isEntrypoint()) {
  process.exitCode = main(process.argv.slice(2))
}
