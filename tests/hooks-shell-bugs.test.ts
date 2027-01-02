import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { findGitSafetyViolation } from '../src/hooks/index.js'
import { useTemporaryDirectories } from './helpers.js'

const temporary = useTemporaryDirectories()

function workspace(): string {
  const root = temporary.temp('dsh-game-studio-shell-bugs-')
  mkdirSync(join(root, 'sub'))
  return root
}

describe('BUG-03 quoted command substitutions', () => {
  it('analyzes command substitutions inside double-quoted bash words', () => {
    const root = workspace()
    assert.equal(
      findGitSafetyViolation('echo "$(git reset --hard)"', 'bash', { workspaceRoot: root })?.kind,
      'destructive-git',
    )
    assert.equal(
      findGitSafetyViolation('X="$(git commit --no-verify -m x)"', 'bash', { workspaceRoot: root })?.kind,
      'commit-no-verify',
    )
    assert.equal(
      findGitSafetyViolation('echo `git push --force origin main`', 'bash', { workspaceRoot: root })?.kind,
      'force-push-protected',
    )
    assert.equal(
      findGitSafetyViolation('echo "prefix $(cd sub && git push --force origin main) suffix"', 'bash', { workspaceRoot: root })?.kind,
      'force-push-protected',
    )
  })

  it('keeps literal quoted mention strings allowed', () => {
    const root = workspace()
    for (const command of [
      'echo "git push --force origin main"',
      'echo "git commit --no-verify -m x"',
      "printf '%s' 'git reset --hard'",
      'echo "price is $(not a command?)"',
      'echo "\\$(git reset --hard)"',
    ]) {
      assert.equal(findGitSafetyViolation(command, 'bash', { workspaceRoot: root }), undefined, command)
    }
  })

  it('fails closed on nested and comment-containing substitutions', () => {
    const root = workspace()
    const nested = 'echo `echo \\`git reset --hard\\``'
    assert.equal(findGitSafetyViolation(nested, 'bash', { workspaceRoot: root })?.kind, 'destructive-git')
    const comment = 'echo "$(echo ok # )\ngit reset --hard\n)"'
    assert.equal(findGitSafetyViolation(comment, 'bash', { workspaceRoot: root })?.kind, 'destructive-git')
  })
})

describe('BUG-04 privilege escalation wrappers', () => {
  it('denies sudo and doas at every wrapper and keyword position', () => {
    const root = workspace()
    for (const command of [
      'env FOO=bar sudo id',
      'command sudo id',
      'exec sudo id',
      'timeout 5 sudo id',
      'doas id',
      'time sudo id',
      'nohup sudo id',
      'if true; then sudo id; fi',
      'bash -c "env FOO=bar sudo id"',
      'sh -c "command doas id"',
    ]) {
      const violation = findGitSafetyViolation(command, 'bash', { workspaceRoot: root })
      assert.equal(violation?.kind, 'privilege-escalation', command)
    }
    for (const command of ['sudo id', '& sudo id', 'doas id', 'Start-Process sudo id', 'Start-Process -FilePath sudo -ArgumentList id']) {
      const violation = findGitSafetyViolation(command, 'pwsh', { workspaceRoot: root })
      assert.equal(violation?.kind, 'privilege-escalation', command)
    }
  })

  it('keeps quoted sudo mentions and ordinary commands allowed', () => {
    const root = workspace()
    for (const command of ['echo "sudo id"', 'grep -n sudo README.md', 'git status', 'doable task']) {
      assert.equal(findGitSafetyViolation(command, 'bash', { workspaceRoot: root }), undefined, command)
    }
    for (const command of ['Write-Output "sudo id"', 'git status']) {
      assert.equal(findGitSafetyViolation(command, 'pwsh', { workspaceRoot: root }), undefined, command)
    }
  })
})

describe('shell false positives and symbolic permissions', () => {
  it('allows dry-run git clean and reset pathspecs that only mention --hard', () => {
    const root = workspace()
    for (const command of [
      'git clean -n',
      'git clean -ndx',
      'git clean -fn',
      'git clean --dry-run -f',
      'git clean -fne keep-me',
      'git reset --soft HEAD~1 -- src/a.ts',
      'git reset -- src/a.ts',
      'git reset -- --hard',
    ]) {
      assert.equal(findGitSafetyViolation(command, 'bash', { workspaceRoot: root }), undefined, command)
    }
    for (const command of [
      'git clean -f',
      'git clean -fd',
      'git clean -f -e -n',
      'git clean -f --exclude --dry-run',
      'git clean --exclude=-n -f',
      'git clean -fe -n',
      'git reset --hard HEAD',
    ]) {
      assert.notEqual(findGitSafetyViolation(command, 'bash', { workspaceRoot: root }), undefined, command)
    }
  })

  it('denies symbolic chmod modes that grant write access to others while allowing scoped modes', () => {
    const root = workspace()
    for (const command of ['chmod o+w script.sh', 'chmod a+rwx script.sh', 'chmod go+w script.sh', 'chmod ugo+rw script.sh', 'chmod o=rwx script.sh']) {
      assert.equal(findGitSafetyViolation(command, 'bash', { workspaceRoot: root })?.kind, 'unsafe-permissions', command)
    }
    for (const command of ['chmod 755 script.sh', 'chmod u+x script.sh', 'chmod g+w script.sh', 'chmod o+r script.sh', 'chmod +x script.sh']) {
      assert.equal(findGitSafetyViolation(command, 'bash', { workspaceRoot: root }), undefined, command)
    }
  })
})

describe('ANSI-C quoted shell words', () => {
  it('decodes ANSI-C words before command and option checks', () => {
    const root = workspace()
    for (const command of [
      "$'git' commit --no-verify -m x",
      "git commit $'--no-verify' -m x",
      "git commit $'\\x2d\\x2dno-verify' -m x",
      "git commit $'\\u2d\\u2dno-verify' -m x",
      "$'\\u67it' commit --no-verify -m x",
      "$'\\x67it' reset --hard",
    ]) {
      assert.notEqual(findGitSafetyViolation(command, 'bash', { workspaceRoot: root }), undefined, command)
    }
    assert.equal(findGitSafetyViolation("git commit -m $'normal message'", 'bash', { workspaceRoot: root }), undefined)
  })
})

describe('shell heredoc script analysis', () => {
  it('analyzes heredocs passed to shells with option values', () => {
    const root = workspace()
    for (const command of [
      "bash <<'EOF'\ngit commit --no-verify -m x\nEOF",
      "bash -o pipefail <<'EOF'\ngit commit --no-verify -m x\nEOF",
      "bash +e <<'EOF'\ngit commit --no-verify -m x\nEOF",
      "bash -eo pipefail <<'EOF'\ngit commit --no-verify -m x\nEOF",
      "bash -euo pipefail <<'EOF'\ngit commit --no-verify -m x\nEOF",
      "sh -s <<'EOF'\ngit reset --hard\nEOF",
    ]) {
      assert.notEqual(findGitSafetyViolation(command, 'bash', { workspaceRoot: root }), undefined, command)
    }
    assert.equal(findGitSafetyViolation("cat <<'EOF'\ngit commit --no-verify -m x\nEOF", 'bash', { workspaceRoot: root }), undefined)
  })
})
