import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatBytes, MB } from '../../src/shared/format'
import { formatDate, formatSize, releaseFacts } from '../../scripts/build-website.mjs'

const root = join(__dirname, '..', '..')
const FIXTURE = join(root, 'tests', 'fixtures', 'latest-release.json')
const INSTALLER = 'download-manager-0.4.0-setup.exe'
const DOWNLOADS = 'https://github.com/abhijithkm/new-download-manager/releases/download/'

interface ReleaseFile {
  name: string
  state?: string
  size?: unknown
  digest?: unknown
  browser_download_url: string
}

interface Answer {
  tag_name: unknown
  draft: boolean
  prerelease: boolean
  published_at: unknown
  assets: ReleaseFile[]
}

/** GitHub's answer for the newest release, read again for every test. */
function answer(): Answer {
  return JSON.parse(readFileSync(FIXTURE, 'utf8')) as Answer
}

/** The same answer with one thing about it changed. */
function changed(change: (release: Answer) => void): Answer {
  const release = answer()
  change(release)
  return release
}

describe('releaseFacts', () => {
  it('reads the version, the installer, its size, its checksum and the day', () => {
    expect(releaseFacts(answer())).toEqual({
      version: '0.4.0',
      fileName: INSTALLER,
      url: `${DOWNLOADS}v0.4.0/${INSTALLER}`,
      bytes: 239504804,
      sha256: '51fad6f525f7d5dac5aade2cb14ab7894141807ca64e7ef1b3545b6e68136a52',
      publishedAt: '2026-12-24T14:26:39Z'
    })
  })

  it('has no checksum when GitHub gives none', () => {
    expect(releaseFacts(changed((r) => delete r.assets[0].digest)).sha256).toBeNull()
    expect(releaseFacts(changed((r) => (r.assets[0].digest = null))).sha256).toBeNull()
  })

  it('takes the version from the tag, and the file that carries it', () => {
    const facts = releaseFacts(
      changed((r) => {
        r.tag_name = 'v1.20.3'
        r.assets[0].name = 'download-manager-1.20.3-setup.exe'
        r.assets[0].browser_download_url = `${DOWNLOADS}v1.20.3/download-manager-1.20.3-setup.exe`
      })
    )
    expect(facts.version).toBe('1.20.3')
    expect(facts.fileName).toBe('download-manager-1.20.3-setup.exe')
  })

  it.each<[string, (release: Answer) => void, RegExp]>([
    ['a draft', (r) => (r.draft = true), /v0\.4\.0 is a draft/],
    ['a pre-release', (r) => (r.prerelease = true), /v0\.4\.0 is a pre-release/],
    ['a tag that is no version', (r) => (r.tag_name = 'nightly'), /"nightly" is not a version/],
    ['a tag with two numbers', (r) => (r.tag_name = 'v0.4'), /"v0\.4" is not a version/],
    ['a tag without the v', (r) => (r.tag_name = '0.4.0'), /"0\.4\.0" is not a version/],
    ['a tag with a suffix', (r) => (r.tag_name = 'v0.4.0-beta.1'), /is not a version/],
    ['a tag that is no text', (r) => (r.tag_name = 4), /is not a version/],
    [
      'a release without the installer',
      (r) => r.assets.shift(),
      /no file named download-manager-0\.4\.0-setup\.exe/
    ],
    [
      'an installer of another version',
      (r) => (r.assets[0].name = 'download-manager-0.3.0-setup.exe'),
      /no file named download-manager-0\.4\.0-setup\.exe/
    ],
    ['a release without files', (r) => (r.assets = []), /no file named/],
    [
      'two installers',
      (r) => r.assets.push({ ...r.assets[0] }),
      /2 files named download-manager-0\.4\.0-setup\.exe/
    ],
    [
      'an installer that is still being uploaded',
      (r) => (r.assets[0].state = 'open'),
      /not uploaded completely/
    ],
    [
      'an address on another site',
      (r) => (r.assets[0].browser_download_url = `https://example.com/${INSTALLER}`),
      /address .* is not https:\/\/github\.com\/abhijithkm\/new-download-manager\/releases\//
    ],
    [
      'an address in another repository',
      (r) =>
        (r.assets[0].browser_download_url = `https://github.com/someone/else/releases/download/v0.4.0/${INSTALLER}`),
      /address .* is not https:\/\/github\.com\/abhijithkm\/new-download-manager\/releases\//
    ],
    [
      'an address of another file',
      (r) => (r.assets[0].browser_download_url = `${DOWNLOADS}v0.4.0/latest.yml`),
      /address .* is not /
    ],
    ['a size of nothing', (r) => (r.assets[0].size = 0), /size .* whole positive number: 0/],
    ['a size below nothing', (r) => (r.assets[0].size = -5), /size .* whole positive number: -5/],
    ['a size with a fraction', (r) => (r.assets[0].size = 1.5), /size .* whole positive number/],
    ['a size as text', (r) => (r.assets[0].size = '239504804'), /size .* whole positive number/],
    ['a size that is missing', (r) => delete r.assets[0].size, /size .* whole positive number/],
    [
      'a checksum of another kind',
      (r) => (r.assets[0].digest = 'md5:9e107d9d372bb6826bd81d3542a419d6'),
      /checksum .* is not a SHA-256/
    ],
    [
      'a checksum that is too short',
      (r) => (r.assets[0].digest = 'sha256:51fad6'),
      /checksum .* is not a SHA-256/
    ],
    ['a day that is missing', (r) => (r.published_at = null), /does not say when it was published/],
    [
      'a day that is none',
      (r) => (r.published_at = 'yesterday'),
      /does not say when it was published/
    ],
    [
      'a day with markup in it',
      (r) => (r.published_at = '2026-12-24T14:26:39Z<b>'),
      /does not say when it was published/
    ]
  ])('refuses %s', (_name, change, message) => {
    expect(() => releaseFacts(changed(change))).toThrow(message)
  })

  it.each([
    ['nothing', null],
    ['a text', 'v0.4.0'],
    ['a list', []],
    ['what GitHub says when there is no release', { message: 'Not Found', status: '404' }]
  ])('refuses %s in place of a release', (_name, value) => {
    expect(() => releaseFacts(value)).toThrow(/not a release/)
  })
})

describe('formatSize', () => {
  it('gives whole megabytes, with 1024 as the base', () => {
    expect(formatSize(239504804)).toBe('228 MB')
    expect(formatSize(123077326)).toBe('117 MB')
  })

  it.each([239504804, 239480931, 123077326, 122769912, 10 * MB, 900 * MB + 1])(
    'says what the app says for %i bytes',
    (bytes) => {
      expect(formatSize(bytes)).toBe(formatBytes(bytes))
    }
  )

  it.each([0, -1, 1.5, NaN, Infinity, '239504804', null])('refuses %s', (bytes) => {
    expect(() => formatSize(bytes)).toThrow(/whole positive number/)
  })
})

describe('formatDate', () => {
  it('gives the day, the month in words and the year', () => {
    expect(formatDate('2026-12-24T14:26:39Z')).toBe('24 December 2026')
    expect(formatDate('2027-03-05T08:00:00Z')).toBe('5 March 2027')
  })

  it('takes the day from the UTC date, wherever the build runs', () => {
    expect(formatDate('2026-12-31T23:59:59Z')).toBe('31 December 2026')
    expect(formatDate('2027-01-01T00:00:00Z')).toBe('1 January 2027')
  })

  it.each([
    'yesterday',
    '',
    '2026-12-24',
    '2026-13-45T00:00:00Z',
    '2026-02-30T00:00:00Z',
    null,
    1798122399000
  ])('refuses %s', (value) => {
    expect(() => formatDate(value)).toThrow(/not a time/)
  })
})
