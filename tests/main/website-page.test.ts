// The landing page, judged as a reader's browser meets it: what it loads, where its links
// lead, what it must not give away and how much it weighs. The checks run on the page's
// source in website/ and on a build made from the fixture. They are also tried on small
// pages that are wrong: a check that sees nothing would pass every page, and nobody would
// notice.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { JSDOM } from 'jsdom'
import { build } from '../../scripts/build-website.mjs'

const root = join(__dirname, '..', '..')
const WEBSITE = join(root, 'website')
/** GitHub's answer for the release 0.4.0, cut down. The build in these tests is made from it. */
const FIXTURE = join(root, 'tests', 'fixtures', 'latest-release.json')
const REPOSITORY = 'https://github.com/abhijithkm/otter-download-manager'
/** Where a download link leads in the page's source: to whatever release is the newest. */
const LATEST = `${REPOSITORY}/releases/latest`
/** Where the page is published. It is the only address the page may name in full. */
const ADDRESS = 'https://abhijithkm.space/otter-download-manager/'
/** The whole page, pictures included, weighs less than this many bytes. */
const LIMIT = 1_500_000
/** Where a download link leads in a build from the fixture: to the installer itself. */
const INSTALLER = `${REPOSITORY}/releases/download/v0.4.0/otter-download-manager-0.4.0-setup.exe`
/** What a build from the fixture shows in each place. */
const SHOWN: Record<string, string> = {
  version: '0.4.0',
  size: '228 MB',
  date: '24 December 2026',
  sha256: '51fad6f525f7d5dac5aade2cb14ab7894141807ca64e7ef1b3545b6e68136a52',
  file: 'otter-download-manager-0.4.0-setup.exe'
}

/** A check looks at a page's folder and says what is wrong with it. */
type Check = (folder: string) => string[]
type Files = Record<string, string | Buffer>

/** An address that says where it leads by itself: https:, mailto:, data: and the like. */
const SCHEME = /^[a-z][a-z0-9+.-]*:/i
/** An email address. The name of a picture for sharp screens, a@2x.png, is none. */
const EMAIL = /[\w.+-]+@(?![1-9]x\.)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/i
/** Files that hold text. Only these are read for email addresses: bytes can look like one. */
const TEXT = ['.html', '.css', '.js', '.mjs', '.svg', '.json', '.txt', '.xml', '.webmanifest']
/** The tags that say where the page lives, and those that name its picture for sharing. */
const PAGE_TAGS = ['canonical', 'og:url', 'twitter:url']
const PICTURE_TAGS = ['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image']
/** The places the build writes a fact of the release into. */
const PLACES = ['version', 'size', 'date', 'sha256', 'file']

/** Every file below a folder, named from that folder with forward slashes. */
function filesOf(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
}

function pageOf(folder: string): Document {
  return new JSDOM(readFileSync(join(folder, 'index.html'), 'utf8')).window.document
}

function isCanonical(link: Element): boolean {
  return (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/).includes('canonical')
}

/**
 * What is wrong with the address of a file of the page, or null. It is written from the
 * place of the file that names it, never from the root of the site, and the file is there
 * under that very name: Windows does not mind other capitals, but GitHub Pages does.
 */
function wrongFile(folder: string, holder: string, address: string): string | null {
  if (SCHEME.test(address)) return 'is not a file of the page'
  if (/^[/\\]/.test(address)) return 'starts at the root of the site'
  const path = decodeURIComponent(address.replace(/[?#].*$/, ''))
  const file = relative(folder, resolve(folder, dirname(holder), path))
  if (file.startsWith('..')) return "leads out of the page's folder"
  return filesOf(folder).includes(file.split(sep).join('/')) ? null : 'is not there'
}

/** The addresses a stylesheet loads: every url(...) and every @import. Comments load nothing. */
function cssAddresses(css: string): string[] {
  const found = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)|@import\s+(?:"([^"]*)"|'([^']*)')/gi)
  return [...found].map((match) => match.slice(1).find((part) => part !== undefined) ?? '')
}

/** The other servers that a script or a stylesheet names. In a comment they are only words. */
function otherServers(code: string): string[] {
  const read = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/\s.*/g, '')
  return read.match(/(?:(?:https?|wss?):|["'`])\/\/[^\s"'`)]+/gi) ?? []
}

/** What the page loads: all of it comes from the page's own folder, and is there. */
function loadProblems(folder: string): string[] {
  const page = pageOf(folder)
  const problems: string[] = []
  /** `within` is for a drawing or a stylesheet: "#name" is a part of itself and loads nothing. */
  const load = (holder: string, what: string, address: string, within = false): void => {
    if (within && address.startsWith('#')) return
    const wrong = wrongFile(folder, holder, address)
    if (wrong !== null) problems.push(`${holder}: ${what} ${address} ${wrong}`)
  }
  const css = (holder: string, text: string): void => {
    for (const address of cssAddresses(text)) load(holder, 'url', address, true)
  }
  const code = (holder: string, text: string): void => {
    for (const address of otherServers(text)) {
      problems.push(`${holder}: names another server: ${address}`)
    }
  }

  // These turn every address, the whole page or a frame elsewhere, past all the checks below.
  for (const forbidden of ['base', 'meta[http-equiv="refresh" i]', '[srcdoc]']) {
    if (page.querySelector(forbidden) !== null) {
      problems.push(`index.html: ${forbidden} is not allowed`)
    }
  }
  for (const element of page.querySelectorAll('*')) {
    const tag = element.localName
    const drawn = element.namespaceURI === 'http://www.w3.org/2000/svg' && tag !== 'a'
    for (const { name, value } of element.attributes) {
      const address = value.trim()
      if (name === 'style' || name.startsWith('on')) code('index.html', value)
      if (['src', 'poster', 'background', 'ping', 'action', 'formaction'].includes(name)) {
        load('index.html', name, address)
      } else if (name === 'srcset' || name === 'imagesrcset') {
        for (const one of address.split(',')) load('index.html', name, one.trim().split(/\s+/)[0])
      } else if (name === 'data' && tag === 'object') {
        load('index.html', name, address)
      } else if (name === 'href' && tag === 'link' && !isCanonical(element)) {
        load('index.html', name, address)
      } else if ((name === 'href' || name === 'xlink:href') && drawn) {
        load('index.html', 'href', address, true)
      } else if (name === 'style') {
        css('index.html', value)
      }
    }
    if (tag === 'style') css('index.html', element.textContent ?? '')
    if (tag === 'style' || tag === 'script') code('index.html', element.textContent ?? '')
  }
  for (const file of filesOf(folder)) {
    const text = readFileSync(join(folder, file), 'utf8')
    if (/\.(css|m?js)$/.test(file)) code(file, text)
    if (file.endsWith('.css') || file.endsWith('.svg')) css(file, text)
    if (file.endsWith('.svg')) {
      for (const [, double, single] of text.matchAll(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
        load(file, 'href', double ?? single, true)
      }
    }
  }
  return problems
}

/** Where the page's links lead: to its repository, to a place in itself, to a file of its own. */
function linkProblems(folder: string): string[] {
  const page = pageOf(folder)
  const problems: string[] = []
  for (const link of page.querySelectorAll('a[href], area[href]')) {
    const address = link.getAttribute('href')!.trim()
    if (address.startsWith('#')) {
      const place = decodeURIComponent(address.slice(1))
      if (place === '' || page.getElementById(place) === null) {
        problems.push(`link ${address} has no place to go to`)
      }
    } else if (SCHEME.test(address)) {
      const rest = address.startsWith(REPOSITORY) ? address.slice(REPOSITORY.length) : 'no'
      if (!/^([/?#]|$)/.test(rest)) {
        problems.push(`link ${address} leads away from the page and its repository`)
      }
    } else {
      const wrong = wrongFile(folder, 'index.html', address)
      if (wrong !== null) problems.push(`link ${address} ${wrong}`)
    }
  }
  return problems
}

/** Where the page says it lives: the tags that name an address in full name the page's own. */
function addressProblems(folder: string): string[] {
  const page = pageOf(folder)
  const problems: string[] = []
  const named: [string, string][] = []
  for (const link of page.querySelectorAll('link[href]')) {
    if (isCanonical(link)) named.push(['canonical', link.getAttribute('href')!])
  }
  for (const meta of page.querySelectorAll('meta[content]')) {
    const what = meta.getAttribute('property') ?? meta.getAttribute('name') ?? ''
    named.push([what.toLowerCase(), meta.getAttribute('content')!])
  }
  for (const tag of ['canonical', 'og:url', 'og:image']) {
    if (!named.some(([what]) => what === tag)) problems.push(`the page has no ${tag}`)
  }
  for (const [what, address] of named) {
    if (PAGE_TAGS.includes(what) && address !== ADDRESS) {
      problems.push(`${what} ${address} is not ${ADDRESS}`)
    }
    if (!PICTURE_TAGS.includes(what)) continue
    if (!address.startsWith(ADDRESS)) {
      problems.push(`${what} ${address} is not below ${ADDRESS}`)
      continue
    }
    const wrong = wrongFile(folder, 'index.html', address.slice(ADDRESS.length))
    if (wrong !== null) problems.push(`${what} ${address} ${wrong}`)
  }
  return problems
}

/** One h1, the language, and an alt text and a size for every picture. */
function outlineProblems(folder: string): string[] {
  const page = pageOf(folder)
  const problems: string[] = []
  if (page.documentElement.getAttribute('lang') !== 'en') {
    problems.push('the page does not say lang="en"')
  }
  const headings = page.querySelectorAll('h1').length
  if (headings !== 1) problems.push(`the page has ${headings} h1 headings`)
  for (const picture of page.querySelectorAll('img')) {
    const name = picture.getAttribute('src')
    if (!picture.hasAttribute('alt')) problems.push(`picture ${name} has no alt text`)
    for (const side of ['width', 'height']) {
      if (!/^\d+$/.test(picture.getAttribute(side) ?? '')) {
        problems.push(`picture ${name} has no ${side} in pixels`)
      }
    }
  }
  return problems
}

/** No email address, and no path that names a user of a computer. */
function privacyProblems(folder: string): string[] {
  const problems: string[] = []
  for (const file of filesOf(folder)) {
    // Read byte by byte: a picture can carry such a path in its notes.
    const text = readFileSync(join(folder, file), 'latin1')
    if (/Users\\|\/Users\//.test(text)) problems.push(`${file} holds the path of a user's folder`)
    const email = TEXT.includes(extname(file).toLowerCase()) ? EMAIL.exec(text) : null
    if (email !== null) problems.push(`${file} holds an email address: ${email[0]}`)
  }
  return problems
}

/** Everything in the folder together stays below the limit. */
function weightProblems(folder: string): string[] {
  const bytes = filesOf(folder).reduce((sum, file) => sum + statSync(join(folder, file)).size, 0)
  return bytes < LIMIT ? [] : [`the page weighs ${bytes} bytes, and the limit is ${LIMIT}`]
}

/** The facts of a release that a page has no place for. A place can be there more than once. */
function missingPlaces(page: Document): string[] {
  return PLACES.filter((name) => page.querySelector(`[data-release="${name}"]`) === null).map(
    (name) => `the page has no place for ${name}`
  )
}

/** The page's source: download links to the newest release, and nothing of a release shown. */
function sourceProblems(folder: string): string[] {
  const page = pageOf(folder)
  const problems = missingPlaces(page)
  const links = page.querySelectorAll('[data-release="installer"]')
  if (links.length === 0) problems.push('the page has no download link')
  for (const link of links) {
    const address = link.getAttribute('href')
    if (link.localName !== 'a' || address !== LATEST) {
      problems.push(`a download link leads to ${address}, not to ${LATEST}`)
    }
  }
  for (const place of page.querySelectorAll('[data-release]:not([data-release="installer"])')) {
    const name = place.getAttribute('data-release')!
    if (!PLACES.includes(name)) problems.push(`the build does not know the marker ${name}`)
    if (place.innerHTML.trim() !== '') problems.push(`the place for ${name} is not empty`)
    if (!place.hasAttribute('hidden')) problems.push(`the place for ${name} is not hidden`)
  }
  for (const text of page.querySelectorAll('[data-release-shown]:not([hidden])')) {
    const begins = text.textContent!.trim().slice(0, 40)
    problems.push(`a text that needs the facts is not hidden: ${begins}`)
  }
  return problems
}

/** The built page: download links to the installer itself, and every fact of the release. */
function builtProblems(folder: string): string[] {
  const page = pageOf(folder)
  const problems = missingPlaces(page)
  const links = page.querySelectorAll('[data-release="installer"]')
  if (links.length === 0) problems.push('the page has no download link')
  for (const link of links) {
    const address = link.getAttribute('href')
    if (address !== INSTALLER)
      problems.push(`a download link leads to ${address}, not to ${INSTALLER}`)
  }
  for (const place of page.querySelectorAll('[data-release]:not([data-release="installer"])')) {
    const name = place.getAttribute('data-release')!
    const text = JSON.stringify(place.textContent)
    if (place.textContent !== SHOWN[name]) {
      problems.push(`the place for ${name} holds ${text}, not ${SHOWN[name]}`)
    }
    if (place.hasAttribute('hidden')) problems.push(`the place for ${name} is hidden`)
    const date = place.getAttribute('datetime') ?? undefined
    if (place.localName === 'time' && date !== '2026-12-24') {
      problems.push(`the day has the date ${date} for programs, not 2026-12-24`)
    }
  }
  for (const text of page.querySelectorAll('[data-release-shown][hidden]')) {
    const begins = text.textContent!.trim().slice(0, 40)
    problems.push(`a text that needs the facts is hidden: ${begins}`)
  }
  return problems
}

/** What an element says as a reader sees it: every gap, a line break of the source too, is a space. */
function wordsOf(element: Element | null | undefined): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/** The pixels of a lossless WebP picture: its head holds the width and the height, less one. */
function pixelsOf(file: string): { width: number; height: number } {
  const head = readFileSync(file)
  if (head.toString('latin1', 12, 16) !== 'VP8L') throw new Error(`${file} is not lossless WebP`)
  const sizes = head.readUInt32LE(21)
  return { width: (sizes & 0x3fff) + 1, height: ((sizes >> 14) & 0x3fff) + 1 }
}

/** A page without all that a build may change: what is left is the same before and after. */
function unfilled(folder: string): string {
  const page = pageOf(folder)
  for (const marked of page.querySelectorAll('[data-release], [data-release-shown]')) {
    marked.removeAttribute('hidden')
    if (marked.getAttribute('data-release') === 'installer') {
      marked.removeAttribute('href')
    } else if (marked.hasAttribute('data-release')) {
      marked.removeAttribute('datetime')
      marked.textContent = ''
    }
  }
  return page.documentElement.outerHTML
}

let temp: string
/** The page as the build makes it from the fixture. */
let built: string

beforeAll(async () => {
  temp = mkdtempSync(join(tmpdir(), 'dm-page-'))
  built = join(temp, 'built')
  await build({ out: built, release: FIXTURE })
})

afterAll(() => {
  rmSync(temp, { recursive: true, force: true })
})

describe.each<[string, () => string]>([
  ['the page in website/', () => WEBSITE],
  ['the page as the build makes it', () => built]
])('%s', (_name, folder) => {
  it('loads nothing from elsewhere, and every file it loads is there', () => {
    expect(loadProblems(folder())).toEqual([])
  })

  it('links only to its repository, to places in itself and to its own files', () => {
    expect(linkProblems(folder())).toEqual([])
  })

  it('says where it lives, and names no address in full but its own', () => {
    expect(addressProblems(folder())).toEqual([])
  })

  it('has one h1, says its language, and gives every picture an alt text and a size', () => {
    expect(outlineProblems(folder())).toEqual([])
  })

  it('gives away no email address and no path of a computer', () => {
    expect(privacyProblems(folder())).toEqual([])
  })

  it('weighs less than 1.5 MB with everything in it', () => {
    expect(weightProblems(folder())).toEqual([])
  })
})

describe('the page in website/', () => {
  it('leads to the newest release, and shows nothing of a release before the build', () => {
    expect(sourceProblems(WEBSITE)).toEqual([])
  })

  it("carries the app's own icon", () => {
    expect(readFileSync(join(WEBSITE, 'assets', 'icon.svg'), 'utf8')).toBe(
      readFileSync(join(root, 'build', 'icon.svg'), 'utf8')
    )
  })

  it('gives every picture of the app two pixels for each one of the page, for sharp screens', () => {
    const pictures = [...pageOf(WEBSITE).querySelectorAll('img[src$=".webp"]')]
    expect(pictures.length).toBeGreaterThan(0)
    for (const picture of pictures) {
      const name = picture.getAttribute('src')!
      const given = (side: string): number => 2 * Number(picture.getAttribute(side))
      expect({ name, ...pixelsOf(join(WEBSITE, name)) }).toEqual({
        name,
        width: given('width'),
        height: given('height')
      })
    }
  })
})

describe('what the page in website/ says about torrents', () => {
  const page = pageOf(WEBSITE)

  /** The entry with this title, of those under "What it does". */
  function entry(title: string): Element | undefined {
    return [...page.querySelectorAll('.entry')].find(
      (one) => wordsOf(one.querySelector('h3')) === title
    )
  }

  /** The answer to one of the questions. */
  function answer(question: string): string {
    const asked = [...page.querySelectorAll('.qa h3')].find((one) => wordsOf(one) === question)
    return wordsOf(asked?.nextElementSibling)
  }

  it('has an entry for them after the one for video, with what others get to see', () => {
    expect([...page.querySelectorAll('.entry h3')].map(wordsOf)).toEqual([
      'Faster downloads',
      'Video from web pages',
      'Torrents',
      'Details of a download',
      'Browser capture',
      'Speed limit and schedule',
      'Folders by type'
    ])
    expect(wordsOf(entry('Torrents')?.querySelector('p'))).toBe(
      'Magnet links and .torrent files. Choose which files you want and the folder they go to. ' +
        'Parts of a torrent are sent to others while it downloads, and they can see your ' +
        'internet address. Sending stops when the download is done.'
    )
  })

  it('never says that being seen ends with the download: it goes on until the app quits', () => {
    const sentences = wordsOf(page.body).split(/(?<=[.?!])\s/)
    const seen = sentences.filter((one) => /internet address/i.test(one))
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter((one) => /\b(stop|end|until|done|over)/i.test(one))).toEqual([])
  })

  it('shows the files of a torrent to choose from', () => {
    const picture = entry('Torrents')?.querySelector('img')
    expect(picture?.getAttribute('src')).toBe('assets/torrent-files.webp')
    expect(picture?.getAttribute('alt')).toMatch(/Add a download.*torrent.*files.*ticked/)
  })

  it('answers that it downloads them and what Windows may ask, and nowhere that it does not', () => {
    expect(answer('Does it download torrents?')).toBe(
      'Yes: magnet links and .torrent files. You choose the files. Sending to others stops when ' +
        'the download is done. With the first torrent, Windows may ask whether aria2c.exe may use ' +
        'the network: that is the program that downloads for the app, and torrents work with ' +
        'either answer.'
    )
    expect(wordsOf(page.body)).not.toMatch(/cannot download torrents/i)
  })

  it('names their own folder beside the folders by type', () => {
    expect(wordsOf(entry('Folders by type')?.querySelector('p'))).toMatch(/Torrents/)
  })

  it('says what to switch off before the app is uninstalled, in the words of its Settings', () => {
    const label = 'Open magnet links and .torrent files with this app'
    const components = join(root, 'src', 'renderer', 'src', 'components')
    const section = join(components, 'settings', 'TorrentsSection.tsx')
    expect(readFileSync(section, 'utf8')).toContain(`label="${label}"`)
    const removing = answer('How do I remove it?')
    expect(removing).toContain(label)
    expect(removing.indexOf(label)).toBeLessThan(removing.indexOf('uninstall the app'))
    // The browsers' three are not all that stays when the switch was left on.
    expect(removing).not.toMatch(/three/i)
  })
})

describe('the page as the build makes it', () => {
  it('leads to the installer itself, and shows every fact of the release', () => {
    expect(builtProblems(built)).toEqual([])
  })

  it('has every file of website/, and all but the page itself unchanged', () => {
    const own = (file: string): boolean => !file.startsWith('.')
    expect(filesOf(built).filter(own)).toEqual(filesOf(WEBSITE).filter(own))
    for (const file of filesOf(WEBSITE)) {
      if (file === 'index.html') continue
      expect(readFileSync(join(built, file)).equals(readFileSync(join(WEBSITE, file)))).toBe(true)
    }
  })

  it('differs from the source of the page in the facts of the release only', () => {
    expect(unfilled(built)).toBe(unfilled(WEBSITE))
  })
})

describe('the checks of the page', () => {
  let count = 0
  const PICTURE = Buffer.from('the bytes of a picture')
  const ELSEWHERE = 'https://cdn.example.com'

  /** A page that is right, around what a test wants to try. */
  function page(body: string, head = ''): string {
    return (
      `<!doctype html><html lang="en"><head><title>A page</title>${head}</head>` +
      `<body><h1>A page</h1>${body}</body></html>`
    )
  }

  /** A folder with these files in it. A text that is given alone is the body of the page. */
  function site(files: Files | string): string {
    const folder = join(temp, String((count += 1)))
    const all = typeof files === 'string' ? { 'index.html': page(files) } : files
    for (const [name, content] of Object.entries(all)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true })
      writeFileSync(join(folder, name), content)
    }
    return folder
  }

  it.each<[string, Check, Files | string, RegExp]>([
    [
      'a script from another server',
      loadProblems,
      `<script src="${ELSEWHERE}/count.js"></script>`,
      /index\.html: src https:\/\/cdn\.example\.com\/count\.js is not a file of the page/
    ],
    [
      'a stylesheet from another server',
      loadProblems,
      { 'index.html': page('', `<link rel="stylesheet" href="${ELSEWHERE}/a.css">`) },
      /href https:\/\/cdn\.example\.com\/a\.css is not a file of the page/
    ],
    [
      'a server that is only named, to be ready for it',
      loadProblems,
      { 'index.html': page('', `<link rel="preconnect" href="${ELSEWHERE}">`) },
      /href https:\/\/cdn\.example\.com is not a file of the page/
    ],
    [
      'an address that leaves out only the https',
      loadProblems,
      '<script src="//cdn.example.com/count.js"></script>',
      /src \/\/cdn\.example\.com\/count\.js starts at the root of the site/
    ],
    [
      'a file that is named from the root of the site',
      loadProblems,
      { 'index.html': page('<img src="/assets/a.png">'), 'assets/a.png': PICTURE },
      /src \/assets\/a\.png starts at the root of the site/
    ],
    [
      'a picture that is not there',
      loadProblems,
      '<img src="assets/none.png">',
      /src assets\/none\.png is not there/
    ],
    [
      'a picture that is named in other capitals than its file',
      loadProblems,
      { 'index.html': page('<img src="assets/A.png">'), 'assets/a.png': PICTURE },
      /src assets\/A\.png is not there/
    ],
    [
      'a picture outside the folder',
      loadProblems,
      '<img src="../1/index.html">',
      /src \.\.\/1\/index\.html leads out of the page's folder/
    ],
    [
      'a picture written into the page itself',
      loadProblems,
      '<img src="data:image/png;base64,AAAA">',
      /src data:image\/png;base64,AAAA is not a file of the page/
    ],
    [
      'a picture for sharp screens from another server',
      loadProblems,
      {
        'index.html': page(`<img src="a.png" srcset="a.png 1x, ${ELSEWHERE}/b.png 2x">`),
        'a.png': PICTURE
      },
      /srcset https:\/\/cdn\.example\.com\/b\.png is not a file of the page/
    ],
    [
      'a still of a video from another server',
      loadProblems,
      `<video poster="${ELSEWHERE}/still.png"></video>`,
      /poster https:\/\/cdn\.example\.com\/still\.png is not a file of the page/
    ],
    [
      'another page in a frame',
      loadProblems,
      `<iframe src="${ELSEWHERE}/"></iframe>`,
      /src https:\/\/cdn\.example\.com\/ is not a file of the page/
    ],
    [
      'an object from another server',
      loadProblems,
      `<object data="${ELSEWHERE}/a.svg"></object>`,
      /data https:\/\/cdn\.example\.com\/a\.svg is not a file of the page/
    ],
    [
      'a background from another server in a style attribute',
      loadProblems,
      `<p style="background: url(${ELSEWHERE}/a.png)">A</p>`,
      /index\.html: url https:\/\/cdn\.example\.com\/a\.png is not a file of the page/
    ],
    [
      'a font from another server in a style element',
      loadProblems,
      {
        'index.html': page(
          '',
          `<style>@font-face { font-family: A; src: url("${ELSEWHERE}/a.woff2"); }</style>`
        )
      },
      /index\.html: url https:\/\/cdn\.example\.com\/a\.woff2 is not a file of the page/
    ],
    [
      'a font from another server in a stylesheet',
      loadProblems,
      {
        'index.html': page('', '<link rel="stylesheet" href="css/a.css">'),
        'css/a.css': `@font-face { font-family: A; src: url('${ELSEWHERE}/a.woff2'); }`
      },
      /css\/a\.css: url https:\/\/cdn\.example\.com\/a\.woff2 is not a file of the page/
    ],
    [
      'a stylesheet that brings in another from elsewhere',
      loadProblems,
      {
        'index.html': page('', '<link rel="stylesheet" href="a.css">'),
        'a.css': `@import "${ELSEWHERE}/b.css";`
      },
      /a\.css: url https:\/\/cdn\.example\.com\/b\.css is not a file of the page/
    ],
    [
      'a stylesheet that names a picture beside the page, not beside itself',
      loadProblems,
      {
        'index.html': page('', '<link rel="stylesheet" href="css/a.css">'),
        'css/a.css': 'body { background: url(a.png); }',
        'a.png': PICTURE
      },
      /css\/a\.css: url a\.png is not there/
    ],
    [
      'a picture file that draws one from another server',
      loadProblems,
      {
        'index.html': page('<img src="a.svg">'),
        'a.svg': `<svg xmlns="http://www.w3.org/2000/svg"><image href="${ELSEWHERE}/b.png"/></svg>`
      },
      /a\.svg: href https:\/\/cdn\.example\.com\/b\.png is not a file of the page/
    ],
    [
      'a drawing in the page that takes its parts from another file that is not there',
      loadProblems,
      '<svg><use href="icons.svg#arrow"></use></svg>',
      /href icons\.svg#arrow is not there/
    ],
    [
      'a link that tells another server about every click',
      loadProblems,
      `<a href="#top" id="top" ping="${ELSEWHERE}/count">Up</a>`,
      /ping https:\/\/cdn\.example\.com\/count is not a file of the page/
    ],
    [
      'a form that sends to another server, and a button that does',
      loadProblems,
      `<form action="${ELSEWHERE}/a"><button formaction="${ELSEWHERE}/b">Go</button></form>`,
      /: action https:\/\/cdn\.example\.com\/a is not a[^]*: formaction https:\/\/cdn\.example\.com\/b is/
    ],
    [
      'a base that turns every address of the page to another server',
      loadProblems,
      { 'index.html': page('', `<base href="${ELSEWHERE}/">`) },
      /index\.html: base is not allowed/
    ],
    [
      'a page that sends its reader on to another',
      loadProblems,
      { 'index.html': page('', `<meta http-equiv="Refresh" content="0; url=${ELSEWHERE}/">`) },
      /index\.html: meta\[http-equiv="refresh" i\] is not allowed/
    ],
    [
      'a frame with a page of its own written into it',
      loadProblems,
      `<iframe srcdoc="<script src='${ELSEWHERE}/a.js'></script>"></iframe>`,
      /index\.html: \[srcdoc\] is not allowed/
    ],
    [
      'a script that asks another server',
      loadProblems,
      { 'index.html': page('<script src="a.js"></script>'), 'a.js': `fetch('${ELSEWHERE}/a')` },
      /a\.js: names another server: https:\/\/cdn\.example\.com\/a/
    ],
    [
      'a script in the page that asks another server, without the https',
      loadProblems,
      '<script>import("//cdn.example.com/a.js")</script>',
      /index\.html: names another server: "\/\/cdn\.example\.com\/a\.js/
    ],
    [
      'a script in an attribute that asks another server',
      loadProblems,
      `<p onclick="fetch('${ELSEWHERE}/a')">A</p>`,
      /index\.html: names another server: https:\/\/cdn\.example\.com\/a/
    ],
    [
      'a set of pictures from another server in a stylesheet',
      loadProblems,
      {
        'index.html': page('', '<link rel="stylesheet" href="a.css">'),
        'a.css': `body { background: image-set("${ELSEWHERE}/a.png" 1x); }`
      },
      /a\.css: names another server: https:\/\/cdn\.example\.com\/a\.png/
    ],
    [
      'a link to another site',
      linkProblems,
      '<a href="https://example.com/">Elsewhere</a>',
      /link https:\/\/example\.com\/ leads away from the page and its repository/
    ],
    [
      'a link to another repository',
      linkProblems,
      '<a href="https://github.com/abhijithkm/another">Elsewhere</a>',
      /link https:\/\/github\.com\/abhijithkm\/another leads away/
    ],
    [
      'a link to a repository whose name only begins the same',
      linkProblems,
      `<a href="${REPOSITORY}-copy/releases">Elsewhere</a>`,
      /otter-download-manager-copy\/releases leads away/
    ],
    [
      'a link to the repository without https',
      linkProblems,
      `<a href="${REPOSITORY.replace('https', 'http')}">GitHub</a>`,
      /link http:\/\/github\.com\/abhijithkm\/otter-download-manager leads away/
    ],
    [
      'a link that writes a letter',
      linkProblems,
      '<a href="mailto:someone">Write</a>',
      /link mailto:someone leads away/
    ],
    [
      'a link to a place in the page that is not there',
      linkProblems,
      '<a href="#install">Install</a><h2 id="instal">Install</h2>',
      /link #install has no place to go to/
    ],
    ['a link to nowhere', linkProblems, '<a href="#">Up</a>', /link # has no place to go to/],
    [
      'a link to a file of the page that is not there',
      linkProblems,
      '<a href="notes.html">Notes</a>',
      /link notes\.html is not there/
    ],
    [
      'a link to a file from the root of the site',
      linkProblems,
      { 'index.html': page('<a href="/notes.html">Notes</a>'), 'notes.html': page('') },
      /link \/notes\.html starts at the root of the site/
    ],
    [
      'a part of a picture that leads away',
      linkProblems,
      '<map name="m"><area href="https://example.com/" alt="Elsewhere"></map>',
      /link https:\/\/example\.com\/ leads away/
    ],
    [
      'an address of the page that is another',
      addressProblems,
      { 'index.html': page('', '<link rel="canonical" href="https://example.com/">') },
      /canonical https:\/\/example\.com\/ is not https:\/\/abhijithkm\.space\/otter-download-manager\//
    ],
    [
      'an address for sharing that is another',
      addressProblems,
      { 'index.html': page('', `<meta property="og:url" content="${ADDRESS}index.html">`) },
      /og:url .*index\.html is not https:\/\/abhijithkm\.space\/otter-download-manager\//
    ],
    [
      'a sharing picture on another server',
      addressProblems,
      { 'index.html': page('', `<meta property="og:image" content="${ELSEWHERE}/social.png">`) },
      /og:image https:\/\/cdn\.example\.com\/social\.png is not below https:\/\/abhijithkm\.space/
    ],
    [
      'a sharing picture that is not there',
      addressProblems,
      { 'index.html': page('', `<meta property="og:image" content="${ADDRESS}assets/s.png">`) },
      /og:image .*assets\/s\.png is not there/
    ],
    [
      'a sharing picture without its full address',
      addressProblems,
      {
        'index.html': page('', '<meta name="twitter:image" content="assets/s.png">'),
        'assets/s.png': PICTURE
      },
      /twitter:image assets\/s\.png is not below https:\/\/abhijithkm\.space/
    ],
    [
      'a page that does not say where it lives, and has no picture for sharing',
      addressProblems,
      '<p>A page</p>',
      /the page has no canonical\nthe page has no og:url\nthe page has no og:image/
    ],
    [
      'a page without an h1',
      outlineProblems,
      { 'index.html': page('').replace('<h1>A page</h1>', '') },
      /the page has 0 h1 headings/
    ],
    ['a second h1', outlineProblems, '<h1>Another</h1>', /the page has 2 h1 headings/],
    [
      'a page that does not say its language',
      outlineProblems,
      { 'index.html': page('').replace(' lang="en"', '') },
      /the page does not say lang="en"/
    ],
    [
      'a page in another language',
      outlineProblems,
      { 'index.html': page('').replace('lang="en"', 'lang="de"') },
      /the page does not say lang="en"/
    ],
    [
      'a picture without an alt text',
      outlineProblems,
      '<img src="a.png" width="10" height="10">',
      /picture a\.png has no alt/
    ],
    [
      'a picture without a width',
      outlineProblems,
      '<img src="a.png" alt="" height="10">',
      /picture a\.png has no width in pixels/
    ],
    [
      'a picture with a height that is no number',
      outlineProblems,
      '<img src="a.png" alt="A" width="10" height="auto">',
      /picture a\.png has no height in pixels/
    ],
    [
      'an email address in the page',
      privacyProblems,
      '<p>Write to someone@example.com.</p>',
      /index\.html holds an email address: someone@example\.com/
    ],
    [
      'an email address in a stylesheet',
      privacyProblems,
      { 'index.html': page(''), 'a.css': '/* by first.last+web@mail.example.org */' },
      /a\.css holds an email address: first\.last\+web@mail\.example\.org/
    ],
    [
      'a folder of a Windows user',
      privacyProblems,
      '<p>Saved to <code>C:\\Users\\someone\\Downloads</code>.</p>',
      /index\.html holds the path of a user's folder/
    ],
    [
      'a folder of a user on another system',
      privacyProblems,
      { 'index.html': page(''), 'a.svg': '<svg><!-- /Users/someone/icon.sketch --></svg>' },
      /a\.svg holds the path of a user's folder/
    ],
    [
      "a user's folder in the bytes of a picture",
      privacyProblems,
      {
        'index.html': page(''),
        'assets/a.png': Buffer.concat([
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255]),
          Buffer.from('C:\\Users\\someone\\shot.png'),
          Buffer.from([0, 255])
        ])
      },
      /assets\/a\.png holds the path of a user's folder/
    ],
    [
      'a folder that is too heavy',
      weightProblems,
      { 'index.html': page(''), 'assets/a.png': Buffer.alloc(LIMIT) },
      /the page weighs \d+ bytes, and the limit is 1500000/
    ],
    [
      'a page without a download link',
      sourceProblems,
      `<a href="${LATEST}">Download for Windows</a>`,
      /the page has no download link/
    ],
    [
      'a download link to one release',
      sourceProblems,
      `<a data-release="installer" href="${REPOSITORY}/releases/tag/v0.4.0">Download</a>`,
      /download link leads to .*\/releases\/tag\/v0\.4\.0, not to .*\/releases\/latest/
    ],
    [
      'a fact of a release that is typed in',
      sourceProblems,
      `<a data-release="installer" href="${LATEST}">Download</a>` +
        '<span data-release="version" hidden>0.4.0</span>',
      /the place for version is not empty/
    ],
    [
      'a marker the build does not know',
      sourceProblems,
      `<a data-release="installer" href="${LATEST}">Download</a>` +
        '<span data-release="weight" hidden></span>',
      /the build does not know the marker weight/
    ],
    [
      'a place for a fact that is not hidden',
      sourceProblems,
      `<a data-release="installer" href="${LATEST}">Download</a><code data-release="sha256"></code>`,
      /the place for sha256 is not hidden/
    ],
    [
      'a text for the facts that is not hidden',
      sourceProblems,
      `<a data-release="installer" href="${LATEST}">Download</a>` +
        '<p data-release-shown>Version <span data-release="version" hidden></span></p>',
      /a text that needs the facts is not hidden: Version/
    ],
    [
      'a page without a place for the checksum',
      sourceProblems,
      `<a data-release="installer" href="${LATEST}">Download</a><code data-relase="sha256"></code>`,
      /the page has no place for sha256/
    ],
    [
      'a built page whose download link still leads to the newest release',
      builtProblems,
      `<a data-release="installer" href="${LATEST}">Download</a>`,
      /a download link leads to .*\/releases\/latest, not to .*-setup\.exe/
    ],
    [
      'a built page without a download link',
      builtProblems,
      `<a href="${INSTALLER}">Download</a>`,
      /the page has no download link/
    ],
    [
      'a built page with a place that was not filled',
      builtProblems,
      `<a data-release="installer" href="${INSTALLER}">Download</a>` +
        '<span data-release="version" hidden></span>',
      /the place for version holds "", not 0\.4\.0\n.*the place for version is hidden/
    ],
    [
      'a built page with another size than the app shows',
      builtProblems,
      `<a data-release="installer" href="${INSTALLER}">Download</a>` +
        '<span data-release="size">239.5 MB</span>',
      /the place for size holds "239\.5 MB", not 228 MB/
    ],
    [
      'a built page whose day cannot be read by a program',
      builtProblems,
      `<a data-release="installer" href="${INSTALLER}">Download</a>` +
        '<time data-release="date">24 December 2026</time>',
      /the day has the date undefined for programs, not 2026-12-24/
    ],
    [
      'a built page that hides a text for the facts',
      builtProblems,
      `<a data-release="installer" href="${INSTALLER}">Download</a>` +
        '<p data-release-shown hidden>Version <span data-release="version">0.4.0</span></p>',
      /a text that needs the facts is hidden: Version 0\.4\.0/
    ],
    [
      'a built page that shows no fact at all',
      builtProblems,
      `<a data-release="installer" href="${INSTALLER}">Download</a>`,
      /no place for version\n.* for size\n.* for date\n.* for sha256\n.* for file/
    ],
    [
      'a built page that still holds the page of the source',
      builtProblems,
      {
        'index.html': page(
          `<a data-release="installer" href="${LATEST}">Download</a>` +
            '<p data-release-shown hidden><code data-release="sha256" hidden></code></p>'
        )
      },
      /download link leads to[^]*the place for sha256 is hidden[^]*facts is hidden/
    ]
  ])('find %s', (_what, check, files, problem) => {
    expect(check(site(files)).join('\n')).toMatch(problem)
  })

  it.each<[string, Check, Files | string]>([
    [
      'files of the page, in every place that loads one',
      loadProblems,
      {
        'index.html': page(
          '<img src="assets/a.png" srcset="assets/a.png 1x, assets/a@2x.png 2x">' +
            '<picture><source srcset="assets/a.png?v=2"><img src="./assets/a.png"></picture>' +
            '<video poster="assets/a.png"></video><script src="script.js"></script>' +
            '<p style="background: url(assets/a.png)">A</p>' +
            '<svg><use href="#arrow"></use><use href="assets/icon.svg#arrow"></use></svg>',
          '<link rel="stylesheet" href="css/a.css"><link rel="icon" href="assets/icon.svg">' +
            `<link rel="canonical" href="${ADDRESS}">`
        ),
        'assets/a.png': PICTURE,
        'assets/a@2x.png': PICTURE,
        'assets/icon.svg':
          '<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="tile"/></defs>' +
          '<rect fill="url(#tile)"/><use href="#arrow"/></svg>',
        'script.js':
          '/* As on https://example.com/a. */\nconst half = 1 / 2 // see https://example.com/b\n' +
          "// and https://example.com/c\nconst text = 'https is not asked'\n",
        'css/a.css':
          '/* not url(https://cdn.example.com/a.png) */\n@import "b.css";\n' +
          'body { background: url("../assets/a.png"); }',
        'css/b.css': ''
      }
    ],
    [
      'links to the repository, to places in the page and to its files',
      linkProblems,
      {
        'index.html': page(
          `<a href="${REPOSITORY}">GitHub</a><a href="${LATEST}">Download</a>` +
            `<a href="${REPOSITORY}#safety">Safety</a>` +
            `<a href="${REPOSITORY}/blob/main/THIRD-PARTY-NOTICES.md">Licences</a>` +
            '<a href="#install">Install</a><h2 id="install">Install</h2>' +
            '<a href="notes.html#more">Notes</a><a>No link at all</a>'
        ),
        'notes.html': page('')
      }
    ],
    [
      "the page's own address, and a sharing picture that is there",
      addressProblems,
      {
        'index.html': page(
          '',
          `<link rel="canonical" href="${ADDRESS}"><meta property="og:url" content="${ADDRESS}">` +
            `<meta property="og:image" content="${ADDRESS}assets/social.png">` +
            '<meta property="og:title" content="Download Manager">'
        ),
        'assets/social.png': PICTURE
      }
    ],
    [
      'pictures with an alt text, also an empty one, and a size',
      outlineProblems,
      '<img src="a.png" alt="" width="32" height="32"><img src="b.png" alt="B" width="1" height="2">'
    ],
    [
      'a picture for sharp screens, whose name is no email address',
      privacyProblems,
      {
        'index.html': page('<img src="shot.png" srcset="shot.png 1x, shot@2x.png 2x">'),
        'shot.png': PICTURE,
        'shot@2x.png': PICTURE
      }
    ],
    [
      'a sample path that names no user',
      privacyProblems,
      '<p>Saved to <code>D:\\Downloads\\Video</code>. Many users like it.</p>'
    ],
    [
      'a folder just below the limit',
      weightProblems,
      { 'index.html': '', 'assets/a.png': Buffer.alloc(LIMIT - 1) }
    ],
    [
      'download links to the newest release, and places that are hidden and empty',
      sourceProblems,
      `<a data-release="installer" href="${LATEST}">Download</a>` +
        '<p data-release-shown hidden>Version <span data-release="version" hidden></span>, ' +
        '<span data-release="size" hidden></span>, <time data-release="date" hidden></time>, ' +
        '<span data-release="file" hidden></span> <code data-release="sha256" hidden> </code></p>' +
        `<a data-release="installer" href="${LATEST}">Download again</a>`
    ],
    [
      'a built page with the installer behind every link and every fact in its place',
      builtProblems,
      `<a data-release="installer" href="${INSTALLER}">Download</a>` +
        '<p data-release-shown>Version <span data-release="version">0.4.0</span>, ' +
        '<span data-release="size">228 MB</span>, ' +
        '<time data-release="date" datetime="2026-12-24">24 December 2026</time>, ' +
        '<span data-release="file">otter-download-manager-0.4.0-setup.exe</span> ' +
        `<code data-release="sha256">${SHOWN.sha256}</code></p>` +
        `<a data-release="installer" href="${INSTALLER}">Download again</a>`
    ]
  ])('accept %s', (_what, check, files) => {
    expect(check(site(files))).toEqual([])
  })
})
