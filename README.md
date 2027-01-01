<div align="center">

<img src="favicon.svg" width="84" alt="PatternBwoy logo">

# PatternBwoy

**Build, hear and sync patterns for the Teenage Engineering EP-40 Riddim — right in your browser.**

Step grid · piano roll · "bring your own AI" pattern writing · local preview · safe one-click sync over USB (WebMIDI).
No install. No backend. No API key.

### [▶ Open the app](https://wadadawadada.github.io/patternbwoy/)

![Live](https://img.shields.io/badge/demo-GitHub%20Pages-e8692c)
![License](https://img.shields.io/badge/license-MIT-e8692c)
![No backend](https://img.shields.io/badge/backend-none-1d3a2d)
![MIDI](https://img.shields.io/badge/USB-Web%20MIDI%20%2B%20native-1d3a2d)

<img src="docs/screenshots/overview.png" alt="PatternBwoy at a glance: groups, patterns, step grid, piano roll button, PLAY, note inspector, Sync and the EP-40 menu" width="900">

<sub>The numbered tour above is the demo project that opens automatically - no EP-40 needed.</sub>

</div>

---

## What is this?

The EP-40 Riddim is great to play, but arranging patterns with 12 pads and a handful of buttons is slow.
PatternBwoy lets you do the creative part **on the computer** — draw notes, listen to them, ask an AI for a groove — and then
**sync** the result to the device. Press **PLAY** on the EP-40 and it just works.

The computer talks to the EP-40 only when you ask it to: once when you connect (it reads the project and the sample names), then only when you press **Sync** or **Reload project from EP-40**. Nothing runs in the background, so the device stays responsive.

> **Try it without a device.** Open the app and a small demo project with built-in sounds loads automatically:
> press <kbd>Space</kbd>, click some cells, open the piano roll. Connect an EP-40 whenever you are ready.

## Features

### Step grid with a note inspector
Click a cell to add a note, drag to paint, click a note to select it, right-click to delete, <kbd>Shift</kbd>+click to select
several. The inspector on the left edits **pitch, velocity, length and position** of the selected notes. Pads show their sample
name and the EP-40 key that triggers them. **PLAY** loops the pattern in the browser (one group, or all groups together).

### Piano roll for any track *(optional)*
Press **♪** on a pad (or double-click a note) to open that track as a piano roll: pitch on the vertical axis, velocity lane
below, snap, zoom, and Reason-style tools — **Select · Draw · Erase · Cut** (<kbd>V</kbd> <kbd>B</kbd> <kbd>E</kbd> <kbd>C</kbd>).
Rubber-band selection, <kbd>Ctrl</kbd>+drag to copy, <kbd>Ctrl</kbd>+<kbd>C</kbd>/<kbd>V</kbd> pastes where the mouse is.

<img src="docs/screenshots/piano-roll.png" alt="Piano roll with the Select / Draw / Erase / Cut tools" width="900">

### Write patterns with any chat AI — no API
Click **✦ AI** on a group. Describe what you want ("skanking guitar on the off-beat, dubby"), copy the generated request,
paste it into ChatGPT / Claude / any chat, paste the JSON answer back — it is applied immediately.
The request contains your pads and (optionally, filtered by name) your sample library, so the AI can pick sounds for you.
Errors in the answer are explained in a way you can paste back to the AI.

<img src="docs/screenshots/ai-dialog.png" alt="AI dialog in three steps" width="900">

### Your library, mirrored
On connect, PatternBwoy reads the names of all samples on the device. The audio of a sample is read the first time you play it and cached in the browser (IndexedDB). If you want everything available offline, switch on **save samples in background** in the EP-40 menu (off by default: it is minutes of file traffic).
The picker has the EP-40's own category tabs (Kicks, Snares, Cymbals, Perc, Bass, Leads, Skanks, Vox & FX, Loops, User) plus a search box, and a link to the [EP Sample Tool](https://teenage.engineering/apps/ep-sample-tool) for making your own sounds. The EP-40 menu has **Disconnect from EP-40**: your project stays open and editable offline.

<img src="docs/screenshots/sample-picker.png" alt="Sample picker" width="620">

### Clear things where you work
Everything is undoable (<kbd>Ctrl</kbd>+<kbd>Z</kbd>). Clear a pad's notes with **×**, right-click a pad for more (all patterns,
remove its sample), **Clear pattern** above the grid, and the **⋯** menu on a group for group- and project-level clearing.

<img src="docs/screenshots/clear-menu.png" alt="Right-click menu on a pad" width="520">

### Sync you can trust
Edits stay in the app until you press **Sync to EP-40**. Before writing, PatternBwoy

1. re-reads the project from the device and compares it member by member with what you started from
   (if you also changed things **on the device**, both sets of changes are merged; if you both touched the *same* pattern/pad it stops and tells you which);
2. saves a **backup** of the slot in the browser (last 8; optional `.tar` download);
3. writes the project, makes the device reload it, **reads it back and verifies** every byte.

Only the parts you changed are rewritten; everything else in the project file is left byte-for-byte as the device wrote it.

### Device guide and hover hints
A built-in guide shows the official EP-40 drawing with what each button does; optional hover hints (off by default)
show key combinations with icons cropped from the drawing.

<img src="docs/screenshots/device-guide.png" alt="Device guide" width="760">

## Getting started

### 1 · Just look around
Open **<https://wadadawadada.github.io/patternbwoy/>**. The editor and demo work on desktop, tablets and phones in either orientation. On a touch screen, swipe to scroll the step grid, tap an empty step to add a note, and tap a note then **Edit selected notes** to adjust or delete it. Use **♪** to open the piano roll and **Scroll** to move around before selecting a tool.

### 2 · Connect your EP-40
1. Plug the EP-40 in with USB-C and switch it on. **Close any other app** that holds its MIDI ports (DAWs, other editors).
2. Use a connection method from the table below and press **Connect EP-40** in the EP-40 menu. For Web MIDI, allow MIDI + SysEx.
   Only **one** PatternBwoy tab may talk to the device at a time.
3. The project and the sample library are read. Press **Enable writing** once to allow Sync.
4. Edit, listen, then press **Sync to EP-40**. On the device, press **PLAY**.

Firmware: developed and tested against **EP-40 firmware 2.6.1**.

| Platform | USB connection |
|---|---|
| macOS, Linux, Windows | Open the site in desktop Chrome, Edge or Firefox with Web MIDI and SysEx enabled. |
| Safari on macOS, or a desktop browser without Web MIDI | Run the [local MIDI helper](#desktop-midi-helper) and open its local address in the browser. |
| Android | Try Chrome with an Android device that supports USB host mode and a data-capable cable or OTG adapter. Connecting requires Web MIDI with SysEx and the EP-40 ports to be visible to Chrome. |
| iPhone and iPad | Build the [PatternBwoy iOS app](#iphone-and-ipad-app) to connect through CoreMIDI. Safari can open the editor and demo. |

#### Desktop MIDI helper

With Python 3.10 or later, from the repository root:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install python-rtmidi
.venv/bin/python native/midi-helper.py
```

On Windows use `.venv\Scripts\python.exe` for the last two commands. On Linux the helper uses the system MIDI backend.
Open the address printed by the helper, normally `http://127.0.0.1:8751/?midi-helper`. The helper binds to loopback and accepts MIDI requests from the editor on that address. Keep its terminal open while using the device. Browser drafts and backups are stored separately for each origin, including the hosted editor and the local helper.

#### iPhone and iPad app

On a Mac with Xcode and XcodeGen, run `cd native/apple && xcodegen generate` and open `PatternBwoy.xcodeproj`.
Choose your signing team and a bundle identifier available to you, then build and run on an iPhone or iPad with iOS/iPadOS 16 or later. Connect the EP-40 with a USB data cable or a suitable adapter, then open the EP-40 menu.
The app loads the HTTPS editor from GitHub Pages and needs the updated editor to be deployed there for CoreMIDI support. The source project is included for signing and testing on your own device.


### Keys and mouse

| | |
|---|---|
| <kbd>Space</kbd> / <kbd>P</kbd> | play / stop the preview |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> · <kbd>Ctrl</kbd>+<kbd>Y</kbd> | undo · redo |
| click · drag · right-click | add / paint · move · delete a note |
| <kbd>Shift</kbd>+click | add notes to the selection |
| <kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>V</kbd> · <kbd>Delete</kbd> | copy / paste · delete selection |
| piano roll: <kbd>V</kbd> <kbd>B</kbd> <kbd>E</kbd> <kbd>C</kbd> · <kbd>Ctrl</kbd>+<kbd>A</kbd> · <kbd>Esc</kbd> | tools · select all · back to the grid |

## Good to know

- **The preview is a preview.** It plays timing, velocity, length, sample trim and amp. Pad settings such as release, play mode,
  time-stretch, group FX and levels are not emulated, so the EP-40 can sound different.
- **Pitch:** the note's pitch is stored in the pattern. In the preview, samples are transposed by `note − 60` (C4 = original).
  Whether the device plays *samples* at that pitch is not confirmed (in the projects I looked at, only Supertone synth pads carry
  pitched notes) — there is a "Hear pitch" switch in the piano roll.
- Notes recorded live on the device keep their exact timing and are shown with a `~` when they are off the grid.
  Fader automation and anything the app does not understand is preserved untouched.
- Reading sample **audio** from the device (assumes 16-bit PCM) and the incremental library mirror are the newest parts and have had the least testing on real hardware — treat browser audition of *device* samples as experimental.
- The EP-40's FILE subsystem handles **one session at a time**. Don't run two tabs/apps against it, and don't kill the page in the middle of a sync.
  If the device ever shows `err 8200`, power-cycle it.
- Samples are not uploaded to the device; PatternBwoy edits patterns, pad assignments and tempo.

## Run it locally

```bash
git clone https://github.com/wadadawadada/patternbwoy.git
cd patternbwoy
npm start        # tiny static server on http://localhost:8750 (no dependencies)
npm test         # protocol, project codec and AI-import tests (Node 18+)
```

WebMIDI needs a secure context: `https://` (GitHub Pages) or `http://localhost`.

## How it works

Pure ES modules, no build step.

| File | Role |
|---|---|
| `js/sysex.js`, `js/tar.js` | EP SysEx framing / 7-bit packing, the device's stripped TAR dialect |
| `js/device.js` | WebMIDI connection and the FILE protocol (one session at a time, debug-frame detection) |
| `js/codec.js` | project TAR ⇄ project model (patterns, pads, tempo), minimal patching, semantic self-check |
| `js/backend.js` | in-browser "server": store, undo/redo, drafts, sample-library mirror, sync / rebase / verify |
| `js/audio.js`, `js/demo.js` | Web Audio preview scheduler, built-in demo sounds |
| `js/llm.js` | prompt builder and tolerant JSON import for the AI workflow |
| `js/pianoroll.js`, `app.js`, `style.css` | UI |

Projects live on the device as a TAR under file id `3000 + (project − 1) × 1000`; patterns are 8-byte event records
(96 PPQ), pads are 29-byte records. The protocol layer is a port of the MIT-licensed
[epsysex](#credits) reference implementation.

## Credits

- Protocol and file-format groundwork: **epsysex** by Kevin Morrill (MIT) — see [NOTICE.md](NOTICE.md).
- Device drawing and EP-40 are by **Teenage Engineering**; this project is an unofficial community tool and is not affiliated with them.
- Need your own sounds? Record, trim and upload them with Teenage Engineering's [EP Sample Tool](https://teenage.engineering/apps/ep-sample-tool) (linked from the sample picker and the EP-40 menu); PatternBwoy picks them up on the next refresh.
- Font: Ranchers (OFL) via Google Fonts.

## Disclaimer

Writing to a device is inherently risky. PatternBwoy backs up, verifies and refuses to write over unexpected changes, but you use it at your own risk.
Keep your own backups of projects you care about.

## License

[MIT](LICENSE)
