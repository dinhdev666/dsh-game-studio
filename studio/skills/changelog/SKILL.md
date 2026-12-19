---
name: changelog
description: "Old name of /write-changelog. Prints one line, then runs /write-changelog."
user-invocable: true
disable-model-invocation: true
---

# /changelog — old name of /write-changelog

Several AI tools keep `/changelog` for a command of their own, so this skill is now
`/write-changelog`.

1. Print this line exactly, as the first line of your reply:

   /changelog is now /write-changelog. Running /write-changelog.

2. Run the `write-changelog` skill with DSH's skill tool (or the user can run its slash command), passing these arguments unchanged
   (none, if this is empty): the text supplied with the command

Do nothing else here: `/write-changelog` does the work.
