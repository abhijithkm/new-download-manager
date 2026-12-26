# The Settings page, redesigned: design note

26 December 2026

## Why

Settings grew group by group. Today it is ten equal cards in one long column. To see how anything
is set you scroll to it, what belongs together is far apart (the download folder is in the second
card, the folders by type in the ninth), and the page looks unlike the main screen.

The new page shows at one glance how everything is set, and one section at a time.

## Approaches

- **Side list.** Sections on the left as on the main screen, each with its value. Easy to know,
  but the order of the sections says nothing.
- **Path of a download.** Sections follow a download from the browser to the disk, along the top.
  The order has a reason, but the first step gets long and the smallest window has little room.
- **One page from both.** The owner chose this one: the side list, in the order of the path, with
  the path drawn through it. One layout to learn and to keep, where a switch between two layouts
  would have meant two.

## The page

```
[icon] Settings                             [<- Downloads] [+ Add URL]
       Changes are saved at once
+--------------------------+  +--------------------------------------+
|     Catch                |  | Speed                                |
| [o] Browser              |  |  [====|===|=====|==|====|===]        |
|  |  Chrome connected     |  |  [===|=====|==|====|===|====]        |
| [o] Video                |  |  3 downloads at once, 8 connections  |
|  |  Up to 1080p          |  |                                      |
| [o] Torrents             |  |  Downloads at the same time   - 3 +  |
|  |  Start                |  |  Connections per download     - 8 +  |
| [o] Schedule             |  |  Limit download speed          (on)  |
|  |  Fetch                |  |   [1024 KB/s] 512 KB/s 1 2 5 MB/s    |
| [o] Speed                |  |                                      |
|  |  Save                 |  |                                      |
| [o] Folders              |  |                                      |
|  |  Finish               |  |                                      |
| [o] Shut down            |  |                                      |
| ------------------------ |  |                                      |
| [o] App                  |  |                                      |
+--------------------------+  +--------------------------------------+
```

The step that holds Speed is called Fetch, so that the same word does not stand twice.

- The header says Settings instead of the app's name, and its Settings button becomes
  "Downloads", which leads back. The row with "Back to downloads" goes.
- The page opens on Browser. While the app runs, it opens on the section that was open last.
- In a window lower than 720 pixels the names of the steps go, and each value stands beside its
  section's name. So the whole list fits the smallest window, 900 by 600.
- At 1180 by 900 no section scrolls. In a smaller window only the section scrolls, not the list.

## Where every setting goes

No setting is added or dropped, and each keeps its name and its limits: the README and the website
use these names.

| Section   | Settings                                                                                                                                                              | Today in                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Browser   | Capture downloads from the browser; blocked file types; small files; sites where capture is off; the link of each browser; Repair browser link; Show extension folder | Capture, Browser link                    |
| Video     | Preferred quality; state of the video engine; Update video engine                                                                                                     | Video                                    |
| Torrents  | Open magnet links and .torrent files with this app; what others see                                                                                                   | Torrents                                 |
| Schedule  | Use the schedule; days; start time; stop time                                                                                                                         | Schedule                                 |
| Speed     | Downloads at the same time; connections per download; speed limit                                                                                                     | Downloads, Speed limit                   |
| Folders   | Download folder; file endings and folder of each kind                                                                                                                 | Downloads, Folders by type               |
| Shut down | Shut down Windows when downloads are done                                                                                                                             | Schedule                                 |
| App       | Theme; when a download starts; Start with Windows; updates                                                                                                            | Appearance, Downloads, Schedule, Updates |

## What the list says

| Section   | Value                                                                                                             |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| Browser   | "Chrome connected", "Chrome and Edge connected", "3 browsers connected", "No browser connected", "Capture is off" |
| Video     | "Up to 1080p", "Best available"                                                                                   |
| Torrents  | "Opens magnet links", or "Does not open magnet links"                                                             |
| Schedule  | "Off", or days and hours: "Mon–Fri, 23:00 to 07:00", "Every day, …", "Mon, Wed, …"                                |
| Speed     | "3 at once, no limit", "3 at once, limit 1 MB/s"                                                                  |
| Folders   | The download folder                                                                                               |
| Shut down | "PC stays on", or "When downloads are done"                                                                       |
| App       | "System theme, version 0.6.0"; when an update is ready, "Version 0.7.0 is ready"                                  |

"Opens magnet links" is said only when Windows gives them to this app, not merely because the
switch is on.

## The controls

- **Switches** instead of tick boxes for on and off. Schedule and Browser have theirs beside the
  section's title.
- **Minus and plus** around the two numbers. A number can still be typed.
- **Speed limit:** the field and four ready values (512 KB/s, 1, 2 and 5 MB/s) show only while the
  limit is on. So does the size for small files.
- **File types and sites** are single tags with a cross, and a field to add one. A pasted list with
  commas becomes several tags.
- **Theme** is three buttons side by side.
- **The drawings** use the bar of the download list. Speed shows as many bars as downloads run at
  once, each cut into its connections. Schedule shows the week, a row a day, so that hours past
  midnight are seen on the next day. Each row begins with its day as a button. The bars only show;
  nothing is dragged.
- With "Reduce motion" in Windows nothing moves.

## What stays as it is

Everything outside the window: which settings are saved, how they are checked, and when they take
effect. A change is saved at once, and a refused value shows its reason at its field. New is what
happens when you type a value and leave for another section: if it is refused, its section opens
again and shows the reason.

## What changes with it

- `SettingsScreen.tsx` has 1100 lines. It becomes a file per section, one for the controls, and one
  for the words of the list, which can be tested without a screen.
- The README and the website name the groups of today, such as "Browser link". Their words and the
  website's pictures of Settings follow.
- It ships as version 0.7.0.

## Not part of this

New settings, a search in Settings, and moving settings to another PC.

## Done when

- Every setting of today can be found, changed and refused, in both themes.
- The list is whole at 900 by 600, and no section scrolls at 1180 by 900.
- Everything works by keyboard alone, and each control has a name for a screen reader.
- Text has a contrast of 4.5 to 1 or more.
- The whole check and a run of the built app pass.
