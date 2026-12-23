---
status: adopted
date: 2026-12-22
---

# Scheduled audio costs CPU until it ends, even when it is silent or disconnected

**Observed failure.** Singing used about 45% of a CPU core with a 4-minute, 480-note song and about 108% with 5,000
notes. After Stop, about 58% went on (5,000 notes). Two code-reading audits missed it, and the page's own main-thread
figures (2-3%) looked fine.

**Root cause (verified).** `playNotes` created an oscillator and a gain for every note of the song at Start, and ending
the song only disconnected the output. The audio thread kept handling every waiting oscillator.

**Correction.** `playNotes` creates notes about 10 s ahead and returns `stop()`, which also ends its timer. Measured
after: about 14% and 15% while singing, 7% after Stop.

**Regression test.** `src/audio/engine.test.ts`: few notes up front, each note created once and before it is due,
nothing created after `stop()`.

**Lesson.** Schedule audio a short window ahead, never a whole song. Judge audio work by the CPU of the whole renderer
process (CDP `SystemInfo.getProcessInfo`), not by main-thread metrics.

**Narrowest enforcing layer.** The test above (in place).
