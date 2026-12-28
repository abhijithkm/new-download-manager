# Third-party software

The installer of Otter Download Manager carries these programs made by others.

## aria2

- What it does here: the download engine. The app starts `aria2c.exe` as a separate program and
  talks to it over a local connection. The app's own code is not linked with it.
- Version: 1.37.0, the unchanged 64-bit Windows build published by the aria2 project.
- Licence: GNU General Public License, version 2 or later. The full text is in
  `bin/aria2-COPYING.txt` next to `aria2c.exe`.
- Source code: <https://github.com/aria2/aria2/releases/tag/release-1.37.0>

## yt-dlp

- What it does here: finds and downloads video. The app starts `yt-dlp.exe` as a separate
  program. The app's own code is not linked with it.
- Version: 2026.12.12. After "Update video engine" the copy in the app's data folder is a newer
  release from the same place.
- Licence: yt-dlp's own code is under the Unlicense. The single-file program also contains parts
  under the GNU General Public License, version 3 or later, so that copy as a whole is under the
  GPL. The texts are in `bin/yt-dlp-LICENSE.txt` and `bin/yt-dlp-THIRD_PARTY_LICENSES.txt`.
- Source code: <https://github.com/yt-dlp/yt-dlp/tree/2026.12.12>

## Deno

- What it does here: runs scripts for `yt-dlp`. The app starts `deno.exe` as a separate program
  (through `yt-dlp`).
- Version: 2.9.10, the unchanged Windows build published by the Deno project.
- Licence: MIT. The text is in `bin/deno-LICENSE.md`.
- Source code: <https://github.com/denoland/deno/tree/v2.9.10>

## FFmpeg

- What it does here: joins video and sound. The app starts `ffmpeg.exe` and `ffprobe.exe` as
  separate programs.
- Version: 9.1, the unchanged "essentials" build by gyan.dev.
- Licence: GNU General Public License, version 3. The full text is in `bin/ffmpeg-LICENSE.txt`.
  `bin/ffmpeg-README.txt` lists what the build was made from.
- Source code: <https://github.com/FFmpeg/FFmpeg> and
  <https://github.com/GyanD/codexffmpeg/releases/tag/9.1>

## Electron and Chromium

The licence texts are in `LICENSE.electron.txt` and `LICENSES.chromium.html` in the folder the
app is installed in.

## Libraries inside the app

These are packed into the app's own code. Each one's licence text is in its folder in the
source tree under `node_modules`, and at the address of its package on <https://www.npmjs.com>.

| Library                                                                                                                                     | Used for                         | Licence        |
| ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | -------------- |
| React, React DOM, Scheduler                                                                                                                 | The window                       | MIT            |
| Lucide (`lucide-react`)                                                                                                                     | Icons                            | ISC            |
| `ws`                                                                                                                                        | Talking to aria2                 | MIT            |
| `@electron-toolkit/utils`                                                                                                                   | Start-up helpers                 | MIT            |
| `electron-updater`, `builder-util-runtime`                                                                                                  | Updates from the GitHub releases | MIT            |
| `fs-extra`, `jsonfile`, `universalify`, `js-yaml`, `lazy-val`, `lodash.escaperegexp`, `lodash.isequal`, `tiny-typed-emitter`, `debug`, `ms` | Needed by the updater            | MIT            |
| `semver`                                                                                                                                    | Needed by the updater            | ISC            |
| `graceful-fs`, `sax`                                                                                                                        | Needed by the updater            | Blue Oak 1.0.0 |
| `argparse`                                                                                                                                  | Needed by the updater            | Python-2.0     |
