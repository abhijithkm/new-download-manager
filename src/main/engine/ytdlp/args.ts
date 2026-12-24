/** The exact command lines yt-dlp is started with. Pure functions; nothing here runs a program. */
import { createHash } from 'node:crypto'
import path from 'node:path'
import { PROGRESS_MARK } from './output'
import type { EngineJobSpec } from '../engine'

export interface ToolPaths {
  /** Holds ffmpeg.exe and ffprobe.exe. */
  ffmpegFolder: string
  /** deno.exe */
  deno: string
  cacheFolder: string
}

/** No plugin is loaded when only the version is asked for. */
export const VERSION_ARGS = ['--ignore-config', '--version']
export const UPDATE_ARGS = ['--ignore-config', '--no-plugin-dirs', '--update']

const MIN_CONNECTIONS = 1
const MAX_CONNECTIONS = 16

const PROGRESS_TEMPLATE =
  `download:${PROGRESS_MARK}|%(progress.status)s|%(progress.downloaded_bytes)s` +
  '|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s' +
  '|%(progress.fragment_index)s|%(progress.fragment_count)s|%(info.format_id)s'

/** <the file's folder>\.video-parts\<the first 12 hex digits of the SHA-1 of the file's name in small letters> */
export function workFolderFor(filePath: string): string {
  const name = path.win32.basename(filePath).toLowerCase()
  const digits = createHash('sha1').update(name).digest('hex').slice(0, 12)
  return path.win32.join(path.win32.dirname(filePath), '.video-parts', digits)
}

/** The finished video as yt-dlp leaves it: <the file's work folder>\<the folder's 12 digits>.mp4 */
export function madeFileFor(filePath: string): string {
  const folder = workFolderFor(filePath)
  return path.win32.join(folder, `${path.win32.basename(folder)}.mp4`)
}

/** How many files a format is made of: '137+140' is 2, '18' is 1. */
export function partsIn(format: string): number {
  return format.split('+').length
}

/**
 * A folder or file as yt-dlp must be given it. It puts in the value of $NAME, ${NAME} and %NAME%
 * there and reads $$ and %% as one sign, except between two ' and after an unpaired one.
 */
function literal(fullPath: string): string {
  let quoted = false
  let out = ''
  for (const c of fullPath) {
    if (c === "'") quoted = !quoted
    out += !quoted && (c === '$' || c === '%') ? c + c : c
  }
  return out
}

function sharedStart(tools: ToolPaths): string[] {
  return [
    '--ignore-config',
    '--no-plugin-dirs',
    '--encoding',
    'utf-8',
    '--color',
    'never',
    '--no-playlist',
    '--playlist-items',
    '1',
    '--socket-timeout',
    '20',
    '--cache-dir',
    tools.cacheFolder,
    '--ffmpeg-location',
    tools.ffmpegFolder,
    '--no-js-runtimes',
    '--js-runtimes',
    `deno:${tools.deno}`
  ]
}

/**
 * What to ask yt-dlp to learn what an address offers, without downloading. extra is what a browser
 * adds. Throws for a header with a line break or a colon in its name.
 */
export function inspectArgs(
  url: string,
  tools: ToolPaths,
  extra: { headers?: Record<string, string>; cookieFile?: string } = {}
): string[] {
  return [
    ...sharedStart(tools),
    '--no-warnings',
    '--dump-single-json',
    ...headerPairs(extra.headers ?? {}),
    ...cookieOption(extra.cookieFile),
    '--',
    url
  ]
}

/** yt-dlp goes on without a word when there is no such file: the login would only be missing. */
function cookieOption(cookieFile: string | undefined): string[] {
  return cookieFile === undefined ? [] : [`--cookies=${literal(cookieFile)}`]
}

function headerPairs(headers: Record<string, string>): string[] {
  const pairs: string[] = []
  for (const [name, value] of Object.entries(headers)) {
    if (name === '' || /[\r\n:]/.test(name) || /[\r\n]/.test(value)) {
      throw new Error('A header cannot be passed to the video engine')
    }
    pairs.push('--add-headers', `${name}:${value}`)
  }
  return pairs
}

/**
 * yt-dlp works in the row's work folder only, under a neutral name: it never hears the row's own.
 * Throws when the spec has no videoFormat, one with white space in it, or a header with a line break or a colon in its name.
 */
export function jobArgs(
  spec: EngineJobSpec,
  extra: { tools: ToolPaths; limitBps: number | null; cookieFile?: string }
): string[] {
  const format = spec.videoFormat
  if (format === null || format === '' || /\s/.test(format)) {
    throw new Error('The video job has no usable quality')
  }
  const headers = headerPairs(spec.headers)
  const limited = extra.limitBps !== null
  // yt-dlp holds each piece it fetches to the limit, not the program: with a limit they come one by one.
  const connections = limited
    ? MIN_CONNECTIONS
    : Math.min(
        MAX_CONNECTIONS,
        Math.max(MIN_CONNECTIONS, Math.round(spec.connections) || MIN_CONNECTIONS)
      )
  const workFolder = workFolderFor(path.win32.join(spec.folder, spec.fileName))
  const limit = limited ? ['--limit-rate', String(extra.limitBps)] : []
  return [
    ...sharedStart(extra.tools),
    '--progress',
    '--newline',
    '--progress-delta',
    '0.5',
    '--progress-template',
    PROGRESS_TEMPLATE,
    '--paths',
    `home:${literal(workFolder)}`,
    `--output=${path.win32.basename(workFolder)}.%(ext)s`,
    `--format=${format}`,
    '--merge-output-format',
    'mp4',
    '--remux-video',
    'mp4',
    // Also for a file an ended program had joined but not yet made into an MP4.
    '--fixup',
    'force',
    '--concurrent-fragments',
    String(connections),
    // Without it a piece that cannot be had is left out of the video.
    '--abort-on-unavailable-fragments',
    // The pieces are what a later run carries on from: see forgetJoined in the engine.
    '--keep-fragments',
    '--match-filters',
    '!is_live',
    ...limit,
    ...headers,
    ...cookieOption(extra.cookieFile),
    '--',
    spec.url
  ]
}
