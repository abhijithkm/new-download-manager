import type { LinkStatus } from '../../../src/extension/decide'
import type { MediaNote, TabState } from '../../../src/extension/tab-media'
import {
  createVideoFlow,
  siteCookie,
  type AskedFrom,
  type TabInfo,
  type VideoFlow,
  type VideoList
} from '../../../src/extension/video'
import { parseMessage } from '../../../src/main/capture/messages'
import {
  MAX_FRAME_BYTES,
  type CaptureRules,
  type ExtensionMessage,
  type SniffedMedia,
  type VideoRow
} from '../../../src/shared/capture'

type Cookie = chrome.cookies.Cookie
type VideoMessage = Extract<ExtensionMessage, { type: 'video' }>

const TAB: TabInfo = { id: 5, url: 'https://www.video.test/watch?v=1', title: 'My clip' }
const TAB_URL = 'https://www.video.test/watch?v=1'
const EMBED = 'https://embed.test/p/9'
const RULES: CaptureRules = { capture: true, blockedTypes: [], minBytes: null, offSites: [] }
const STREAM: MediaNote = {
  kind: 'stream',
  url: 'https://cdn.test/hls/master.m3u8?token=1',
  mime: 'application/x-mpegurl',
  totalBytes: null,
  frameId: 0,
  initiator: 'https://www.video.test',
  after: 0
}
const FILE: MediaNote = {
  kind: 'file',
  url: 'https://cdn.test/v/clip.mp4',
  mime: 'video/mp4',
  totalBytes: 5242880,
  frameId: 3,
  initiator: 'https://frames.test',
  after: 0
}
/** The button in the page itself, over a player that plays no web address. */
const TOP: AskedFrom = { frameId: 0, frameUrl: TAB_URL, src: null, player: 'one' }
const ROWS: VideoRow[] = [
  { line: '1080p · MP4', media: null },
  { line: "This player's file · 5 MB", media: 1 },
  { line: 'A place the ask did not have', media: 7 }
]

const NOT_RUNNING = 'Download Manager is not running'
const NO_ANSWER = 'Download Manager did not answer'
const TOO_OLD = 'This version of Download Manager cannot download video. Update the app.'
const NO_VIDEO = 'No video found on this page'
const PROTECTED = "Protected video, can't download"
const OUT_OF_DATE = 'That list is out of date. Press the button again.'
const NEEDS_LOGIN = 'This video needs a login'
const LOGIN_HINT = 'Switch on "Use my login on this site" in the extension\'s popup and try again.'
const EMBED_HINT =
  'Open embed.test in a tab, switch on "Use my login on this site" in the extension\'s popup there, and try again.'

function refusal(message: string, over: Partial<VideoList> = {}): unknown {
  return { ok: false, message, protected: false, hint: null, ...over }
}

function cookie(over: Partial<Cookie> = {}): Cookie {
  return {
    domain: '.video.test',
    hostOnly: false,
    path: '/',
    secure: true,
    httpOnly: true,
    session: false,
    expirationDate: 1798761600.7,
    name: 'sid',
    value: 'a=b',
    ...over
  }
}

/** A web address of exactly this many characters. */
function addressOf(length: number, start = 'https://long.test/'): string {
  return start + 'x'.repeat(length - start.length)
}

interface Rig {
  flow: VideoFlow
  status: LinkStatus
  rules: CaptureRules | null
  video: boolean
  /** false: the port has gone and nobody has heard of it yet. */
  portOpen: boolean
  /** What went to the app. */
  sent: ExtensionMessage[]
  state: TabState
  /** The calls of media.player. */
  players: unknown[][]
  /** The browser's cookies, by the address they are asked for. */
  cookies: Record<string, Cookie[]>
  cookiesAskedFor: string[]
  sites: string[]
}

function rig(firstAskId?: number): Rig {
  const r: Rig = {
    flow: undefined as unknown as VideoFlow,
    status: 'connected',
    rules: RULES,
    video: true,
    portOpen: true,
    sent: [],
    state: { address: TAB_URL, changes: 0, notes: [], players: {}, protectedFrames: [] },
    players: [],
    cookies: {},
    cookiesAskedFor: [],
    sites: []
  }
  r.flow = createVideoFlow({
    link: {
      status: () => r.status,
      rules: () => r.rules,
      video: () => r.status === 'connected' && r.video,
      send: (message) => {
        if (r.status !== 'connected' || !r.portOpen) return false
        // The app refuses a message as a whole when one part of it is out of bounds, and a
        // frame that is too big ends the connection: every message of every test is checked.
        const json = JSON.stringify(message)
        expect(Buffer.byteLength(json)).toBeLessThanOrEqual(MAX_FRAME_BYTES)
        expect(parseMessage(JSON.parse(json))).toEqual(message)
        r.sent.push(message)
        return true
      }
    },
    media: {
      read: async () => structuredClone(r.state),
      player: async (...call) => void r.players.push(call)
    },
    cookiesFor: async (address) => {
      r.cookiesAskedFor.push(address)
      return r.cookies[address] ?? []
    },
    loginSites: async () => r.sites,
    userAgent: 'UA 1',
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    firstAskId
  })
  return r
}

/** Lets what waits on an answer of the browser run. Timers are fake, so nothing here waits on one. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

/** Asks, and gives back the message that went out and the answer to come. */
async function asked(
  r: Rig,
  from: AskedFrom = TOP,
  tab: TabInfo = TAB
): Promise<{ message: VideoMessage; answer: Promise<VideoList> }> {
  const before = r.sent.length
  const answer = r.flow.find(tab, from)
  await flush()
  const message = r.sent[before]
  if (message?.type !== 'video') throw new Error('no question went out')
  return { message, answer }
}

/** Asks, and the app answers with ROWS. Gives back the number of the ask. */
async function listed(r: Rig, from: AskedFrom = TOP, tab: TabInfo = TAB): Promise<number> {
  const { message, answer } = await asked(r, from, tab)
  const { askId } = message
  r.flow.app({ type: 'videoOffer', askId, title: 'My clip', rows: ROWS, preferred: 0 })
  expect(await answer).toMatchObject({ ok: true, askId })
  return askId
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('siteCookie', () => {
  it("gives a browser's cookie as the app takes it", () => {
    expect(siteCookie(cookie())).toEqual({
      domain: 'video.test',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: true,
      expires: 1798761600,
      name: 'sid',
      value: 'a=b'
    })
  })

  it('names no end for a cookie that goes when the browser closes', () => {
    const session = cookie({ session: true })
    delete session.expirationDate
    expect(siteCookie(session).expires).toBeNull()
  })
})

describe('whether the button may show', () => {
  it('is yes on a site the app captures from, and the frame is noted', async () => {
    const r = rig()
    expect(await r.flow.here(TAB, 0, TAB_URL)).toEqual({ button: true })
    expect(r.players).toEqual([[5, 0, TAB_URL]])
  })

  it.each<[string, (r: Rig) => void, Partial<TabInfo>]>([
    ['without the app', (r) => (r.status = 'app-not-running'), {}],
    ['with an app that has no video', (r) => (r.video = false), {}],
    ['with capture switched off', (r) => (r.rules = { ...RULES, capture: false }), {}],
    ['on a site switched off', (r) => (r.rules = { ...RULES, offSites: ['www.video.test'] }), {}],
    ['before the rules are there', (r) => (r.rules = null), {}],
    ["on the browser's own pages", () => undefined, { url: 'chrome://extensions' }],
    ['in a tab the browser does not name', () => undefined, { url: null }],
    ['in a tab with an address too long to send', () => undefined, { url: addressOf(9000) }]
  ])('is no %s, and the frame is noted all the same', async (_name, change, tab) => {
    const r = rig()
    change(r)
    expect(await r.flow.here({ ...TAB, ...tab }, 3, EMBED)).toEqual({ button: false })
    expect(r.players).toEqual([[5, 3, EMBED]])
  })

  it.each<[string, string | null]>([
    ['is no web address', 'about:blank'],
    ['is too long', addressOf(8193)],
    ['is not known', null]
  ])('hands on no address of a frame that %s', async (_name, frameUrl) => {
    const r = rig()
    await r.flow.here(TAB, 3, frameUrl)
    expect(r.players).toEqual([[5, 3, null]])
  })
})

describe('the question about a tab', () => {
  it('names the page and what the tab was answered, the streams first', async () => {
    const r = rig()
    r.state.notes = [FILE, STREAM]
    r.state.players = { 3: EMBED }
    const { message } = await asked(r)
    expect(message).toEqual({
      type: 'video',
      askId: 1,
      tab: TAB_URL,
      title: 'My clip',
      pages: [TAB_URL],
      media: [
        {
          kind: 'stream',
          url: STREAM.url,
          mime: 'application/x-mpegurl',
          totalBytes: null,
          from: TAB_URL
        },
        { kind: 'file', url: FILE.url, mime: 'video/mp4', totalBytes: 5242880, from: EMBED }
      ],
      here: null,
      player: 'one',
      userAgent: 'UA 1',
      login: null
    })
  })

  it.each<[string, AskedFrom, string | null]>([
    ['the only one', TOP, 'one'],
    ['one of several', { ...TOP, player: 'several' }, 'several'],
    ['none, for the popup', 'popup', null]
  ])('says that the clicked player is %s', async (_name, from, player) => {
    expect((await asked(rig(), from)).message.player).toBe(player)
  })

  it.each<[string, Partial<MediaNote>, string | null]>([
    ['the site that asked, when its frame has no player', {}, 'https://frames.test/'],
    ['nobody, when that is not known either', { initiator: null }, null]
  ])('says a file came from %s', async (_name, over, from) => {
    const r = rig()
    r.state.notes = [{ ...FILE, ...over }]
    expect((await asked(r)).message.media[0].from).toBe(from)
  })

  it('counts up, also from another first number', async () => {
    const r = rig()
    expect((await asked(r)).message.askId).toBe(1)
    expect((await asked(r)).message.askId).toBe(2)
    expect((await asked(rig(1798000000000))).message.askId).toBe(1798000000000)
  })

  it.each<[string, AskedFrom, string[]]>([
    ['the top frame', TOP, [TAB_URL]],
    ['the top frame under an older address', { ...TOP, frameUrl: EMBED }, [TAB_URL]],
    ['a frame', { frameId: 3, frameUrl: EMBED, src: null, player: 'one' }, [EMBED, TAB_URL]],
    [
      'a frame without a web address',
      { frameId: 3, frameUrl: 'about:blank', src: null, player: 'one' },
      [TAB_URL]
    ],
    ['a frame nobody names', { frameId: 3, frameUrl: null, src: null, player: 'one' }, [TAB_URL]],
    [
      "a frame at the tab's address",
      { frameId: 3, frameUrl: TAB_URL, src: null, player: 'one' },
      [TAB_URL]
    ],
    ['the popup', 'popup', [TAB_URL, EMBED]]
  ])('from %s names the right pages', async (_name, from, pages) => {
    const r = rig()
    r.state.players = { 7: 'https://other.test/7', 3: EMBED, 0: TAB_URL }
    expect((await asked(r, from)).message.pages).toEqual(pages)
  })

  it('never names a page twice, also not in two ways of writing it', async () => {
    const tab = { ...TAB, url: 'https://WWW.video.test:443/a/../watch?v=1' }
    const r = rig()
    const inFrame = await asked(r, { frameId: 3, frameUrl: TAB_URL, src: null, player: 'one' }, tab)
    expect(inFrame.message).toMatchObject({ tab: TAB_URL, pages: [TAB_URL] })
    r.state.players = { 3: TAB_URL }
    expect((await asked(r, 'popup', tab)).message.pages).toEqual([TAB_URL])
  })

  it.each<[string, string, string]>([
    ['control characters become spaces', 'A\tB\u0000C\u007f', 'A B C '],
    ['only so much of a long one is sent', 'x'.repeat(400), 'x'.repeat(300)]
  ])('in the title %s', async (_name, title, sent) => {
    expect((await asked(rig(), TOP, { ...TAB, title })).message.title).toBe(sent)
  })

  it('holds no address that is too long', async () => {
    const r = rig()
    r.state.notes = [
      { ...STREAM, url: addressOf(9000) },
      { ...STREAM, frameId: 3 },
      { ...FILE, frameId: 3, initiator: null }
    ]
    r.state.players = { 3: addressOf(9000) }
    const from: AskedFrom = {
      frameId: 3,
      frameUrl: addressOf(9000),
      src: addressOf(9000),
      player: 'one'
    }
    const { message } = await asked(r, from)
    expect(message.pages).toEqual([TAB_URL])
    expect(message.media.map((one) => [one.kind, one.from])).toEqual([
      ['stream', 'https://www.video.test/'],
      ['file', null]
    ])
    expect(message.here).toBeNull()
    expect((await asked(r, 'popup')).message.pages).toEqual([TAB_URL])
  })

  it('counts the length of an address as a request carries it', async () => {
    const r = rig()
    // Each of these characters takes nine in the address of a request.
    const url = `https://long.test/${'ก'.repeat(1000)}`
    r.state.notes = [{ ...FILE, url }]
    r.state.players = { 3: url }
    const { message } = await asked(r, { frameId: 3, frameUrl: url, src: url, player: 'one' })
    expect(message).toMatchObject({ pages: [TAB_URL], media: [], here: null })
  })

  const longest = (n: number): string => addressOf(8192, `https://long.test/${n}?`)
  it.each<[string, (n: number) => string, number]>([
    ['the longest addresses', longest, 20],
    // A "\" after the "?" stays as it is in an address, and takes two bytes in a message.
    ['addresses that grow in a message', (n) => `https://long.test/${n}?${'\\'.repeat(8000)}`, 1]
  ])('fits into one frame with %s everywhere', async (_name, address, count) => {
    const r = rig()
    r.state.notes = Array.from({ length: 20 }, (_, n) => ({
      ...(n < 8 ? STREAM : FILE),
      url: address(n),
      mime: `video/${'"'.repeat(194)}`,
      frameId: 1 + (n % 10)
    }))
    r.state.players = Object.fromEntries(
      Array.from({ length: 10 }, (_, n) => [n + 1, address(100 + n)])
    )
    r.sites = ['long.test']
    const cookies = (page: number): Cookie[] =>
      Array.from({ length: 200 }, (_, n) =>
        cookie({ domain: '.long.test', name: `c${page}-${n}`, value: '"'.repeat(4000) })
      )
    r.cookies = { [longest(200)]: cookies(200), [longest(201)]: cookies(201) }
    const tab = { ...TAB, url: longest(200), title: '"'.repeat(400) }
    const from: AskedFrom = { frameId: 1, frameUrl: longest(201), src: longest(202), player: 'one' }
    const { message } = await asked(r, from, tab)
    // The size is looked at where the message goes out, in rig().
    expect(message).toMatchObject({ pages: [longest(201), longest(200)], here: 0 })
    expect(message.media).toHaveLength(count)
    expect(message.login?.length).toBeGreaterThan(50)
  })
})

describe("what the button's own player plays", () => {
  function playing(src: string | null, frameId = 0, frameUrl: string | null = TAB_URL): AskedFrom {
    return { frameId, frameUrl, src, player: 'one' }
  }

  it.each<[string, string | null, number | null]>([
    ['a file the tab was answered', FILE.url, 1],
    ['the same with a time after the #', `${FILE.url}#t=5`, 1],
    ['a stream the tab was answered', STREAM.url, 0],
    ['the same stream with a time after the #', `${STREAM.url}#t=5`, 0],
    ['nothing with a web address', null, null],
    ['something that is no web address', 'blob:https://www.video.test/1', null]
  ])('is found when it plays %s', async (_name, src, here) => {
    const r = rig()
    r.state.notes = [STREAM, FILE]
    const { message } = await asked(r, playing(src))
    expect(message.here).toBe(here)
    expect(message.media.map((one) => one.url)).toEqual([STREAM.url, FILE.url])
  })

  it('is a file, also when a stream differs from it only after the "?"', async () => {
    const r = rig()
    r.state.notes = [
      { ...STREAM, url: 'https://cdn.test/play?type=hls' },
      { ...FILE, url: 'https://cdn.test/play?id=3' }
    ]
    expect((await asked(r, playing('https://cdn.test/play?id=3'))).message.here).toBe(1)
  })

  it.each<[string, string, SniffedMedia['kind']]>([
    ['a list of the one kind', 'https://cdn.test/9/index.m3u8?t=1', 'stream'],
    ['a list of the other kind, in capitals', 'https://cdn.test/9/MANIFEST.MPD', 'stream'],
    // Such an address can also name another video: the player's own is sure to name its own.
    [
      'a stream that differs from a noted one after the "?"',
      'https://cdn.test/hls/master.m3u8?token=2',
      'stream'
    ],
    ['the same at an address without an ending', 'https://cdn.test/play?id=2', 'stream'],
    ['a file whose address only names a list', 'https://cdn.test/own.mp4?of=a.m3u8', 'file']
  ])('goes out first, as what it is, when it was never noted: %s', async (_name, src, kind) => {
    const r = rig()
    const play = { ...STREAM, url: 'https://cdn.test/play?id=1' }
    r.state.notes = [STREAM, play, FILE]
    // What follows the "#" is no part of what is asked for.
    const { message } = await asked(r, playing(`${src}#t=5`, 3, EMBED))
    expect(message.here).toBe(0)
    expect(message.media[0]).toEqual({ kind, url: src, mime: null, totalBytes: null, from: EMBED })
    expect(message.media.slice(1).map((one) => one.url)).toEqual([STREAM.url, play.url, FILE.url])
  })

  it.each<[string, AskedFrom, string[], number | null]>([
    [
      'of a player that plays the last',
      playing('https://cdn.test/f7old.m3u8', 7, EMBED),
      ['f7old', 'f7new', 'f3new', 'f3old'],
      0
    ],
    [
      'of a player in the frame that came second',
      playing(null, 7, EMBED),
      ['f7new', 'f7old', 'f3new', 'f3old'],
      null
    ],
    [
      'of a player in the frame that came first',
      playing(null, 3, EMBED),
      ['f3new', 'f3old', 'f7new', 'f7old'],
      null
    ],
    [
      'of a player in a frame without any',
      playing(null),
      ['f3new', 'f3old', 'f7new', 'f7old'],
      null
    ],
    ['of the popup', 'popup', ['f3new', 'f3old', 'f7new', 'f7old'], null]
  ])('puts the streams in the order %s', async (_name, from, names, here) => {
    const r = rig()
    const note = (name: string, frameId: number, after: number): MediaNote => ({
      ...STREAM,
      url: `https://cdn.test/${name}.m3u8`,
      frameId,
      after
    })
    const files = [FILE, { ...FILE, url: 'https://cdn.test/v/new.mp4', frameId: 7, after: 1 }]
    r.state.changes = 1
    r.state.notes = [
      note('f3old', 3, 0),
      files[0],
      note('f3new', 3, 1),
      note('f7old', 7, 0),
      files[1],
      note('f7new', 7, 1)
    ]
    const { message } = await asked(r, from)
    expect(message.media.map((one) => one.url)).toEqual([
      ...names.map((name) => `https://cdn.test/${name}.m3u8`),
      ...files.map((file) => file.url)
    ])
    expect(message.here).toBe(here)
  })

  // A quality's own list, loaded after the address changed, must not go without its main list.
  it.each<[string, AskedFrom, string]>([
    ['the popup', 'popup', 'new1 old3 new2 new7 old3b old7 old7b'],
    ['a player in no frame of theirs', playing(null), 'new1 old3 new2 new7 old3b old7 old7b'],
    ['a player in the one frame', playing(null, 3, EMBED), 'new1 old3 new2 old3b new7 old7 old7b'],
    ['a player in the other', playing(null, 7, EMBED), 'new7 old7 old7b new1 new2 old3 old3b'],
    [
      'a player that plays a file',
      playing(FILE.url, 3, EMBED),
      'new1 old3 new2 old3b new7 old7 old7b'
    ],
    [
      'a player that plays a new one itself',
      playing('https://cdn.test/new2.m3u8', 3, EMBED),
      'new2 new1 old3 old3b new7 old7 old7b'
    ],
    [
      'a player that plays an old one itself',
      playing('https://cdn.test/old3b.m3u8', 3, EMBED),
      'old3b new1 new2 old3 new7 old7 old7b'
    ]
  ])('puts the first old stream behind the first new one, for %s', async (_name, from, names) => {
    const r = rig()
    const notes = ['old3', 'old3b', 'old7', 'new1', 'new2', 'old7b', 'new7']
    r.state.changes = 1
    r.state.notes = [
      ...notes.map((name) => ({
        ...STREAM,
        url: `https://cdn.test/${name}.m3u8`,
        frameId: name.includes('7') ? 7 : 3,
        after: name.startsWith('new') ? 1 : 0
      })),
      FILE
    ]
    const { message } = await asked(r, from)
    const sent = message.media.filter((one) => one.kind === 'stream')
    expect(sent.map((one) => /(\w+)\.m3u8/.exec(one.url)?.[1]).join(' ')).toBe(names)
  })

  // A name holds the frame, a letter in the order first seen, and the change it was seen after.
  it.each<[string, AskedFrom, string, string]>([
    ['the popup', 'popup', '3a0 3b0 7c1 3d1 7e2 7f2', '7e2 7c1 7f2 3d1 3a0 3b0'],
    ['a frame with two', playing(null, 3, EMBED), '3a0 3b0 7c1 3d1 7e2', '3d1 3a0 3b0 7e2 7c1'],
    ['a frame with three', playing(null, 7, EMBED), '7a0 7b1 7c1 7d3 7e3', '7d3 7b1 7e3 7c1 7a0'],
    ['a tab whose last change brought none', 'popup', '3a0 3b0 3c1 3d1', '3c1 3a0 3d1 3b0'],
    [
      'a player that plays the oldest itself',
      playing('https://cdn.test/3a0.m3u8', 3, EMBED),
      '3a0 3b0 3c1 3d2 3e2',
      '3a0 3d2 3e2 3c1 3b0'
    ]
  ])('puts the newest first and the start of those before second: %s', async (...given) => {
    const [, from, noted, sent] = given
    const r = rig()
    r.state.changes = 3
    r.state.notes = noted.split(' ').map((name) => ({
      ...STREAM,
      url: `https://cdn.test/${name}.m3u8`,
      frameId: Number(name[0]),
      after: Number(name[2])
    }))
    const { message } = await asked(r, from)
    expect(message.media.map(({ url }) => /(\w+)\.m3u8/.exec(url)?.[1]).join(' ')).toBe(sent)
  })

  it('leaves the order when no stream of the same frame is old', async () => {
    const r = rig()
    r.state.changes = 1
    r.state.notes = [
      { ...STREAM, url: 'https://cdn.test/advert.m3u8', frameId: 3 },
      { ...STREAM, url: 'https://cdn.test/a.m3u8', frameId: 7, after: 1 },
      { ...STREAM, url: 'https://cdn.test/b.m3u8', frameId: 7, after: 1 }
    ]
    const { message } = await asked(r, playing(null, 7, EMBED))
    expect(message.media.map((one) => one.url)).toEqual([
      'https://cdn.test/a.m3u8',
      'https://cdn.test/b.m3u8',
      'https://cdn.test/advert.m3u8'
    ])
  })

  it.each<[string, AskedFrom, string]>([
    ['the page', playing('https://cdn.test/own.mp4'), TAB_URL],
    ['a frame', playing('https://cdn.test/own.mp4', 3, EMBED), EMBED],
    [
      'a frame without a web address',
      playing('https://cdn.test/own.mp4', 3, 'about:blank'),
      TAB_URL
    ]
  ])('comes first when the tab was never answered it, in %s', async (_name, from, page) => {
    const r = rig()
    r.state.notes = [STREAM, FILE]
    const { message } = await asked(r, from)
    expect(message.here).toBe(0)
    expect(message.media[0]).toEqual({
      kind: 'file',
      url: 'https://cdn.test/own.mp4',
      mime: null,
      totalBytes: null,
      from: page
    })
    expect(message.media.slice(1).map((one) => one.url)).toEqual([STREAM.url, FILE.url])
  })

  /** As many notes as given of each kind, each with an address of its own. */
  function notes(streams: number, files: number): MediaNote[] {
    return [
      ...Array.from({ length: streams }, (_, n) => ({
        ...STREAM,
        url: `https://cdn.test/${n}.m3u8`
      })),
      ...Array.from({ length: files }, (_, n) => ({ ...FILE, url: `https://cdn.test/${n}.mp4` }))
    ]
  }

  it('takes the place of the last of a full list', async () => {
    const r = rig()
    r.state.notes = notes(8, 12)
    const { message } = await asked(r, playing('https://cdn.test/own.mp4'))
    expect(message.here).toBe(0)
    expect(message.media).toHaveLength(20)
    expect(message.media[0].url).toBe('https://cdn.test/own.mp4')
    expect(message.media.at(-1)?.url).toBe('https://cdn.test/10.mp4')
  })

  it('is still named when it is the one too many of the notes', async () => {
    const r = rig()
    r.state.notes = notes(9, 12)
    const { message } = await asked(r, playing('https://cdn.test/11.mp4'))
    expect(message.here).toBe(0)
    expect(message.media).toHaveLength(20)
    expect(message.media[0].url).toBe('https://cdn.test/11.mp4')
  })
})

describe('the login', () => {
  const HOST_ONLY = cookie({ domain: 'www.video.test', hostOnly: true, name: 'own' })
  const FROM_EMBED: AskedFrom = { frameId: 3, frameUrl: EMBED, src: null, player: 'one' }

  it('is every cookie of the page, when its site is on the list', async () => {
    const r = rig()
    r.sites = ['www.video.test']
    r.cookies = { [TAB_URL]: [cookie(), HOST_ONLY] }
    const { message } = await asked(r, FROM_EMBED)
    expect(message.login).toEqual([siteCookie(cookie()), siteCookie(HOST_ONLY)])
    expect(r.cookiesAskedFor).toEqual([TAB_URL])
  })

  it("is only the frame's, when only the frame's site is on the list", async () => {
    const r = rig()
    r.sites = ['embed.test']
    const embed = cookie({ domain: 'embed.test', hostOnly: true })
    r.cookies = { [TAB_URL]: [cookie()], [EMBED]: [embed] }
    expect((await asked(r, FROM_EMBED)).message.login).toEqual([siteCookie(embed)])
    expect(r.cookiesAskedFor).toEqual([EMBED])
  })

  it.each<[string, string[]]>([
    ['nothing', []],
    ['only other sites', ['video.test', 'cdn.test']]
  ])('is not read with %s on the list', async (_name, sites) => {
    const r = rig()
    r.sites = sites
    r.state.notes = [STREAM, FILE]
    expect((await asked(r)).message.login).toBeNull()
    expect(r.cookiesAskedFor).toEqual([])
  })

  it('names a cookie once that two pages get', async () => {
    const frame = 'https://www.video.test/frame'
    const r = rig()
    r.sites = ['www.video.test']
    const wide = cookie({ domain: '.www.video.test' })
    // The browser holds this one apart from the one before: it has no dot in front.
    const own = cookie({ domain: 'www.video.test', hostOnly: true })
    const deep = cookie({ path: '/frame' })
    const other = cookie({ name: 'other' })
    r.cookies = { [frame]: [cookie(), wide, own, deep], [TAB_URL]: [other, own, wide, cookie()] }
    const { message } = await asked(r, { frameId: 3, frameUrl: frame, src: null, player: 'one' })
    expect(message.login).toEqual([cookie(), wide, own, deep, other].map(siteCookie))
  })

  it('is cut to 300 cookies', async () => {
    const r = rig()
    r.sites = ['www.video.test']
    r.cookies = { [TAB_URL]: Array.from({ length: 400 }, (_, n) => cookie({ name: `c${n}` })) }
    const { message } = await asked(r)
    expect(message.login).toHaveLength(300)
    expect(message.login?.at(-1)?.name).toBe('c299')
  })

  it.each<[string, string]>([
    ['plain', 'x'.repeat(4000)],
    // Three bytes each in UTF-8.
    ['other', 'ก'.repeat(4000)]
  ])('is cut to 600000 bytes of %s letters, and not to fewer than fit', async (_name, value) => {
    const r = rig()
    r.sites = ['www.video.test']
    const all = Array.from({ length: 300 }, (_, n) => cookie({ name: `c${n}`, value }))
    r.cookies = { [TAB_URL]: all }
    const login = (await asked(r)).message.login ?? []
    const bytes = (count: number): number =>
      Buffer.byteLength(JSON.stringify(all.slice(0, count).map(siteCookie)))
    expect(login).toEqual(all.slice(0, login.length).map(siteCookie))
    expect(bytes(login.length)).toBeLessThanOrEqual(600000)
    expect(bytes(login.length + 1)).toBeGreaterThan(600000)
  })

  it('is empty when the browser does not give the cookies, and none when the list cannot be read', async () => {
    const r = rig()
    const env = { read: async () => r.state, player: async () => undefined }
    const sent: ExtensionMessage[] = []
    const flowWith = (loginSites: () => Promise<string[]>): VideoFlow =>
      createVideoFlow({
        link: {
          status: () => 'connected',
          rules: () => RULES,
          video: () => true,
          send: (message) => sent.push(message) > 0
        },
        media: env,
        cookiesFor: () => Promise.reject(new Error('no')),
        loginSites,
        userAgent: 'UA 1',
        setTimeout: (cb, ms) => setTimeout(cb, ms),
        clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
      })
    void flowWith(async () => ['www.video.test']).find(TAB, TOP)
    await flush()
    void flowWith(() => Promise.reject(new Error('no'))).find(TAB, TOP)
    await flush()
    expect(sent).toMatchObject([{ login: [] }, { login: null }])
  })
})

describe('what the asker hears', () => {
  it('is the list of the app', async () => {
    const r = rig()
    const { answer } = await asked(r)
    r.flow.app({ type: 'videoOffer', askId: 1, title: 'A clip', rows: ROWS, preferred: 1 })
    expect(await answer).toEqual({
      ok: true,
      askId: 1,
      title: 'A clip',
      lines: ROWS.map((row) => row.line),
      preferred: 1
    })
  })

  it.each<[string, boolean]>([
    ['Video engine could not start', false],
    [PROTECTED, true]
  ])('is the refusal of the app: %s', async (message, isProtected) => {
    const r = rig()
    const { answer } = await asked(r)
    r.flow.app({ type: 'videoNone', askId: 1, message, protected: isProtected })
    expect(await answer).toEqual(refusal(message, { protected: isProtected }))
  })

  const IN_FRAME: AskedFrom = { frameId: 3, frameUrl: EMBED, src: null, player: 'one' }
  const SAME_SITE: AskedFrom = { ...IN_FRAME, frameUrl: 'https://www.video.test/player/1' }

  it.each<[string, AskedFrom, string[], string | null]>([
    ['the switch, for the page itself', TOP, [], LOGIN_HINT],
    ['the switch, for a frame of the same site', SAME_SITE, [], LOGIN_HINT],
    ['the switch, for the popup', 'popup', [], LOGIN_HINT],
    ['the switch, when only another site has it on', TOP, ['embed.test'], LOGIN_HINT],
    ['nothing more, when it is on', TOP, ['www.video.test'], null],
    ['nothing more, when it is on, for the popup', 'popup', ['www.video.test'], null],
    ["the player's own site, for one inside the page", IN_FRAME, [], EMBED_HINT],
    ["the player's site, also when the tab's has it on", IN_FRAME, ['www.video.test'], EMBED_HINT],
    ["nothing more, when the player's site has it on", IN_FRAME, ['embed.test'], null]
  ])('names, for a video that needs a login, %s', async (_name, from, sites, hint) => {
    const r = rig()
    r.sites = sites
    // The popup asks about this frame as well, but after the page.
    r.state.players = { 3: EMBED }
    const { answer } = await asked(r, from)
    r.flow.app({ type: 'videoNone', askId: 1, message: NEEDS_LOGIN, protected: false })
    expect(await answer).toEqual(refusal(NEEDS_LOGIN, { hint }))
  })

  it.each<[string, AskedFrom, string | null]>([
    ['to reload the page, for the button', TOP, 'Reload the page and try again.'],
    ['nothing, for the popup', 'popup', null]
  ])('says, when the app found no video, %s', async (_name, from, hint) => {
    const r = rig()
    const { answer } = await asked(r, from)
    r.flow.app({ type: 'videoNone', askId: 1, message: NO_VIDEO, protected: false })
    expect(await answer).toEqual(refusal(NO_VIDEO, { hint }))
  })

  it('says, when the page has several videos, where the others are listed', async () => {
    const message =
      'This page has several videos. Open the one you want on its own page and press the button there.'
    const r = rig()
    const { answer } = await asked(r)
    r.flow.app({ type: 'videoNone', askId: 1, message, protected: false })
    const hint = '"Find video on this page" in the extension\'s popup lists what it finds here.'
    expect(await answer).toEqual(refusal(message, { hint }))
  })

  it('is each its own answer, in whatever order they come', async () => {
    const r = rig()
    const first = await asked(r)
    const second = await asked(r)
    r.flow.app({ type: 'videoNone', askId: 2, message: 'two', protected: false })
    r.flow.app({ type: 'videoNone', askId: 1, message: 'one', protected: false })
    expect(await first.answer).toMatchObject({ message: 'one' })
    expect(await second.answer).toMatchObject({ message: 'two' })
  })

  it('is that the app did not answer, after 90 seconds, and a later answer changes nothing', async () => {
    const r = rig()
    const { answer } = await asked(r)
    const heard = vi.fn()
    void answer.then(heard)
    await vi.advanceTimersByTimeAsync(89999)
    expect(heard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(heard.mock.calls).toEqual([[refusal(NO_ANSWER)]])
    r.flow.app({ type: 'videoOffer', askId: 1, title: '', rows: ROWS, preferred: 0 })
    await flush()
    expect(heard).toHaveBeenCalledTimes(1)
    expect(await r.flow.pick(1, 0, 5)).toEqual({ ok: false, message: OUT_OF_DATE })
  })

  it.each<[string, (r: Rig) => void, Partial<TabInfo>, string]>([
    ['the app is away', (r) => (r.status = 'app-not-running'), {}, NOT_RUNNING],
    ['the browser is not linked', (r) => (r.status = 'not-linked'), {}, NOT_RUNNING],
    ['the port has just gone', (r) => (r.portOpen = false), {}, NOT_RUNNING],
    ['the app has no video', (r) => (r.video = false), {}, TOO_OLD],
    ['the tab shows a file of this PC', () => undefined, { url: 'file:///C:/a.html' }, NO_VIDEO],
    ['the tab has no address', () => undefined, { url: null }, NO_VIDEO],
    ['the address is too long', () => undefined, { url: addressOf(9000) }, NO_VIDEO],
    [
      'both the tab is no page and the app away',
      (r) => (r.status = 'app-not-running'),
      { url: 'about:blank' },
      NO_VIDEO
    ]
  ])('is why nothing was asked when %s', async (_name, change, tab, message) => {
    const r = rig()
    r.sites = ['www.video.test']
    change(r)
    expect(await r.flow.find({ ...TAB, ...tab }, TOP)).toEqual(refusal(message))
    expect(r.sent).toEqual([])
  })

  it('is, in the popup, that a player of the tab shows protected video', async () => {
    const r = rig()
    r.sites = ['www.video.test']
    r.state.protectedFrames = [3]
    expect(await r.flow.find(TAB, 'popup')).toEqual(refusal(PROTECTED, { protected: true }))
    expect(r.sent).toEqual([])
    expect(r.cookiesAskedFor).toEqual([])
    // Another player of the same tab can be asked about from its own button.
    expect((await asked(r)).message.type).toBe('video')
  })

  it('is that the app is not running, when the link goes while the asker waits', async () => {
    const r = rig()
    const { answer } = await asked(r)
    const heard = vi.fn()
    void answer.then(heard)
    // Other rules, and still connected: nobody is sent away.
    r.flow.linkChanged()
    await flush()
    expect(heard).not.toHaveBeenCalled()
    r.status = 'app-not-running'
    r.flow.linkChanged()
    await flush()
    expect(heard.mock.calls).toEqual([[refusal(NOT_RUNNING)]])
  })
})

describe('a pick', () => {
  it('of a quality goes to the app without any cookie', async () => {
    const r = rig()
    const askId = await listed(r)
    void r.flow.pick(askId, 0, 5)
    await flush()
    expect(r.sent.at(-1)).toEqual({ type: 'videoPick', askId: 1, choice: 0, cookie: '' })
    expect(r.cookiesAskedFor).toEqual([])
  })

  it("of a file goes with the cookies of the file's address, the longer paths first", async () => {
    const r = rig()
    r.state.notes = [STREAM, FILE]
    r.cookies = {
      [FILE.url]: [cookie({ name: 'a', value: '1' }), cookie({ name: 'b', value: '2', path: '/v' })]
    }
    const askId = await listed(r)
    void r.flow.pick(askId, 1, 5)
    await flush()
    expect(r.sent.at(-1)).toEqual({ type: 'videoPick', askId, choice: 1, cookie: 'b=2; a=1' })
    expect(r.cookiesAskedFor).toEqual([FILE.url])
  })

  it.each<[string, MediaNote[], number]>([
    ['that names a place the ask did not have', [STREAM, FILE], 2],
    ['that names a stream', [STREAM, { ...STREAM, url: 'https://cdn.test/2.m3u8' }], 1]
  ])('of a row %s counts as one of a quality', async (_name, notes, choice) => {
    const r = rig()
    r.state.notes = notes
    const askId = await listed(r)
    void r.flow.pick(askId, choice, 5)
    await flush()
    expect(r.sent.at(-1)).toEqual({ type: 'videoPick', askId, choice, cookie: '' })
    expect(r.cookiesAskedFor).toEqual([])
  })

  it.each<[string, Cookie[], string]>([
    // A tab is allowed in a browser's cookie. The app would refuse the whole pick for it.
    [
      'leaves out one the app does not take',
      [cookie({ value: 'a\tb' }), cookie({ name: 'ok', value: '1' })],
      'ok=1'
    ],
    [
      'leaves out all when they are too long together',
      Array.from({ length: 20 }, (_, n) => cookie({ name: `c${n}`, value: 'x'.repeat(4000) })),
      ''
    ]
  ])('of a file %s', async (_name, cookies, header) => {
    const r = rig()
    r.state.notes = [STREAM, FILE]
    r.cookies = { [FILE.url]: cookies }
    const askId = await listed(r)
    void r.flow.pick(askId, 1, 5)
    await flush()
    expect(r.sent.at(-1)).toMatchObject({ type: 'videoPick', cookie: header })
  })

  it.each([
    { ok: true, message: 'Download started' },
    { ok: false, message: 'Server answered with a different file' }
  ])('is answered with what the app says: $message', async (told) => {
    const r = rig()
    const askId = await listed(r)
    const answer = r.flow.pick(askId, 0, 5)
    await flush()
    r.flow.app({ type: 'videoAdded', askId, ...told })
    expect(await answer).toEqual(told)
  })

  it('can be followed by one of another row when the app refused it', async () => {
    const r = rig()
    const askId = await listed(r)
    const answer = r.flow.pick(askId, 0, 5)
    await flush()
    r.flow.app({ type: 'videoAdded', askId, ok: false, message: 'no' })
    await answer
    void r.flow.pick(askId, 2, 5)
    await flush()
    expect(r.sent.at(-1)).toMatchObject({ type: 'videoPick', askId, choice: 2 })
  })

  it('is not taken while another one of the same list waits', async () => {
    const r = rig()
    const askId = await listed(r)
    const first = r.flow.pick(askId, 0, 5)
    // The app would answer it before the first, and names only the list in its answers.
    expect(await r.flow.pick(askId, 1, 5)).toEqual({ ok: false, message: OUT_OF_DATE })
    await flush()
    expect(r.sent.filter((message) => message.type === 'videoPick')).toHaveLength(1)
    r.flow.app({ type: 'videoAdded', askId, ok: true, message: 'Download started' })
    expect(await first).toEqual({ ok: true, message: 'Download started' })
  })

  it('hears after 20 seconds that the app did not answer', async () => {
    const r = rig()
    const askId = await listed(r)
    const heard = vi.fn()
    void r.flow.pick(askId, 0, 5).then(heard)
    await vi.advanceTimersByTimeAsync(19999)
    expect(heard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(heard.mock.calls).toEqual([[{ ok: false, message: NO_ANSWER }]])
  })

  it('ends its list when the app does not answer: a late answer tells no other row anything', async () => {
    const r = rig()
    const askId = await listed(r)
    const first = r.flow.pick(askId, 0, 5)
    await vi.advanceTimersByTimeAsync(20000)
    expect(await first).toEqual({ ok: false, message: NO_ANSWER })
    const sent = r.sent.length
    const second = r.flow.pick(askId, 1, 5)
    await flush()
    // This is about the first row, but it names only the list.
    r.flow.app({ type: 'videoAdded', askId, ok: true, message: 'Download started' })
    expect(await second).toEqual({ ok: false, message: OUT_OF_DATE })
    expect(r.sent).toHaveLength(sent)
  })

  it('hears that the app is not running when nothing can be sent, or when the link goes', async () => {
    const r = rig()
    const askId = await listed(r)
    const waiting = r.flow.pick(askId, 0, 5)
    await flush()
    r.status = 'app-not-running'
    r.flow.linkChanged()
    expect(await waiting).toEqual({ ok: false, message: NOT_RUNNING })
    expect(await r.flow.pick(askId, 0, 5)).toEqual({ ok: false, message: NOT_RUNNING })
  })

  it.each<[string, number, number, number | 'popup']>([
    ['by another tab', 1, 0, 6],
    ['by the popup', 1, 0, 'popup'],
    ['of an ask nobody made', 2, 0, 5],
    ['of a row that is not there', 1, 9, 5],
    ['of a row before the first', 1, -1, 5],
    ['of half a row', 1, 0.5, 5]
  ])('%s gets the words for a list that is out of date', async (_name, askId, choice, by) => {
    const r = rig()
    r.state.notes = [STREAM, FILE]
    await listed(r)
    expect(await r.flow.pick(askId, choice, by)).toEqual({ ok: false, message: OUT_OF_DATE })
    expect(r.sent).toHaveLength(1)
    expect(r.cookiesAskedFor).toEqual([])
  })

  it("of the popup's own list is taken from the popup, and not from the tab", async () => {
    const r = rig()
    const askId = await listed(r, 'popup')
    expect(await r.flow.pick(askId, 0, 5)).toEqual({ ok: false, message: OUT_OF_DATE })
    void r.flow.pick(askId, 0, 'popup')
    await flush()
    expect(r.sent.at(-1)).toMatchObject({ type: 'videoPick', askId })
  })

  it('is taken of the newest ten lists only', async () => {
    const r = rig()
    for (let i = 0; i < 11; i++) await listed(r)
    expect(await r.flow.pick(1, 0, 5)).toEqual({ ok: false, message: OUT_OF_DATE })
    void r.flow.pick(2, 0, 5)
    await flush()
    expect(r.sent.at(-1)).toMatchObject({ type: 'videoPick', askId: 2 })
  })
})
