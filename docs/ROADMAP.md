# Roadmap

The original plan came from a cloud session whose notes were not available here; Phases 2 onwards were defined in
this repo on 2026-12-07. Correct them here if the plan was different.

| Phase | What | Status |
| --- | --- | --- |
| 1 | React app, pitch detection on the audio thread, delay calibration, song library, singing view and score | Done |
| 2 | MIDI and .kar import with melody-track choice, transpose, slow down | Done |
| 3 | Score history per song, vocal range finder with key suggestion, practise the weakest phrase | Done |
| — | Sing together: room server, lobby, shared countdown, live scores, leaderboard; spectators | Done |
| — | Pitch Pilot minigame | Done |
| — | Windows desktop app (installer and portable exe; can host a room) | Done, not code-signed yet |
| — | Hushfang tie-in (room scores in OBS, open Karaoke Coach) | Done in the Hushfang repo |
| 4 | Backing tracks (an audio file with an offset, kept in sync with the notes) and recording your take to play back | Not started |

Known limits worth revisiting:

- Scores in a room are what each singer's app reports: a modified client could send any score.
- MIDI imports move the first note to 2 s (intro silence is dropped); Phase 4 needs the original offset back.
- The room server has no password: anyone on the network who knows the code can join or watch.
