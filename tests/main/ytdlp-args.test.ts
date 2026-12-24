import {
  VERSION_ARGS,
  UPDATE_ARGS,
  inspectArgs,
  jobArgs,
  madeFileFor,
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
    expect(UPDATE_ARGS).toEqual(['--ignore-config', '--no-plugin-dirs', '--update'])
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

  it('puts what a browser adds between the questions and the address', () => {
    const args = inspectArgs('https://video.test/w', tools, {
      headers: { Referer: 'https://a.test/', 'User-Agent': 'UA 1' },
      cookieFile: 'C:\\data\\cookies\\x.txt'
    })
    expect(args).toEqual([
      ...SHARED,
      '--no-warnings',
      '--dump-single-json',
      '--add-headers',
      'Referer:https://a.test/',
      '--add-headers',
      'User-Agent:UA 1',
      '--cookies=C:\\data\\cookies\\x.txt',
      '--',
      'https://video.test/w'
    ])
  })

  it('adds nothing for an empty extra', () => {
    const plain = inspectArgs('https://video.test/w', tools)
    expect(inspectArgs('https://video.test/w', tools, {})).toEqual(plain)
    expect(inspectArgs('https://video.test/w', tools, { headers: {} })).toEqual(plain)
  })

  it('throws for a header with a line break in its value or a colon in its name', () => {
    const asking = (headers: Record<string, string>) => () =>
      inspectArgs('https://video.test/w', tools, { headers })
    expect(asking({ Referer: 'a\nb' })).toThrow()
    expect(asking({ Referer: 'a\rb' })).toThrow()
    expect(asking({ 'a:b': 'x' })).toThrow()
  })
})

describe('jobArgs', () => {
  it('is the shared start, then the download, in full', () => {
    const folder = workFolderFor('C:\\dl\\Video\\100% real.mp4')
    expect(jobArgs(spec(), noLimit)).toEqual([
      ...SHARED,
      '--progress',
      '--newline',
      '--progress-delta',
      '0.5',
      '--progress-template',
      PROGRESS_TEMPLATE,
      '--paths',
      `home:${folder}`,
      `--output=${folder.slice(-12)}.%(ext)s`,
      '--format=299+140',
      '--merge-output-format',
      'mp4',
      '--remux-video',
      'mp4',
      '--fixup',
      'force',
      '--concurrent-fragments',
      '8',
      '--abort-on-unavailable-fragments',
      '--keep-fragments',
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

  it('names the cookie file after the headers, as the last thing before the address', () => {
    const args = jobArgs(spec({ headers: { Referer: 'https://a.test/' } }), {
      ...noLimit,
      cookieFile: 'C:\\data\\cookies\\x.txt'
    })
    expect(args.slice(-5)).toEqual([
      '--add-headers',
      'Referer:https://a.test/',
      '--cookies=C:\\data\\cookies\\x.txt',
      '--',
      'https://video.test/w'
    ])
  })

  // As in a folder: yt-dlp would look for the file under another name and go on without the login.
  it('writes the path of the cookie file so that it is taken as it is', () => {
    const cookieFile = 'C:\\da$ta %TEMP% x\\x.txt'
    const written = '--cookies=C:\\da$$ta %%TEMP%% x\\x.txt'
    expect(jobArgs(spec(), { ...noLimit, cookieFile })).toContain(written)
    expect(inspectArgs('https://video.test/w', tools, { cookieFile })).toContain(written)
  })

  it('holds the connections between 1 and 16', () => {
    const at = (n: number): string => {
      const args = jobArgs(spec({ connections: n }), noLimit)
      return args[args.indexOf('--concurrent-fragments') + 1]
    }
    expect(at(99)).toBe('16')
    expect(at(0)).toBe('1')
  })

  // yt-dlp holds each piece it fetches to the limit, not the program.
  it.each([
    [null, '8'],
    [65536, '1']
  ])('with a speed limit of %s it fetches %s of 8 pieces at once', (limitBps, atOnce) => {
    const args = jobArgs(spec({ connections: 8 }), { tools, limitBps })
    expect(args.filter((_, i) => args[i - 1] === '--concurrent-fragments')).toEqual([atOnce])
  })

  it('always ends with -- and the address, also for one that looks like an option', () => {
    const args = jobArgs(spec({ url: '--exec=calc' }), noLimit)
    expect(args.slice(-2)).toEqual(['--', '--exec=calc'])
  })

  it.each(['-evil.mp4', '~ $OS ${OS} %OS% evil.mp4'])(
    'never hands the name %s to the program',
    (fileName) => {
      const args = jobArgs(spec({ fileName }), noLimit)
      expect(args.filter((a) => a.includes('evil') || a.includes('OS'))).toEqual([])
      expect(args.filter((a) => a.startsWith('--output='))).toEqual([
        expect.stringMatching(/^--output=[0-9a-f]{12}\.%\(ext\)s$/)
      ])
    }
  )

  // yt-dlp puts in the value of $NAME, ${NAME} and %NAME% in a folder it is given, except between
  // two ' and after an unpaired one.
  it.each([
    ['C:\\100% $OS ${OS}', 'C:\\100%% $$OS $${OS}'],
    ["C:\\it's $OS 100%", "C:\\it's $OS 100%"],
    ["C:\\$OS 'a $OS' %OS%", "C:\\$$OS 'a $OS' %%OS%%"],
    ['C:\\~ plain', 'C:\\~ plain']
  ])('writes the folder %s so that it is taken as it is', (folder, written) => {
    const args = jobArgs(spec({ folder, fileName: 'a.mp4' }), noLimit)
    const digits = workFolderFor('C:\\a.mp4').slice(-12)
    expect(args.filter((_, i) => args[i - 1] === '--paths')).toEqual([
      `home:${written}\\.video-parts\\${digits}`
    ])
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

describe('madeFileFor', () => {
  it('is an MP4 in the work folder, named by the folder', () => {
    const folder = workFolderFor('C:\\dl\\Video\\My Clip.mp4')
    expect(madeFileFor('C:\\dl\\Video\\My Clip.mp4')).toBe(`${folder}\\${folder.slice(-12)}.mp4`)
  })
})

describe('partsIn', () => {
  it('counts the files a format is made of', () => {
    expect(partsIn('137+140')).toBe(2)
    expect(partsIn('18')).toBe(1)
    expect(partsIn('a+b+c')).toBe(3)
  })
})
