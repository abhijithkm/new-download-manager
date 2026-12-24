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

describe('cookieFileText', () => {
  it('is the first line, then a line of seven fields for each cookie', () => {
    expect(cookieFileText([SID, PREF])).toBe(
      FIRST_LINE +
        '#HttpOnly_.video.test\tTRUE\t/\tTRUE\t1798761600\tsid\ta=b\n' +
        'www.video.test\tFALSE\t/w\tFALSE\t0\tpref\t\n'
    )
  })

  it('is the first line alone for no cookies', () => {
    expect(cookieFileText([])).toBe(FIRST_LINE)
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
    expect(cookieFileText([{ ...SID, ...over }, PREF])).toBe(cookieFileText([PREF]))
  })

  // yt-dlp sends one byte for each character, and fails for one that does not fit into a byte.
  it('writes a text in another script as the bytes a browser sends, a character for each', () => {
    const value = 'Å日本'
    const line = cookieFileText([{ ...PREF, value }]).split('\n')[1]
    const written = line.split('\t')[6]
    expect(Buffer.from(written, 'latin1').toString('utf8')).toBe(value)
    expect([...written].every((c) => c.charCodeAt(0) <= 0xff)).toBe(true)
  })
})
