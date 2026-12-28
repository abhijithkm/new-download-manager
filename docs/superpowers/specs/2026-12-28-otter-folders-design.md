# Otter Download Manager: repository and folders

Date: 2026-12-28. Approved by the owner the same day. Follows
[the new name](2026-12-28-otter-rename-design.md), which left both as they were.

## Why

The app is called Otter Download Manager, but its repository, its website address and its folders
still said `download-manager`. The owner wants them to match.

## Approaches

- **Everything stays.** Nothing can break. The old name goes on showing in addresses and folders.
- **New folders on new PCs only.** A PC that has the app keeps its folders. Two names to know from
  then on. The owner picked this one.
- **Move the folders of every PC.** One name everywhere. But a browser loads the extension from a
  fixed folder: after a move it is gone and has to be loaded again by hand in every browser. A move
  that stops halfway puts the list at risk.

## What changes

- The package name is `otter-download-manager`. It names the program folder of a new installation,
  the installer's file and the folder of downloaded updates.
- The data folder is `%APPDATA%\otter-download-manager`, unless that has no list of downloads and
  `%APPDATA%\download-manager` has one, or has the extension. Then it is that one. A folder alone
  decides nothing, because Electron makes folders by itself.
- `%LOCALAPPDATA%\download-manager-updater`, about 460 MB of old installers, is removed.
- The repository is `abhijithkm/otter-download-manager`, and the website is at
  `https://abhijithkm.space/otter-download-manager/`. GitHub leads the old address of the
  repository to the new one, for the updater too. It does not do so for the website: the owner's
  profile site gets a page at the old address that leads on.

## What stays

- The app id, `download-manager.exe`, the names the browser link and the magnet links are registered
  under, and the extension's id. Installed copies, shortcuts, pins and loaded extensions depend on
  them.
- The program folder of an installed copy: the installer reads it from the registry.
- The documents of earlier versions keep the old addresses, which lead on.

## What needs care

- Nobody may make another repository called `new-download-manager`: that would end the forwarding,
  and apps up to version 0.9.0 would find no update.
- A copy started with `--user-data-dir` uses that folder and removes nothing.
