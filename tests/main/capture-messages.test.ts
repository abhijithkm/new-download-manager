import { offerIdOf, parseMessage } from '../../src/main/capture/messages'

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

/** A web address of exactly this many characters. */
function addressOf(length: number): string {
  const start = 'https://cdn.test/'
  return start + 'x'.repeat(length - start.length)
}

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
