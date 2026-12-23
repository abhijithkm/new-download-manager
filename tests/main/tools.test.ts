import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(__dirname, '..', '..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')

interface Text {
  as: string
  url: string
  sha256: string
}
interface Tool {
  version: string
  url: string
  sha256: string
  texts?: Text[]
}
const lock = JSON.parse(read('scripts/tools.lock.json')) as Record<string, Tool>

const names = [
  'aria2c.exe',
  'aria2-COPYING.txt',
  'yt-dlp.exe',
  'yt-dlp-LICENSE.txt',
  'yt-dlp-THIRD_PARTY_LICENSES.txt',
  'deno.exe',
  'deno-LICENSE.md',
  'ffmpeg.exe',
  'ffprobe.exe',
  'ffmpeg-LICENSE.txt',
  'ffmpeg-README.txt'
]

describe('tools.lock.json', () => {
  it('lists the four programs', () => {
    expect(Object.keys(lock).sort()).toEqual(['aria2', 'deno', 'ffmpeg', 'ytdlp'])
  })

  it('pins yt-dlp, Deno and FFmpeg', () => {
    expect(lock.ytdlp.version).toBe('2026.12.12')
    expect(lock.ytdlp.url).toBe(
      'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe'
    )
    expect(lock.ytdlp.sha256).toBe(
      '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6'
    )
    expect(lock.deno.version).toBe('2.9.10')
    expect(lock.deno.url).toBe(
      'https://github.com/denoland/deno/releases/download/v2.9.10/deno-x86_64-pc-windows-msvc.zip'
    )
    expect(lock.deno.sha256).toBe(
      'a450f28de01bcad49005eb4a1963883e871c19a0a1f642292882e5d079f3482d'
    )
    expect(lock.ffmpeg.version).toBe('9.1')
    expect(lock.ffmpeg.url).toBe(
      'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip'
    )
    expect(lock.ffmpeg.sha256).toBe(
      'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'
    )
  })

  it('pins the licence texts', () => {
    expect(lock.ytdlp.texts).toEqual([
      {
        as: 'yt-dlp-THIRD_PARTY_LICENSES.txt',
        url: 'https://raw.githubusercontent.com/yt-dlp/yt-dlp/2026.12.12/THIRD_PARTY_LICENSES.txt',
        sha256: '510233b06ab5222b087d3384ac82ee3f369fde9991fb71e08175d88b72383584'
      },
      {
        as: 'yt-dlp-LICENSE.txt',
        url: 'https://raw.githubusercontent.com/yt-dlp/yt-dlp/2026.12.12/LICENSE',
        sha256: '7e12e5df4bae12cb21581ba157ced20e1986a0508dd10d0e8a4ab9a4cf94e85c'
      }
    ])
    expect(lock.deno.texts).toEqual([
      {
        as: 'deno-LICENSE.md',
        url: 'https://raw.githubusercontent.com/denoland/deno/v2.9.10/LICENSE.md',
        sha256: 'f62497fffecc0852960c8d3e6934b9db86d16396e9b604072e923892cae3a588'
      }
    ])
  })

  it('has well-formed hashes and GitHub-only addresses', () => {
    const all: { url: string; sha256: string }[] = []
    for (const tool of Object.values(lock)) all.push(tool, ...(tool.texts ?? []))
    expect(all.length).toBe(7)
    for (const item of all) {
      expect(item.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(item.url).toMatch(/^https:\/\/(github\.com|raw\.githubusercontent\.com)\//)
    }
  })
})

describe('tool-files.json', () => {
  it('is exactly the eleven names', () => {
    expect(JSON.parse(read('scripts/tool-files.json'))).toEqual(names)
  })
})

describe('electron-builder.yml', () => {
  it('filters the eleven names under resources/bin', () => {
    const lines = read('electron-builder.yml').split(/\r?\n/)
    const start = lines.findIndex((line) => line.trim() === '- from: resources/bin')
    expect(start).toBeGreaterThan(-1)
    const filterAt = lines.findIndex((line, i) => i > start && line.trim() === 'filter:')
    const filter: string[] = []
    for (const line of lines.slice(filterAt + 1)) {
      const match = /^\s+- (\S+)\s*$/.exec(line)
      if (!match) break
      filter.push(match[1])
    }
    expect(filter).toHaveLength(11)
    expect([...filter].sort()).toEqual([...names].sort())
  })
})

describe('check-tools.mjs', () => {
  it('reads the list and holds no file name of its own', () => {
    const source = read('scripts/check-tools.mjs')
    expect(source).toContain('tool-files.json')
    for (const name of names) expect(source).not.toContain(name)
  })
})

describe('THIRD-PARTY-NOTICES.md', () => {
  it('names the licence and notes files', () => {
    const notices = read('THIRD-PARTY-NOTICES.md')
    for (const name of [
      'aria2-COPYING.txt',
      'yt-dlp-LICENSE.txt',
      'yt-dlp-THIRD_PARTY_LICENSES.txt',
      'deno-LICENSE.md',
      'ffmpeg-LICENSE.txt',
      'ffmpeg-README.txt'
    ]) {
      expect(notices).toContain(name)
    }
  })
})
