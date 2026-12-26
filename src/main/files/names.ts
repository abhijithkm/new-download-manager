import { win32 as path } from 'node:path'

// Windows 10 counts the raised digits 1, 2 and 3 as digits here, and the two names of the console.
const RESERVED_DEVICE_NAME =
  /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[1-9\u00b9\u00b2\u00b3])$/i
// Control characters are exactly what this pattern is for: Windows refuses them in a name.
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f<>:"|?*]/g
const DIRECTION_SIGNS = /[\u202a-\u202e\u2066-\u2069]/g
const MAX_LENGTH = 180
/** With its full stop. What is longer is the rest of a name that has a full stop in it. */
const MAX_ENDING_LENGTH = 16
const MAX_NUMBERED_TRIES = 100000
const VIDEO_NAME_LENGTH = 120

/**
 * A text without the signs that turn the direction of writing. With one of them between
 * "photo" and "gpj.exe", a program reads as the picture "photoexe.jpg".
 */
export function withoutDirectionSigns(text: string): string {
  return text.replace(DIRECTION_SIGNS, '')
}

/** Windows drops spaces and full stops at the end of a name: with them it names another file. */
function withoutLooseEnd(name: string): string {
  // Counted by hand. The pattern /[. ]+$/ starts again at every space of a name: with a million
  // of them inside, as a torrent can have, it would hold the app up for a quarter of an hour.
  let end = name.length
  while (end > 0 && (name[end - 1] === ' ' || name[end - 1] === '.')) end--
  return name.slice(0, end)
}

/** Windows treats CON, CON.txt and CON.tar.gz all as the device. */
function apartFromDevices(name: string): string {
  return RESERVED_DEVICE_NAME.test(name.split('.', 1)[0].trim()) ? `_${name}` : name
}

/** The safe form of a name, however long it is, or null when nothing usable is left of it. */
function cleanedOrNull(raw: string): string | null {
  const last = raw.slice(Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\')) + 1)
  const allowed = withoutDirectionSigns(last).replace(FORBIDDEN_CHARACTERS, '')
  const name = withoutLooseEnd(allowed).trimStart()
  return name === '' ? null : apartFromDevices(name)
}

/** The first max characters of a text, without half a character at the end. */
export function startOf(text: string, max: number): string {
  // The first half of a character whose second half is cut off.
  return text.slice(0, max).replace(/[\ud800-\udbff]$/, '')
}

/** The ending of a name, with its full stop, or '' when it has none. */
export function endingOf(name: string): string {
  const found = path.extname(name)
  return found.length > MAX_ENDING_LENGTH ? '' : found
}

/** What cutName does, or null when the cut leaves nothing usable. */
function cutOrNull(name: string, max: number, hasEnding: boolean): string | null {
  if (name.length <= max) return name
  const ending = hasEnding ? endingOf(name) : ''
  const kept = withoutLooseEnd(startOf(name, max - ending.length))
  if (kept === '') return null
  // The sign before a device's name can make it too long again. Then one more character goes.
  return cutOrNull(apartFromDevices(kept + ending), max, hasEnding)
}

/**
 * Cuts a name that is clean to at most max characters, so that what is left is a clean name
 * again. Its ending stays, if it has one: the name of a folder has none, whatever it looks like.
 * With an ending max must be more than 16, or nothing but the ending would fit.
 */
export function cutName(name: string, max: number, hasEnding: boolean): string {
  return cutOrNull(name, max, hasEnding) ?? 'download'
}

/**
 * Turns a file name from a server, a page or a torrent into one that is safe on Windows.
 * The result never contains a path separator and is never empty.
 */
export function cleanFileName(raw: string): string {
  return cutName(cleanedOrNull(raw) ?? 'download', MAX_LENGTH, true)
}

/**
 * The file name of a video saved from its title: safe on Windows, at most 120 characters
 * before the ending, and always ending in .mp4. A title with nothing usable in it gives "video".
 */
export function videoFileName(title: string): string {
  const spaced = title
    .replace(/[\\/]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/\.mp4$/i, '')
  const cleaned = cleanedOrNull(spaced) ?? 'video'
  return `${cutOrNull(cleaned, VIDEO_NAME_LENGTH, false) ?? 'video'}.mp4`
}

/**
 * Full path for fileName inside folder. When that path is taken, tries
 * "name (1).ext", "name (2).ext" and so on. Throws if the result would
 * land outside folder.
 */
export function uniquePath(
  folder: string,
  fileName: string,
  taken: (fullPath: string) => boolean
): string {
  const root = path.resolve(folder)
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep
  const first = path.resolve(root, fileName)
  if (!first.startsWith(rootPrefix)) throw new Error('outside folder')
  if (!taken(first)) return first

  const ending = path.extname(first)
  const withoutEnding = first.slice(0, first.length - ending.length)
  for (let n = 1; n <= MAX_NUMBERED_TRIES; n++) {
    const candidate = `${withoutEnding} (${n})${ending}`
    if (!taken(candidate)) return candidate
  }
  throw new Error('no free file name')
}
