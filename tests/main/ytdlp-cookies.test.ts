import { cookieFileText } from '../../src/main/engine/ytdlp/cookies'
import type { SiteCookie } from '../../src/shared/capture'

const SID: SiteCookie = {
  domain: 'video.test',
  hostOnly: false,
  path: '/',
  secure: true,
  httpOnly: true,
  expires: 1798761600,
  name: 'sid',
  value: 'a=b'
}
const PREF: SiteCookie = {
  domain: 'www.video.test',
  hostOnly: true,
  path: '/w',
  secure: false,
  httpOnly: false,
  expires: null,
  name: 'pref',
  value: ''
}
const FIRST_LINE = '# Netscape HTTP Cookie File\n'
const PAGE = 'https://www.video.test/watch?v=1'

/** The names of the cookies in the file of a program that is started with this address. */
function namesFor(address: string, cookies: SiteCookie[]): string[] {
  const lines = cookieFileText(cookies, address)?.trimEnd().split('\n').slice(1) ?? []
  return lines.map((line) => line.split('\t')[5])
}

describe('cookieFileText', () => {
  it('is the first line, then a line of seven fields for each cookie', () => {
    expect(cookieFileText([SID, PREF], PAGE)).toBe(
      FIRST_LINE +
        '#HttpOnly_.video.test\tTRUE\t/\tTRUE\t1798761600\tsid\ta=b\n' +
        'www.video.test\tFALSE\t/w\tFALSE\t0\tpref\t\n'
    )
  })

  it('is nothing when there is no cookie, or none that can stand in it', () => {
    expect(cookieFileText([], PAGE)).toBeNull()
    expect(cookieFileText([{ ...SID, value: 'a\tb' }], PAGE)).toBeNull()
  })

  // yt-dlp sends a cookie to the subdomains of its host, whatever the file says of that.
  it.each<[string, string, string[]]>([
    ['the host itself', 'https://video.test/a', ['wide', 'own', 'below']],
    ['the host in capitals, with a port', 'https://VIDEO.test:8443/a', ['wide', 'own', 'below']],
    ['a subdomain', 'https://www.video.test/a', ['wide', 'below']],
    ['a subdomain further down', 'https://a.www.video.test/a', ['wide']],
    ['a subdomain written in capitals', 'https://WWW.Video.Test/a', ['wide', 'below']],
    ['a host that only ends the same', 'https://myvideo.test/a', ['wide', 'own', 'below']],
    ['another site', 'https://other.test/video.test', ['wide', 'own', 'below']]
  ])('has the cookies of one host alone unless it is for a subdomain of it: %s', (_, at, names) => {
    const own = { ...SID, name: 'own', hostOnly: true }
    const below = { ...PREF, name: 'below' }
    expect(namesFor(at, [{ ...SID, name: 'wide' }, own, below])).toEqual(names)
  })

  it('is nothing for a subdomain when every cookie is for its parent alone', () => {
    expect(cookieFileText([{ ...SID, hostOnly: true }], PAGE)).toBeNull()
  })

  // Any of these in a text would make fields or lines of the site's choice.
  it.each([
    ['a tab in its value', { value: 'a\tb' }],
    ['a carriage return in its value', { value: 'a\rb' }],
    ['a line break in its value', { value: 'a\nb' }],
    ['a tab in its name', { name: 's\tid' }],
    ['a line break in its path', { path: '/\n.other.test' }],
    ['a tab in its domain', { domain: 'video.test\tTRUE' }]
  ])('leaves out a cookie with %s, and keeps the others', (_, over) => {
    expect(namesFor(PAGE, [{ ...SID, ...over }, PREF])).toEqual(['pref'])
  })

  // yt-dlp sends one byte for each character, and fails for one that does not fit into a byte.
  it('writes a text in another script as the bytes a browser sends, a character for each', () => {
    const value = 'Å日本'
    const line = cookieFileText([{ ...PREF, value }], PAGE)?.split('\n')[1]
    const written = line?.split('\t')[6] ?? ''
    expect(Buffer.from(written, 'latin1').toString('utf8')).toBe(value)
    expect([...written].every((c) => c.charCodeAt(0) <= 0xff)).toBe(true)
  })
})
