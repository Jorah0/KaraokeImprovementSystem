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
| — | Windows desktop app (installer and portable exe; can host a room); app icon; signed with this PC's own certificate | Done |
| — | Settings page (microphone, delay, range, strictness, guide volume, data) and tabbed UI; room passwords | Done |
| — | Hushfang tie-in (room scores in OBS, open Karaoke Coach) | Done in the Hushfang repo |
| — | Music links per song (Spotify, YouTube, Apple Music, any site) and "Find on" search links; no streaming API | Done |
| 4 | Backing tracks: your own audio file with an offset, in sync with the notes | Done (100% speed, original key only) |
| 4 | Recording your take: listen back with the backing (or guide), download it | Done (kept in memory for the session) |

Known limits worth revisiting:

- Scores in a room are what each singer's app reports: a modified client could send any score.
- MIDI imports move the first note to 2 s (intro silence is dropped); the backing offset makes up for it by hand.
- Backing tracks play only at 100% speed in the original key: a time-stretch (pitch-preserving) step would lift this.
- Spotify's API is not used and should not be: its Developer Policy (May 2025) forbids syncing its recordings with
  visuals (III.6), overlapping them with other audio (III.7) and games (III.2). Links only.
- Watching a room needs no password (names and scores only); joining does, when the room has one.
- The certificate is self-signed: Windows SmartScreen still warns on other PCs until a public certificate is used.
