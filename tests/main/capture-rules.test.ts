import { createHash } from 'node:crypto'
import {
  EXTENSION_ID,
  EXTENSION_KEY,
  EXTENSION_ORIGIN,
  HOST_NAME,
  endingOf,
  ruleAgainst,
  siteName,
  siteOf,
  type CaptureRules,
  type Subject
} from '../../src/shared/capture'

describe('the pinned identity', () => {
  it('has the extension ID a browser works out from the key', () => {
    const digest = createHash('sha256').update(Buffer.from(EXTENSION_KEY, 'base64')).digest()
    const id = [...digest.subarray(0, 16)]
      .map((byte) => String.fromCharCode(97 + (byte >> 4)) + String.fromCharCode(97 + (byte & 15)))
      .join('')
    expect(EXTENSION_ID).toBe(id)
  })

  it('has the origin a browser gives that extension', () => {
    expect(EXTENSION_ORIGIN).toBe('chrome-extension://ghojaedineiebemlgnahefejjongcfkc/')
  })

  it('has a host name made only of the characters a browser allows', () => {
    expect(HOST_NAME).toMatch(/^[a-z0-9_]+(\.[a-z0-9_]+)*$/)
  })
})

it.each([
  ['Report.PDF', 'pdf'],
  ['archive.tar.gz', 'gz'],
  ['README', ''],
  ['.gitignore', '']
])('endingOf(%j) is %j', (name, want) => expect(endingOf(name)).toBe(want))

it.each([
  ['https://Docs.Example.com:8443/a?b', 'docs.example.com'],
  ['ftp://x/', null],
  ['not an address', null],
  [null, null]
])('siteOf(%j) is %j', (address, want) => expect(siteOf(address)).toBe(want))

const LONGEST_NAME = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`

it.each([
  [' Example.COM ', 'example.com'],
  ['https://Docs.Example.com/page?x=1', 'docs.example.com'],
  ['Bücher.example', 'xn--bcher-kva.example'],
  [LONGEST_NAME, LONGEST_NAME],
  ['exa mple.com', null],
  ['-a.com', null],
  ['[::1]', null],
  ['', null],
  [LONGEST_NAME + 'd', null]
])('siteName(%j) is %j', (text, want) => expect(siteName(text)).toBe(want))

it.each([
  ['my_site.video.test', 'my_site.video.test'],
  ['http://My_Site.Video.Test/watch?v=1', 'my_site.video.test'],
  ['_video.test', '_video.test'],
  ['video_.test', 'video_.test'],
  ['_', '_'],
  [`_${'a'.repeat(61)}_.test`, `_${'a'.repeat(61)}_.test`],
  [`_${'a'.repeat(62)}_.test`, null],
  ['my_site..test', null],
  ['-my_site.test', null],
  ['my_site-.test', null]
])('siteName(%j), a name with an underscore, is %j', (text, want) =>
  expect(siteName(text)).toBe(want)
)

describe('ruleAgainst', () => {
  const rules: CaptureRules = {
    capture: true,
    blockedTypes: ['pdf'],
    minBytes: 1048576,
    offSites: ['example.com']
  }
  const subject: Subject = {
    url: 'https://files.test/a.zip',
    fileName: 'a.zip',
    totalBytes: 5000000,
    sourcePage: 'https://page.test/x'
  }

  it('has nothing against a download that no rule names', () => {
    expect(ruleAgainst(subject, rules)).toBeNull()
  })

  it('leaves everything to the browser while capture is off', () => {
    expect(ruleAgainst(subject, { ...rules, capture: false })).toBe('capture-off')
  })

  it.each(['blob:https://x/1', 'data:text/plain,hi', 'ftp://h/f.zip', 'file:///C:/a.zip'])(
    'leaves %j to the browser: only http and https are captured',
    (url) => expect(ruleAgainst({ ...subject, url }, rules)).toBe('address')
  )

  it('leaves a blocked file type to the browser, in whatever case it is written', () => {
    expect(ruleAgainst({ ...subject, fileName: 'A.PDF' }, rules)).toBe('blocked-type')
  })

  it.each([
    [1048575, 'too-small'],
    [1048576, null],
    [null, null]
  ])('with a smallest size of 1048576 bytes, a file of %j bytes gives %j', (totalBytes, want) =>
    expect(ruleAgainst({ ...subject, totalBytes }, rules)).toBe(want)
  )

  it('calls no file too small when no smallest size is set', () => {
    expect(ruleAgainst({ ...subject, totalBytes: 1 }, { ...rules, minBytes: null })).toBeNull()
  })

  it.each([
    ['https://example.com/p', 'https://files.test/a.zip', 'site-off'],
    ['https://www.example.com/p', 'https://files.test/a.zip', null],
    [null, 'https://example.com/f.zip', 'site-off']
  ])('a download from page %j of the file %j gives %j', (sourcePage, url, want) =>
    expect(ruleAgainst({ ...subject, sourcePage, url }, rules)).toBe(want)
  )

  it('names the first rule that applies: off, address, type, size, site', () => {
    const off: CaptureRules = { ...rules, capture: false }
    const all: Subject = {
      url: 'ftp://example.com/a.pdf',
      fileName: 'a.pdf',
      totalBytes: 1,
      sourcePage: 'https://example.com/p'
    }
    expect(ruleAgainst(all, off)).toBe('capture-off')
    expect(ruleAgainst(all, rules)).toBe('address')
    const addressOk: Subject = { ...all, url: 'https://files.test/a.pdf' }
    expect(ruleAgainst(addressOk, rules)).toBe('blocked-type')
    const typeOk: Subject = { ...addressOk, fileName: 'a.zip' }
    expect(ruleAgainst(typeOk, rules)).toBe('too-small')
    const sizeOk: Subject = { ...typeOk, totalBytes: 5000000 }
    expect(ruleAgainst(sizeOk, rules)).toBe('site-off')
    expect(ruleAgainst({ ...sizeOk, sourcePage: 'https://page.test/x' }, rules)).toBeNull()
  })
})
