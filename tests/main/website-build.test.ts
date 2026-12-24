import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { formatBytes, MB } from '../../src/shared/format'
import { fillRelease, formatDate, formatSize, releaseFacts } from '../../scripts/build-website.mjs'

const root = join(__dirname, '..', '..')
const FIXTURE = join(root, 'tests', 'fixtures', 'latest-release.json')
const INSTALLER = 'download-manager-0.4.0-setup.exe'
const REPOSITORY = 'https://github.com/abhijithkm/new-download-manager'
const DOWNLOADS = `${REPOSITORY}/releases/download/`
/** The same place in a repository that is not this one. */
const ELSEWHERE = DOWNLOADS.replace('abhijithkm', 'someone')
/** Where a download link leads in the page's source: to whatever release is the newest. */
const LATEST = `${REPOSITORY}/releases/latest`
const SHA256 = '51fad6f525f7d5dac5aade2cb14ab7894141807ca64e7ef1b3545b6e68136a52'

interface Facts {
  version: unknown
  fileName: unknown
  url: unknown
  bytes: unknown
  sha256: unknown
  publishedAt: unknown
}

const FACTS: Facts = {
  version: '0.4.0',
  fileName: INSTALLER,
  url: `${DOWNLOADS}v0.4.0/${INSTALLER}`,
  bytes: 239504804,
  sha256: SHA256,
  publishedAt: '2026-12-24T14:26:39Z'
}

/** A small page with every marker the brief names, written as Prettier would write it. */
const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <title>Download Manager</title>
  </head>
  <body>
    <h1>Faster downloads</h1>
    <p><a class="button" data-release="installer" href="${LATEST}">Download for Windows</a></p>
    <p>
      <span data-release-shown hidden
        >Version <span data-release="version" hidden></span> ·
        <span data-release="size" hidden></span> · </span
      >Windows 10 and 11, 64-bit
    </p>
    <p data-release-shown hidden>Released on <time data-release="date" hidden></time>.</p>
    <div class="careful" data-release-shown hidden>
      <p>The SHA-256 of <span data-release="file" hidden></span>:</p>
      <p><code data-release="sha256" hidden></code></p>
    </div>
    <p>Or <a data-release="installer" href="${LATEST}">download it here</a>.</p>
  </body>
</html>
`

function parse(html: string): Document {
  return new JSDOM(html).window.document
}

/** The page with one piece of it replaced, to try a page that is written another way. */
function page(from: string, to: string): string {
  expect(PAGE).toContain(from)
  return PAGE.replace(from, to)
}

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
      (r) => (r.assets[0].browser_download_url = `${ELSEWHERE}v0.4.0/${INSTALLER}`),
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

describe('fillRelease', () => {
  it('gives every download link the address of the installer', () => {
    const links = parse(fillRelease(PAGE, FACTS)).querySelectorAll('a[data-release="installer"]')
    expect([...links].map((link) => link.getAttribute('href'))).toEqual([FACTS.url, FACTS.url])
  })

  it('writes each fact into its place and shows it', () => {
    const filled = parse(fillRelease(PAGE, FACTS))
    const place = (name: string): Element => filled.querySelector(`[data-release="${name}"]`)!
    expect(place('version').textContent).toBe('0.4.0')
    expect(place('size').textContent).toBe('228 MB')
    expect(place('date').textContent).toBe('24 December 2026')
    expect(place('sha256').textContent).toBe(SHA256)
    expect(place('file').textContent).toBe(INSTALLER)
    expect(filled.querySelectorAll('[data-release][hidden]')).toHaveLength(0)
  })

  it('gives the day to programs too, as the date of a time element', () => {
    const time = parse(fillRelease(PAGE, FACTS)).querySelector('time')!
    expect(time.getAttribute('datetime')).toBe('2026-12-24')
  })

  it('shows the text that only makes sense with the facts', () => {
    const filled = parse(fillRelease(PAGE, FACTS))
    expect(filled.querySelectorAll('[data-release-shown]')).toHaveLength(3)
    expect(filled.querySelectorAll('[data-release-shown][hidden]')).toHaveLength(0)
  })

  it('leaves the rest of the page as it was', () => {
    const html = fillRelease(PAGE, FACTS)
    const filled = parse(html)
    expect(html.startsWith('<!doctype html>\n<html lang="en">\n  <head>')).toBe(true)
    expect(html.endsWith('  </body>\n</html>\n')).toBe(true)
    expect(filled.body.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      'Faster downloads Download for Windows ' +
        'Version 0.4.0 · 228 MB · Windows 10 and 11, 64-bit ' +
        'Released on 24 December 2026. ' +
        `The SHA-256 of ${INSTALLER}: ${SHA256} ` +
        'Or download it here.'
    )
    expect(filled.querySelector('a')!.className).toBe('button')
    expect(filled.querySelector('div')!.className).toBe('careful')
  })

  it('without a checksum keeps its place hidden, and the text around it', () => {
    const filled = parse(fillRelease(PAGE, { ...FACTS, sha256: null }))
    const checksum = filled.querySelector('[data-release="sha256"]')!
    expect(checksum.hasAttribute('hidden')).toBe(true)
    expect(checksum.textContent).toBe('')
    expect(filled.querySelector('div.careful')!.hasAttribute('hidden')).toBe(true)
    expect(filled.querySelectorAll('[data-release-shown][hidden]')).toHaveLength(1)
    expect(filled.querySelector('[data-release="version"]')!.textContent).toBe('0.4.0')
    expect(filled.querySelector('a')!.getAttribute('href')).toBe(FACTS.url)
  })

  it('fills a place that stands in the page twice', () => {
    const twice = page('<h1>Faster downloads</h1>', '<h1><span data-release="version"></span></h1>')
    const places = parse(fillRelease(twice, FACTS)).querySelectorAll('[data-release="version"]')
    expect([...places].map((place) => place.textContent)).toEqual(['0.4.0', '0.4.0'])
  })

  it('reads a tag that is written over several lines, with other quotes or none', () => {
    const other = page(
      `<p>Or <a data-release="installer" href="${LATEST}">download it here</a>.</p>`,
      `<a
        data-release='installer'
        title="It's the installer"
        href='${LATEST}'
        >download it here</a
      >
      <P DATA-RELEASE-SHOWN HIDDEN="">Now <SPAN data-release=file hidden=hidden>
      </SPAN></P>`
    )
    const filled = parse(fillRelease(other, FACTS))
    const link = filled.querySelectorAll('a')[1]
    expect(link.getAttribute('href')).toBe(FACTS.url)
    expect(link.getAttribute('title')).toBe("It's the installer")
    expect(filled.querySelectorAll('[hidden]')).toHaveLength(0)
    expect(filled.querySelectorAll('[data-release="file"]')[1].textContent).toBe(INSTALLER)
  })

  it('leaves alone what stands in a comment, a script or a style', () => {
    const quiet =
      '<!-- The build fills <span data-release="nonsense"></span> and <a data-release="x"> -->\n' +
      '<script>\n  const place = \'<span data-release="nonsense">\'\n</script>\n' +
      '<style>\n  /* <a data-release="installer" href="elsewhere"> */\n</style>'
    const html = fillRelease(page('<h1>Faster downloads</h1>', quiet), FACTS)
    expect(html).toContain(quiet)
  })

  it.each<[string, string, string, RegExp]>([
    [
      'a marker it does not know',
      '<span data-release="size" hidden></span>',
      '<span data-release="weight" hidden></span>',
      /does not know: data-release="weight"/
    ],
    [
      'a marker without a name',
      '<span data-release="size" hidden></span>',
      '<span data-release hidden></span>',
      /does not know: data-release=""/
    ],
    [
      'a marker that is spelled another way',
      '<p data-release-shown hidden>',
      '<p data-release-show hidden>',
      /does not know: data-release-show/
    ],
    [
      'a download marker on something that is no link',
      `<a data-release="installer" href="${LATEST}">download it here</a>`,
      '<button data-release="installer">download it here</button>',
      /download link must be <a data-release="installer" href=".*\/releases\/latest">, not <button/
    ],
    [
      'a download link without an address',
      `<a data-release="installer" href="${LATEST}">download it here</a>`,
      '<a data-release="installer">download it here</a>',
      /download link must be <a data-release="installer" href=".*\/releases\/latest">/
    ],
    [
      'a download link that leads elsewhere',
      `<a data-release="installer" href="${LATEST}">download it here</a>`,
      `<a data-release="installer" href="${DOWNLOADS}v0.3.0/old.exe">download it here</a>`,
      /download link must be <a data-release="installer" href=".*\/releases\/latest">/
    ],
    [
      'a place that holds a text already',
      '<span data-release="version" hidden></span>',
      '<span data-release="version" hidden>0.3.0</span>',
      /place data-release="version" must be an empty element/
    ],
    [
      'a place that holds another element',
      '<span data-release="version" hidden></span>',
      '<span data-release="version" hidden><b></b></span>',
      /place data-release="version" must be an empty element/
    ],
    [
      'a place that does not end',
      '<code data-release="sha256" hidden></code>',
      '<code data-release="sha256" hidden>',
      /place data-release="sha256" must be an empty element/
    ],
    [
      'a text for the facts that does not end',
      '<p data-release-shown hidden>Released on <time data-release="date" hidden></time>.</p>',
      '<section data-release-shown hidden>Released on <time data-release="date" hidden></time>.',
      /<section data-release-shown hidden> does not end/
    ]
  ])('refuses a page with %s', (_name, from, to, message) => {
    expect(() => fillRelease(page(from, to), FACTS)).toThrow(message)
  })

  it('refuses a page without a download link', () => {
    const none = PAGE.replaceAll(' data-release="installer"', '')
    expect(() => fillRelease(none, FACTS)).toThrow(/no download link/)
  })

  it.each<[string, Partial<Facts>]>([
    ['a version with markup', { version: '0.4.0<script>' }],
    ['a version that is none', { version: 'newest' }],
    ['a version that is no text', { version: 4 }],
    ['a file with another name', { fileName: 'setup.exe' }],
    ['a file of another version', { fileName: 'download-manager-0.3.0-setup.exe' }],
    ['an address on another site', { url: `https://example.com/${INSTALLER}` }],
    ['an address that is a script', { url: 'javascript:alert(1)' }],
    ['an address with markup', { url: `${DOWNLOADS}v0.4.0/${INSTALLER}"><script>` }],
    ['a size of nothing', { bytes: 0 }],
    ['a size as text', { bytes: '228 MB' }],
    ['a checksum with markup', { sha256: '<b>' }],
    ['a checksum in capitals', { sha256: SHA256.toUpperCase() }],
    ['a checksum that is missing', { sha256: undefined }],
    ['a day that is none', { publishedAt: 'yesterday' }],
    ['a day with markup', { publishedAt: '2026-12-24T14:26:39Z<b>' }]
  ])('refuses %s among the facts', (_name, wrong) => {
    expect(() => fillRelease(PAGE, { ...FACTS, ...wrong })).toThrow(/facts are not right/)
  })

  it('refuses facts that are none', () => {
    expect(() => fillRelease(PAGE, null)).toThrow(/facts are not right/)
    expect(() => fillRelease(PAGE, 'v0.4.0')).toThrow(/facts are not right/)
  })

  it('fills what releaseFacts reads from the answer', () => {
    const filled = parse(fillRelease(PAGE, releaseFacts(answer())))
    expect(filled.querySelector('[data-release="size"]')!.textContent).toBe('228 MB')
  })
})
