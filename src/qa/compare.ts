/** Deterministic baseline comparison for QA results. */

import { inspectQaHistory, inspectQaHistoryFile, type QaEnvironment } from './assets.js'
import type {
  QaCompareEntry, QaCompareReport, QaCompareStatus, QaEntryKind, QaHistory, QaHistoryStatus,
} from './types.js'

const DIMENSIONS = ['static', 'spec', 'category'] as const
type Dimension = (typeof DIMENSIONS)[number]

/** Lower is better. NOT ASSESSED is worst because the result is unknown. */
const VERDICT_RANK: Readonly<Record<Dimension, Readonly<Record<string, number>>>> = {
  static: { COMPLIANT: 0, WARNINGS: 1, 'NON-COMPLIANT': 2, 'NOT ASSESSED': 3 },
  spec: { PASS: 0, PARTIAL: 1, FAIL: 2, 'NOT ASSESSED': 3 },
  category: { PASS: 0, WARNINGS: 1, FAIL: 2, 'NOT ASSESSED': 3 },
}

export interface CompareQaOptions {
  readonly baselinePath: string
}

function historyError(label: string, status: QaHistoryStatus, path: string, reason: string | undefined): Error {
  const detail = reason === undefined ? '' : ` (${reason})`
  if (status === 'absent') return new Error(`${label} history file not found at ${path}`)
  return new Error(`${label} history at ${path} is ${status}${detail}; expected a readable QA history snapshot`)
}

function validateHistoryVerdicts(label: string, history: QaHistory, path: string): void {
  for (const [key, entry] of Object.entries(history.entries)) {
    for (const dimension of DIMENSIONS) {
      const record = entry[dimension]
      if (record === undefined) continue
      if (!Object.hasOwn(VERDICT_RANK[dimension], record.result)) {
        throw new Error(`${label} history at ${path} has unknown ${dimension} verdict ${JSON.stringify(record.result)} for ${key}`)
      }
    }
  }
}

function splitKey(key: string): { kind: QaEntryKind; name: string } | undefined {
  const separator = key.indexOf(':')
  if (separator < 0) return undefined
  const kind = key.slice(0, separator)
  const name = key.slice(separator + 1)
  if ((kind !== 'skill' && kind !== 'agent') || name.length === 0) return undefined
  return { kind, name }
}

function compareStatus(baseline: string, current: string, dimension: Dimension): QaCompareStatus {
  const baselineRank = Object.hasOwn(VERDICT_RANK[dimension], baseline) ? VERDICT_RANK[dimension][baseline] : undefined
  const currentRank = Object.hasOwn(VERDICT_RANK[dimension], current) ? VERDICT_RANK[dimension][current] : undefined
  if (baselineRank === undefined || currentRank === undefined) throw new Error(`unknown ${dimension} verdict in comparison`)
  if (currentRank < baselineRank) return 'improved'
  if (currentRank > baselineRank) return 'regressed'
  return 'unchanged'
}

/** Compare current workspace history with one explicit baseline history snapshot. */
export function runQaCompare(env: QaEnvironment, options: CompareQaOptions): QaCompareReport {
  const baselineInspection = inspectQaHistoryFile(options.baselinePath)
  if (baselineInspection.status !== 'ok') {
    throw historyError('baseline', baselineInspection.status, baselineInspection.path, baselineInspection.reason)
  }
  validateHistoryVerdicts('baseline', baselineInspection.history, baselineInspection.path)
  const currentInspection = inspectQaHistory(env)
  if (currentInspection.status !== 'ok' && currentInspection.status !== 'absent') {
    throw historyError('current', currentInspection.status, currentInspection.path, currentInspection.reason)
  }
  validateHistoryVerdicts('current', currentInspection.history, currentInspection.path)

  const keys = [...new Set([...Object.keys(baselineInspection.history.entries), ...Object.keys(currentInspection.history.entries)])].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
  const entries: QaCompareEntry[] = []
  const summary = { improved: 0, unchanged: 0, regressed: 0, new: 0, missing: 0, total: 0 }
  for (const key of keys) {
    const identity = splitKey(key)
    if (identity === undefined) throw new Error(`history contains an invalid entry key ${JSON.stringify(key)}`)
    const baselineEntry = baselineInspection.history.entries[key]
    const currentEntry = currentInspection.history.entries[key]
    for (const dimension of DIMENSIONS) {
      const baseline = baselineEntry?.[dimension]
      const current = currentEntry?.[dimension]
      if (baseline === undefined && current === undefined) continue
      let status: QaCompareStatus
      if (baseline === undefined) status = 'new'
      else if (current === undefined) status = 'missing'
      else status = compareStatus(baseline.result, current.result, dimension)
      summary[status] += 1
      entries.push({
        key, kind: identity.kind, name: identity.name, dimension, status,
        ...(baseline === undefined ? {} : { baselineResult: baseline.result }),
        ...(current === undefined ? {} : { currentResult: current.result }),
      })
    }
  }
  summary.total = entries.length
  return {
    mode: 'compare', scope: env.scope, root: env.root,
    baseline: baselineInspection.path, current: currentInspection.path,
    currentStatus: currentInspection.status,
    entries, summary,
    regressed: summary.regressed > 0 || summary.missing > 0,
  }
}

function resultLabel(value: string | undefined): string {
  return value ?? '—'
}

export function formatQaCompareReport(report: QaCompareReport): string {
  const lines: string[] = []
  lines.push('=== QA Baseline Comparison ===', `Scope: ${report.scope}`, `Root: ${report.root}`)
  lines.push(`Baseline: ${report.baseline}`, `Current: ${report.current === '' ? '—' : report.current} (${report.currentStatus})`, '')
  lines.push(
    `Improved: ${report.summary.improved} · Unchanged: ${report.summary.unchanged} · Regressed: ${report.summary.regressed} · New: ${report.summary.new} · Missing: ${report.summary.missing}`,
  )
  const sections: QaCompareStatus[] = ['regressed', 'missing', 'improved', 'new', 'unchanged']
  for (const status of sections) {
    const rows = report.entries.filter((entry) => entry.status === status)
    if (rows.length === 0) continue
    lines.push('', status.toUpperCase())
    for (const row of rows) {
      lines.push(`  ${row.kind} ${row.name} [${row.dimension}]: ${resultLabel(row.baselineResult)} -> ${resultLabel(row.currentResult)}`)
    }
  }
  lines.push('', `RESULT: ${report.regressed ? 'REGRESSED' : 'OK'}`)
  return lines.join('\n') + '\n'
}
