# Engineering lessons

Reviewed lessons from real mistakes in this repository. A lesson is here only when the failure was reproduced, fixed, and
protected by a test, a hook or a rule. One-off details stay in the commit; nothing here comes from a guess.

## The rule: evidence before permanence

1. **Capture** what failed and how it was detected (test name, command output).
2. **Find the root cause**, not the first guess.
3. **Fix the code, regression test first.** Never change instructions to make up for a software defect.
4. **Ask if it generalises.** A lesson is accurate, reusable, not sensitive, and does not contradict another rule.
5. **Promote it to the narrowest layer that enforces it**: test > hook > `CLAUDE.md` > reviewer agent > this file alone.
6. **Review**: a lesson is `proposed` until the owner accepts it (`adopted`). An AI may draft one; it never adopts one.
7. **Prune**: when the code changes so a lesson no longer holds, mark it `retired` and keep the file.

This repository is public: never put keys, passwords, personal data or raw transcripts in a lesson.

## Template

Copy to `NNNN-short-title.md` and add it to the index:

```markdown
---
status: proposed
date: YYYY-MM-DD
---

# The lesson in one line

**Observed failure.** What happened and how it was detected.

**Root cause (verified).** The cause, and what proved it.

**Correction.** The code fix.

**Regression test.** The test that fails without the fix.

**Lesson.** The smallest accurate general rule.

**Narrowest enforcing layer.** Test, hook, rule or agent, and where.
```

## Index

| # | Lesson | Enforced by | Status |
| --- | --- | --- | --- |
| [0001](0001-socket-error-listener.md) | Every server-side WebSocket needs an `error` listener | `server/main.test.ts` | proposed |
| [0002](0002-scheduled-audio-costs-until-it-ends.md) | Scheduled audio costs CPU until it ends, even when silent or disconnected | `src/audio/engine.test.ts` | adopted |
