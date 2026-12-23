# Karaoke Coach

Sing along to a melody and see, note by note, how close you are. Practise the hard bits, play a pitch minigame,
and sing against friends on your network. Runs on your PC; your voice never leaves it.

## Get it running

**Desktop app (Windows):** run `release\Karaoke Coach Setup <version>.exe` (installs for you only), or
`release\KaraokeCoach-<version>-portable.exe` (no install). Build them yourself with `npm run dist:win`.

Both are signed with this PC's own certificate, `CN=Karaoke Coach` (made by the signing tool in `~/.claude`, key not
exportable). Windows still shows its "unknown publisher" warning on other PCs: only a certificate from a public
authority removes that. `npm run icon` redraws `build/icon.png` from `build/icon.svg`.

**From source** (Node.js 22+, Chrome or Edge):

```powershell
npm install
npm run dev        # then open http://localhost:5173, allow the mic, put on headphones
```

## What it does

The app has four tabs: **Songs**, **Pitch Pilot**, **Sing together** and **Settings**. The note you are singing is
always shown at the top right.

1. **Start microphone.** Wear headphones so the mic hears only you.
2. **Settings**, once:
   - **Microphone**: pick one; the level bar shows it hears you.
   - **Delay**: clap or say "ta" on each of 10 beeps, or nudge the slider if your dots look early or late.
   - **Vocal range**: slide from your lowest to your highest note for 10 seconds. Each song then suggests a key.
   - **Scoring**: Easy (±100 cents), Normal (±50) or Strict (±25), and the guide melody volume.
   - **Your data**: clear the score history, delete imported songs, or reset everything.
3. **Songs**: two built in, or import your own: **MIDI** (`.mid`), **karaoke MIDI** (`.kar`, lyrics included) or
   **JSON** (format below). For MIDI you pick the melody track; it suggests one.
4. **Sing**: blue bars are the notes, dots are you (green = within 50 cents, in any octave). Change the **key**
   (±12 semitones) and the **speed** (50–100%). At the end: your score, each note sharp or flat, your best and last
   scores, and **Practise weakest phrase** to drill the part you missed most.
5. **Pitch Pilot** (minigame): steer a glider with your voice through gates labelled with notes.
6. **Sing together**: one person hosts a room, everyone joins with the same room code, the host picks the song, and
   everyone sings it at the same time on their own PC. Live scores and a leaderboard show who is ahead.

## Singing together

- **Host in the desktop app:** *Sing together → Host a room on this PC*. It shows the addresses friends type in
  (`ws://192.168.x.x:8787`). Windows may ask to let Karaoke Coach through the firewall: allow it on private networks.
- **Host without the app:** `npm run server` (port 8787; set `PORT` to change it).
- **Join:** enter the host's address, your name and the room code. Up to 8 singers per room.
- **Room password (optional):** whoever opens a room may set one; everyone after must type it. It is never shown or
  sent to anyone. Watching a room (Hushfang on stream) needs no password: it only shows names and scores.
- Rooms always score on Normal, whatever each singer chose in Settings.
- Room traffic (names, scores, the password) travels unencrypted on your network: use rooms on networks you trust.

Each singer is scored on their own PC; the room only passes on the song, the countdown and the scores. A round ends
when everyone has a score, when the host presses **End round**, or 15 seconds after the song should have finished.

**On stream with Hushfang:** Hushfang can watch a room as a spectator and show the singers and scores in OBS (a List UI
element that follows "the Karaoke Coach singers"). See Hushfang's UI_ELEMENTS_GUIDE.md, "Karaoke Coach scores on stream".

## Music: links and backing tracks

Each song card has a **Music** button:

- **Links to the original.** Paste a link from Spotify, YouTube, Apple Music, SoundCloud or any site; it is labelled
  by its site and opens in your browser or music app. **Find it on** searches Spotify, YouTube and Apple Music for the
  song's title. The singing screen shows a song's links under its title.
- **Backing track.** Attach your own audio file (MP3, WAV, OGG, M4A; up to 25 MB and 15 minutes). It plays in time with the notes
  while you sing, at the **Backing track volume** from Settings. If it starts early or late, set **Backing starts at**
  on the singing screen (the second of the file that plays when the song starts; ±0.1 s buttons); it is saved per
  song. It plays only at 100% speed in the original key: for a slowed or transposed take it is turned off, and says so.
  In a room, everyone hears the backing track attached to their own copy of the song (same notes, any title); the audio
  is never sent to the others.

Links and backing details are kept in the browser or app on this PC; the audio files in its own database.

**Recording your take.** With **Record my take** ticked (singing alone, not in rooms), the microphone is recorded
while you sing. Afterwards press **Listen back** to hear yourself in time with your backing track (or the guide
melody), or **Download my take** to keep the file. A take is only kept until the next one or until you leave the song.

**Why not Spotify's API?** Spotify's Developer Policy (developer.spotify.com/policy, May 2025) forbids syncing its
recordings with visuals (III.6), overlapping them with other audio such as the guide melody (III.7) and using its API
in games (III.2). So Karaoke Coach never plays or reads Spotify content; it only links to it.

## Song files

Times are in seconds from the start; `midi` is the note (60 = middle C, 69 = A4). At most 5000 notes.

```json
{
  "title": "My song",
  "notes": [
    { "t": 2.0, "dur": 0.5, "midi": 60, "lyric": "Hel" },
    { "t": 2.5, "dur": 1.0, "midi": 64, "lyric": "lo" }
  ]
}
```

Imported songs, scores, your range and your delay are kept in this browser or app on this PC.

## Checks

| Command | What it checks |
| --- | --- |
| `python scripts/verify.py` | everything `npm run verify` does, side by side, plus a secret scan and the tests of the development loop; `--full` adds the browser test, the packaged app and the eval tasks |
| `npm run verify` | type-check, unit tests (pitch, onsets, guide melody, calibration, scoring, songs, MIDI, progress, rooms, room server, minigame), production build |
| `npm run e2e` | real Chrome with a fake mic singing A3: tuner, range, history, weakest-phrase drill, MIDI import and transpose, Pitch Pilot, and two singers in one room through the real room server |
| `$env:E2E_DEV=1; npm run e2e` | the same against the dev server |
| `node scripts/e2e-app.mjs` | the packaged app (`release\win-unpacked`, after `npm run dist:win`): mic, hosting a room, joining it, a second launch giving way to the first |

## How it works

- `src/audio/pitch-worklet.ts` runs on the browser's audio thread: it averages the mic down to about 24 kHz and runs
  YIN (`src/audio/yin.ts`) about 47 times a second, and detects claps for calibration (`src/audio/onset.ts`).
- `src/calibrate.ts` turns beep and clap times into the delay; `src/score.ts` lines your pitch up with the notes.
- `src/midi.ts` reads MIDI and .kar files; `src/arrange.ts` transposes and slows down; `src/progress.ts` holds range,
  key suggestion, weakest phrase and history.
- `server/rooms.ts` is the room logic, `server/main.ts` the WebSocket server around it (`ws`).
- `src/App.tsx`, `src/Sing.tsx`, `src/Party.tsx`, `src/game/` are the screens; `electron/` is the desktop app.

What comes next: [docs/ROADMAP.md](docs/ROADMAP.md).
