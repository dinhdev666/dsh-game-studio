/**
 * Tool-argument and tool-result inspection for studio hooks.
 *
 * Shapes follow the installed DSH file tools: write/edit return `value.path`,
 * apply_patch returns `value.affectedPaths`, and str_replace_editor returns a
 * string while carrying its target in `arguments.path`.
 */

import { resolve } from 'node:path'
import type { HookToolResultLike } from './types.js'
import {
  asRecord,
  nonEmptyString,
  relativeToWorkspace,
  type StudioWorkspace,
} from './workspace.js'

export const FILE_MUTATION_TOOLS = ['write', 'edit', 'apply_patch', 'str_replace_editor'] as const
export const SHELL_TOOLS = ['bash', 'pwsh'] as const

const MUTATING_EDITOR_COMMANDS = new Set(['create', 'str_replace', 'insert'])

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : []
}

/** Extract mutation paths from DSH apply_patch text headers. */
export function patchHeaderPaths(patch: string): string[] {
  const paths: string[] = []
  for (const line of patch.split(/\r?\n/)) {
    const operation = /^\*\*\* (?:Add|Update|Delete) File:[ \t]*(.+?)[ \t]*$/.exec(line)
    if (operation?.[1] !== undefined) {
      paths.push(operation[1])
      continue
    }
    const move = /^\*\*\* Move to:[ \t]*(.+?)[ \t]*$/.exec(line)
    if (move?.[1] !== undefined) paths.push(move[1])
  }
  return paths
}

/** Paths a file-tool call intends to touch, as supplied in its arguments. */
export function intendedMutationPaths(exec: { readonly name: string; readonly arguments: unknown }): string[] {
  const args = asRecord(exec.arguments)
  if (args === undefined) return []
  const name = exec.name.toLowerCase()
  if (name === 'write' || name === 'edit') {
    const filePath = nonEmptyString(args.file_path)
    return filePath === undefined ? [] : [filePath]
  }
  if (name === 'apply_patch') {
    const input = nonEmptyString(args.input)
    return input === undefined ? [] : patchHeaderPaths(input)
  }
  if (name === 'str_replace_editor') {
    const command = nonEmptyString(args.command)
    const path = nonEmptyString(args.path)
    return command !== undefined && path !== undefined && MUTATING_EDITOR_COMMANDS.has(command) ? [path] : []
  }
  return []
}

function addCandidate(candidates: string[], value: unknown, workspace: StudioWorkspace): void {
  const path = nonEmptyString(value)
  if (path === undefined) return
  candidates.push(resolve(workspace.root, path))
}

/**
 * Actual changed files for a completed file mutation, restricted to the
 * initialized workspace and returned as deduplicated relative POSIX paths.
 */
export function changedRelativePaths(
  workspace: StudioWorkspace,
  exec: { readonly name: string; readonly arguments: unknown },
  result: HookToolResultLike,
): string[] {
  if (result.isError === true) return []
  const name = exec.name.toLowerCase()
  const args = asRecord(exec.arguments)
  const value = asRecord(result.value)
  const candidates: string[] = []
  if (name === 'write' || name === 'edit') {
    addCandidate(candidates, value?.path, workspace)
    addCandidate(candidates, args?.file_path, workspace)
  } else if (name === 'apply_patch') {
    if (Array.isArray(value?.affectedPaths)) {
      for (const path of stringList(value.affectedPaths)) addCandidate(candidates, path, workspace)
    } else {
      const input = nonEmptyString(args?.input)
      if (input !== undefined) {
        for (const path of patchHeaderPaths(input)) addCandidate(candidates, path, workspace)
      }
    }
    // A partial patch can report actual changes through operations too.
    if (Array.isArray(value?.operations)) {
      for (const item of value.operations) {
        const operation = asRecord(item)
        if (operation?.status !== 'completed' && operation?.status !== 'failed') continue
        if (!Array.isArray(operation.changes)) continue
        for (const change of operation.changes) addCandidate(candidates, asRecord(change)?.path, workspace)
      }
    }
  } else if (name === 'str_replace_editor') {
    const command = nonEmptyString(args?.command)
    if (command !== undefined && MUTATING_EDITOR_COMMANDS.has(command)) {
      addCandidate(candidates, args?.path, workspace)
    }
  } else {
    return []
  }
  const relativePaths: string[] = []
  for (const candidate of candidates) {
    const rel = relativeToWorkspace(workspace, candidate)
    if (rel !== undefined && rel.length > 0) relativePaths.push(rel)
  }
  return [...new Set(relativePaths)]
}

/** True for generated runtime files managed by `init --refresh`. */
export function isProtectedStudioRuntimePath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
  return normalized === '.dsh/game-studio.json'
    || normalized === '.dsh/scripts/game-studio.mjs'
    || normalized === '.dsh/runtime'
    || normalized.startsWith('.dsh/runtime/')
}

/** Protected runtime files among the call's intended mutation targets. */
export function protectedRuntimeTargets(workspace: StudioWorkspace, exec: { readonly name: string; readonly arguments: unknown }): string[] {
  const targets: string[] = []
  for (const raw of intendedMutationPaths(exec)) {
    const absolute = resolve(workspace.root, raw)
    const rel = relativeToWorkspace(workspace, absolute)
    if (rel === undefined || rel.length === 0) continue
    if (isProtectedStudioRuntimePath(rel)) targets.push(rel)
  }
  return [...new Set(targets)]
}

export function commandFromExec(exec: { readonly arguments: unknown }): string | undefined {
  return nonEmptyString(asRecord(exec.arguments)?.command)
}

export function workdirFromExec(exec: { readonly arguments: unknown }): string | undefined {
  return nonEmptyString(asRecord(exec.arguments)?.workdir)
}
