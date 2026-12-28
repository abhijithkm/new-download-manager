import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, parse } from 'node:path'
import { JSDOM } from 'jsdom'
import { formatBytes, MB } from '../../src/shared/format'
import {
  build,
  emptyOutput,
  fillRelease,
  formatDate,
  formatSize,
  newestRelease,
  refusal,
  releaseFacts
} from '../../scripts/build-website.mjs'

/** What is done to files, in its order, and whether the disk is full. The files are real. */
const disk = vi.hoisted(() => ({ done: [] as string[], full: false }))
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const note = (what: string, path: unknown): number =>
    disk.done.push(`${what} ${basename(String(path))}`)
  return {
    ...actual,
    writeFileSync: (path: string, text: string) => {
      note('write', path)
      actual.writeFileSync(path, disk.full ? text.slice(0, 20) : text)
      if (disk.full) throw new Error('ENOSPC: no space left on device')
    },
    copyFileSync: (from: string, to: string) => {
      note('copy', to)
      actual.copyFileSync(from, to)
    },
    rmSync: (path: string, options: object) => {
      note('delete', path)
      actual.rmSync(path, options)
    }
  }
})

const root = join(__dirname, '..', '..')
const FIXTURE = join(root, 'tests', 'fixtures', 'latest-release.json')
const INSTALLER = 'otter-download-manager-0.4.0-setup.exe'
const REPOSITORY = 'https://github.com/abhijithkm/otter-download-manager'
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

function dom(html: string): Document {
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
        r.assets[0].name = 'otter-download-manager-1.20.3-setup.exe'
        r.assets[0].browser_download_url = `${DOWNLOADS}v1.20.3/otter-download-manager-1.20.3-setup.exe`
      })
    )
    expect(facts.version).toBe('1.20.3')
    expect(facts.fileName).toBe('otter-download-manager-1.20.3-setup.exe')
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
      /no file named otter-download-manager-0\.4\.0-setup\.exe/
    ],
    [
      'an installer of another version',
      (r) => (r.assets[0].name = 'otter-download-manager-0.3.0-setup.exe'),
      /no file named otter-download-manager-0\.4\.0-setup\.exe/
    ],
    ['a release without files', (r) => (r.assets = []), /no file named/],
    [
      'two installers',
      (r) => r.assets.push({ ...r.assets[0] }),
      /2 files named otter-download-manager-0\.4\.0-setup\.exe/
    ],
    [
      'an installer that is still being uploaded',
      (r) => (r.assets[0].state = 'open'),
      /not uploaded completely/
    ],
    [
      'an address on another site',
      (r) => (r.assets[0].browser_download_url = `https://example.com/${INSTALLER}`),
      /address .* is not https:\/\/github\.com\/abhijithkm\/otter-download-manager\/releases\//
    ],
    [
      'an address in another repository',
      (r) => (r.assets[0].browser_download_url = `${ELSEWHERE}v0.4.0/${INSTALLER}`),
      /address .* is not https:\/\/github\.com\/abhijithkm\/otter-download-manager\/releases\//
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
    const links = dom(fillRelease(PAGE, FACTS)).querySelectorAll('a[data-release="installer"]')
    expect([...links].map((link) => link.getAttribute('href'))).toEqual([FACTS.url, FACTS.url])
  })

  it('writes each fact into its place and shows it', () => {
    const filled = dom(fillRelease(PAGE, FACTS))
    const place = (name: string): Element => filled.querySelector(`[data-release="${name}"]`)!
    expect(place('version').textContent).toBe('0.4.0')
    expect(place('size').textContent).toBe('228 MB')
    expect(place('date').textContent).toBe('24 December 2026')
    expect(place('sha256').textContent).toBe(SHA256)
    expect(place('file').textContent).toBe(INSTALLER)
    expect(filled.querySelectorAll('[data-release][hidden]')).toHaveLength(0)
  })

  it('gives the day to programs too, as the date of a time element', () => {
    const time = dom(fillRelease(PAGE, FACTS)).querySelector('time')!
    expect(time.getAttribute('datetime')).toBe('2026-12-24')
  })

  it('shows the text that only makes sense with the facts', () => {
    const filled = dom(fillRelease(PAGE, FACTS))
    expect(filled.querySelectorAll('[data-release-shown]')).toHaveLength(3)
    expect(filled.querySelectorAll('[data-release-shown][hidden]')).toHaveLength(0)
  })

  it('leaves the rest of the page as it was', () => {
    const html = fillRelease(PAGE, FACTS)
    const filled = dom(html)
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
    const filled = dom(fillRelease(PAGE, { ...FACTS, sha256: null }))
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
    const places = dom(fillRelease(twice, FACTS)).querySelectorAll('[data-release="version"]')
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
    const filled = dom(fillRelease(other, FACTS))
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
    ['a file of another version', { fileName: 'otter-download-manager-0.3.0-setup.exe' }],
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
    const filled = dom(fillRelease(PAGE, releaseFacts(answer())))
    expect(filled.querySelector('[data-release="size"]')!.textContent).toBe('228 MB')
  })
})

describe('the output folder', () => {
  /** The folders of the repository that no build may empty. */
  const KEPT = ['website', 'src', 'out', 'scripts', 'tests', 'node_modules', '.git']
  let base: string
  /** A stand-in for the repository: every test here deletes in the temporary folder only. */
  let repo: string

  /** A folder as an earlier build left it: the marker, a page and a sub-folder. */
  function earlier(folder: string): string {
    emptyOutput(folder, repo)
    writeFileSync(join(folder, 'index.html'), 'old')
    mkdirSync(join(folder, 'assets'))
    writeFileSync(join(folder, 'assets', 'old.png'), 'old')
    return folder
  }

  /** The names of the files in the stand-in that must be there after every refusal. */
  function kept(): string[] {
    return [...KEPT, 'dist'].filter(
      (name) => readFileSync(join(repo, name, 'inner', 'kept.txt'), 'utf8') === 'kept'
    )
  }

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'dm-website-')))
    repo = join(base, 'repo')
    for (const name of [...KEPT, 'dist']) {
      mkdirSync(join(repo, name, 'inner'), { recursive: true })
      writeFileSync(join(repo, name, 'inner', 'kept.txt'), 'kept')
    }
  })

  afterEach(() => {
    rmSync(base, { recursive: true, force: true })
  })

  it('may be a folder that is not there yet', () => {
    expect(refusal(join(repo, 'dist', 'website'), repo)).toBeNull()
    expect(refusal(join(repo, '_site'), repo)).toBeNull()
    expect(refusal(join(base, 'elsewhere', 'deep'), repo)).toBeNull()
  })

  it('may be an empty folder', () => {
    mkdirSync(join(repo, '_site'))
    expect(refusal(join(repo, '_site'), repo)).toBeNull()
  })

  it('may be a folder that an earlier build left', () => {
    expect(refusal(earlier(join(repo, 'dist', 'website')), repo)).toBeNull()
  })

  it('is never the repository, a folder that holds it, or the root of a drive', () => {
    expect(refusal(repo, repo)).toMatch(/is the repository itself/)
    expect(refusal(join(repo, 'dist', '..'), repo)).toMatch(/is the repository itself/)
    expect(refusal(base, repo)).toMatch(/the repository is inside it/)
    expect(refusal(dirname(base), repo)).toMatch(/the repository is inside it/)
    expect(refusal(parse(repo).root, repo)).toMatch(/is the root of a drive/)
  })

  it.each(KEPT)('is never the folder %s of the repository, nor a folder inside it', (name) => {
    expect(refusal(join(repo, name), repo)).toContain(`folder ${name}`)
    expect(refusal(join(repo, name, 'inner'), repo)).toContain(`folder ${name}`)
    expect(refusal(join(repo, name, 'not', 'there'), repo)).toContain(`folder ${name}`)
  })

  it('is never dist itself, where the finished installers are, also when it is empty', () => {
    expect(refusal(join(repo, 'dist'), repo)).toMatch(/finished installers/)
    rmSync(join(repo, 'dist'), { recursive: true })
    expect(refusal(join(repo, 'dist'), repo)).toMatch(/finished installers/)
    mkdirSync(join(repo, 'dist'))
    expect(refusal(join(repo, 'dist'), repo)).toMatch(/finished installers/)
  })

  it('is never a folder with something in it that no build left', () => {
    expect(refusal(join(repo, 'dist', 'inner'), repo)).toMatch(/not empty and no build of/)
  })

  it('is not known again by a file that only has the name of the marker', () => {
    const folder = earlier(join(repo, 'dist', 'website'))
    const marker = readdirSync(folder).find((name) => name.startsWith('.'))!
    writeFileSync(join(folder, marker), 'something else')
    expect(refusal(folder, repo)).toMatch(/not empty and no build of the website/)
  })

  it('is never a file', () => {
    expect(refusal(join(repo, 'dist', 'inner', 'kept.txt'), repo)).toMatch(/is a file/)
  })

  it('is never a link to a folder that is kept', () => {
    const link = join(base, 'link')
    symlinkSync(join(repo, 'src'), link, 'junction')
    expect(refusal(link, repo)).toContain('folder src')
    expect(refusal(join(link, 'inner'), repo)).toContain('folder src')
    expect(refusal(join(link, 'not', 'there'), repo)).toContain('folder src')
  })

  it('is never inside a kept folder that is itself a link', () => {
    mkdirSync(join(base, 'packages'))
    rmSync(join(repo, 'node_modules'), { recursive: true })
    symlinkSync(join(base, 'packages'), join(repo, 'node_modules'), 'junction')
    expect(refusal(join(repo, 'node_modules', 'new'), repo)).toContain('folder node_modules')
    expect(refusal(join(base, 'packages', 'new'), repo)).toContain('folder node_modules')
  })

  it.runIf(process.platform === 'win32')('is known in capitals too, on Windows', () => {
    expect(refusal(join(repo.toUpperCase(), 'SRC'), repo)).toContain('folder src')
    expect(refusal(join(repo, 'Src', 'Not', 'There'), repo)).toContain('folder src')
    expect(refusal(repo.toUpperCase(), repo)).toMatch(/is the repository itself/)
  })

  // This computer's own drive, by its name in the network: the same folder, not known again.
  it.runIf(process.platform === 'win32')('is never on a network path, on Windows', () => {
    const inside = join(repo, 'website', 'new')
    const network = `\\\\localhost\\${inside.replace(':', '$')}`
    expect(refusal(network, repo)).toMatch(/network path/)
  })

  it('keeps the real repository as well', () => {
    expect(refusal(root)).toMatch(/is the repository itself/)
    expect(refusal(dirname(root))).toMatch(/the repository is inside it/)
    for (const name of KEPT) expect(refusal(join(root, name))).toContain(`folder ${name}`)
  })

  it('is made when it is not there, and gets the marker', () => {
    const folder = join(repo, 'dist', 'website')
    emptyOutput(folder, repo)
    expect(readdirSync(folder)).toHaveLength(1)
    expect(refusal(folder, repo)).toBeNull()
  })

  it('is emptied when an earlier build left it, and keeps the marker', () => {
    const folder = earlier(join(repo, 'dist', 'website'))
    const marker = readdirSync(folder).filter((name) => name.startsWith('.'))
    emptyOutput(folder, repo)
    expect(readdirSync(folder)).toEqual(marker)
    expect(refusal(folder, repo)).toBeNull()
  })

  it('loses a link that stands in it, but not what the link leads to', () => {
    const folder = earlier(join(repo, 'dist', 'website'))
    symlinkSync(join(repo, 'src'), join(folder, 'link'), 'junction')
    emptyOutput(folder, repo)
    expect(existsSync(join(folder, 'link'))).toBe(false)
    expect(kept()).toHaveLength(KEPT.length + 1)
  })

  it.each<[string, () => string, RegExp]>([
    ['the repository', () => repo, /is left alone: it is the repository itself/],
    ['the folder that holds the repository', () => base, /is left alone: the repository is in/],
    ['a folder of the repository that is kept', () => join(repo, 'src'), /is left alone: .*src/],
    ['a folder inside one that is kept', () => join(repo, 'website', 'inner'), /is left alone/],
    ['the folder of the installers', () => join(repo, 'dist'), /is left alone: .*installers/],
    ['a folder no build left', () => join(repo, 'dist', 'inner'), /is left alone: it is not empty/],
    ['a file', () => join(repo, 'dist', 'inner', 'kept.txt'), /is left alone: it is a file/]
  ])('refuses %s and deletes nothing', (_name, folder, message) => {
    expect(() => emptyOutput(folder(), repo)).toThrow(message)
    expect(kept()).toHaveLength(KEPT.length + 1)
  })
})

/** What a stand-in for GitHub was asked, and with which headers. */
interface Asked {
  address: string
  headers: Record<string, string>
}

type Ask = (address: string, options: { headers: Record<string, string> }) => Promise<Response>

/** A stand-in for GitHub that gives one answer and notes what it was asked. */
function github(status: number, body: string): { asked: Asked[]; ask: Ask } {
  const asked: Asked[] = []
  return {
    asked,
    ask: async (address, options) => {
      asked.push({ address, headers: options.headers })
      return new Response(body, { status })
    }
  }
}

describe('newestRelease', () => {
  const TOKEN = 'a-t0ken-that-must-stay-secret'

  it('asks GitHub for the newest release of the repository, and gives its answer', async () => {
    const { asked, ask } = github(200, readFileSync(FIXTURE, 'utf8'))
    expect(await newestRelease(undefined, ask)).toEqual(answer())
    expect(asked.map((one) => one.address)).toEqual([
      'https://api.github.com/repos/abhijithkm/otter-download-manager/releases/latest'
    ])
  })

  it('says in plain words who asks, and shows no token when it has none', async () => {
    for (const token of [undefined, '']) {
      const { asked, ask } = github(200, '{}')
      await newestRelease(token, ask)
      expect(asked[0].headers['User-Agent']).toMatch(/^[a-z-]+$/)
      expect(asked[0].headers.Accept).toBe('application/vnd.github+json')
      expect(Object.keys(asked[0].headers)).not.toContain('Authorization')
    }
  })

  it('shows the token when it has one', async () => {
    const { asked, ask } = github(200, '{}')
    await newestRelease(TOKEN, ask)
    expect(asked[0].headers.Authorization).toBe(`Bearer ${TOKEN}`)
  })

  it('takes a token with a line end behind it, as a file or a command gives one', async () => {
    const { asked, ask } = github(200, '{}')
    await newestRelease(`${TOKEN}\r\n`, ask)
    expect(asked[0].headers.Authorization).toBe(`Bearer ${TOKEN}`)
  })

  // fetch quotes a header that it refuses in its error, and with it the token.
  it.each([
    ['two lines', `${TOKEN}\n${TOKEN}`],
    ['a space in it', `${TOKEN} ${TOKEN}`],
    ['a sign that no token has', `${TOKEN}\u2026`]
  ])('refuses a token with %s, and does not quote it', async (_name, token) => {
    const ask = vi.fn(async (_address: string, { headers }: { headers: HeadersInit }) => {
      return new Response('{}', { headers: new Headers(headers) })
    })
    const failed = newestRelease(token, ask)
    await expect(failed).rejects.toThrow(/GITHUB_TOKEN is not a token/)
    await expect(failed).rejects.not.toThrow(TOKEN)
    expect(ask).not.toHaveBeenCalled()
  })

  it('waits half a minute for GitHub and no longer', async () => {
    const { signal } = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(signal)
    const ask = vi.fn(async () => new Response('{}'))
    try {
      await newestRelease(undefined, ask)
      expect(timeout).toHaveBeenCalledWith(30000)
      expect(ask).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal }))
    } finally {
      timeout.mockRestore()
    }
  })

  it.each([
    [404, /GitHub answered 404 when asked for the newest release/],
    [403, /GitHub answered 403 when asked for the newest release/],
    [500, /GitHub answered 500 when asked for the newest release/]
  ])('says so when GitHub answers %i', async (status, message) => {
    const failed = newestRelease(TOKEN, github(status, '{"message":"No"}').ask)
    await expect(failed).rejects.toThrow(message)
    await expect(failed).rejects.not.toThrow(TOKEN)
  })

  it('says so when GitHub cannot be reached, with the reason', async () => {
    const ask: Ask = async () => {
      throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') })
    }
    const failed = newestRelease(TOKEN, ask)
    await expect(failed).rejects.toThrow(
      /GitHub could not be asked for the newest release: fetch failed \(getaddrinfo ENOTFOUND\)/
    )
    await expect(failed).rejects.not.toThrow(TOKEN)
  })

  it('says so when the answer is no JSON', async () => {
    await expect(newestRelease(undefined, github(200, '<html>').ask)).rejects.toThrow(
      /GitHub's answer for the newest release is not JSON/
    )
  })
})

describe('build', () => {
  let base: string
  /** A stand-in for the repository, with a small page in its website folder. */
  let repo: string
  let site: string

  /** The files below a folder, without the build's own marker. */
  function files(folder: string): string[] {
    return (readdirSync(folder, { recursive: true }) as string[])
      .map((name) => name.replaceAll('\\', '/'))
      .filter((name) => !name.startsWith('.'))
      .sort()
  }

  /** A release file in the temporary folder: the fixture with one thing changed. */
  function release(change: (release: Answer) => void): string {
    const file = join(base, 'release.json')
    writeFileSync(file, JSON.stringify(changed(change)))
    return file
  }

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'dm-website-')))
    repo = join(base, 'repo')
    site = join(base, 'site')
    mkdirSync(join(repo, 'website', 'assets'), { recursive: true })
    mkdirSync(join(repo, 'src'))
    writeFileSync(join(repo, 'src', 'kept.txt'), 'kept')
    writeFileSync(join(repo, 'website', 'index.html'), PAGE)
    writeFileSync(join(repo, 'website', 'styles.css'), 'body { margin: 0 }')
    writeFileSync(join(repo, 'website', 'assets', 'icon.svg'), '<svg/>')
  })

  afterEach(() => {
    rmSync(base, { recursive: true, force: true })
  })

  it('copies the files of the page and fills the page', async () => {
    const built = await build({ root: repo, out: site, release: FIXTURE })
    expect(built).toEqual({ folder: site, facts: FACTS })
    expect(files(site)).toEqual(['assets', 'assets/icon.svg', 'index.html', 'styles.css'])
    expect(readFileSync(join(site, 'styles.css'), 'utf8')).toBe('body { margin: 0 }')
    expect(readFileSync(join(site, 'assets', 'icon.svg'), 'utf8')).toBe('<svg/>')
    expect(readFileSync(join(site, 'index.html'), 'utf8')).toBe(fillRelease(PAGE, FACTS))
    expect(readFileSync(join(repo, 'website', 'index.html'), 'utf8')).toBe(PAGE)
  })

  it('builds into dist/website of the repository when no folder is named', async () => {
    const built = await build({ root: repo, release: FIXTURE })
    expect(built.folder).toBe(join(repo, 'dist', 'website'))
    expect(files(join(repo, 'dist', 'website'))).toContain('index.html')
  })

  it('builds again into its own folder, and leaves nothing of the build before', async () => {
    await build({ root: repo, out: site, release: FIXTURE })
    writeFileSync(join(site, 'left-over.html'), 'old')
    rmSync(join(repo, 'website', 'styles.css'))
    await build({ root: repo, out: site, release: FIXTURE })
    expect(files(site)).toEqual(['assets', 'assets/icon.svg', 'index.html'])
  })

  // A build can be stopped at any moment. What it leaves must be known again as its own, and
  // must not be taken for a good page.
  it('marks a new folder first, and writes the page last', async () => {
    disk.done = []
    await build({ root: repo, out: site, release: FIXTURE })
    expect(disk.done[0]).toBe('write .built-by-build-website')
    expect(disk.done.at(-1)).toBe('write index.html')
    expect(disk.done.filter((one) => one.startsWith('copy'))).toHaveLength(2)
  })

  it('takes the page of the build before away first, and leaves the marker alone', async () => {
    await build({ root: repo, out: site, release: FIXTURE })
    disk.done = []
    await build({ root: repo, out: site, release: FIXTURE })
    expect(disk.done[0]).toBe('delete index.html')
    expect(disk.done.at(-1)).toBe('write index.html')
    expect(disk.done.join()).not.toContain('.built-by-build-website')
  })

  it('leaves no page that is cut off when the disk is full, and knows the folder again', async () => {
    await build({ root: repo, out: site, release: FIXTURE })
    disk.full = true
    try {
      await expect(build({ root: repo, out: site, release: FIXTURE })).rejects.toThrow(/ENOSPC/)
    } finally {
      disk.full = false
    }
    expect(files(site)).toEqual([])
    expect(refusal(site, repo)).toBeNull()
  })

  it('asks GitHub when no release file is given, with the token it has', async () => {
    const { asked, ask } = github(200, readFileSync(FIXTURE, 'utf8'))
    const built = await build({ root: repo, out: site, token: 'a-t0ken', ask })
    expect(built.facts).toEqual(FACTS)
    expect(asked).toHaveLength(1)
    expect(asked[0].headers.Authorization).toBe('Bearer a-t0ken')
    expect(readFileSync(join(site, 'index.html'), 'utf8')).toBe(fillRelease(PAGE, FACTS))
  })

  it('refuses a folder that is not its own before it asks GitHub, and deletes nothing', async () => {
    const { asked, ask } = github(200, readFileSync(FIXTURE, 'utf8'))
    await expect(build({ root: repo, out: join(repo, 'src'), ask })).rejects.toThrow(
      /src is left alone: it is the repository's folder src/
    )
    expect(asked).toHaveLength(0)
    expect(readFileSync(join(repo, 'src', 'kept.txt'), 'utf8')).toBe('kept')
    expect(files(join(repo, 'src'))).toEqual(['kept.txt'])
  })

  it.each<[string, () => string, RegExp]>([
    ['a release that is a draft', () => release((r) => (r.draft = true)), /v0\.4\.0 is a draft/],
    ['a release without the installer', () => release((r) => r.assets.shift()), /no file named/],
    ['a release file that is not there', () => join(base, 'none.json'), /could not be read/],
    [
      'a release file that is no JSON',
      () => {
        writeFileSync(join(base, 'release.json'), '<html>')
        return join(base, 'release.json')
      },
      /release\.json is not JSON/
    ]
  ])('writes nothing for %s', async (_name, file, message) => {
    await expect(build({ root: repo, out: site, release: file() })).rejects.toThrow(message)
    expect(existsSync(site)).toBe(false)
  })

  it('writes nothing for a page that it cannot fill', async () => {
    writeFileSync(join(repo, 'website', 'index.html'), '<h1>No download link</h1>')
    await expect(build({ root: repo, out: site, release: FIXTURE })).rejects.toThrow(
      /no download link/
    )
    expect(existsSync(site)).toBe(false)
  })

  it('writes nothing when the page is missing', async () => {
    rmSync(join(repo, 'website', 'index.html'))
    await expect(build({ root: repo, out: site, release: FIXTURE })).rejects.toThrow(
      /The page .*index\.html could not be read/
    )
    expect(existsSync(site)).toBe(false)
  })

  it('leaves the build before as it was when the new one cannot be made', async () => {
    await build({ root: repo, out: site, release: FIXTURE })
    const before = readFileSync(join(site, 'index.html'), 'utf8')
    const draft = release((r) => (r.draft = true))
    await expect(build({ root: repo, out: site, release: draft })).rejects.toThrow(/draft/)
    expect(files(site)).toEqual(['assets', 'assets/icon.svg', 'index.html', 'styles.css'])
    expect(readFileSync(join(site, 'index.html'), 'utf8')).toBe(before)
  })

  it('follows no link in the folder of the page, and leaves nothing half made', async () => {
    mkdirSync(join(base, 'private'))
    writeFileSync(join(base, 'private', 'notes.txt'), 'not for everybody')
    symlinkSync(join(base, 'private'), join(repo, 'website', 'zz-shared'), 'junction')
    await expect(build({ root: repo, out: site, release: FIXTURE })).rejects.toThrow(
      /zz-shared is neither a file nor a folder/
    )
    expect(files(site)).toEqual([])
    expect(refusal(site, repo)).toBeNull()
    expect(readFileSync(join(base, 'private', 'notes.txt'), 'utf8')).toBe('not for everybody')
  })
})

describe('the program', () => {
  let base: string

  /** Runs the script as a program, from the temporary folder. */
  function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
    const script = join(root, 'scripts', 'build-website.mjs')
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], {
      cwd: base,
      encoding: 'utf8',
      windowsHide: true
    })
    return { status, stdout, stderr }
  }

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'dm-website-')))
  })

  afterEach(() => {
    rmSync(base, { recursive: true, force: true })
  })

  it('builds the page of this repository from a release file, and says so', () => {
    const { status, stdout, stderr } = run('--out', join(base, 'site'), '--release', FIXTURE)
    expect(stderr).toBe('')
    expect(stdout).toMatch(/built in .*site: version 0\.4\.0, 228 MB, released on 24 December 2026/)
    expect(stdout.trim().split('\n')).toHaveLength(1)
    expect(status).toBe(0)
    const built = dom(readFileSync(join(base, 'site', 'index.html'), 'utf8'))
    const links = [...built.querySelectorAll('a[data-release="installer"]')]
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) expect(link.getAttribute('href')).toBe(FACTS.url)
    expect(readFileSync(join(base, 'site', 'styles.css'), 'utf8')).toBe(
      readFileSync(join(root, 'website', 'styles.css'), 'utf8')
    )
  })

  it('takes a folder that is named from where the program was started', () => {
    expect(run('--out', 'here', '--release', FIXTURE).status).toBe(0)
    expect(existsSync(join(base, 'here', 'index.html'))).toBe(true)
  })

  it.each<[string, string[], RegExp]>([
    ['an option it does not know', ['--force'], /Unknown option '--force'\. /],
    ['a word that is no option', ['site'], /Unexpected argument 'site'\. /],
    ['a folder that is not named', ['--release', FIXTURE, '--out'], /'--out <value>' argument/],
    ['a release file that is not named', ['--out', 'site', '--release'], /'--release <value>'/]
  ])('ends with an error and says how it is run for %s', (_name, args, message) => {
    const { status, stdout, stderr } = run(...args)
    expect(status).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toMatch(/^The website was not built\. /)
    expect(stderr).toMatch(message)
    expect(stderr).toContain(
      'It is run as: node scripts/build-website.mjs [--out <folder>] [--release <file.json>]'
    )
    expect(stderr.trim().split('\n')).toHaveLength(1)
    expect(existsSync(join(base, 'site'))).toBe(false)
  })

  it('ends with an error and a sentence for a release file that is not there', () => {
    const { status, stdout, stderr } = run('--out', 'site', '--release', 'no.json')
    expect(status).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toMatch(/^The website was not built\. The release file .*no\.json could not be/)
    expect(stderr.trim().split('\n')).toHaveLength(1)
    expect(existsSync(join(base, 'site'))).toBe(false)
  })

  it('ends with an error for a folder that is not its own, and deletes nothing', () => {
    mkdirSync(join(base, 'full'))
    writeFileSync(join(base, 'full', 'kept.txt'), 'kept')
    const { status, stdout, stderr } = run('--out', 'full', '--release', FIXTURE)
    expect(status).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toMatch(/^The website was not built\. The folder .*full is left alone: it is no/)
    expect(readdirSync(join(base, 'full'))).toEqual(['kept.txt'])
    expect(readFileSync(join(base, 'full', 'kept.txt'), 'utf8')).toBe('kept')
  })
})

// The workflow cannot be run here. These tests hold on to what must not slip in a later edit:
// which programs it runs with which rights, and that nothing of an event reaches a command.
describe('the workflow that publishes the website', () => {
  /** The workflow's text, with the line ends of every system read as one. */
  function workflow(): string {
    const file = join(root, '.github', 'workflows', 'website.yml')
    return readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  }

  /** What follows a key on its line, for every line with that key. */
  function values(key: string): string[] {
    return [...workflow().matchAll(new RegExp(`^ *(?:- )?${key}: (.*)$`, 'gm'))].map((m) => m[1])
  }

  it('starts when the page changes on main, when a release is published, and by hand', () => {
    const on = /^on:\n((?: .*\n|\n)+)/m.exec(workflow())![1]
    expect(on).toBe(
      '  push:\n' +
        '    branches: [main]\n' +
        '    paths:\n' +
        '      - website/**\n' +
        '      - scripts/build-website.mjs\n' +
        '      - .github/workflows/website.yml\n' +
        '  release:\n' +
        '    types: [published]\n' +
        '  workflow_dispatch:\n\n'
    )
    for (const path of ['website', 'scripts/build-website.mjs', '.github/workflows/website.yml']) {
      expect(existsSync(join(root, path))).toBe(true)
    }
  })

  it("uses only GitHub's own actions, each fixed to a commit with its version beside it", () => {
    const actions = values('uses')
    expect(actions.map((action) => action.split('@')[0])).toEqual([
      'actions/checkout',
      'actions/upload-pages-artifact',
      'actions/deploy-pages'
    ])
    for (const action of actions) {
      expect(action).toMatch(/^actions\/[a-z-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/)
    }
  })

  it('runs two commands: itself again on main, and the build into the folder it publishes', () => {
    expect(values('run')).toEqual([
      'gh workflow run website.yml --ref main --repo "$GITHUB_REPOSITORY"',
      'node scripts/build-website.mjs --out _site'
    ])
    expect(values('path')).toEqual(['_site'])
    expect(workflow()).not.toMatch(/^ *run: *[|>]/m)
  })

  // The run of a release is on its tag, and the environment github-pages takes only main.
  it('starts again on main for a release, and builds and deploys in every other run', () => {
    expect(workflow()).toContain(
      '\n  again:\n' +
        "    if: github.event_name == 'release'\n" +
        '    runs-on: ubuntu-latest\n' +
        '    permissions:\n' +
        '      actions: write\n' +
        '    steps:\n'
    )
    expect(workflow()).toContain("\n  build:\n    if: github.event_name != 'release'\n")
    expect(values('if')).toHaveLength(2)
    expect(values('needs')).toEqual(['build'])
  })

  it('writes nothing of an event into a command or anywhere else', () => {
    const expressions = [...workflow().matchAll(/\$\{\{(.*?)\}\}/g)].map((m) => m[1].trim())
    expect(expressions).toEqual([
      'github.token',
      'github.token',
      'steps.deployment.outputs.page_url'
    ])
    expect(values('GH_TOKEN')).toEqual(['${{ github.token }}'])
    expect(values('GITHUB_TOKEN')).toEqual(['${{ github.token }}'])
    expect(values('url')).toEqual(['${{ steps.deployment.outputs.page_url }}'])
  })

  it('may only read the repository, and the deploy job alone may publish', () => {
    expect(workflow()).toContain('\npermissions:\n  contents: read\n\n')
    const rights = [...workflow().matchAll(/^ +([a-z-]+): (read|write|none)$/gm)].map((m) => m[0])
    expect(rights).toEqual([
      '  contents: read',
      '      actions: write',
      '      pages: write',
      '      id-token: write'
    ])
    expect(workflow()).toContain(
      '\n  deploy:\n' +
        '    needs: build\n' +
        '    runs-on: ubuntu-latest\n' +
        '    permissions:\n' +
        '      pages: write\n' +
        '      id-token: write\n' +
        '    environment:\n' +
        '      name: github-pages\n'
    )
    expect(workflow()).not.toMatch(/write-all|secrets\./)
  })

  it('builds the page of main without keeping the token, wherever it was started', () => {
    expect(values('ref')).toEqual(['main'])
    expect(values('persist-credentials')).toEqual(['false'])
  })

  it('lets a deployment finish before the next one begins', () => {
    expect(workflow()).toContain('\nconcurrency:\n  group: pages\n  cancel-in-progress: false\n\n')
  })
})
