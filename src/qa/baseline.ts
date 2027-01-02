/** Snapshot current workspace QA history as an explicit comparison baseline. */

import { lstatSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { inspectQaHistory, type QaEnvironment } from './assets.js'
import type { QaScope } from './types.js'

export interface QaBaselineReport {
  readonly mode: 'baseline'
  readonly scope: QaScope
  readonly root: string
  readonly historyPath: string
  readonly baselinePath: string
  readonly entries: number
}

export interface QaBaselineOptions {
  readonly baselinePath: string
}

/** Validate current history and write an atomic baseline snapshot without changing workspace history. */
export function writeQaBaseline(env: QaEnvironment, options: QaBaselineOptions): QaBaselineReport {
  if (env.scope !== 'workspace') throw new Error('baseline snapshots can be created only in workspace scope')
  const inspection = inspectQaHistory(env)
  if (inspection.status !== 'ok') {
    const detail = inspection.reason === undefined ? '' : ` (${inspection.reason})`
    throw new Error(`cannot create baseline: QA history at ${inspection.path} is ${inspection.status}${detail}`)
  }
  const baselinePath = resolve(options.baselinePath)
  try {
    const info = lstatSync(baselinePath)
    if (info.isSymbolicLink() || !info.isFile()) throw new Error(`refusing to overwrite non-regular baseline path: ${baselinePath}`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  mkdirSync(dirname(baselinePath), { recursive: true })
  const temp = `${baselinePath}.${process.pid}.${Date.now().toString(36)}.tmp`
  try {
    writeFileSync(temp, `${JSON.stringify(inspection.history, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    renameSync(temp, baselinePath)
  } catch (error) {
    try { unlinkSync(temp) } catch { /* temp may not exist */ }
    throw error
  }
  return {
    mode: 'baseline',
    scope: env.scope,
    root: env.root,
    historyPath: inspection.path,
    baselinePath,
    entries: Object.keys(inspection.history.entries).length,
  }
}

export function formatQaBaselineReport(report: QaBaselineReport): string {
  return [
    `Saved QA baseline with ${report.entries} ${report.entries === 1 ? 'entry' : 'entries'}.`,
    `History: ${report.historyPath}`,
    `Baseline: ${report.baselinePath}`,
    '',
  ].join('\n')
}
