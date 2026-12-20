# Personal Settings Template

DSH Game Studio keeps project configuration in `project.yaml` and per-developer overrides in
`project.local.yaml`. It does not use an upstream-runtime `settings.local.json` permissions or hooks
file. Personal DSH client settings belong to your DSH profile, not to this pack.

## Project overrides

Use `/project-settings --local <key>=<value>` for settings on the local-override whitelist. The
file is gitignored and is read after `project.yaml` and before the rigor expansion.

```yaml
# project.local.yaml — per-developer overrides (gitignored)
modes:
  automation: autonomous
```

Whitelisted keys are listed in `effects-map.md` and enforced by `.dsh/scripts/config-set.sh`.
Editing the file by hand is allowed, but a key outside the whitelist is ignored by resolution and
named on the CLI's `notes:` line. Move such a key to `project.yaml` or delete it.

## Personal tool and client settings

- Model choice, reasoning effort, approvals and tool permissions are DSH client/profile settings.
  They are not stored in this project by the studio pack.
- The studio does not ship hook definitions. Studio guardrails are native TypeScript checks whose
  behavior is documented in the project README.
- Do not copy upstream-runtime `permissions`, `hooks` or `env` blocks into this project. They have no
  effect in DSH and would be misleading.

## Ignored files

The initializer's `.gitignore` template ignores `project.local.yaml`, `.dsh/agent-memory/`,
`production/session-state/` and `production/session-logs/`. When initialization creates the
project's `.gitignore`, those entries are already present. Keep personal state out of commits.

DSH does not implement upstream's `.worktreeinclude` worktree-copy protocol, so this pack omits
that file instead of shipping an inert template. Configure worktree behavior in your DSH client.
