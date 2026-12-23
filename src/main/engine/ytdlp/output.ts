/** Reading what yt-dlp prints: progress lines, the finished file, the reason for an error, the version. */

/** The word that starts every progress line the video engine asks yt-dlp to print. */
export const PROGRESS_MARK = 'dm-progress'
/** The word that starts the line naming the finished file. */
export const FILE_MARK = 'dm-file'

/** One line of the shape dm-progress|status|downloaded|total|estimate|speed|fragment index|fragment count|format id */
export interface ProgressLine {
  status: string
  formatId: string
  doneBytes: number | null
  totalBytes: number | null
  estimateBytes: number | null
  speedBps: number | null
  fragmentIndex: number | null
  fragmentCount: number | null
}

const FIELDS = 9

function toCount(text: string): number | null {
  return /^\d+(\.\d+)?$/.test(text) ? Math.round(Number(text)) : null
}

/** null for any other line. A field that is not a number of zero or more ("NA", "None", text) is null. */
export function parseProgress(line: string): ProgressLine | null {
  const fields = line.replace(/[\r\n]+$/, '').split('|')
  if (fields[0] !== PROGRESS_MARK || fields.length < FIELDS) return null
  return {
    status: fields[1],
    doneBytes: toCount(fields[2]),
    totalBytes: toCount(fields[3]),
    estimateBytes: toCount(fields[4]),
    speedBps: toCount(fields[5]),
    fragmentIndex: toCount(fields[6]),
    fragmentCount: toCount(fields[7]),
    formatId: fields.slice(8).join('|')
  }
}

/** The path in a line of the shape dm-file|<path>, or null. */
export function parseFileLine(line: string): string | null {
  const start = `${FILE_MARK}|`
  if (!line.startsWith(start)) return null
  const path = line.slice(start.length).replace(/[\r\n]+$/, '')
  return path === '' ? null : path
}

export interface Tally {
  add(line: ProgressLine): { doneBytes: number; totalBytes: number | null }
}

interface Part {
  formatId: string
  count: number
  total: number | null
  estimate: number | null
  finished: boolean
}

/** Adds up a download made of this many parts (picture and sound are two). */
export function createTally(parts: number): Tally {
  const seen: Part[] = []
  return {
    add(line): { doneBytes: number; totalBytes: number | null } {
      let part = [...seen].reverse().find((p) => p.formatId === line.formatId)
      if (!part || part.finished) {
        part = { formatId: line.formatId, count: 0, total: null, estimate: null, finished: false }
        seen.push(part)
      }
      part.count = Math.max(part.count, line.doneBytes ?? 0)
      if (line.totalBytes !== null) part.total = line.totalBytes
      if (line.estimateBytes !== null) part.estimate = line.estimateBytes
      if (line.status === 'finished') {
        part.finished = true
        if (line.totalBytes !== null) part.count = Math.max(part.count, line.totalBytes)
      }
      const doneBytes = seen.reduce((sum, p) => sum + p.count, 0)
      const sizes = seen.map((p) => p.total ?? p.estimate)
      const known = seen.length >= parts && sizes.every((size) => size !== null)
      const totalBytes = known
        ? Math.max(
            doneBytes,
            sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0)
          )
        : null
      return { doneBytes, totalBytes }
    }
  }
}

export interface Failure {
  reason: string
  protected?: true
}

const NOT_READ = 'The site\'s video could not be read. Try "Update video engine" in Settings.'

/** Rows in order: the first that matches wins. */
const RULES: Array<[RegExp, string]> = [
  [/Unsupported URL|No video formats found|No media found/i, 'No video found on this page'],
  [
    /Requested format is not available/i,
    'That quality is no longer offered. Remove the download and add it again.'
  ],
  [/not available in your country|geo.*restrict/i, 'This video is not available in your country'],
  [/Sign in|log in|login|--cookies|members-only|Private video/i, 'This video needs a login'],
  [/live event|is live|will begin|Premieres in/i, 'Live streams are not supported'],
  [/HTTP Error 404/i, 'Video not found'],
  [/HTTP Error 403/i, 'The site refused the download'],
  [/HTTP Error 429/i, 'The site is limiting requests. Try again later.'],
  [/Video unavailable|has been removed|no longer available/i, 'This video is not available'],
  [
    /timed out|getaddrinfo|Connection refused|Connection reset|Unable to connect|unreachable/i,
    'Could not reach the site'
  ],
  [/No space left|Errno 28/i, 'The disk is full'],
  [
    /(ffmpeg|ffprobe).*(not found|not installed)|(not found|not installed).*(ffmpeg|ffprobe)/i,
    'Video tools are missing'
  ],
  [/Postprocessing|Conversion failed/i, 'Could not turn the video into an MP4 file'],
  [/please report this issue|Unable to extract|nsig|Signature extraction/i, NOT_READ]
]

function lastErrorLine(errorOutput: string): string | null {
  const lines = errorOutput.split(/\r?\n/).filter((l) => l.trimStart().startsWith('ERROR:'))
  return lines.length > 0 ? lines[lines.length - 1].trimStart() : null
}

/** The plain reason for what yt-dlp wrote to its error output. The last line that starts with "ERROR:" decides. */
export function reasonFor(errorOutput: string): Failure {
  const raw = lastErrorLine(errorOutput)
  if (raw === null) return { reason: 'Video download failed' }
  const text = raw
    .slice('ERROR:'.length)
    .trim()
    .replace(/^\[[^\]]*\]\s*(?:[^\s:]+:\s*)?/, '')
  if (/\bDRM\b/i.test(text)) return { reason: "Protected video, can't download", protected: true }
  for (const [pattern, reason] of RULES) {
    if (pattern.test(text)) return { reason }
  }
  return { reason: text.slice(0, 200) }
}

export function hasError(errorOutput: string): boolean {
  return lastErrorLine(errorOutput) !== null
}

/** "2026.12.12" from the answer to --version, or null. */
export function versionFrom(output: string): string | null {
  const first = output.split(/\r?\n/).find((l) => l.trim() !== '')
  const text = first?.trim() ?? ''
  return /^\d{4}\.\d{1,2}\.\d{1,2}(\.\d+)?$/.test(text) ? text : null
}

/** Whether a is newer than b. Both are numbers joined by dots, compared number by number. */
export function isNewer(a: string, b: string): boolean {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff > 0
  }
  return false
}
