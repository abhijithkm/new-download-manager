import {
  VERSION_ARGS,
  UPDATE_ARGS,
  inspectArgs,
  jobArgs,
  partsIn,
  workFolderFor,
  type ToolPaths
} from '../../src/main/engine/ytdlp/args'
import type { EngineJobSpec } from '../../src/main/engine/engine'

const tools: ToolPaths = {
  ffmpegFolder: 'C:\\app\\bin',
  deno: 'C:\\app\\bin\\deno.exe',
  cacheFolder: 'C:\\data\\cache'
}

const SHARED = [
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
  'C:\\data\\cache',
  '--ffmpeg-location',
  'C:\\app\\bin',
  '--no-js-runtimes',
  '--js-runtimes',
  'deno:C:\\app\\bin\\deno.exe'
]

const PROGRESS_TEMPLATE =
  'download:dm-progress|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.fragment_index)s|%(progress.fragment_count)s|%(info.format_id)s'

function spec(over: Partial<EngineJobSpec> = {}): EngineJobSpec {
  return {
    url: 'https://video.test/w',
    folder: 'C:\\dl\\Video',
    fileName: '100% real.mp4',
    connections: 8,
    headers: {},
    continuePartial: false,
    videoFormat: '299+140',
    ...over
  }
}

const noLimit = { tools, limitBps: null }

describe('fixed argument lists', () => {
  it('asks for the version and for the update', () => {
    expect(VERSION_ARGS).toEqual(['--ignore-config', '--version'])
    expect(UPDATE_ARGS).toEqual(['--ignore-config', '--update'])
  })
})

describe('inspectArgs', () => {
  it('is the shared start, then the questions about the address', () => {
    expect(inspectArgs('https://video.test/watch?v=1', tools)).toEqual([
      ...SHARED,
      '--no-warnings',
      '--dump-single-json',
      '--',
      'https://video.test/watch?v=1'
    ])
  })
})

describe('jobArgs', () => {
  it('is the shared start, then the download, in full', () => {
    expect(jobArgs(spec(), noLimit)).toEqual([
      ...SHARED,
      '--no-simulate',
      '--no-quiet',
      '--progress',
      '--newline',
      '--progress-delta',
      '0.5',
      '--progress-template',
      PROGRESS_TEMPLATE,
      '--print',
      'after_move:dm-file|%(filepath)s',
      '--paths',
      'home:C:\\dl\\Video',
      '--paths',
      'temp:' + workFolderFor('C:\\dl\\Video\\100% real.mp4'),
      '--output=100%% real.%(ext)s',
      '--format=299+140',
      '--merge-output-format',
      'mp4',
      '--remux-video',
      'mp4',
      '--concurrent-fragments',
      '8',
      '--match-filters',
      '!is_live',
      '--',
      'https://video.test/w'
    ])
  })

  it('puts the speed limit before the address', () => {
    const args = jobArgs(spec(), { tools, limitBps: 65536 })
    const at = args.indexOf('--limit-rate')
    expect(args.slice(at, at + 2)).toEqual(['--limit-rate', '65536'])
    expect(at).toBeLessThan(args.indexOf('--'))
  })

  it('gives each header its own pair, before the address', () => {
    const args = jobArgs(
      spec({ headers: { Referer: 'https://a.test/', 'User-Agent': 'UA 1' } }),
      noLimit
    )
    expect(args.slice(-6)).toEqual([
      '--add-headers',
      'Referer:https://a.test/',
      '--add-headers',
      'User-Agent:UA 1',
      '--',
      'https://video.test/w'
    ])
  })

  it('holds the connections between 1 and 16', () => {
    const at = (n: number): string => {
      const args = jobArgs(spec({ connections: n }), noLimit)
      return args[args.indexOf('--concurrent-fragments') + 1]
    }
    expect(at(99)).toBe('16')
    expect(at(0)).toBe('1')
  })

  it('always ends with -- and the address, also for one that looks like an option', () => {
    const args = jobArgs(spec({ url: '--exec=calc' }), noLimit)
    expect(args.slice(-2)).toEqual(['--', '--exec=calc'])
  })

  it('keeps a file name that begins with - inside --output=', () => {
    const args = jobArgs(spec({ fileName: '-evil.mp4' }), noLimit)
    expect(args).toContain('--output=-evil.%(ext)s')
    expect(args).not.toContain('-evil.%(ext)s')
  })

  it('throws without a usable videoFormat', () => {
    expect(() => jobArgs(spec({ videoFormat: null }), noLimit)).toThrow()
    expect(() => jobArgs(spec({ videoFormat: '' }), noLimit)).toThrow()
    expect(() => jobArgs(spec({ videoFormat: 'a b' }), noLimit)).toThrow()
  })

  it('throws for a header with a line break in its value or a colon in its name', () => {
    expect(() => jobArgs(spec({ headers: { Cookie: 'a\nb' } }), noLimit)).toThrow()
    expect(() => jobArgs(spec({ headers: { 'a:b': 'x' } }), noLimit)).toThrow()
  })
})

describe('workFolderFor', () => {
  it('is a folder of hidden parts beside the file, named by 12 hex digits of its name', () => {
    const a = workFolderFor('C:\\dl\\Video\\My Clip.mp4')
    expect(a).toMatch(/^C:\\dl\\Video\\\.video-parts\\[0-9a-f]{12}$/)
    expect(workFolderFor('C:\\dl\\Video\\my clip.MP4')).toBe(a)
    expect(workFolderFor('C:\\dl\\Video\\Other.mp4')).not.toBe(a)
  })
})

describe('partsIn', () => {
  it('counts the files a format is made of', () => {
    expect(partsIn('137+140')).toBe(2)
    expect(partsIn('18')).toBe(1)
    expect(partsIn('a+b+c')).toBe(3)
  })
})
