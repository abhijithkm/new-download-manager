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
