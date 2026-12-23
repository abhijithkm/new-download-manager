# Third-party software

The installer of Download Manager carries these programs made by others.

## aria2

- What it does here: the download engine. The app starts `aria2c.exe` as a separate program and
  talks to it over a local connection. The app's own code is not linked with it.
- Version: 1.37.0, the unchanged 64-bit Windows build published by the aria2 project.
- Licence: GNU General Public License, version 2 or later. The full text is in
  `bin/aria2-COPYING.txt` next to `aria2c.exe`.
- Source code: <https://github.com/aria2/aria2/releases/tag/release-1.37.0>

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
