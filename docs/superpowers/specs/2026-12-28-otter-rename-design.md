# Otter Download Manager: design note for the new name

28 December 2026

## Why

"Download Manager" is what a hundred programs are called. The owner wanted a name of its own, in
the style of Internet Download Manager and Free Download Manager, and chose **Otter Download
Manager**, with an otter that carries the download arrow on its chest as the icon.

## Approaches

- **New name on the outside, old identifiers inside.** What people read changes. What Windows, the
  browsers and the updater know the app by stays. The installed app updates itself as always.
  Chosen.
- **New name everywhere**, with a new app id, data folder and extension. To Windows that is another
  program: the installed one would stay beside it, with the list and the settings in the old folder,
  and the extension would have to be loaded and linked again.
- **New name and a new repository address.** GitHub leads old addresses on, but the website's address
  would break, and an installed copy asks the old one for updates. The owner can still decide it later.

## What changes

- The full name, always "Otter Download Manager" and never "Otter" alone, which is a known
  note-taking app: window title, header, tray, message at a failed start, Windows' "Default apps",
  installer, shortcuts, "Installed apps", the extension and everything it says, README and website.
- The icon in all its places: exe, installer, window, tray, notifications, extension, website, and
  the header, which shows the icon itself and no longer a mark drawn beside it.

## What stays

`appId`, the package name `download-manager` (the data folder, the name of the installer's file, the
updater's folder), the exe's name, the host `com.abhijithkm.download_manager`, the extension's key
and so its id, the classes `Abhijithkm.DownloadManager.*`, and the addresses of the repository and
the website.

## What needs care

- **Shortcuts.** The installer notes the name of its shortcuts and renames them at an update.
- **Windows' "Default apps".** The app wrote its name there once, and then only looks whether the
  exe has moved. It has to look at the name too, or the old one stands there for ever.
- **The extension.** The app replaces its files. The browser shows the new name after a reload, and
  the extension already asks for one.
- **Room.** The name is six letters longer. The button on a web page, the extension's window and the
  header in the smallest window have to hold it.
