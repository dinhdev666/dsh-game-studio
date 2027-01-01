---
name: help
description: "Old name of /next-step. Prints one line, then runs /next-step."
user-invocable: true
disable-model-invocation: true
---

# /help — old name of /next-step

Most AI tools keep `/help` for a command of their own, so this skill is now
`/next-step`.

1. Print this line exactly, as the first line of your reply:

   /help is now /next-step. Running /next-step.

2. Read `.dsh/skills/next-step/SKILL.md` and follow it as the active instructions for this turn, using the user's arguments unchanged (none when no arguments were supplied).

Do nothing else here: `/next-step` does the work.
