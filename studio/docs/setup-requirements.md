# Setup Requirements

DSH Game Studio is a DSH plugin. The requirements below are for the DSH runtime and for the
optional upstream-derived helper scripts.

## Required

| Requirement | Why | Install |
|---|---|---|
| **DeepSeek Harness** | Runs the provider, tools, guardrails and this pack's CLI | Install DSH from its official distribution and use a supported version (`engines.dsh` in the plugin manifest) |
| **Node.js 22 or newer** | Runs the packaged runtime and `node .dsh/scripts/game-studio.mjs` | [nodejs.org](https://nodejs.org/) or your version manager |
| **Git** | Version control, tags and the git-backed workflows | [git-scm.com](https://git-scm.com/) |
| **A shell** | `bash` on macOS/Linux; `pwsh` on Windows | Included with the OS; on Windows use PowerShell 7+ |
| **Bash on Windows** (optional for shell helpers) | The copied helper scripts are POSIX shell | Install [Git for Windows](https://git-scm.com/downloads/win) if you want to run `.dsh/scripts/*.sh`; otherwise use the Node CLI and manual file edits |

## Optional

| Tool | Used for | Without it |
|---|---|---|
| **pnpm** | Building this plugin from source | Not needed to use an installed pack |
| **Python 3** | Some upstream-derived helper scripts use it as a fallback parser | The Node config CLI is the primary reader; a helper that needs Python reports that it could not run |
| **jq** | JSON inspection in some helper scripts | Helpers fall back to awk/grep where they can, or report `NOT ASSESSED` |
| **Playwright / Chrome / Edge** | Screenshot checks in the prototype and evidence workflows | Those checks report `not assessed` with the missing browser named |
| **Engine toolchains** | Godot, Unity or Unreal projects | The Web one-shot still works; engine-specific skills report what is unavailable |

## Platform notes

- **macOS and Linux:** the shell tool is `bash`. The helper scripts run as written.
- **Windows:** the shell tool is `pwsh`. Use PowerShell syntax for redirection, quoting and
  environment variables. For POSIX helper scripts, run them through Git Bash when available; the
  Node CLI (`config resolve`, `config get`, `resolve-code-root`, `rigor`) works without bash.
- **No upstream-runtime installation is required or assumed.** The upstream installer, permission
  modes and environment variables do not apply to DSH Game Studio.

## Editor

Any editor works. The workflows are file-based: Markdown design docs, `project.yaml`, JSON data,
engine source and tests. A Markdown preview and a YAML-aware editor help, but neither is required.

## First run

1. Install and enable the DSH Game Studio plugin in DSH.
2. In a game project, run `node "<plugin>/dist/cli.js" init --target .` (the plugin README gives
   the installed path) or use the plugin's workspace initialization entry point.
3. Confirm `.dsh/game-studio.json`, `.dsh/skills/` and `project.yaml` exist.
4. Run `node .dsh/scripts/game-studio.mjs config resolve --keys modes.rigor,modes.automation`.
5. Start with `/start` or say "make me a game".
