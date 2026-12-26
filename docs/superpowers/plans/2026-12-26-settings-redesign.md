# The new Settings page: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settings shows at one glance how everything is set, and one section at a time.

**Architecture:** `SettingsScreen` becomes the list on the left and eight sections on the right. All eight stay mounted and seven are `hidden`, so a section keeps its scroll place and its messages. The words of the list and the hours of the week are plain functions in `lib/`. Nothing outside the window changes.

**Tech stack:** as before. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-26-settings-redesign-design.md`

## Global constraints

- No setting is added, dropped or renamed, and every message stays word for word.
- A switch, a list and the theme always show what is saved. A number and a list of tags show the value on its way, so that quick clicks add up.
- Every colour is a token of `theme.css`, with a light and a dark value.
- Smallest window 900 by 600: the whole list is in sight. At 1180 by 900 no section scrolls.
- Text has a contrast of 4.5 to 1 or more. Everything works by keyboard alone.

## Review focus

- Quick clicks on plus, and a tag added while the last one is still being saved: none is lost.
- A typed value that is refused after the user has gone to another section: it opens again.
- "Restart and update?" is open and a screen reader goes to another section: the question closes, and a torrent from outside does not wait for ever.
- Ten downloads at once, sixteen connections, days with gaps, hours that end at midnight.
- A long folder path, a site name as long as they get, and Windows at a larger text size.

## Task 1: the words and the week

**Files:** create `src/renderer/src/lib/settingsWords.ts`, `src/renderer/src/lib/week.ts`; test `tests/renderer/settings-words.test.tsx`.

**Produces:**

- `browserWords(captureOn: boolean, link: BrowserLinkStatus | null): string | null`
- `videoWords(quality: VideoQuality): string`, `torrentWords(on: boolean, owners: TorrentLinkStatus | null): string | null`
- `scheduleWords(settings): string`, `daysInWords(days: number[]): string`, `limitInWords(kbps: number): string`
- `speedWords(settings): string`, `shutdownWords(on: boolean): string`, `appWords(theme: Theme, update: UpdateStatus): string`
- `hoursOf(day: number, days: number[], start: string, stop: string): { from: number; to: number }[]`, in minutes of that day

null means: not known yet, and the list leaves the line empty.

- [ ] Write the tests with the values of the design note's table, see them fail, write the functions, see them pass, commit.

## Task 2: the controls

**Files:** create `src/renderer/src/lib/useSaving.ts`, `src/renderer/src/lib/typed.ts`, `src/renderer/src/components/settings/controls.tsx`; test `tests/renderer/settings-controls.test.tsx`.

**Produces:** `SavedInput`, `Line`, `SwitchLine`, `Switch`, `NumberLine`, `ChoiceLine`, `ThemeLine` (radio buttons), `TagsLine`. `ReopenSection` is a React context with the function that brings a section back; the typed ones call it on a refusal.

- [ ] Tests: quick plus clicks while a save is on its way send 4, then 5; plus stops at the limit; a refused number goes back and shows its reason; a tag is added on Enter and on leaving; two tags in a row are both sent; a refused tag stays in the field with its reason; the cross removes one tag and the keyboard lands in the field.

## Task 3: the page

**Files:** create `src/renderer/src/components/settings/{Section,SettingsNav,BrowserSection,VideoSection,TorrentsSection,ScheduleSection,SpeedSection,FoldersSection,ShutdownSection,AppSection}.tsx`; modify `SettingsScreen.tsx`, `Header.tsx`, `App.tsx`, `theme.css`; test `tests/renderer/settings.test.tsx`, `tests/renderer/app.test.tsx`, `tests/main/website-page.test.ts` (the path of a label).

- [ ] The old tests stay, each with its section opened first. New ones: the list's order, names and values; one section in sight; the section open last opens again; a refusal reopens; the header in Settings; a double click on Settings does not lead straight back.

## Task 4: what tells about it

**Files:** `README.md`, `website/index.html`, `website/assets/`.

- [ ] The table of the README has the eight sections. "Browser link" becomes "Browser" wherever it names a place in Settings. The website's pictures of Settings are taken again.

## Task 5: checks and release

- [ ] In the running app, hidden: both themes, both window sizes, all eight sections; measured: scrolling, the list's end, contrast, keyboard.
- [ ] One reviewer with a fresh view reads the whole branch. Findings are mended, each with a test that failed first.
- [ ] The whole check; version 0.7.0; the installer; the release.
