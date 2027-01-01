import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { checkGameDirectory } from '../src/game/check.js'
import { writeGameProvenance } from '../src/game/provenance.js'

const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function write(root: string, rel: string, content: string | Buffer): void {
  const file = join(root, ...rel.split('/'))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

// Build rule-sensitive tokens at runtime so this test file never trips its own scanner.
const REWARDED_AD = 'create' + 'RewardedVideoAd'
const SHOW_REWARDED = 'show' + 'Rewarded'
const OM = '__om' + 'Game'
const SELF_TESTS = 'runSelf' + 'Tests'
const LIFE_SDK = 'OpenDesign' + 'GameSDK'
const AD_HOSTS = ['wx', 'tt', 'qq', 'ks', 'my']
const AD_CALLS = [
  ...AD_HOSTS.map((host) => `${host}.${REWARDED_AD}()`),
  'sud.' + 'game' + '.show()',
  `new ${'Poki' + 'SDK'}()`,
  `${'Crazy' + 'Games'}.init()`,
  `bridge.${'advertisement'}.show()`,
]

function benignGame(): string {
  const root = temp('dsh-game-check-ok-')
  write(root, 'index.html', [
    '<!doctype html>',
    '<html><head><meta charset="utf-8"><title>Fixture</title>',
    '<link rel="stylesheet" href="./style.css">',
    '</head><body>',
    '<canvas id="game"></canvas>',
    '<img src="assets/cover.png?v=1" alt="cover">',
    '<a href="#play">Play</a>',
    '<script src="main.js"></script>',
    '</body></html>',
  ].join('\n'))
  write(root, 'style.css', 'canvas { display: block; }\n')
  write(root, 'main.js', [
    `const sdk = new ${LIFE_SDK}()`,
    'sdk.lifecycle.gameplayStart()',
    'sdk.lifecycle.gameplayStop()',
    `function watchAd() { return sdk.ads.${SHOW_REWARDED}().then((result) => { if (result.rewarded === true) grantReward() }) }`,
    `window.${OM} = { ${SELF_TESTS}() { return [] } }`,
  ].join('\n'))
  write(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))
  write(root, 'game.json', JSON.stringify({ status: 'ready', title: 'Fixture Game' }))
  write(root, 'tuning.json', JSON.stringify({ speed: 1.5, gravity: { default: 9.8, min: 0, max: 20 }, jump: { value: 3 } }))
  return root
}

describe('checkGameDirectory target validation', () => {
  it('throws on a missing target', () => {
    assert.throws(() => checkGameDirectory(join(temp('dsh-game-check-missing-'), 'nope')), /does not exist|not a directory/)
  })
  it('throws when the target is a file', () => {
    const root = temp('dsh-game-check-file-')
    write(root, 'index.html', '<!doctype html>')
    assert.throws(() => checkGameDirectory(join(root, 'index.html')), /not a directory/)
  })
})

describe('checkGameDirectory benign game', () => {
  it('passes a clean offline game with zero issues and accurate file count', () => {
    const root = benignGame()
    const report = checkGameDirectory(root)
    assert.deepEqual(report.issues, [])
    assert.equal(report.ok, true)
    assert.equal(report.checkedFiles, 6)
    assert.equal(report.target, root)
  })
})

describe('checkGameDirectory GAME001 and offline rules', () => {
  it('reports GAME001 when index.html is missing', () => {
    const root = temp('dsh-game-check-noindex-')
    write(root, 'main.js', 'console.log(1)\n')
    const report = checkGameDirectory(root)
    assert.equal(report.ok, false)
    assert.equal(report.checkedFiles, 1)
    const issue = report.issues.find((i) => i.code === 'GAME001')
    assert.ok(issue)
    assert.equal(issue.severity, 'error')
  })

  it('flags external script src as OFFLINE001 error but ignores comments and data URLs', () => {
    const root = temp('dsh-game-check-offline-')
    write(root, 'index.html', [
      '<!doctype html>',
      '<!-- <script src="https://cdn.example.com/old.js"></script> -->',
      '<script src="data:text/javascript,console.log(1)"></script>',
      '<script src="https://cdn.example.com/sdk.js"></script>',
    ].join('\n'))
    const report = checkGameDirectory(root)
    const offline = report.issues.filter((i) => i.code === 'OFFLINE001')
    assert.equal(offline.length, 1)
    assert.equal(offline[0]?.severity, 'error')
    assert.equal(offline[0]?.path, 'index.html')
    assert.equal(report.ok, false)
  })

  it('warns for external stylesheet links and external inline module imports error', () => {
    const root = temp('dsh-game-check-offline-link-')
    write(root, 'index.html', [
      '<!doctype html>',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
      '<script type="module">import { x } from "https://esm.sh/pkg"</script>',
    ].join('\n'))
    const report = checkGameDirectory(root)
    const offline = report.issues.filter((i) => i.code === 'OFFLINE001')
    assert.equal(offline.length, 2)
    const linkIssue = offline.find((i) => i.message.includes('fonts.googleapis.com'))
    assert.equal(linkIssue?.severity, 'warning')
    const moduleIssue = offline.find((i) => i.message.includes('esm.sh'))
    assert.equal(moduleIssue?.severity, 'error')
  })

  it('reports ASSET001 for missing local src and href references', () => {
    const root = temp('dsh-game-check-assets-')
    write(root, 'index.html', [
      '<!doctype html>',
      '<script src="./missing.js"></script>',
      '<link rel="stylesheet" href="css/missing.css">',
      '<img src="assets/missing.png">',
    ].join('\n'))
    const report = checkGameDirectory(root)
    const assets = report.issues.filter((i) => i.code === 'ASSET001')
    assert.equal(assets.length, 3)
    assert.ok(assets.every((i) => i.severity === 'error' && i.path === 'index.html'))
    assert.equal(report.ok, false)
  })

  it('ignores anchors, mailto, javascript, query/hash suffixes and existing local files', () => {
    const root = temp('dsh-game-check-assets-ok-')
    write(root, 'index.html', [
      '<!doctype html>',
      '<a href="#top">Top</a>',
      '<a href="mailto:dev@example.com">Mail</a>',
      '<a href="javascript:void(0)">Noop</a>',
      '<img src="assets/cover.png?v=2#frag">',
      '<script src="./main.js"></script>',
    ].join('\n'))
    write(root, 'main.js', `window.${OM} = { ${SELF_TESTS}() { return [] } }\n`)
    write(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    const report = checkGameDirectory(root)
    assert.deepEqual(report.issues.filter((i) => i.code === 'ASSET001'), [])
  })

  it('warns but does not error for root-absolute asset paths', () => {
    const root = temp('dsh-game-check-rootpath-')
    write(root, 'index.html', '<!doctype html><script src="/shared/engine.js"></script>\n')
    const report = checkGameDirectory(root)
    const assets = report.issues.filter((i) => i.code === 'ASSET001')
    assert.equal(assets.length, 1)
    assert.equal(assets[0]?.severity, 'warning')
  })

  it('rejects local references that escape the game directory', () => {
    const root = temp('dsh-game-check-escape-')
    write(root, 'index.html', '<!doctype html><script src="../../outside.js"></script>\n')
    const report = checkGameDirectory(root)
    const assets = report.issues.filter((i) => i.code === 'ASSET001')
    assert.equal(assets.length, 1)
    assert.equal(assets[0]?.severity, 'error')
  })
})

describe('checkGameDirectory ad rules', () => {
  for (const [index, call] of AD_CALLS.entries()) {
    it(`reports AD001 for direct ad-channel call #${index + 1}`, () => {
      const root = temp('dsh-game-check-ad-')
      write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
      write(root, 'main.js', `const ad = ${call}\n`)
      const report = checkGameDirectory(root)
      const ad = report.issues.filter((i) => i.code === 'AD001')
      assert.equal(ad.length, 1)
      assert.equal(ad[0]?.severity, 'error')
      assert.equal(ad[0]?.path, 'main.js')
      assert.equal(report.ok, false)
    })
  }

  it('ignores ad SDK calls inside comments and URL strings', () => {
    const root = temp('dsh-game-check-ad-comments-')
    write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
    write(root, 'main.js', [
      `// ${AD_HOSTS[0]}.${REWARDED_AD}() in a comment`,
      `/* ${'Poki' + 'SDK'}.init() in a block comment */`,
      'const url = "https://cdn.example.com/sdk.js"',
      'console.log(url)',
    ].join('\n'))
    const report = checkGameDirectory(root)
    assert.deepEqual(report.issues.filter((i) => i.code === 'AD001'), [])
  })

  it('warns AD002 when showRewarded is called without a rewarded === true guard', () => {
    const root = temp('dsh-game-check-ad-flow-')
    write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
    write(root, 'main.js', `function watch() { return sdk.ads.${SHOW_REWARDED}('slot') }\n`)
    const report = checkGameDirectory(root)
    const flow = report.issues.filter((i) => i.code === 'AD002')
    assert.equal(flow.length, 1)
    assert.equal(flow[0]?.severity, 'warning')
    assert.equal(flow[0]?.path, 'main.js')
  })

  it('accepts showRewarded with rewarded === true or rewarded !== true guards', () => {
    for (const guard of ['result.rewarded === true', 'result.rewarded !== true']) {
      const root = temp('dsh-game-check-ad-flow-ok-')
      write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
      write(root, 'main.js', `const result = await sdk.ads.${SHOW_REWARDED}('slot'); if (${guard}) grant()\n`)
      const report = checkGameDirectory(root)
      assert.deepEqual(report.issues.filter((i) => i.code === 'AD002'), [])
    }
  })

  it('does not emit AD002 when showRewarded is absent', () => {
    const root = temp('dsh-game-check-ad-flow-none-')
    write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
    write(root, 'main.js', 'export const value = 1\n')
    const report = checkGameDirectory(root)
    assert.deepEqual(report.issues.filter((i) => i.code === 'AD002'), [])
  })

  it('warns AD004 when lifecycle SDK lacks gameplayStart or gameplayStop', () => {
    const root = temp('dsh-game-check-lifecycle-')
    write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
    write(root, 'main.js', `const sdk = new ${LIFE_SDK}()\nsdk.lifecycle.gameplayStart()\n`)
    const report = checkGameDirectory(root)
    const life = report.issues.filter((i) => i.code === 'AD004')
    assert.equal(life.length, 1)
    assert.equal(life[0]?.severity, 'warning')
    assert.equal(life[0]?.path, 'main.js')
  })

  it('accepts lifecycle code with both gameplayStart and gameplayStop', () => {
    const root = temp('dsh-game-check-lifecycle-ok-')
    write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
    write(root, 'main.js', [
      `const sdk = new ${LIFE_SDK}()`,
      'sdk.lifecycle.gameplayStart()',
      'sdk.lifecycle.gameplayStop()',
    ].join('\n'))
    const report = checkGameDirectory(root)
    assert.deepEqual(report.issues.filter((i) => i.code === 'AD004'), [])
  })
})

describe('checkGameDirectory self-test and cover advisories', () => {
  it('warns SELFTEST001 when index.html has no self-test contract', () => {
    const root = temp('dsh-game-check-selftest1-')
    write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
    write(root, 'main.js', 'export const value = 1\n')
    const report = checkGameDirectory(root)
    const selfTest = report.issues.filter((i) => i.code === 'SELFTEST001')
    assert.equal(selfTest.length, 1)
    assert.equal(selfTest[0]?.severity, 'warning')
    assert.equal(report.ok, true)
  })

  it('escalates SELFTEST001 and COVER001 to errors in strict mode', () => {
    const root = temp('dsh-game-check-strict-')
    write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
    write(root, 'main.js', 'export const value = 1\n')
    const report = checkGameDirectory(root, { strict: true })
    const selfTest = report.issues.filter((i) => i.code === 'SELFTEST001')
    assert.equal(selfTest[0]?.severity, 'error')
    const cover = report.issues.filter((i) => i.code === 'COVER001')
    assert.equal(cover[0]?.severity, 'error')
    assert.equal(report.ok, false)
  })

  it('warns COVER001 when assets/cover.png is missing and stays silent when present', () => {
    const root = temp('dsh-game-check-cover-')
    write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
    write(root, 'main.js', `window.${OM} = { ${SELF_TESTS}() { return [] } }\n`)
    const missing = checkGameDirectory(root)
    assert.equal(missing.issues.filter((i) => i.code === 'COVER001').length, 1)
    assert.equal(missing.ok, true)
    write(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    assert.equal(checkGameDirectory(root).issues.filter((i) => i.code === 'COVER001').length, 0)
  })

  it('warns SELFTEST002 when __omGame is present without runSelfTests', () => {
    const root = temp('dsh-game-check-selftest2-')
    write(root, 'index.html', '<!doctype html><script src="main.js"></script>\n')
    write(root, 'main.js', `window.${OM} = {}
`)
    const report = checkGameDirectory(root)
    const selfTest = report.issues.filter((i) => i.code === 'SELFTEST002')
    assert.equal(selfTest.length, 1)
    assert.equal(selfTest[0]?.severity, 'warning')
    assert.equal(selfTest[0]?.path, 'main.js')
    assert.deepEqual(report.issues.filter((i) => i.code === 'SELFTEST001'), [])
  })
})

describe('checkGameDirectory metadata rules', () => {
  it('reports GAMEJSON001 error for malformed game.json and non-object roots', () => {
    for (const raw of ['{', '[]', 'null']) {
      const root = temp('dsh-game-check-gamejson-bad-')
      write(root, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
      write(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
      write(root, 'game.json', raw)
      const report = checkGameDirectory(root)
      const issue = report.issues.find((i) => i.code === 'GAMEJSON001')
      assert.equal(issue?.severity, 'error', raw)
      assert.equal(report.ok, false, raw)
    }
  })

  it('reports GAMEJSON001 error for invalid status and warning for missing status', () => {
    const bad = temp('dsh-game-check-gamejson-status-')
    write(bad, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
    write(bad, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    write(bad, 'game.json', JSON.stringify({ status: 'shipped' }))
    const badIssue = checkGameDirectory(bad).issues.find((i) => i.code === 'GAMEJSON001')
    assert.equal(badIssue?.severity, 'error')

    const missing = temp('dsh-game-check-gamejson-nostatus-')
    write(missing, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
    write(missing, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    write(missing, 'game.json', JSON.stringify({ title: 'No Status' }))
    const missingIssue = checkGameDirectory(missing).issues.find((i) => i.code === 'GAMEJSON001')
    assert.equal(missingIssue?.severity, 'warning')
  })

  it('warns GAMEJSON001 for ready/published games missing title or cover', () => {
    const root = temp('dsh-game-check-gamejson-ready-')
    write(root, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
    write(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    write(root, 'game.json', JSON.stringify({ status: 'ready' }))
    const ready = checkGameDirectory(root)
    const warnings = ready.issues.filter((i) => i.code === 'GAMEJSON001')
    assert.equal(warnings.length, 1)
    assert.equal(warnings[0]?.severity, 'warning')
    assert.equal(ready.ok, true)

    write(root, 'game.json', JSON.stringify({ status: 'published', title: 'Done' }))
    assert.deepEqual(checkGameDirectory(root).issues.filter((i) => i.code === 'GAMEJSON001'), [])

    const noCover = temp('dsh-game-check-gamejson-nocover-')
    write(noCover, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
    write(noCover, 'game.json', JSON.stringify({ status: 'published', title: 'Done' }))
    const coverWarnings = checkGameDirectory(noCover).issues.filter((i) => i.code === 'GAMEJSON001')
    assert.equal(coverWarnings.length, 1)
    assert.equal(coverWarnings[0]?.severity, 'warning')
  })

  it('accepts building/failed statuses without title or cover metadata', () => {
    for (const status of ['building', 'failed']) {
      const root = temp('dsh-game-check-gamejson-building-')
      write(root, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
      write(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
      write(root, 'game.json', JSON.stringify({ status }))
      assert.deepEqual(checkGameDirectory(root).issues.filter((i) => i.code === 'GAMEJSON001'), [], status)
    }
  })

  it('validates tuning.json entries and warns TUNING001 on bad shapes', () => {
    const good = temp('dsh-game-check-tuning-ok-')
    write(good, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
    write(good, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    write(good, 'tuning.json', JSON.stringify({
      speed: 1.5,
      gravity: { default: 9.8, min: 0, max: 20 },
      jump: { value: 3 },
      friction: { default: 0.5, min: 0, max: 1 },
    }))
    assert.deepEqual(checkGameDirectory(good).issues.filter((i) => i.code === 'TUNING001'), [])

    const bad = temp('dsh-game-check-tuning-bad-')
    write(bad, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
    write(bad, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    write(bad, 'tuning.json', JSON.stringify({
      speed: 'fast',
      gravity: { default: 'high' },
      empty: {},
      list: [1, 2],
      nothing: null,
      partial: { min: 'low', max: 3 },
    }))
    const report = checkGameDirectory(bad)
    const tuning = report.issues.filter((i) => i.code === 'TUNING001')
    assert.equal(tuning.length, 6)
    assert.ok(tuning.every((i) => i.severity === 'warning' && i.path === 'tuning.json'))
    assert.equal(report.ok, true)
  })

  it('warns TUNING001 for malformed tuning.json', () => {
    const root = temp('dsh-game-check-tuning-json-')
    write(root, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
    write(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    write(root, 'tuning.json', '{')
    const issue = checkGameDirectory(root).issues.find((i) => i.code === 'TUNING001')
    assert.equal(issue?.severity, 'warning')
    assert.equal(issue?.path, 'tuning.json')
  })
})

describe('checkGameDirectory bounded scan', () => {
  it('ignores excluded dirs, hidden dirs, markdown and binaries for text checks', () => {
    const root = temp('dsh-game-check-ignore-')
    write(root, 'index.html', `<!doctype html><script>window.${OM} = { ${SELF_TESTS}() {} }</script>\n`)
    write(root, 'assets/cover.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]))
    for (const dir of ['node_modules/pkg', 'dist', 'build', 'coverage', '.git', '.hidden']) {
      write(root, `${dir}/main.js`, `const ad = ${AD_CALLS[0]}\n`)
    }
    write(root, 'README.md', `${AD_HOSTS[0]}.${REWARDED_AD}()\n`)
    write(root, 'assets/raw.bin', Buffer.from(`\u0000${AD_CALLS[0]}`))
    const report = checkGameDirectory(root)
    assert.deepEqual(report.issues.filter((i) => i.code === 'AD001'), [])
    assert.equal(report.checkedFiles, 4)
  })
})

describe('writeGameProvenance', () => {
  function sha256(content: string): string {
    return createHash('sha256').update(content).digest('hex')
  }

  it('throws on invalid targets', () => {
    const root = temp('dsh-game-prov-invalid-')
    assert.throws(() => writeGameProvenance(join(root, 'missing')), /does not exist|not a directory/)
    write(root, 'file.txt', 'x')
    assert.throws(() => writeGameProvenance(join(root, 'file.txt')), /not a directory/)
  })

  it('computes sorted hashes without writing unless write is true', () => {
    const root = temp('dsh-game-prov-dry-')
    write(root, 'z.txt', 'last\n')
    write(root, 'assets/a.txt', 'alpha\n')
    write(root, 'index.html', '<!doctype html>\n')
    write(root, 'node_modules/pkg/index.js', 'ignored\n')
    write(root, 'dist/out.js', 'ignored\n')
    write(root, '.git/config', 'ignored\n')
    write(root, 'build/out.js', 'ignored\n')
    write(root, 'coverage/lcov.info', 'ignored\n')
    const report = writeGameProvenance(root)
    assert.equal(report.ok, true)
    assert.deepEqual(report.issues, [])
    assert.equal(report.target, root)
    assert.equal(report.file, join(root, 'provenance.json'))
    assert.deepEqual(report.files.map((f) => f.path), ['assets/a.txt', 'index.html', 'z.txt'])
    const first = report.files[0]
    assert.equal(first?.sha256, sha256('alpha\n'))
    assert.equal(first?.bytes, 6)
    assert.equal(existsSync(join(root, 'provenance.json')), false)
  })

  it('writes provenance atomically and passes on re-check', () => {
    const root = temp('dsh-game-prov-write-')
    write(root, 'index.html', '<!doctype html>\n')
    write(root, 'assets/a.txt', 'alpha\n')
    const written = writeGameProvenance(root, { write: true })
    assert.equal(written.ok, true)
    assert.deepEqual(written.issues, [])
    assert.deepEqual(written.files.map((f) => f.path), ['assets/a.txt', 'index.html'])
    const raw = JSON.parse(readFileSync(join(root, 'provenance.json'), 'utf8'))
    assert.equal(raw.schema, 'dsh-game-provenance/1')
    assert.equal(raw.algorithm, 'sha256')
    assert.deepEqual(raw.files, written.files)
    const leftovers = writeGameProvenance(root)
    assert.equal(leftovers.ok, true)
    assert.deepEqual(leftovers.issues, [])
    assert.deepEqual(leftovers.files, written.files)
  })

  it('reports PROV001 on modified, extra and missing files', () => {
    const root = temp('dsh-game-prov-mismatch-')
    write(root, 'index.html', '<!doctype html>\n')
    write(root, 'assets/a.txt', 'alpha\n')
    writeGameProvenance(root, { write: true })

    write(root, 'assets/a.txt', 'tampered\n')
    const modified = writeGameProvenance(root)
    assert.equal(modified.ok, false)
    assert.ok(modified.issues.some((i) => i.code === 'PROV001' && i.severity === 'error' && i.message.includes('assets/a.txt')))

    writeGameProvenance(root, { write: true })
    write(root, 'assets/b.txt', 'extra\n')
    const extra = writeGameProvenance(root)
    assert.equal(extra.ok, false)
    assert.ok(extra.issues.some((i) => i.code === 'PROV001' && i.message.includes('assets/b.txt')))

    rmSync(join(root, 'assets/b.txt'))
    rmSync(join(root, 'assets/a.txt'))
    const missing = writeGameProvenance(root)
    assert.equal(missing.ok, false)
    assert.ok(missing.issues.some((i) => i.code === 'PROV001' && i.message.includes('assets/a.txt')))
  })

  it('reports PROV001 for malformed existing provenance and refreshes it on write', () => {
    const root = temp('dsh-game-prov-malformed-')
    write(root, 'index.html', '<!doctype html>\n')
    write(root, 'provenance.json', '{not json')
    const report = writeGameProvenance(root)
    assert.equal(report.ok, false)
    assert.equal(report.issues.filter((i) => i.code === 'PROV001').length, 1)
    const refreshed = writeGameProvenance(root, { write: true })
    assert.equal(refreshed.ok, true)
    assert.deepEqual(refreshed.issues, [])
    assert.equal(writeGameProvenance(root).ok, true)
  })

  it('omits symlinked files and excludes the provenance output itself', () => {
    const root = temp('dsh-game-prov-symlink-')
    const outside = temp('dsh-game-prov-outside-')
    write(outside, 'secret.txt', 'secret\n')
    write(root, 'index.html', '<!doctype html>\n')
    symlinkSync(join(outside, 'secret.txt'), join(root, 'linked.txt'))
    const written = writeGameProvenance(root, { write: true })
    assert.equal(written.ok, true)
    assert.deepEqual(written.files.map((f) => f.path), ['index.html'])
    const parsed = JSON.parse(readFileSync(join(root, 'provenance.json'), 'utf8'))
    assert.deepEqual(parsed.files.map((f: { path: string }) => f.path), ['index.html'])
    assert.equal(writeGameProvenance(root).ok, true)
  })

  it('refuses a symlinked provenance.json with PROV002', () => {
    const root = temp('dsh-game-prov-output-link-')
    const outside = temp('dsh-game-prov-output-outside-')
    write(outside, 'real.json', '{"keep":true}\n')
    write(root, 'index.html', '<!doctype html>\n')
    symlinkSync(join(outside, 'real.json'), join(root, 'provenance.json'))
    const report = writeGameProvenance(root, { write: true })
    assert.equal(report.ok, false)
    assert.ok(report.issues.some((i) => i.code === 'PROV002' && i.severity === 'error'))
    assert.equal(lstatSync(join(root, 'provenance.json')).isSymbolicLink(), true)
    assert.equal(readFileSync(join(outside, 'real.json'), 'utf8'), '{"keep":true}\n')
  })
})
