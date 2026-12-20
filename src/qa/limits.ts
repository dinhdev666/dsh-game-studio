/** Size budgets for QA context, references and recorded reports. */

export const QA_LIMITS = {
  /** One SKILL.md or role-card prompt. */
  skillFileBytes: 128 * 1024,
  /** One Markdown file under `references/`. */
  referenceFileBytes: 64 * 1024,
  /** All reviewed reference files for one skill. */
  referencesTotalBytes: 256 * 1024,
  /** Project guidance or shared studio rules loaded into context. */
  contextFileBytes: 128 * 1024,
  /** One packaged spec file. */
  specFileBytes: 128 * 1024,
  /** The packaged quality rubric. */
  rubricFileBytes: 128 * 1024,
  /** All content returned in one context report. */
  totalContextBytes: 1024 * 1024,
  /** A report supplied to `qa record`. */
  reportBytes: 1024 * 1024,
} as const

export interface QaTrimResult {
  readonly content: string
  readonly truncated: boolean
  readonly bytes: number
}

/** Trim UTF-8 text at a byte budget without leaving a broken code point. */
export function trimUtf8(content: string, maxBytes: number, label: string): QaTrimResult {
  const bytes = Buffer.byteLength(content)
  if (bytes <= maxBytes) return { content, truncated: false, bytes }
  const prefix = Buffer.from(content).subarray(0, Math.max(0, maxBytes)).toString('utf8').replace(/\uFFFD+$/u, '')
  const marker = `\n\n[... truncated: ${label} exceeds the ${maxBytes}-byte budget ...]\n`
  const trimmed = `${prefix}${marker}`
  return { content: trimmed, truncated: true, bytes: Buffer.byteLength(trimmed) }
}

export function utf8Size(content: string): number {
  return Buffer.byteLength(content)
}