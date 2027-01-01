/**
 * Frontmatter reader for packaged DSH Game Studio skills.
 *
 * Only the fields the DSH skill registry consumes are parsed. Unknown keys are
 * ignored, matching the registry's forward-compatible behavior.
 */

export interface SkillFrontmatter {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly userInvocable: boolean
  readonly modelInvocable: boolean
}

export type ParsedSkill =
  | { readonly ok: true; readonly frontmatter: SkillFrontmatter; readonly body: string }
  | { readonly ok: false; readonly reason: string }

export type ParsedSkillFrontmatter =
  | { readonly ok: true; readonly frontmatter: SkillFrontmatter }
  | { readonly ok: false; readonly reason: string }

/** Minimal reader surface satisfied by an open `FileHandle`. */
export interface FrontmatterReader {
  read(buffer: Buffer, offset: number, length: number, position: number): Promise<{ readonly bytesRead: number }>
}

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const FRONTMATTER_PREFIX = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u

/** Split a leading YAML frontmatter block from the markdown body. */
function splitFrontmatter(text: string): { block: string; body: string } | undefined {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!normalized.startsWith('---\n')) return undefined
  const lines = normalized.split('\n')
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === '---') {
      return { block: lines.slice(1, index).join('\n'), body: lines.slice(index + 1).join('\n') }
    }
  }
  return undefined
}

function unquoteDouble(value: string): string {
  let result = ''
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (char !== '\\') {
      result += char
      continue
    }
    const next = value[index + 1]
    index += 1
    if (next === undefined) break
    if (next === 'n') result += '\n'
    else if (next === 'r') result += '\r'
    else if (next === 't') result += '\t'
    else result += next
  }
  return result
}

function isClosed(value: string, quote: '"' | "'"): boolean {
  for (let index = 1; index < value.length; index += 1) {
    const char = value[index]
    if (quote === '"' && char === '\\') {
      index += 1
      continue
    }
    if (char === quote) {
      if (quote === "'" && value[index + 1] === "'") {
        index += 1
        continue
      }
      return true
    }
  }
  return false
}

function closingQuote(value: string, quote: '"' | "'"): number {
  for (let index = 1; index < value.length; index += 1) {
    const char = value[index]
    if (quote === '"' && char === '\\') {
      index += 1
      continue
    }
    if (char === quote) {
      if (quote === "'" && value[index + 1] === "'") {
        index += 1
        continue
      }
      return index
    }
  }
  return -1
}

function decodeScalar(raw: string): string {
  const value = raw.trim()
  if (value.startsWith('"')) {
    const end = closingQuote(value, '"')
    return unquoteDouble(value.slice(1, end === -1 ? undefined : end))
  }
  if (value.startsWith("'")) {
    const end = closingQuote(value, "'")
    return value.slice(1, end === -1 ? undefined : end).replaceAll("''", "'")
  }
  return value.replace(/[ \t]+#.*$/u, '').trim()
}

function foldLines(lines: readonly string[]): string {
  let out = ''
  let breaks = 0
  let started = false
  for (const line of lines) {
    if (line === '') {
      if (started) breaks += 1
      continue
    }
    if (!started) {
      out = line
      started = true
      breaks = 0
    } else if (breaks > 0) {
      out += `${'\n'.repeat(breaks)}${line}`
      breaks = 0
    } else {
      out += ` ${line}`
    }
  }
  return out
}

function blockScalarValue(lines: readonly string[], style: '>' | '|', chomp: string): string {
  let end = lines.length
  while (end > 0 && lines[end - 1] === '') end -= 1
  const trailing = lines.length - end
  const core = lines.slice(0, end)
  if (core.length === 0) return ''
  const content = style === '>' ? foldLines(core) : core.join('\n')
  if (chomp === '-') return content
  if (chomp === '+') return `${content}${'\n'.repeat(trailing + 1)}`
  return `${content}\n`
}

/** Collect indented continuation lines, stripping the block's base indent. */
function collectIndented(lines: readonly string[], start: number): { collected: string[]; next: number } {
  let index = start
  let indent: number | undefined
  const collected: string[] = []
  while (index < lines.length) {
    const line = lines[index] ?? ''
    if (/^[ \t]*$/u.test(line)) {
      collected.push('')
      index += 1
      continue
    }
    const leading = /^[ \t]*/u.exec(line)?.[0].length ?? 0
    if (leading === 0) break
    indent ??= leading
    if (leading < indent) break
    collected.push(line.slice(indent))
    index += 1
  }
  return { collected, next: index }
}

function parseScalarFields(block: string): Map<string, string> {
  const lines = block.split('\n')
  const fields = new Map<string, string>()
  let index = 0
  while (index < lines.length) {
    const line = lines[index] ?? ''
    const match = /^([A-Za-z][\w-]*):[ \t]*(.*)$/u.exec(line)
    if (match === null) {
      index += 1
      continue
    }
    const key = match[1] ?? ''
    let raw = (match[2] ?? '').trim()
    index += 1
    const blockHeader = /^([|>])([+-])?$/u.exec(raw)
    if (blockHeader !== null) {
      const block = collectIndented(lines, index)
      index = block.next
      const value = blockScalarValue(block.collected, blockHeader[1] as '>' | '|', blockHeader[2] ?? '')
      if (value.length > 0) fields.set(key, value)
      continue
    }
    if (raw === '') {
      const block = collectIndented(lines, index)
      index = block.next
      const value = foldLines(block.collected.map((entry) => entry.trim()))
      if (value.length > 0) fields.set(key, value)
      continue
    }
    const quote = raw.startsWith('"') ? '"' : raw.startsWith("'") ? "'" : undefined
    if (quote !== undefined) {
      while (!isClosed(raw, quote) && index < lines.length) {
        raw += ` ${(lines[index] ?? '').trim()}`
        index += 1
      }
      fields.set(key, decodeScalar(raw))
      continue
    }
    const block = collectIndented(lines, index)
    index = block.next
    const continuation = block.collected.filter((entry) => entry.length > 0).map((entry) => entry.trim())
    fields.set(key, continuation.length === 0 ? decodeScalar(raw) : foldLines([decodeScalar(raw), ...block.collected.map((entry) => entry.trim())]))
  }
  return fields
}

function parseBoolean(fields: Map<string, string>, key: string, fallback: boolean): boolean {
  const value = fields.get(key)?.toLowerCase()
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

/** Parse and validate one packaged SKILL.md document. */
export function parseSkillFrontmatter(text: string): ParsedSkillFrontmatter {
  const split = splitFrontmatter(text)
  if (split === undefined) return { ok: false, reason: 'missing YAML frontmatter' }
  const fields = parseScalarFields(split.block)
  const name = fields.get('name')
  const description = fields.get('description')
  if (name === undefined || name.length === 0) return { ok: false, reason: 'frontmatter requires a name' }
  if (!SKILL_NAME.test(name)) return { ok: false, reason: `invalid skill name "${name}"` }
  if (description === undefined || description.length === 0) {
    return { ok: false, reason: 'frontmatter requires a description' }
  }
  const whenToUse = fields.get('whenToUse')
  return {
    ok: true,
    frontmatter: {
      name,
      description,
      ...(whenToUse === undefined || whenToUse.length === 0 ? {} : { whenToUse }),
      userInvocable: parseBoolean(fields, 'user-invocable', true),
      modelInvocable: !parseBoolean(fields, 'disable-model-invocation', false),
    },
  }
}

/** Parse and validate one packaged SKILL.md document, including its body. */
export function parseSkillDocument(text: string): ParsedSkill {
  const split = splitFrontmatter(text)
  if (split === undefined) return { ok: false, reason: 'missing YAML frontmatter' }
  const parsed = parseSkillFrontmatter(text)
  if (!parsed.ok) return parsed
  const body = split.body.trim()
  if (body.length === 0) return { ok: false, reason: 'empty skill body' }
  return { ok: true, frontmatter: parsed.frontmatter, body }
}

/**
 * Read only the leading frontmatter block. Catalog listing does not need the
 * body, so stop as soon as the closing delimiter has been read.
 */
export async function readFrontmatterPrefix(reader: FrontmatterReader, chunkSize = 4096): Promise<string> {
  const chunks: Buffer[] = []
  let position = 0
  for (;;) {
    const buffer = Buffer.allocUnsafe(chunkSize)
    const { bytesRead } = await reader.read(buffer, 0, chunkSize, position)
    if (bytesRead <= 0) break
    chunks.push(buffer.subarray(0, bytesRead))
    position += bytesRead
    const text = Buffer.concat(chunks).toString('utf8')
    const match = FRONTMATTER_PREFIX.exec(text)
    if (match !== null) return match[0]
  }
  return Buffer.concat(chunks).toString('utf8')
}
