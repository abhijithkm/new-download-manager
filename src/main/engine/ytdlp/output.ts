/**
 * Reading what yt-dlp prints: progress lines, the reason for an error, the version. A web page can
 * put lines of its own among them, so nothing here may decide which file is touched.
 */
import type { SiteCookie } from '../../../shared/capture'

/** The word that starts every progress line the video engine asks yt-dlp to print. */
export const PROGRESS_MARK = 'dm-progress'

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
  /** The reason says something certain about the video itself, whatever else a server answered. */
  definite?: true
}

const PROTECTED = "Protected video, can't download"
const LOGIN = 'This video needs a login'
const LIVE = 'Live streams are not supported'
const NOT_FOUND = 'Video not found'
const COULD_NOT_REACH = 'Could not reach the site'
const NOT_READ = 'The site\'s video could not be read. Try "Update video engine" in Settings.'
const FAILED = 'Video download failed'
/** The reasons that are certain. */
const DEFINITE = [PROTECTED, LOGIN, LIVE]
/** So much of yt-dlp's own words is shown. */
const SHOWN_LENGTH = 200
/** So much of them is searched for a login: any that begins in the part shown, five times encoded. */
const READ_LENGTH = 4096
/** A cookie's value of this length gives a login away by itself, unless it is a plain word. */
const TELLING_LENGTH = 8
/** Longer than any word a sentence is likely to have. The session of a site can be small letters. */
const PLAIN_WORD = /^[a-z]{1,19}$/
/** The same for a few of them: "Not+found" is a part of a sentence once its plus sign is a space. */
const PLAIN_WORDS = /^(?=.{1,30}$)[A-Za-z][a-z]{0,18}(?: [A-Za-z][a-z]{0,18})*$/
/** Of a longer value its start is looked for. No plain word is that long. */
const START_LENGTH = 40
/** How often encodings are undone. An address is encoded once more for each address it stands in. */
const ROUNDS = 5

const NEXT = '%[89AB][\\dA-F]'
/** Percent-encoded characters: one to four bytes each, as UTF-8 allows them. */
const PERCENT = new RegExp(
  '(?:%[0-7][\\dA-F]' +
    `|%(?:C[2-9A-F]|D[\\dA-F])${NEXT}` +
    `|%(?:E0%[AB][\\dA-F]|E[1-9A-CEF]${NEXT}|ED%[89][\\dA-F])${NEXT}` +
    `|%(?:F0%[9AB][\\dA-F]|F[1-3]${NEXT}|F4%8[\\dA-F])${NEXT}${NEXT})+`,
  'gi'
)
/** How JSON and Python write a character that cannot stand in quotation marks as it is. */
const ESCAPE = /\\(?:u([\dA-Fa-f]{4})|x([\dA-Fa-f]{2})|([bfnrt/"'\\]))/g
const SIGNS: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }
/** What is left of a code that was cut is shorter than this. */
const CUT_CODE_LENGTH = 24

/**
 * What yt-dlp says last when it gives a stream up; the second often when several pieces come at
 * once. The line before it says why.
 */
const LOST_PIECE = /^(?:fragment \d+ not found, unable to continue|write to closed file)/i

/** Rows in order: the first that matches wins. */
const RULES: Array<[RegExp, string]> = [
  // The cookie file cannot be read. yt-dlp quotes a line of it then: that is a browser's login.
  [/Netscape format/i, 'Video engine could not start'],
  [/Unsupported URL|No video formats found|No media found/i, 'No video found on this page'],
  [
    /Requested format is not available/i,
    'That quality is no longer offered. Remove the download and add it again.'
  ],
  [/not available in your country|geo.*restrict/i, 'This video is not available in your country'],
  [/Sign in|log in|login|--cookies|members-only|Private video/i, LOGIN],
  [/live event|is live|will begin|Premieres in/i, LIVE],
  [/HTTP Error 404/i, NOT_FOUND],
  [/HTTP Error 403/i, 'The site refused the download'],
  [/HTTP Error 429/i, 'The site is limiting requests. Try again later.'],
  [/Video unavailable|has been removed|no longer available/i, 'This video is not available'],
  [/HTTP Error 401/i, LOGIN],
  [/HTTP Error 410/i, NOT_FOUND],
  [/HTTP Error 5\d\d/i, 'The site has a problem. Try again later.'],
  [
    /timed out|getaddrinfo|Connection refused|Connection reset|Unable to connect|unreachable/i,
    COULD_NOT_REACH
  ],
  // The same trouble in the words Windows and Python have for it.
  [
    /Connection aborted|forcibly closed|actively refused|Failed to establish a new connection|Remote end closed|IncompleteRead|WinError 100(5|6)\d/i,
    COULD_NOT_REACH
  ],
  [LOST_PIECE, COULD_NOT_REACH],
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

/** What an error line says, without "ERROR:" and the site's and the video's names before it. */
function wordsOf(errorLine: string): string {
  return errorLine
    .trimStart()
    .slice('ERROR:'.length)
    .trim()
    .replace(/^\[[^\]]*\]\s*(?:[^\s:]+:\s*)?/, '')
}

/** Whether an error line only says that a stream was given up for a missing piece, and not why. */
export function isLostPiece(errorLine: string): boolean {
  return LOST_PIECE.test(wordsOf(errorLine))
}

function withoutEscape(_: string, u?: string, x?: string, sign = ''): string {
  const code = u ?? x
  return code === undefined ? (SIGNS[sign] ?? sign) : String.fromCharCode(parseInt(code, 16))
}

/**
 * The text as it is, then with its encodings undone one after the other, until none is left. Half
 * a character becomes the sign for an unknown one everywhere, as it does in an address.
 */
function formsOf(text: string): string[] {
  const forms = [text.toWellFormed()]
  for (let round = 0; round < ROUNDS; round++) {
    const before = forms[forms.length - 1]
    // Kept too: the end of a folder's name can look like an escape (C:\bin%2Fx).
    const half = before.replace(PERCENT, (codes) => decodeURIComponent(codes))
    const after = half.replace(ESCAPE, withoutEscape).toWellFormed()
    if (after === before) break
    forms.push(half, after)
  }
  return forms
}

function bare(text: string): string {
  return formsOf(text).at(-1) ?? text
}

/** The start of bare(value). Of a long value only as much is decoded as that takes. */
function bareStart(value: string, size = 400): string {
  if (value.length <= size) return bare(value).slice(0, START_LENGTH)
  // What the cut left of a code is no part of the value.
  const start = bare(value.slice(0, size)).slice(0, -CUT_CODE_LENGTH)
  return start.length < START_LENGTH ? bareStart(value, size * 2) : start.slice(0, START_LENGTH)
}

/** In a part of an address a plus sign stands for a space, and either is written for the other. */
function withSpaces(text: string): string {
  return text.replaceAll('+', ' ')
}

/** yt-dlp's words in one form, to look for texts in. */
interface Form {
  /** Whether the text stands there, wherever that is. */
  has: (text: string) => boolean
  /**
   * Whether it stands there with no letter, digit or underscore right before or after it. An empty
   * text, the name of a cookie without one, always does.
   */
  hasWord: (text: string) => boolean
}

/** The places are worked out once: a short text can stand there thousands of times. */
function formOf(words: string): Form {
  /** The places of letters, digits and underscores. Some letters take two. */
  const inWord = new Array<boolean>(words.length + 1).fill(false)
  for (const { 0: run, index } of words.matchAll(/[\p{L}\p{N}_]+/gu)) {
    inWord.fill(true, index, index + run.length)
  }
  /** Where a word of its own can begin. */
  const begins = [...inWord.keys()].filter((at) => at === 0 || !inWord[at - 1])
  const has = (text: string): boolean => words.includes(text)
  return {
    has,
    hasWord: (text) =>
      text === '' ||
      (has(text) && begins.some((at) => !inWord[at + text.length] && words.startsWith(text, at)))
  }
}

/**
 * Whether yt-dlp's words hold a cookie of the login, however the two are encoded. A short value
 * ("1", "en") or a plain word ("available") stands in many a sentence: it counts only as a word of
 * its own, and when the cookie's name is one there too. Any other counts wherever it stands.
 *
 * Everything is looked for as it is, and once more with a space for each plus sign. What a value
 * comes to that way is judged by itself: "%2Bvideo" is no more than the word "video" then.
 */
function quotesLogin(words: string, login: SiteCookie[]): boolean {
  const written = formsOf(words.slice(0, READ_LENGTH))
  const forms = [...new Set(written)].map(formOf)
  const spaced = [...new Set(written.map(withSpaces))].map(formOf)
  return login.some(({ name, value }) => {
    if (value === '') return false
    const isTelling = value.length >= TELLING_LENGTH && !PLAIN_WORD.test(value)
    const starts = [...new Set([value.toWellFormed().slice(0, START_LENGTH), bareStart(value)])]
    const names = [...new Set([name, bare(name)])]
    const isThere = starts.some((start) =>
      forms.some((form) =>
        isTelling ? form.has(start) : form.hasWord(start) && names.some(form.hasWord)
      )
    )
    if (isThere) return true
    const spacedNames = names.map(withSpaces)
    return starts.some((start) => {
      // A space at the very end of the words is cut off there too.
      const text = withSpaces(start).trim()
      if (text === '') return false
      const tells = text.length >= TELLING_LENGTH && !PLAIN_WORDS.test(text)
      return spaced.some((form) =>
        tells ? form.has(text) : form.hasWord(text) && spacedNames.some(form.hasWord)
      )
    })
  })
}

/**
 * The plain reason for what yt-dlp wrote to its error output. The last line that starts with
 * "ERROR:" decides. Its own words are given when no rule knows them, but never with anything of
 * the login the program had.
 */
export function reasonFor(errorOutput: string, login: SiteCookie[] = []): Failure {
  const raw = lastErrorLine(errorOutput)
  if (raw === null) return { reason: FAILED }
  const words = wordsOf(raw)
  // An address may hold any word, "login" or "drm" too: the rules do not look at it.
  const text = words.replace(/https?:\/\/\S+/gi, '')
  if (/\bDRM\b/i.test(text)) return { reason: PROTECTED, protected: true, definite: true }
  const reason = RULES.find(([pattern]) => pattern.test(text))?.[1]
  if (reason === undefined) {
    return { reason: quotesLogin(words, login) ? FAILED : words.slice(0, SHOWN_LENGTH) }
  }
  return DEFINITE.includes(reason) ? { reason, definite: true } : { reason }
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
