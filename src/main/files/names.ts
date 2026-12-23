import { win32 as path } from 'node:path'

const RESERVED_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
// Control characters are exactly what this pattern is for: Windows refuses them in a name.
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f<>:"|?*]/g
const MAX_LENGTH = 180
const MAX_NUMBERED_TRIES = 100000
const VIDEO_NAME_LENGTH = 120

/** The safe form of a name, or null when nothing usable is left of it. */
function cleanedOrNull(raw: string): string | null {
  let name = raw.split(/[\\/]/).pop() ?? ''
  name = name
    .replace(FORBIDDEN_CHARACTERS, '')
    .replace(/[. ]+$/, '')
    .trimStart()
  if (name === '') return null

  // Windows treats CON, CON.txt and CON.tar.gz all as the device.
  const beforeFirstDot = name.split('.')[0].trim()
  if (RESERVED_DEVICE_NAME.test(beforeFirstDot)) name = '_' + name

  if (name.length > MAX_LENGTH) {
    const ending = path.extname(name)
    const keptEnding = ending.length < MAX_LENGTH ? ending : ''
    name = name.slice(0, MAX_LENGTH - keptEnding.length) + keptEnding
  }
  return name
}

/**
 * Turns a file name from a server or a page into one that is safe on Windows.
 * The result never contains a path separator and is never empty.
 */
export function cleanFileName(raw: string): string {
  return cleanedOrNull(raw) ?? 'download'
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
  const cut = cleaned.slice(0, VIDEO_NAME_LENGTH).replace(/[. ]+$/, '')
  return `${cut === '' ? 'video' : cut}.mp4`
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
