# awesome-gamedev-agent-skills reference catalog

This directory carries adapted provenance and routing-evaluation data for the
awesome-gamedev-agent-skills catalog used by DSH Game Studio.

- Skills: 82
- Router: `router`
- Trigger prompts: 412
- Upstream repository: https://github.com/gamedev-skills/awesome-gamedev-agent-skills

The adapted skills live in `.dsh/skills/<name>/` after workspace initialization.
The trigger prompts in `triggers.json` validate description-based selection coverage
offline with `node .dsh/scripts/game-studio.mjs qa triggers --check` and can be scored
against a host judge. Upstream install commands, Claude plugin manifests and Codex
UI metadata are intentionally not shipped; DSH serves the skills through its native
skill provider.
