# Details of a download, and a fuller Add dialog: design note

28 December 2026

## Why

The owner loads a torrent and wants to see who gives it, as Free Download Manager (FDM) shows it.
The app shows one grey line for each download: size, speed, time left and a number of peers. The
engine knows much more, and the app never asks. FDM's Add dialog also offers what ours lacks: a
folder for this one download, the free disk space, and the files of a torrent as folders.

The owner has seen both drawings and said: build both.

## Approaches

- **A panel under the list.** The list stays in sight, and another row is one click away. FDM does
  it so. Chosen.
- **A window or dialog of its own.** More room, but it hides the list, and every other row means
  closing and opening again.
- **A row that opens in place.** Close to its row, but the list jumps, and a table of peers in the
  middle of a list is hard to read.

## The details panel

- **Details** in a row's menu opens it. It then shows whichever row was clicked last. The cross and
  Escape close it. With no row chosen it says "Choose a download to see its details".
- FDM has five tabs. Here are up to three, each only where there is something to show:

|                 | Torrent                                       | Web address                | Video |
| --------------- | --------------------------------------------- | -------------------------- | ----- |
| **Overview**    | yes                                           | yes                        | yes   |
| **Files**       | the chosen files, each with how much is there | -                          | -     |
| **Peers**       | address, program, has, gives you, gets        | -                          | -     |
| **Connections** | -                                             | server, connections, speed | -     |

- **Overview** has the facts on the left: Downloaded, Speed, Sent, Peers or Connections, Added,
  Finished, Saved in with **Open folder**, Address with **Copy magnet link** or **Copy address**. A
  line with nothing to say is left out. On the right is the map of the pieces: at most 528 squares,
  each as full as the pieces it stands for, and "331 of 884 pieces, 8 MB each".
- The window asks once a second, and only while the panel is open and the window is on screen.
- A download without a job in the engine (queued, or paused before the app was started again) has no
  map and no numbers for its files. The panel says that they come when it runs.
- What peers send is not trusted: their program is named only from a list of known ones. Of a
  server only its name is shown, since an address can hold a login.
- All tabs have the same height, so nothing jumps. In a low window the tiles at the top make room.

**The number of peers in the list** was too high: aria2 counts attempts to connect too (6 for 3
real ones). It now counts who is really connected.

## The Add dialog

- **Save to** with **Browse**, in every step. On the first step it is empty: the download goes to
  the folder for its type, as before. For a video or a torrent it holds the folder it would go to.
  A folder typed or picked there is for this one download, and nothing in Settings changes.
- Under it: the free space of that drive. When the chosen files or the chosen quality need more,
  the line says so. It does not stop the owner.
- A torrent's files stand in their folders. A folder has a tick box for all that is in it, its size,
  and opens and shuts. Up to 100 files all folders start open, above that shut.
- **Find a file** leaves the files whose path has the text in it. The box at the top then reads
  "All 12 found" and ticks only those.
- Left out: a priority for each file. aria2 has none.

## Limits

- The size of a plain web address is not known before **Add** is pressed, so there is no warning.
- The path of the list's "saved to" names the folder itself, no longer the type.
- Peers over IPv6 are not looked for. That is a step of its own.
