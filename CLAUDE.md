# Karaoke Coach

Sing along, see your pitch note by note, play Pitch Pilot, sing together in rooms. React + Vite page, an Electron desktop
app around it, and a small WebSocket room server. What each file does: `README.md` > How it works.

## Project contract

- **Verify**: `python scripts/verify.py` (secret scan, types, unit tests, build, loop tests). Add `--full` for screens,
  rooms, audio, `electron/` or evals: it also runs the browser test, the packaged-app test and the eval tasks. Read the
  output: a SKIPPED check is not a pass. After a change to shipped code the packaged-app test needs `npm run dist:win`.
- **Done** means: a test that fails without the change, verify passed on the final tree, the reviewer's findings handled,
  `README.md` updated when what a singer sees changed.
- **Reviewer**: `.claude/agents/karaoke-coach-reviewer.md`, in a fresh context, for every non-trivial change. It holds the
  invariants in full.
- **Lessons**: `docs/engineering-lessons/README.md`. Claude drafts them as `proposed`; only the owner adopts one.
- **Evals**: `python scripts/eval.py validate` checks the tasks. `run` spends Claude Code usage: ask first. Run it after a
  change to this file, `.claude/` or the model. Only the owner saves a baseline.

## Never

- Send voice or backing audio off the PC, or let the room server pass on or log a room password.
- Let one client stop the room server, or use a message field `server/rooms.ts` has not checked.
- Break songs, scores or settings people have already saved.
- Schedule a whole song of audio at once (lesson 0002).
- Commit a secret or personal data: this repository is public.
- Add a dependency without asking. `ws` is the only package in `dependencies`; React is built into the page.

## Setup in a new clone

`npm ci`, then `git config core.hooksPath .githooks` (scans what you commit for secrets).
