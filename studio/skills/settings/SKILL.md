---
name: settings
description: "Old name of /project-settings. Prints one line, then runs /project-settings."
user-invocable: true
disable-model-invocation: true
---

# /settings — old name of /project-settings

Several AI tools keep `/settings` for a command of their own, so this skill is now
`/project-settings`.

1. Print this line exactly, as the first line of your reply:

   /settings is now /project-settings. Running /project-settings.

2. Read `.dsh/skills/project-settings/SKILL.md` and follow it as the active instructions for this turn, using the user's arguments unchanged (none when no arguments were supplied).

Do nothing else here: `/project-settings` does the work.
