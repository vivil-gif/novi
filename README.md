# NOVI

Radial file actions for images and videos on Windows 10 and 11 (64-bit). Drop a file, pick a segment, get the result.

## Run

Requires Node.js 22.12 or newer.

```powershell
npm install
```
```powershell
npx install-electron
```
```powershell
npm run parts
```
```powershell
npm start
```

`npm run parts` downloads the background model (115 MB, too large for GitHub) and stops if it or FFmpeg is not exactly the expected file.
If npm reports skipped install scripts, FFmpeg may be missing. `npm rebuild ffmpeg-ffprobe-static` fetches it.

## Build the installer

```powershell
npm run dist
```

The result is `release\NOVI-Setup-<version>.exe`. Keep the project in a short path such as `C:\dev\novi`: the installer
compiler cannot open files past 260 characters. The installer is not code-signed, so SmartScreen warns on first run.

## Use

- **Press and hold** an image or video on the desktop or in File Explorer. The wheel opens around it. Keep holding, scroll to
  change between formats and tools, move onto a segment and let go. Let go in the middle to cancel, or drag past the wheel for a
  normal Windows drag. Scrolling also works on a wheel that stays open. Clicks, double-clicks and quick drags work as before.
- **Logo beside open files:** open a file in a supported viewer and a small logo appears in its corner. Click it to open the wheel
  on that file. Dismiss it with its X.
- **Drag:** start dragging images or videos in File Explorer and a small wheel appears at the screen edge. Drag onto it and the
  full wheel opens under the pointer. Drop on a segment, or hold over CONVERT to open its formats first.
- **Shortcut:** select files in File Explorer or on the desktop, or have a file open in a supported viewer, and press Ctrl+Alt+W.
- **Or:** drop files on the open wheel, use OPEN FILES, or pass paths on the command line.
- **Keyboard:** arrows or a first letter move, Enter picks, Escape goes back. In editors: Ctrl+Z, Ctrl+Y, Space, `,` and `.` for
  frames, I and O for trim points.

- **REMOVE BG:** hold a picture, scroll to the tools and let go on REMOVE BG. A transparent PNG appears next to the original. It runs on this
  PC, on the graphics card when Windows can use it and on the processor otherwise.

NOVI runs from the tray, so its windows can stay closed. Click its icon by the clock for Settings. The right-click menu opens the wheel, turns the hold and the logo on or off and quits NOVI.
Settings has the language (English or Arabic), the hold delay, an Alt-only option, the logo's position and starting with Windows.

Originals are never modified. Results go next to them (or to a folder you set) under a new name. UNDO moves a result to the Recycle Bin.

## How it is built

| Part | Where |
|---|---|
| Windows, tray, shortcut, jobs, file access | `src/main` |
| Processing, in its own process that exits after 90 idle seconds | `src/engine` |
| Wheel, editors, settings (React) | `src/renderer` |
| Color math, formats and the Arabic texts (`i18n.ts`) shared by preview and export | `src/shared` |
| Hold and drag detection, Explorer selection, viewer detection (C#, compiled with Windows' own csc.exe) | `native/helper.cs` |

The logo is drawn in code in `build/logo.mjs`. `build/icon.mjs` renders it for the icon, the windows and the installer.

`npm run test:engine` runs every operation on generated media and checks results with other decoders.
`npm run test:app` drives the real windows. `test/selection.ps1` checks reading a selection from File Explorer.
The hold tests feed simulated pointer messages. `test/viewers.mjs`, `test/fullscreen.mjs` and `test/live.mjs` use the real helper and open real windows.

## Limits

- Windows itself needs Microsoft's HEVC Video Extensions to open HEIC files. NOVI reads and writes them without it.
- HDR video becomes standard dynamic range when it is re-encoded. High bit depth images are saved at 8 bits per channel.
- Animated GIF and WEBP keep their frames for crop, resize, compress and conversion to WEBP. Other tools use the first frame.
- STUDIO makes emotes and badges: emotes are 28, 56 and 112 px (PNG, or GIF with at most 60 frames and 512 KB), badges are 18, 36 and 72 px PNG under 25 KB. Badges cannot move, so a GIF gives one chosen frame. Longer animations lose frames but keep their length. The site you upload to still checks what an emote shows.
- BMP and GIF have no editable metadata. Layers and extra pages in TIFF are not kept.
- NOVI rests while a program fills a screen: it closes its hidden windows after 20 seconds, looks at the mouse less often and asks Windows to run it economically. Exports run at a lower priority.
- The wheel starts at 40% of its full size and can be set from 30% to 130%. Below 60% the petals show only their signs, and the middle names the one you point at.
- Background removal needs several gigabytes of free memory on the graphics card. If that fails it uses the processor, which takes about ten seconds or more,
  and if that fails too, it says so. Large pictures are masked at 1024 by 1024, so very fine detail softens.
- Windows puts new icons behind the arrow by the clock, and programs cannot move themselves out. Drag the icon next to the arrow once.
- Pixelated or blurred text can sometimes be guessed. Use Solid to redact anything sensitive.
- The drop target recognises drags from File Explorer and the desktop, not from other programs. In those cases drop on the open wheel.
- The hold works in File Explorer and on the desktop only, not in Open/Save dialogs or other file managers.
- The logo needs a viewer NOVI knows. Tested: Photos, Media Player, Movies & TV. Listed but untested: IrfanView, ImageGlass,
  FastStone, XnView, nomacs, JPEGView, Honeyview, Windows Media Player, VLC, MPC-HC, MPC-BE, PotPlayer, mpv.
- If NOVI cannot tell which file is open, it does not guess. Hold the file or use the shortcut on a selection.
- Store apps in full screen cover every other window, so the logo is hidden there. The shortcut minimizes the player first.
- Programs running as administrator cannot drag files into NOVI; that is a Windows rule.

## Releasing

The installer people download is built by GitHub from this code, never on somebody's own PC. `.github/workflows/release.yml` does it:

1. Raise the version in `package.json`, commit, and push a tag with the same number, such as `v1.6.2`.
2. GitHub installs the exact versions in `package-lock.json`, checks the fingerprints of FFmpeg and the model, runs the engine tests, builds the
   installer, installs it, starts NOVI and uninstalls it.
3. It records a proof of where the file was built (an attestation) and writes a **draft** release with the installer's SHA-256.
4. Read the draft and press **Publish**. With immutable releases turned on, nobody can change the files after that. `pages.yml` then updates the website.

### How installed copies update

From 1.7.0, NOVI asks this repository's latest release for its version when it starts and about twice a day, unless that is turned off in Settings.
Publishing a release is all it takes; drafts are not offered. `src/main/update.ts` does it with electron-updater:

- `latest.yml` names the installer and its SHA-512. NOVI runs the installer only if that matches.
- The `.blockmap` lets NOVI fetch only the parts that changed. Without it, or if that fails, it fetches the whole installer.
- Every release needs all three files. The workflow attaches them, and `test/update-real.mjs` first installs an older NOVI and lets it update to the new installer.
- The updates are not code-signed either. Their safety rests on GitHub, HTTPS, immutable releases and the account's two-step sign-in.

`npm run test:app` includes `test/update.mjs`, which plays through the Updates page against a made-up release.

Repository settings this relies on: **Immutable releases** on, **Private vulnerability reporting** on, **Pages** with GitHub Actions as its source,
two-step sign-in on the account.

NOVI is not code-signed, so Windows says "Windows protected your PC" until enough people have used that exact file. To check a download:

```powershell
Get-FileHash .\NOVI-Setup-1.6.2.exe
```

The result must equal the SHA-256 on the release page. `gh attestation verify <file> --repo <owner>/<repository>` also proves which code it was built from.

To report a security problem, use **Report a vulnerability** under the repository's Security tab, not a public issue.

## Microsoft Store package

Not used: NOVI is offered as a direct download. The parts below still work if that changes.


`npm run dist:store` writes `release/NOVI-Store-<version>.msix`, using Microsoft's packaging tools in `tools/windows-kit` (from the NuGet package Microsoft.Windows.SDK.BuildTools). It is unsigned on purpose: the Store signs it.

Before uploading, put the values from Partner Center (View app identity details) into `build.appx` in `package.json`: `identityName`, `publisher` and `publisherDisplayName`. The ones there now are placeholders.

`test/store.mjs` checks what only the Store version does; its first lines say how to run it. In that version Windows runs the startup switch (`build/store-extensions.xml`), and `novi-helper.exe` is what it starts.

## Website

`node website/build.mjs` builds the English and Arabic pages into `website/site`, and `node website/serve.mjs` shows them at http://localhost:4173 on this PC only.
`node website/check.mjs <folder>` checks every page and the wheel demo while that runs. All words are in `website/src/text.mjs`; tool names come from the app's own texts.
`pages.yml` passes the repository in `NOVI_REPO` once a release exists; without it the button says "Coming soon". The star is original, drawn by `website/star-picture.py` in Blender, and its cutout and file sizes were made by NOVI.
