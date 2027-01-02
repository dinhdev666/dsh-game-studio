> **DSH adaptation.** In an initialized workspace this skill lives at `.dsh/skills/game-loop/`. Read references relative to that folder and invoke bundled helpers by their `.dsh/skills/game-loop/scripts/` path. The journal helper is a native Node port. Browser playtests require Playwright installed in the game project. DSH has no upstream plugin installer or session-start hook.

# Keep progress across interruptions

Use the helper for Overdrive, Insane and Ultra, or when the run may outlast this session.
It counts passes, tracks the deadline and can snapshot a single-file game. It needs
Node.js 22+. Run it from the game's folder and call the
script by its absolute path; the examples shorten it to `.dsh/skills/game-loop/scripts/game_loop.mjs`.
`node .dsh/skills/game-loop/scripts/game_loop.mjs --help` covers file checks, browser reports and exit codes.

## Start

Choose a new private folder inside the self-ignored `.game-loop/runs/` directory, outside the game's build, exports
and source control. Run `mkdir -p .game-loop/runs` once first; the run folder's parent must exist. `start` writes the journal's absolute path to
`.game-loop/journal` in the game's folder, so a new chat can find it. That folder ignores
itself in Git. Leave it out of anything you ship.

```bash
mkdir -p .game-loop/runs
node .dsh/skills/game-loop/scripts/game_loop.mjs start .game-loop/runs/run-01 --effort arcade --brief "Lantern boat, phone. Spend light to see a shortcut. Reach the dock and replay." --evidence "Build A. Reached dock. Thumb hides channel marker at 390x844."
```

`--effort quick` allows 3 passes, `arcade` 8, `overdrive` 16, `insane` 32 and `ultra` has
no cap. `--passes N` sets a user's explicit limit. For a time limit, give the time left:
`--hours 1.5` for 90 minutes. Breaks count, so check the deadline before each pass.

For a single-file game, add `--artifact "game.html"` to `start`, each `keep`, `discard`
and `finish`, and `status` on resume. `discard`, `finish` and `status` then refuse a file
that differs from the best build. `--artifact` stores only a fingerprint. Without
`--snapshot`, keep your own copy of the best build so you can restore it. For a larger project, put the revision and changed paths
in the evidence and use its own backups. For a ZIP delivery, fingerprint the archive and
play an unpacked copy.

## Compare

Record one pass after **each tested change**. A discarded pass still counts. Before
`discard`, remove only your own change and replay the restored build. With
`web-game-playtest`, add `--web-report PATH/report.json` from a new passing run of the
build you keep.

```bash
node .dsh/skills/game-loop/scripts/game_loop.mjs keep .game-loop/runs/run-01 --change "Ring above the touch" --evidence "Build B. Ring visible in both lower corners. Dock reached." --next "Check the fork with an empty lantern."
node .dsh/skills/game-loop/scripts/game_loop.mjs discard .game-loop/runs/run-01 --change "Brighter river" --evidence "Hid the fork. Restored B and replayed both routes." --next "Rim the fork buoys."
node .dsh/skills/game-loop/scripts/game_loop.mjs status .game-loop/runs/run-01
```

## Recover a single-file game

For a long run on a small standalone game, add `--snapshot` to `start` with `--artifact`.
Each kept build is then saved whole, but not external assets or an engine project. If a
pass spoils the game, export the last good build to a **new file**, compare it with the
current work, keep newer user edits and test it again. `export` doesn't spend a pass.
`--pass N` picks pass 0 or an earlier keep from `status --history`.

```bash
node .dsh/skills/game-loop/scripts/game_loop.mjs start .game-loop/runs/run-02 --effort ultra --hours 48 --snapshot --artifact "game.html" --brief "One-file puzzle" --evidence "Solved board 1 by touch"
node .dsh/skills/game-loop/scripts/game_loop.mjs export .game-loop/runs/run-02 --out "recovered.html"
node .dsh/skills/game-loop/scripts/game_loop.mjs discard .game-loop/runs/run-02 --artifact "recovered.html" --change "Tighter stars" --evidence "Targets overlapped. Recovered build replayed" --next "Try outlines"
```

## Resume or finish

- In a new chat, run `status` from the game's folder without a journal path. It reads
  `.game-loop/journal`. Add `--artifact` for a fingerprinted file.
- `status` shows the brief, `passes` used, `remaining`, the best pass (0 is the baseline),
  the next test and the `phase`. Never restore over newer work.
- `improve` means passes remain. `rethink` follows two discards in a row: pick a different
  problem or simplify. `review` means the cap or deadline is reached: stop trying new
  ideas, check the best build and hand it over. Final checks don't spend a pass.
- If the user adds passes after the cap, or a final check needs a fix, start a new journal
  in a new folder from the current build, with `--passes N`, `--hours` for any time left
  and the same `--artifact` and `--snapshot` options.
- Run `finish` only after observing all five checks on the same delivered build. It closes
  the journal even with passes left. If a check is missing, leave the journal open and say
  which one.

```bash
node .dsh/skills/game-loop/scripts/game_loop.mjs finish .game-loop/runs/run-01 --play "Steered through the fork to the dock." --replay "Retried twice, light refilled." --presentation "Buoys clear at 390x844. Mute works." --challenge "Seed 37 without a shortcut." --health "Build and tests passed. No console errors."
```

The helper never runs a model, calls a network service or reverts your edits.
