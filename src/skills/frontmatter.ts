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

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Split a leading YAML frontmatter block from the markdown body. */
export function splitFrontmatter(text: string): { block: string; body: string } | undefined {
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

function decodeScalar(raw: string): string {
  const value = raw.trim()
  if (value.startsWith('"')) return unquoteDouble(value.slice(1, isClosed(value, '"') ? -1 : undefined))
  if (value.startsWith("'")) {
    return value.slice(1, isClosed(value, "'") ? -1 : undefined).replaceAll("''", "'")
  }
  return value.replace(/[ \t]+#.*$/u, '').trim()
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
    if (raw === '' || raw === '|' || raw === '>' || raw === '|-' || raw === '>-' || raw === '|+' || raw === '>+') {
      continue
    }
    const quote = raw.startsWith('"') ? '"' : raw.startsWith("'") ? "'" : undefined
    if (quote !== undefined) {
      while (!isClosed(raw, quote) && index < lines.length) {
        raw += ` ${(lines[index] ?? '').trim()}`
        index += 1
      }
    }
    fields.set(key, decodeScalar(raw))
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
export function parseSkillDocument(text: string): ParsedSkill {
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
  const body = split.body.trim()
  if (body.length === 0) return { ok: false, reason: 'empty skill body' }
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
    body,
  }
}
