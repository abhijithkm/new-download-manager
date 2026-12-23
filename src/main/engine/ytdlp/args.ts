/** The exact command lines yt-dlp is started with. Pure functions; nothing here runs a program. */
import { createHash } from 'node:crypto'
import path from 'node:path'
import { FILE_MARK, PROGRESS_MARK } from './output'
import type { EngineJobSpec } from '../engine'

export interface ToolPaths {
  /** Holds ffmpeg.exe and ffprobe.exe. */
  ffmpegFolder: string
  /** deno.exe */
  deno: string
  cacheFolder: string
}

export const VERSION_ARGS = ['--ignore-config', '--version']
export const UPDATE_ARGS = ['--ignore-config', '--update']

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

/** How many files a format is made of: '137+140' is 2, '18' is 1. */
export function partsIn(format: string): number {
  return format.split('+').length
}

function sharedStart(tools: ToolPaths): string[] {
  return [
    '--ignore-config',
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

/** What to ask yt-dlp to learn what an address offers, without downloading. */
export function inspectArgs(url: string, tools: ToolPaths): string[] {
  return [...sharedStart(tools), '--no-warnings', '--dump-single-json', '--', url]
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

/** Throws when the spec has no videoFormat, one with white space in it, or a header with a line break or a colon in its name. */
export function jobArgs(
  spec: EngineJobSpec,
  extra: { tools: ToolPaths; limitBps: number | null }
): string[] {
  const format = spec.videoFormat
  if (format === null || format === '' || /\s/.test(format)) {
    throw new Error('The video job has no usable quality')
  }
  const headers = headerPairs(spec.headers)
  const connections = Math.min(
    MAX_CONNECTIONS,
    Math.max(MIN_CONNECTIONS, Math.round(spec.connections) || MIN_CONNECTIONS)
  )
  const stem = spec.fileName.replace(/\.mp4$/i, '').replace(/%/g, '%%')
  const limit = extra.limitBps !== null ? ['--limit-rate', String(extra.limitBps)] : []
  return [
    ...sharedStart(extra.tools),
    '--no-simulate',
    // --print makes yt-dlp quiet, and then it does not say when a filter stops a download.
    '--no-quiet',
    '--progress',
    '--newline',
    '--progress-delta',
    '0.5',
    '--progress-template',
    PROGRESS_TEMPLATE,
    '--print',
    `after_move:${FILE_MARK}|%(filepath)s`,
    '--paths',
    `home:${spec.folder}`,
    '--paths',
    `temp:${workFolderFor(path.win32.join(spec.folder, spec.fileName))}`,
    `--output=${stem}.%(ext)s`,
    `--format=${format}`,
    '--merge-output-format',
    'mp4',
    '--remux-video',
    'mp4',
    '--concurrent-fragments',
    String(connections),
    '--match-filters',
    '!is_live',
    ...limit,
    ...headers,
    '--',
    spec.url
  ]
}
