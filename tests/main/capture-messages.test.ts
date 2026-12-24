import { askOf, offerIdOf, parseMessage } from '../../src/main/capture/messages'

const OFFER = {
  type: 'offer',
  offerId: 3,
  url: 'https://page.test/get?id=5',
  finalUrl: 'https://cdn.test/files/a.zip',
  fileName: 'a.zip',
  mime: 'application/zip',
  totalBytes: 5000,
  referrer: 'https://page.test/dl',
  cookie: 'sid=1',
  userAgent: 'UA/1'
}

const LATER = {
  type: 'later',
  url: 'https://cdn.test/files/a.zip',
  referrer: 'https://page.test/dl',
  cookie: 'sid=1',
  userAgent: 'UA/1'
}

const VIDEO = {
  type: 'video',
  askId: 7,
  tab: 'https://www.video.test/watch?v=1',
  title: 'My clip',
  pages: ['https://embed.test/p/9', 'https://www.video.test/watch?v=1'],
  media: [
    {
      kind: 'stream',
      url: 'https://cdn.test/hls/master.m3u8',
      mime: 'Application/X-MPEGURL',
      totalBytes: null,
      from: 'https://www.video.test/watch?v=1'
    },
    {
      kind: 'file',
      url: 'https://cdn.test/v/clip.mp4',
      mime: 'video/mp4',
      totalBytes: 5242880,
      from: null
    }
  ],
  here: 1,
  player: 'one',
  userAgent: 'UA 1',
  login: [
    {
      domain: '.Video.Test',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: true,
      expires: 1798761600.75,
      name: 'sid',
      value: 'a=b'
    }
  ]
}

/** A web address of exactly this many characters. */
function addressOf(length: number): string {
  const start = 'https://cdn.test/'
  return start + 'x'.repeat(length - start.length)
}

/** A web address that a request carries in this many characters, written with fewer: "é" takes six. */
function growingTo(length: number): string {
  const start = 'https://cdn.test/' + 'é'.repeat(1000)
  return start + 'x'.repeat(length - new URL(start).href.length)
}

describe('an address that grows when it is written the way a request carries it', () => {
  it('is taken up to 8192 characters of that', () => {
    const url = growingTo(8192)
    expect(url.length).toBeLessThan(8192)
    expect(parseMessage({ ...LATER, url })).toEqual({ ...LATER, url: new URL(url).href })
  })

  it.each([
    ['the address of an offer', { ...OFFER, url: growingTo(8193) }],
    ['the final address of an offer', { ...OFFER, finalUrl: growingTo(8193) }],
    ['the address of a "Download later"', { ...LATER, url: growingTo(8193) }],
    ['the tab of a question', { ...VIDEO, tab: growingTo(8193) }],
    ['a page of a question', { ...VIDEO, pages: [growingTo(8193)] }],
    [
      'a file of a question',
      { ...VIDEO, media: [{ ...VIDEO.media[1], url: growingTo(8193) }], here: 0 }
    ]
  ])('is refused over that: %s', (_name, raw) => {
    expect(parseMessage(raw)).toBeNull()
  })

  it('is no page over that, and the download is still good', () => {
    const referrer = growingTo(8193)
    expect(parseMessage({ ...OFFER, referrer })).toEqual({ ...OFFER, referrer: null })
  })
})

describe('an offer', () => {
  it('comes back as it was sent when it is well formed', () => {
    expect(parseMessage(OFFER)).toEqual(OFFER)
  })

  it('comes back with its type in small letters', () => {
    expect(parseMessage({ ...OFFER, mime: 'Application/ZIP' })).toMatchObject({
      mime: 'application/zip'
    })
  })

  it('comes back with its addresses the way a request carries them', () => {
    expect(
      parseMessage({ ...OFFER, url: 'HTTPS://Page.Test/get', finalUrl: 'https://CDN.test:443/a b' })
    ).toMatchObject({ url: 'https://page.test/get', finalUrl: 'https://cdn.test/a%20b' })
  })

  it('comes back with nothing it was not asked for', () => {
    expect(parseMessage({ ...OFFER, extra: 1, headers: { Cookie: 'x' } })).toEqual(OFFER)
  })

  it.each([
    ['a page that is no web address', 'about:blank'],
    ['a page on this computer', 'file:///C:/x.html'],
    ['a page that is a script', 'javascript:alert(1)'],
    ['a page that is not an address', 'page'],
    ['an empty page', ''],
    ['a page that is not text', 5],
    ['a page with a line break in it', 'https://page.test/\r\nX: 1'],
    ['a page too long to be one', addressOf(8193)]
  ])('comes back without a page when it names %s', (_name, referrer) => {
    expect(parseMessage({ ...OFFER, referrer })).toEqual({ ...OFFER, referrer: null })
  })

  it.each([
    ['no type, size or page', { mime: null, totalBytes: null, referrer: null }],
    ['an empty file', { totalBytes: 0 }],
    ['the first offer id', { offerId: 0 }],
    ['no cookie and no browser name', { cookie: '', userAgent: '' }],
    ['the longest address', { finalUrl: addressOf(8192) }],
    ['the longest file name', { fileName: 'x'.repeat(512) }],
    ['the longest cookie', { cookie: 'x'.repeat(65536) }],
    ['the longest browser name', { userAgent: 'x'.repeat(1024) }],
    ['the longest type', { mime: 'x'.repeat(200) }]
  ])('is taken with %s', (_name, over) => {
    expect(parseMessage({ ...OFFER, ...over })).toEqual({ ...OFFER, ...over })
  })

  it.each([
    ['an ftp address', { url: 'ftp://x/f' }],
    ['a script for an address', { url: 'javascript:1' }],
    ['an address of 8193 characters', { url: addressOf(8193) }],
    ['a final address that is ftp', { finalUrl: 'ftp://x/f' }],
    ['a final address that is a blob', { finalUrl: 'blob:https://x/1' }],
    ['a final address of 8193 characters', { finalUrl: addressOf(8193) }],
    ['a final address with a line break in it', { finalUrl: 'https://cdn.test/a\r\nX: 1' }],
    ['an empty final address', { finalUrl: '' }],
    ['no final address', { finalUrl: undefined }],
    ['a cookie holding a line break', { cookie: 'sid=1\r\nX-Evil: 1' }],
    ['a cookie holding a null character', { cookie: 'sid=\u0000' }],
    ['a cookie of 65537 characters', { cookie: 'x'.repeat(65537) }],
    ['a cookie that is not text', { cookie: null }],
    ['a browser name holding a line break', { userAgent: 'UA/1\nX-Evil: 1' }],
    ['a browser name of 1025 characters', { userAgent: 'x'.repeat(1025) }],
    ['a file name of 513 characters', { fileName: 'x'.repeat(513) }],
    ['a file name holding a control character', { fileName: 'a\u007f.zip' }],
    ['a file name that is not text', { fileName: 5 }],
    ['a type of 201 characters', { mime: 'x'.repeat(201) }],
    ['a type holding a line break', { mime: 'text/plain\n' }],
    ['a type that is not text', { mime: 5 }],
    ['a size below zero', { totalBytes: -1 }],
    ['a size that is not whole', { totalBytes: 1.5 }],
    ['a size written as text', { totalBytes: '5' }],
    ['a size too big to count', { totalBytes: 2 ** 60 }],
    ['no offer id', { offerId: undefined }],
    ['an offer id below zero', { offerId: -1 }],
    ['an offer id that is not whole', { offerId: 1.5 }],
    ['an offer id written as text', { offerId: '3' }]
  ])('is refused with %s', (_name, over) => {
    expect(parseMessage({ ...OFFER, ...over })).toBeNull()
  })
})

describe('the other messages', () => {
  it.each([
    ['chrome', 'chrome'],
    ['edge', 'edge'],
    ['brave', 'brave'],
    ['other', 'other'],
    ['firefox', 'other'],
    [5, 'other'],
    [undefined, 'other']
  ])('a hello from %j comes back as %s', (browser, name) => {
    expect(parseMessage({ type: 'hello', protocol: 1, browser })).toEqual({
      type: 'hello',
      protocol: 1,
      browser: name
    })
  })

  it.each([[undefined], ['1'], [1.5], [-1]])('a hello with protocol %j is refused', (protocol) => {
    expect(parseMessage({ type: 'hello', protocol, browser: 'edge' })).toBeNull()
  })

  it('a withdraw comes back with its offer id', () => {
    expect(parseMessage({ type: 'withdraw', offerId: 3, extra: 1 })).toEqual({
      type: 'withdraw',
      offerId: 3
    })
  })

  it.each([[undefined], ['3'], [-1], [1.5]])(
    'a withdraw with offer id %j is refused',
    (offerId) => {
      expect(parseMessage({ type: 'withdraw', offerId })).toBeNull()
    }
  )

  it('a "Download later" comes back as it was sent', () => {
    expect(parseMessage({ ...LATER, extra: 1 })).toEqual(LATER)
  })

  it('a "Download later" comes back without a page that is no web address', () => {
    expect(parseMessage({ ...LATER, referrer: 'about:blank' })).toEqual({
      ...LATER,
      referrer: null
    })
  })

  it.each([
    ['an ftp address', { url: 'ftp://x/f' }],
    ['no address', { url: undefined }],
    ['a cookie holding a line break', { cookie: 'a=1\nb=2' }],
    ['a browser name holding a line break', { userAgent: 'UA\r\n' }],
    ['no cookie field', { cookie: undefined }]
  ])('a "Download later" is refused with %s', (_name, over) => {
    expect(parseMessage({ ...LATER, ...over })).toBeNull()
  })

  it('a site comes back with its name in small letters', () => {
    expect(parseMessage({ type: 'site', host: 'Docs.Example.com', capture: false })).toEqual({
      type: 'site',
      host: 'docs.example.com',
      capture: false
    })
  })

  it.each([
    ['a name with a space in it', { host: 'a b' }],
    ['no name', { host: '' }],
    ['a name that is not text', { host: 5 }],
    ['a switch that is not on or off', { capture: 'false' }],
    ['no switch', { capture: undefined }]
  ])('a site is refused with %s', (_name, over) => {
    expect(parseMessage({ type: 'site', host: 'example.com', capture: true, ...over })).toBeNull()
  })

  it.each([
    ['an unknown type', { type: 'shutdown' }],
    ['no type', { offerId: 1 }],
    ['a type that is not text', { type: 5 }],
    ['a list', [OFFER]],
    ['nothing', null],
    ['nothing at all', undefined],
    ['a text', 'offer'],
    ['a number', 5]
  ])('%s is refused', (_name, raw) => {
    expect(parseMessage(raw)).toBeNull()
  })
})

describe("a question about a tab's video", () => {
  const STREAM = VIDEO.media[0]
  const FILE = VIDEO.media[1]
  const COOKIE = VIDEO.login[0]
  /** VIDEO the way it comes back. */
  const CHECKED = {
    ...VIDEO,
    media: [{ ...STREAM, mime: 'application/x-mpegurl' }, FILE],
    login: [{ ...COOKIE, domain: 'video.test', expires: 1798761600 }]
  }

  /** The cookies that are left of these. The message itself has to stand. */
  function loginLeft(login: unknown[], over: Record<string, unknown> = {}): unknown {
    const message = parseMessage({ ...VIDEO, ...over, login })
    expect(message).toMatchObject({ type: 'video', askId: 7 })
    return message?.type === 'video' ? message.login : undefined
  }

  it('comes back with its types and sites in small letters and whole seconds', () => {
    expect(parseMessage(VIDEO)).toEqual(CHECKED)
  })

  it('comes back with nothing it was not asked for, at any depth', () => {
    const raw = {
      ...VIDEO,
      extra: 1,
      media: [{ ...STREAM, headers: { Cookie: 'x' } }, FILE],
      login: [{ ...COOKIE, sameSite: 'lax', storeId: '0' }]
    }
    expect(parseMessage(raw)).toEqual(CHECKED)
  })

  it('comes back with its addresses the way a request carries them', () => {
    expect(
      parseMessage({
        ...VIDEO,
        tab: 'HTTPS://WWW.Video.Test/watch?v=1',
        pages: ['https://EMBED.test:443/p/9'],
        media: [{ ...FILE, url: 'https://CDN.test/a b.mp4', from: 'https://Embed.Test' }],
        here: 0
      })
    ).toMatchObject({
      tab: 'https://www.video.test/watch?v=1',
      pages: ['https://embed.test/p/9'],
      media: [{ url: 'https://cdn.test/a%20b.mp4', from: 'https://embed.test/' }]
    })
  })

  it.each([
    ['no title', { title: '' }],
    ['the longest title', { title: 'x'.repeat(300) }],
    ['one page', { pages: ['https://www.video.test/watch?v=1'] }],
    ['no media', { media: [], here: null }],
    ['20 media', { media: Array(20).fill(FILE), here: 19 }],
    ['the longest type', { media: [{ ...FILE, mime: 'x'.repeat(200) }], here: 0 }],
    ['a file without a type', { media: [{ ...FILE, mime: null }], here: 0 }],
    ['an empty file', { media: [{ ...FILE, totalBytes: 0 }], here: 0 }],
    ['a player that plays a stream', { here: 0 }],
    ['a player that plays no web address', { here: null }],
    ['a player that is one of several', { here: null, player: 'several' }],
    ['the popup asking', { here: null, player: null }],
    ['the first ask id', { askId: 0 }],
    ['no browser name', { userAgent: '' }],
    ['the login switch off', { login: null }],
    ['no cookies', { login: [] }]
  ])('is taken with %s', (_name, over) => {
    expect(parseMessage({ ...VIDEO, ...over })).toEqual({ ...CHECKED, ...over })
  })

  it.each([
    ['no ask id', { askId: undefined }],
    ['an ask id that is not whole', { askId: 1.5 }],
    ['an ask id written as text', { askId: '7' }],
    ['a tab that is ftp', { tab: 'ftp://x/' }],
    ['no tab', { tab: undefined }],
    ['a title with a line break in it', { title: 'My\nclip' }],
    ['a title of 301 characters', { title: 'x'.repeat(301) }],
    ['a title that is not text', { title: null }],
    ['no page', { pages: [] }],
    ['three pages', { pages: ['https://a.test/', 'https://b.test/', 'https://c.test/'] }],
    ['the same page twice', { pages: ['https://a.test/', 'https://a.test/'] }],
    ['the same page written in two ways', { pages: ['https://a.test/', 'https://A.test'] }],
    ['a page of the browser itself', { pages: ['chrome://x'] }],
    ['pages that are no list', { pages: 'https://a.test/' }],
    ['pages that only look like a list', { pages: { 0: 'https://a.test/', length: 1 } }],
    ['21 media', { media: Array(21).fill(FILE) }],
    ['media that are no list', { media: null }],
    ['media that only look like a list', { media: { 1: FILE, length: 2 } }],
    ['a media entry that is nothing', { media: [null, FILE] }],
    ['a media entry that is a list', { media: [[], FILE] }],
    ['a picture among the media', { media: [{ ...STREAM, kind: 'image' }, FILE] }],
    ['a media entry without a kind', { media: [{ ...STREAM, kind: undefined }, FILE] }],
    ['a blob among the media', { media: [{ ...STREAM, url: 'blob:https://x/1' }, FILE] }],
    ['a media type that is not text', { media: [{ ...STREAM, mime: 5 }, FILE] }],
    ['a media type left out', { media: [{ ...STREAM, mime: undefined }, FILE] }],
    ['a media type of 201 characters', { media: [{ ...STREAM, mime: 'x'.repeat(201) }, FILE] }],
    ['a media size below zero', { media: [{ ...STREAM, totalBytes: -1 }, FILE] }],
    ['a media size left out', { media: [{ ...STREAM, totalBytes: undefined }, FILE] }],
    ['a media entry from no web page', { media: [{ ...STREAM, from: 'about:blank' }, FILE] }],
    [
      'a media entry that does not say from where',
      { media: [{ ...STREAM, from: undefined }, FILE] }
    ],
    ['a player that plays nothing in the list', { here: 5 }],
    ['a player right after the last entry', { here: 2 }],
    ['a player of a list without any', { media: [], here: 0 }],
    ['a player before the first entry', { here: -1 }],
    ['a player that is a word every list knows', { here: 'constructor' }],
    ['no word about what the player plays', { here: undefined }],
    ['no word about the player', { player: undefined }],
    ['a word about the player nobody knows', { player: 'many' }],
    ['a word about the player that every object knows', { player: 'constructor' }],
    ['a number of players', { player: 2 }],
    ['a list of words about the player', { player: ['one'] }],
    ['a browser name holding a line break', { userAgent: 'UA 1\nX-Evil: 1' }],
    ['a browser name of 1025 characters', { userAgent: 'x'.repeat(1025) }],
    ['a login that is text', { login: 'x' }],
    ['no word about the login', { login: undefined }],
    ['301 cookies', { login: Array(301).fill(COOKIE) }]
  ])('is refused with %s', (_name, over) => {
    expect(parseMessage({ ...VIDEO, ...over })).toBeNull()
  })

  it.each([
    ['of a site that is not asked about', { domain: 'other.test' }],
    ['of a site whose name only ends the same', { domain: 'deo.test' }],
    ['of a site below the one of the page', { domain: 'a.www.video.test' }],
    ['of the parent alone', { domain: 'video.test', hostOnly: true }],
    ['of everything under an ending', { domain: 'test' }],
    ['with two dots in front of its site', { domain: '..video.test' }],
    ['with a site that is no name', { domain: 'video.test/x' }],
    ['without a site', { domain: '' }],
    ['with a site that is not text', { domain: 5 }],
    ['with a tab in its value', { value: 'a\tb' }],
    ['with a line break in its value', { value: 'a\r\nb' }],
    ['with a value of 4097 characters', { value: 'x'.repeat(4097) }],
    ['with a value that is not text', { value: null }],
    ['without a name', { name: '' }],
    ['with a tab in its name', { name: 'a\tb' }],
    ['with a name of 4097 characters', { name: 'x'.repeat(4097) }],
    ['with a path that starts with no slash', { path: 'x' }],
    ['without a path', { path: '' }],
    ['with a tab in its path', { path: '/\t' }],
    ['with a path of 1025 characters', { path: '/'.padEnd(1025, 'x') }],
    ['that is "yes" secure', { secure: 'yes' }],
    ['that does not say who may read it', { httpOnly: undefined }],
    ['that is 1 host only', { domain: 'www.video.test', hostOnly: 1 }],
    ['that ended before 1970', { expires: -1 }],
    ['that ends at a text', { expires: '1798761600' }],
    ['that never ends', { expires: Infinity }],
    ['that does not say when it ends', { expires: undefined }]
  ])('leaves out a cookie %s, and stands', (_name, over) => {
    expect(loginLeft([{ ...COOKIE, ...over }, COOKIE])).toEqual(CHECKED.login)
  })

  it.each([
    ['of the very site of a page', { domain: 'embed.test', hostOnly: true }],
    ['of the site of the tab', { domain: 'www.video.test' }],
    ['of the very site of the tab', { domain: 'www.video.test', hostOnly: true }],
    ['that goes when the browser closes', { expires: null }],
    ['that ended in 1970', { expires: 0 }],
    ['without a value', { value: '' }],
    ['with the longest name', { name: 'x'.repeat(4096) }],
    ['with the longest value', { value: 'x'.repeat(4096) }],
    ['with the longest path', { path: '/'.padEnd(1024, 'x') }]
  ])('keeps a cookie %s', (_name, over) => {
    expect(loginLeft([{ ...COOKIE, ...over }])).toEqual([{ ...CHECKED.login[0], ...over }])
  })

  it('takes a cookie of the tab when only another page is asked about', () => {
    expect(loginLeft([COOKIE], { pages: ['https://embed.test/p/9'] })).toEqual(CHECKED.login)
  })

  it('takes a cookie of a site with one word for a name from that very site only', () => {
    const over = { tab: 'http://nas/', pages: ['http://nas/'] }
    const own = { ...COOKIE, domain: 'nas', hostOnly: true, expires: null }
    expect(loginLeft([own, { ...own, hostOnly: false }], over)).toEqual([own])
  })

  it('takes the cookies of a site with an underscore in its name, and of the site above it', () => {
    const over = { tab: 'https://my_site.video.test/', pages: ['https://my_site.video.test/'] }
    const own = { ...CHECKED.login[0], domain: 'my_site.video.test', hostOnly: true }
    const below = { ...CHECKED.login[0], domain: 'my_site.video.test' }
    const above = { ...CHECKED.login[0], domain: 'video.test' }
    expect(loginLeft([own, below, above], over)).toEqual([own, below, above])
    // It stands for itself: the login of another site is still another site's.
    expect(loginLeft([{ ...own, domain: 'my-site.video.test' }], over)).toEqual([])
    expect(loginLeft([{ ...own, domain: 'site.video.test', hostOnly: false }], over)).toEqual([])
  })

  it('takes no cookie of a site that is written with other characters than a name has', () => {
    const over = { tab: 'http://[::1]/', pages: ['http://[::1]/'] }
    expect(loginLeft([{ ...COOKIE, domain: '[::1]', hostOnly: true }], over)).toEqual([])
  })

  it('takes no cookie of an ending that carries the dot of a full address behind it', () => {
    const over = { tab: 'https://www.video.test./', pages: ['https://www.video.test./'] }
    expect(loginLeft([{ ...COOKIE, domain: 'test.' }], over)).toEqual([])
  })

  it('takes the name of a site of 253 characters and no longer one', () => {
    const long = `${'a'.repeat(49)}.`.repeat(5)
    for (const [ending, kept] of [
      ['tes', 1],
      ['test', 0]
    ] as const) {
      const address = `https://${long}${ending}/`
      const cookie = { ...COOKIE, domain: `${long}${ending}`, hostOnly: true }
      expect(loginLeft([cookie], { tab: address, pages: [address] })).toHaveLength(kept)
    }
  })

  it('leaves out what is no cookie at all', () => {
    expect(loginLeft([null, 5, 'sid=1', [], [COOKIE], {}, undefined])).toEqual([])
  })

  it('takes 300 cookies', () => {
    expect(loginLeft(Array(300).fill(COOKIE))).toHaveLength(300)
  })

  it('takes no field from the prototype a message names for itself', () => {
    const hidden = JSON.stringify(VIDEO)
    const raw: unknown = JSON.parse(`{"type":"video","__proto__":${hidden}}`)
    expect(parseMessage(raw)).toBeNull()
    const cookie: unknown = JSON.parse(`{"__proto__":${JSON.stringify(COOKIE)}}`)
    expect(loginLeft([cookie])).toEqual([])
  })
})

describe('the row chosen from the list', () => {
  const PICK = { type: 'videoPick', askId: 3, choice: 0, cookie: 'a=b' }

  it('comes back as it was sent, and with nothing else', () => {
    expect(parseMessage(PICK)).toEqual(PICK)
    expect(parseMessage({ ...PICK, extra: 1 })).toEqual(PICK)
  })

  it.each([
    ['no cookie', { cookie: '' }],
    ['the longest cookie', { cookie: 'x'.repeat(65536) }]
  ])('is taken with %s', (_name, over) => {
    expect(parseMessage({ ...PICK, ...over })).toEqual({ ...PICK, ...over })
  })

  it.each([
    ['a row before the first', { choice: -1 }],
    ['a row written as text', { choice: '0' }],
    ['no row', { choice: undefined }],
    ['a cookie holding a line break', { cookie: 'a=b\r\nX-Evil: 1' }],
    ['a cookie of 65537 characters', { cookie: 'x'.repeat(65537) }],
    ['a cookie that is not text', { cookie: null }],
    ['no ask id', { askId: undefined }],
    ['an ask id below zero', { askId: -1 }]
  ])('is refused with %s', (_name, over) => {
    expect(parseMessage({ ...PICK, ...over })).toBeNull()
  })
})

describe('askOf', () => {
  it('reads what a refused message was about', () => {
    expect(askOf({ type: 'video', askId: 7, tab: 5 })).toEqual({ type: 'video', askId: 7 })
    expect(askOf({ type: 'videoPick', askId: 3 })).toEqual({ type: 'videoPick', askId: 3 })
  })

  it.each([
    ['another message', { type: 'offer', askId: 3 }],
    ['a question whose id is text', { type: 'video', askId: 'x' }],
    ['a question without an id', { type: 'video' }],
    ['a choice whose id is not a whole number from 0', { type: 'videoPick', askId: -1 }],
    ['a list', [{ type: 'video', askId: 7 }]],
    ['nothing', null]
  ])('reads nothing from %s', (_name, raw) => {
    expect(askOf(raw)).toBeNull()
  })
})

describe('offerIdOf', () => {
  it('reads the id of an offer that is refused for something else', () => {
    expect(offerIdOf({ type: 'offer', offerId: 4, cookie: 'a\r\nb' })).toBe(4)
  })

  it.each([
    ['another message', { type: 'withdraw', offerId: 4 }],
    ['an offer without an id', { type: 'offer' }],
    ['an offer whose id is not a whole number from 0', { type: 'offer', offerId: -1 }],
    ['an offer whose id is text', { type: 'offer', offerId: '4' }],
    ['a list', [{ type: 'offer', offerId: 4 }]],
    ['nothing', null]
  ])('reads nothing from %s', (_name, raw) => {
    expect(offerIdOf(raw)).toBeNull()
  })
})
