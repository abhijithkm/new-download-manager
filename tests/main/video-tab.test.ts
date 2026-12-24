import type { Asked } from '../../src/main/engine/ytdlp/engine'
import {
  createTabSearch,
  fallbackFileName,
  fileLine,
  type TabAsk,
  type TabOffer
} from '../../src/main/video/tab'
import * as rendererFormat from '../../src/renderer/src/lib/format'
import type { SiteCookie, SniffedMedia } from '../../src/shared/capture'
import { choiceLine, formatBytes } from '../../src/shared/format'
import type { VideoQuality } from '../../src/shared/types'
import { pause } from '../helpers/wait'

const MB = 1048576
const PAGE = 'https://site.test/watch/1'
const FRAME = 'https://embed.test/p/9'
const STREAM: SniffedMedia = {
  kind: 'stream',
  url: 'https://cdn.test/hls/master.m3u8',
  mime: 'application/vnd.apple.mpegurl',
  totalBytes: null,
  from: PAGE
}
const STREAM_2: SniffedMedia = { ...STREAM, url: 'https://cdn.test/hls/second.m3u8' }
const STREAM_3: SniffedMedia = { ...STREAM, url: 'https://cdn.test/hls/third.m3u8' }
const FILE: SniffedMedia = {
  kind: 'file',
  url: 'https://cdn.test/v/clip.mp4',
  mime: 'video/mp4',
  totalBytes: 5242880,
  from: PAGE
}
const SID: SiteCookie = {
  domain: 'site.test',
  hostOnly: true,
  path: '/',
  secure: true,
  httpOnly: true,
  expires: null,
  name: 'sid',
  value: 'abc'
}
const STREAM_HEADERS = { Referer: 'https://site.test/', 'User-Agent': 'UA 1' }

const PROTECTED = "Protected video, can't download"
const NO_VIDEO = 'No video found on this page'
const LIVE = 'Live streams are not supported'
const SEVERAL =
  'This page has several videos. Open the one you want on its own page and press the button there.'
/** A Malayalam and a Persian word and a family, each held together by joiners. */
const JOINED =
  '\u0d28\u0d28\u0d4d\u200d\u0d2e \u0645\u06cc\u200c\u0631\u0648\u0645 👨\u200d👩\u200d👧'

const FILE_LINE = 'clip.mp4 · MP4 · 5.0 MB'
const HERE_LINE = "This player's file · MP4 · 5.0 MB"

type Extra = { headers?: Record<string, string>; cookies?: SiteCookie[] }
type AskFn = (url: string, extra?: Extra) => Promise<Asked>
type Answers = Record<string, Asked | (() => Promise<Asked>)>

/** An answer with a format of picture and sound for each height, without sizes. */
function video(heights: number[], over: Record<string, unknown> = {}): Asked {
  const formats = heights.map((height) => ({
    format_id: `f${height}`,
    ext: 'mp4',
    height,
    fps: 30,
    vcodec: 'avc1.4d401f',
    acodec: 'mp4a.40.2'
  }))
  return { ok: true, answer: { id: 'x', formats, ...over } }
}

const GUARDED: Asked = { ok: false, reason: PROTECTED, protected: true, definite: true }
/** What the engine answers for a page without a video: yt-dlp fails for one. */
const NOT_FOUND: Asked = { ok: false, reason: NO_VIDEO }
const LOGIN: Asked = { ok: false, reason: 'This video needs a login', definite: true }
const UNREACHED: Asked = { ok: false, reason: 'Could not reach the site' }
const ON_AIR = video([720], { live_status: 'is_live' })
const YOUTUBE = video([1080, 720], {
  extractor_key: 'Youtube',
  title: 'Site video',
  webpage_url: PAGE
})
const GENERIC = video([1080, 720], {
  extractor_key: 'Generic',
  title: 'Site video',
  webpage_url: PAGE
})

/** What the engine says about a page with a list of videos: its first one, and how many. */
function listed(count: number | null, reader = 'Youtube', over = {}): Asked {
  const first = video([1080, 720], { extractor_key: reader, title: 'Newest', webpage_url: FRAME })
  const entry = first.ok ? { ...(first.answer as object), ...over } : null
  const extractor_key = reader === 'Generic' ? reader : `${reader}Tab`
  return {
    ok: true,
    answer: { _type: 'playlist', extractor_key, playlist_count: count, entries: [entry] }
  }
}

function never(): Promise<Asked> {
  return new Promise(() => {})
}

function after(ms: number, answer: Asked): () => Promise<Asked> {
  return () => pause(ms).then(() => answer)
}

/** An ask of the popup; of the button when it says what the clicked player plays. */
function tabAsk(over: Partial<TabAsk> = {}): TabAsk {
  return {
    tab: PAGE,
    title: 'My page',
    pages: [PAGE],
    media: [STREAM, FILE],
    here: null,
    player: typeof over.here === 'number' ? 'one' : null,
    userAgent: 'UA 1',
    cookies: [],
    ...over
  }
}

interface Rig {
  find(over?: Partial<TabAsk>): Promise<TabOffer>
  ask: ReturnType<typeof vi.fn<AskFn>>
  up: ReturnType<typeof vi.fn<() => Promise<void>>>
}

/** ask answers by address. An address without an answer of its own holds no video. */
function rig(answers: Answers = {}, quality: VideoQuality = '1080p'): Rig {
  const ask = vi.fn<AskFn>(async (url) => {
    const answer = answers[url] ?? NOT_FOUND
    return typeof answer === 'function' ? answer() : answer
  })
  const up = vi.fn<() => Promise<void>>(async () => {})
  const search = createTabSearch({ up, ask, quality: () => quality })
  return { find: (over) => search.find(tabAsk(over)), ask, up }
}

type Offered = Extract<TabOffer, { ok: true }>

function offered(offer: TabOffer): Offered {
  if (!offer.ok) throw new Error(`nothing offered: ${offer.message}`)
  return offer
}

function linesOf(offer: TabOffer): string[] {
  return offered(offer).rows.map((row) => row.line)
}

/** The addresses of the picks, for a quality what is downloaded by the video engine. */
function addressesOf(offer: TabOffer): string[] {
  return offered(offer).picks.map((pick) =>
    pick.kind === 'video' ? pick.video.url : pick.file.url
  )
}

describe('the rows', () => {
  it('lists the qualities of a page whose site is known, then the files', async () => {
    const offer = offered(await rig({ [PAGE]: YOUTUBE }).find())
    expect(offer.rows).toEqual([
      { line: '1080p · MP4', media: null },
      { line: '720p · MP4', media: null },
      { line: FILE_LINE, media: 1 }
    ])
    expect(offer.preferred).toBe(0)
    expect(offer.title).toBe('Site video')
  })

  it('says for each row what is downloaded', async () => {
    const offer = offered(await rig({ [PAGE]: YOUTUBE }).find())
    expect(offer.picks).toHaveLength(3)
    // Strict: a field that is there without a value would not pass.
    expect(offer.picks[0]).toStrictEqual({
      kind: 'video',
      video: {
        url: PAGE,
        title: 'Site video',
        format: 'f1080',
        totalBytes: null,
        sourcePage: PAGE
      }
    })
    expect(offer.picks[2]).toStrictEqual({
      kind: 'file',
      file: {
        url: FILE.url,
        sourcePage: PAGE,
        referrer: PAGE,
        userAgent: 'UA 1',
        expect: { totalBytes: 5242880, mime: 'video/mp4', fileName: 'My page.mp4' }
      }
    })
  })

  it('puts the file of the clicked player first when the site is not known', async () => {
    const offer = offered(await rig({ [PAGE]: GENERIC }, '720p').find({ here: 1 }))
    expect(offer.rows).toEqual([
      { line: HERE_LINE, media: 1 },
      { line: '1080p · MP4', media: null },
      { line: '720p · MP4', media: null }
    ])
    expect(offer.preferred).toBe(0)
    expect(offer.picks.map((pick) => pick.kind)).toEqual(['file', 'video', 'video'])
  })

  it('puts it first on an ordinary page with two clips, before the clip of the engine', async () => {
    const advert: SniffedMedia = {
      ...FILE,
      url: 'https://site.test/advert.mp4',
      totalBytes: 9 * MB
    }
    const real: SniffedMedia = { ...FILE, url: 'https://site.test/real.mp4' }
    // yt-dlp's answer for <video src="advert.mp4"> and <video src="real.mp4">, cut short.
    const entries = [advert, real].map(({ url }, i) => ({
      id: `watch-${i + 1}`,
      title: `Some page (${i + 1})`,
      extractor_key: 'HTML5MediaEmbed',
      extractor: 'html5',
      webpage_url: PAGE,
      formats: [{ format_id: '0', url, ext: 'mp4' }]
    }))
    const answer = {
      _type: 'playlist',
      extractor_key: 'Generic',
      extractor: 'generic',
      title: 'Some page',
      entries
    }
    const r = rig({ [PAGE]: { ok: true, answer } })
    const offer = offered(await r.find({ media: [advert, real], here: 1 }))
    expect(offer.rows).toEqual([
      { line: HERE_LINE, media: 1 },
      { line: 'Original · MP4', media: null },
      { line: 'advert.mp4 · MP4 · 9.0 MB', media: 0 }
    ])
    expect(offer.preferred).toBe(0)
    expect(offer.picks[0]).toMatchObject({ kind: 'file', file: { url: real.url } })
  })

  it('puts it after the qualities when the site is known', async () => {
    const offer = offered(await rig({ [PAGE]: YOUTUBE }, '720p').find({ here: 1 }))
    expect(linesOf(offer)).toEqual(['1080p · MP4', '720p · MP4', HERE_LINE])
    expect(offer.preferred).toBe(1)
  })

  it('puts it before the qualities of a stream, whatever read that, and the other files after them', async () => {
    const other: SniffedMedia = { ...FILE, url: 'https://cdn.test/v/big.mp4', totalBytes: 9 * MB }
    const known = video([720], { extractor_key: 'Youtube' })
    const r = rig({ [STREAM.url]: known })
    expect(linesOf(await r.find({ media: [STREAM, other, FILE], here: 2 }))).toEqual([
      HERE_LINE,
      '720p · MP4',
      'big.mp4 · MP4 · 9.0 MB'
    ])
  })

  it('chooses the preferred quality first when no player was clicked', async () => {
    const offer = offered(await rig({ [PAGE]: GENERIC }, '720p').find())
    expect(linesOf(offer)).toEqual(['1080p · MP4', '720p · MP4', FILE_LINE])
    expect(offer.preferred).toBe(1)
  })

  it('takes the qualities of a stream when the page has none', async () => {
    const r = rig({ [PAGE]: NOT_FOUND, [STREAM.url]: video([720, 360], { title: 'master' }) })
    const offer = offered(await r.find())
    expect(linesOf(offer)).toEqual(['720p · MP4', '360p · MP4', FILE_LINE])
    expect(offer.title).toBe('My page')
    expect(offer.picks[0]).toStrictEqual({
      kind: 'video',
      video: {
        url: STREAM.url,
        title: 'My page',
        format: 'f720',
        totalBytes: null,
        sourcePage: PAGE,
        headers: STREAM_HEADERS
      }
    })
    expect(r.ask.mock.calls).toStrictEqual([
      [PAGE, { cookies: [] }],
      [STREAM.url, { headers: STREAM_HEADERS, cookies: [] }]
    ])
  })

  it('lists the four largest files, those of unknown size last', async () => {
    const sizes = [1 * MB, 9 * MB, 5 * MB, null, 7 * MB, 3 * MB]
    const media = sizes.map((totalBytes, i): SniffedMedia => ({
      ...FILE,
      url: `https://cdn.test/v/${i}.mp4`,
      totalBytes
    }))
    const r = rig()
    const offer = offered(await r.find({ media }))
    expect(offer.rows).toEqual([
      { line: '1.mp4 · MP4 · 9.0 MB', media: 1 },
      { line: '4.mp4 · MP4 · 7.0 MB', media: 4 },
      { line: '2.mp4 · MP4 · 5.0 MB', media: 2 },
      { line: '5.mp4 · MP4 · 3.0 MB', media: 5 }
    ])
    // Each row's pick is the file the row names.
    expect(addressesOf(offer)).toEqual([1, 4, 2, 5].map((i) => media[i].url))
    expect(await r.find({ media, here: 3 })).toMatchObject({
      rows: [
        { line: "This player's file · MP4", media: 3 },
        { line: '1.mp4 · MP4 · 9.0 MB', media: 1 },
        { line: '4.mp4 · MP4 · 7.0 MB', media: 4 },
        { line: '2.mp4 · MP4 · 5.0 MB', media: 2 }
      ]
    })
  })

  it('leaves files of unknown size in the order they came', async () => {
    const media = ['a', 'b', 'c'].map((name, i): SniffedMedia => ({
      ...FILE,
      url: `https://cdn.test/v/${name}.mp4`,
      totalBytes: i === 1 ? 2 * MB : null
    }))
    expect(linesOf(await rig().find({ media }))).toEqual([
      'b.mp4 · MP4 · 2.0 MB',
      'a.mp4 · MP4',
      'c.mp4 · MP4'
    ])
  })
})

describe('the title', () => {
  it('is the title of the tab, cut to 120 characters, when a file is all there is', async () => {
    expect(offered(await rig().find({ title: 'x'.repeat(200) })).title).toBe('x'.repeat(120))
  })

  it('is "Video" when the tab has none', async () => {
    const offer = offered(await rig({ [STREAM.url]: video([720]) }).find({ title: ' ' }))
    expect(offer.title).toBe('Video')
    expect(offer.picks[0]).toMatchObject({ kind: 'video', video: { title: 'Video' } })
    expect(offer.picks[1]).toMatchObject({
      kind: 'file',
      file: { expect: { fileName: 'video.mp4' } }
    })
  })

  it('does not name a file after another video of the page', async () => {
    const offer = offered(await rig({ [PAGE]: YOUTUBE }).find({ title: 'AC/DC: Live' }))
    expect(offer.title).toBe('Site video')
    expect(offer.picks[2]).toMatchObject({
      kind: 'file',
      file: { expect: { fileName: 'AC-DC Live.mp4' } }
    })
  })

  it.each([
    [
      'a line break and a change of direction',
      'Site\n\t video\u202e \u2028two\u200b\u0085',
      'Site video two'
    ],
    ['more than 120 characters', 'x'.repeat(200), 'x'.repeat(120)],
    ['nothing that shows', '\u202e \n', 'My tab']
  ])(
    'of a page’s own video is cleaned and cut like that of the tab: %s',
    async (_, title, want) => {
      const site = video([1080], { extractor_key: 'Youtube', title })
      const offer = offered(await rig({ [PAGE]: site }).find({ title: 'My tab' }))
      expect(offer.title).toBe(want)
      expect(offer.picks[0]).toMatchObject({ kind: 'video', video: { title: want } })
    }
  )

  it('of a tab has no invisible characters either, nor has any name made from it', async () => {
    const r = rig({ [STREAM.url]: video([720]) })
    const media = [STREAM, FILE, { ...FILE, url: 'https://cdn.test/v/other.mp4' }]
    const offer = offered(await r.find({ title: ' My\u200e \u202epage\u2069 ', media, here: 1 }))
    expect(offer.title).toBe('My page')
    const file = { expect: { fileName: 'My page.mp4' } }
    expect(offer.picks).toMatchObject([
      { kind: 'file', file },
      { kind: 'video', video: { title: 'My page' } },
      { kind: 'file', file }
    ])
    expect(JSON.stringify(offer)).not.toMatch(/\p{Cf}/u)
  })

  it('keeps the joiners that scripts and emoji need, also in the names made from it', async () => {
    const tab = offered(await rig({ [STREAM.url]: video([720]) }).find({ title: JOINED }))
    expect(tab.title).toBe(JOINED)
    expect(tab.picks).toMatchObject([
      { kind: 'video', video: { title: JOINED } },
      { kind: 'file', file: { expect: { fileName: `${JOINED}.mp4` } } }
    ])
    const site = video([1080], { extractor_key: 'Youtube', title: JOINED })
    expect(offered(await rig({ [PAGE]: site }).find()).title).toBe(JOINED)
  })

  it('has no joiner at its ends, and is no title when it holds nothing else', async () => {
    const r = rig()
    expect(offered(await r.find({ title: '\u200d My page\u200c \u200d' })).title).toBe('My page')
    const offer = offered(await r.find({ title: '\u200d \u200c\u200d' }))
    expect(offer.title).toBe('Video')
    expect(offer.picks).toMatchObject([
      { kind: 'file', file: { expect: { fileName: 'video.mp4' } } }
    ])
  })

  it('does not end in a joiner when it is cut right after one', async () => {
    const x = 'x'.repeat(118)
    // The 120th character is the joiner between the two people.
    expect(offered(await rig().find({ title: `${x}👨\u200d👩` })).title).toBe(`${x}👨`)
  })

  it('does not shorten the name of a file more than the name itself is cut', async () => {
    const offer = offered(await rig().find({ title: '🎬'.repeat(59) + 'x'.repeat(100) }))
    expect([...offer.title]).toHaveLength(120)
    expect(offer.picks).toMatchObject([
      { kind: 'file', file: { expect: { fileName: `${'🎬'.repeat(59)}xx.mp4` } } }
    ])
  })
})

describe('the asking', () => {
  it('does not wait for a page that never answers once an earlier one has video', async () => {
    const r = rig({ [FRAME]: YOUTUBE, [PAGE]: never, [STREAM.url]: never })
    const offer = await r.find({ pages: [FRAME, PAGE] })
    expect(linesOf(offer)).toEqual(['1080p · MP4', '720p · MP4', FILE_LINE])
  })

  it('takes the first page and stream in their order, not the fastest', async () => {
    const r = rig({
      [STREAM.url]: after(30, video([720])),
      [STREAM_2.url]: video([360])
    })
    expect(linesOf(await r.find({ media: [STREAM, STREAM_2] }))).toEqual(['720p · MP4'])
    const pages = rig({ [FRAME]: after(30, video([720])), [PAGE]: video([360]) })
    expect(linesOf(await pages.find({ pages: [FRAME, PAGE], media: [] }))).toEqual(['720p · MP4'])
  })

  it('takes the next one when the first has only a live stream', async () => {
    const r = rig({
      [PAGE]: video([1080], { is_live: true }),
      [STREAM.url]: video([720])
    })
    expect(linesOf(await r.find())).toEqual(['720p · MP4', FILE_LINE])
  })

  it('asks both pages and the first two streams, all at once', async () => {
    const r = rig({
      [FRAME]: never,
      [PAGE]: never,
      [STREAM.url]: never,
      [STREAM_2.url]: never
    })
    void r.find({ pages: [FRAME, PAGE], media: [STREAM, FILE, STREAM_2, STREAM_3] })
    await pause(10)
    expect(r.ask.mock.calls.map(([url]) => url)).toEqual([FRAME, PAGE, STREAM.url, STREAM_2.url])
  })

  it('asks about the first two of three streams only', async () => {
    const r = rig({ [STREAM_3.url]: video([720]) })
    const offer = await r.find({ media: [STREAM, STREAM_2, STREAM_3] })
    expect(offer.ok).toBe(false)
    expect(r.ask.mock.calls.map(([url]) => url)).toEqual([PAGE, STREAM.url, STREAM_2.url])
  })

  it('does not ask about a tab that shows a file by itself', async () => {
    const r = rig()
    const tab = `${FILE.url}#t=3`
    const offer = offered(await r.find({ tab, pages: [tab], media: [FILE], here: 0 }))
    expect(offer.rows).toEqual([{ line: HERE_LINE, media: 0 }])
    expect(offer.preferred).toBe(0)
    expect(r.ask).not.toHaveBeenCalled()
  })

  it('still asks about the tab when a frame in it shows a file by itself', async () => {
    const r = rig({ [PAGE]: GUARDED })
    const offer = await r.find({ pages: [FILE.url, PAGE], media: [FILE] })
    expect(r.ask.mock.calls.map(([url]) => url)).toEqual([PAGE])
    // The player's own page is the file: what the tab around it says does not end the search.
    expect(linesOf(offer)).toEqual([FILE_LINE])
  })

  it('names the site alone with a stream, also with one of the same site', async () => {
    // yt-dlp sends the header with every request of that run, also to other sites.
    const same: SniffedMedia = { ...STREAM, url: 'https://site.test/hls/a.m3u8' }
    const r = rig({ [same.url]: video([720]) })
    const offer = offered(await r.find({ media: [same] }))
    expect(r.ask).toHaveBeenCalledWith(same.url, { headers: STREAM_HEADERS, cookies: [] })
    expect(offer.picks[0]).toMatchObject({ kind: 'video', video: { headers: STREAM_HEADERS } })
  })

  it('names no site when none is known, or when the way leads from https to http', async () => {
    const plain: SniffedMedia = { ...STREAM, url: 'http://cdn.test/hls/a.m3u8' }
    const r = rig()
    await r.find({ media: [plain, { ...STREAM_2, from: null }] })
    const unnamed = { headers: { 'User-Agent': 'UA 1' }, cookies: [] }
    expect(r.ask.mock.calls.slice(1)).toStrictEqual([
      [plain.url, unnamed],
      [STREAM_2.url, unnamed]
    ])
  })

  it('sends no headers with a stream when there are none', async () => {
    const r = rig({ [STREAM.url]: video([720]) })
    const offer = offered(await r.find({ media: [{ ...STREAM, from: null }], userAgent: '' }))
    expect(r.ask.mock.calls[1]).toStrictEqual([STREAM.url, { cookies: [] }])
    const pick = offer.picks[0]
    expect(pick.kind === 'video' && 'headers' in pick.video).toBe(false)
  })

  it('downloads from the address asked when the answer names no page', async () => {
    const offer = await rig({ [PAGE]: video([720]) }).find({ media: [] })
    expect(addressesOf(offer)).toEqual([PAGE])
    const named = rig({ [PAGE]: video([720], { webpage_url: 'https://site.test/v/1' }) })
    expect(addressesOf(await named.find({ media: [] }))).toEqual(['https://site.test/v/1'])
  })
})

describe('a clicked player that plays a stream', () => {
  const EMBED = video([480], { extractor_key: 'Vimeo', title: 'Embedded', webpage_url: FRAME })
  const OWN = video([540, 360], { title: 'master' })
  const OTHER = video([240])
  const streams = [STREAM, STREAM_2, STREAM_3, FILE]

  it('is asked about first, wherever it stands, and one more stream with it', async () => {
    const { find, ask } = rig()
    await find({ media: streams, here: 2 })
    expect(ask.mock.calls.map(([url]) => url)).toEqual([PAGE, STREAM_3.url, STREAM.url])
  })

  it('gives the qualities before what was only found in the page, under the title of the tab', async () => {
    const answers = { [PAGE]: GENERIC, [STREAM.url]: OTHER, [STREAM_2.url]: OWN }
    const offer = offered(await rig(answers, '480p').find({ media: streams, here: 1 }))
    expect(offer.rows).toEqual([
      { line: '540p · MP4', media: null },
      { line: '360p · MP4', media: null },
      { line: FILE_LINE, media: 3 }
    ])
    expect(offer.preferred).toBe(1)
    expect(offer.title).toBe('My page')
    expect(offer.picks[0]).toMatchObject({
      kind: 'video',
      video: { url: STREAM_2.url, title: 'My page', headers: STREAM_HEADERS }
    })
  })

  it.each<[string, Partial<TabAsk>]>([
    ['the page', {}],
    ['the second page, too', { pages: [FRAME, PAGE] }]
  ])('leaves them to a site that is known: %s', async (_name, over) => {
    const inFrame = video([240], { extractor_key: 'Generic', title: 'Frame', webpage_url: FRAME })
    const answers = { [FRAME]: inFrame, [PAGE]: YOUTUBE, [STREAM.url]: OWN }
    const offer = offered(await rig(answers).find({ ...over, here: 0 }))
    expect(offer.title).toBe('Site video')
    expect(addressesOf(offer)).toEqual([PAGE, PAGE, FILE.url])
  })

  it('leaves them to the site of the frame, whatever its page is', async () => {
    const answers = { [FRAME]: EMBED, [PAGE]: YOUTUBE, [STREAM.url]: OWN }
    const offer = offered(await rig(answers).find({ pages: [FRAME, PAGE], here: 0 }))
    expect(offer.title).toBe('Embedded')
  })

  it.each<[string, Asked]>([
    ['nothing', NOT_FOUND],
    ['nothing that could be reached', UNREACHED],
    ['only sound', { ok: true, answer: { formats: [{ format_id: 'a', vcodec: 'none' }] } }]
  ])('is no matter when it holds %s: then the first answer counts', async (_name, own) => {
    const from = async (page: Asked): Promise<string[]> =>
      addressesOf(
        await rig({ [PAGE]: page, [STREAM.url]: OTHER, [STREAM_2.url]: own }).find({
          media: streams,
          here: 1
        })
      )
    expect(await from(GENERIC)).toEqual([PAGE, PAGE, FILE.url])
    expect(await from(NOT_FOUND)).toEqual([STREAM.url, FILE.url])
  })

  it('is no file: nothing of the list itself is offered', async () => {
    const offer = await rig({}).find({ media: [STREAM], here: 0 })
    expect(offer).toEqual({ ok: false, message: NO_VIDEO, protected: false })
  })
})

/** What the engine says of an HLS stream: a format for each list it names, a height or sound. */
function hls(lists: Record<string, number | 'sound' | null>): Asked {
  const formats = Object.entries(lists).map(([url, kind]) => ({
    format_id: kind === null ? '0' : `h${kind}`,
    protocol: 'm3u8_native',
    url,
    ...(kind === 'sound' && { vcodec: 'none' }),
    ...(typeof kind === 'number' && { height: kind, vcodec: 'avc1', acodec: 'none' })
  }))
  return { ok: true, answer: { extractor_key: 'Generic', title: 'list', formats } }
}

describe('a stream that is only a part of another one', () => {
  const MASTER = 'https://cdn.test/7/master.m3u8'
  const PART = 'https://cdn.test/7/v1080.m3u8'
  const WHOLE = hls({
    'https://cdn.test/7/audio.m3u8': 'sound',
    'https://cdn.test/7/v720.m3u8': 720,
    [PART]: 1080
  })
  /** The own list of a quality names nothing but itself, and no height. */
  const ALONE = hls({ [PART]: null })
  const stream = (url: string): SniffedMedia => ({ ...STREAM, url })
  const media = [stream(PART), stream(MASTER)]

  it.each<[string, Partial<TabAsk>]>([
    ['the popup', {}],
    ['the button', { player: 'one' }],
    ['the button of a player that plays the part', { here: 0 }]
  ])('gives way to it, for %s', async (_name, over) => {
    const offer = await rig({ [PART]: ALONE, [MASTER]: WHOLE }).find({ media, ...over })
    expect(linesOf(offer)).toEqual(['1080p · MP4', '720p · MP4'])
    const [pick] = offered(offer).picks
    expect(pick).toMatchObject({
      kind: 'video',
      video: { url: MASTER, format: 'h1080+hsound', headers: STREAM_HEADERS }
    })
    // What was looked at to tell is in nothing that goes on.
    expect(JSON.stringify(offer)).not.toContain('v1080')
  })

  it('does, whatever stands after the "?", and however the address is written', async () => {
    const asked = `${PART}?token=2`
    const named = 'HTTPS://CDN.test:443/x/../7/v1080.m3u8?token=1#x'
    const answers = { [asked]: hls({ [asked]: null }), [MASTER]: hls({ [named]: 1080 }) }
    const offer = await rig(answers).find({ media: [stream(asked), stream(MASTER)] })
    expect(addressesOf(offer)).toEqual([MASTER])
  })

  it('does, also when the engine is slower with the other one', async () => {
    const answers = { [PART]: ALONE, [MASTER]: after(40, WHOLE) }
    expect(addressesOf(await rig(answers).find({ media }))).toEqual([MASTER, MASTER])
  })

  it.each<[string, Asked]>([
    ['holds nothing', NOT_FOUND],
    ['needs a login', LOGIN],
    ['cannot be reached', UNREACHED]
  ])('does, also when it %s by itself', async (_name, part) => {
    const answers = { [PAGE]: GENERIC, [PART]: part, [MASTER]: WHOLE }
    const offer = await rig(answers).find({ media, here: 0 })
    expect(addressesOf(offer)).toEqual([MASTER, MASTER])
  })

  it('stands for itself when the other one does not name it', async () => {
    const answers = { [PART]: ALONE, [STREAM.url]: hls({ 'https://cdn.test/hls/720.m3u8': 720 }) }
    const offer = await rig(answers).find({ media: [stream(PART), STREAM] })
    expect(linesOf(offer)).toEqual(['Original · MP4'])
    expect(addressesOf(offer)).toEqual([PART])
  })

  // One names the other as little as itself: they differ only after the "?".
  it('stands for itself beside another video at the same path', async () => {
    const [first, second] = ['1', '2'].map((v) => `https://cdn.test/play/index.m3u8?v=${v}`)
    const answers = { [first]: hls({ [first]: null }), [second]: hls({ [second]: null }) }
    const offer = await rig(answers).find({ media: [stream(second), stream(first)], here: 0 })
    expect(addressesOf(offer)).toEqual([second])
  })

  it.each<[string, Asked]>([
    ['names lists itself', WHOLE],
    ['has heights', video([1080, 720])]
  ])('is not looked for when the first stream %s', async (_name, first) => {
    const answers = { [MASTER]: first, [STREAM.url]: never }
    const offer = await rig(answers).find({ media: [stream(MASTER), STREAM] })
    expect(addressesOf(offer)).toEqual([MASTER, MASTER])
  })

  describe('and that one is not among the first two', () => {
    const other = (n: number): SniffedMedia => stream(`https://cdn.test/7/other${n}.m3u8`)
    const far = [stream(PART), other(1), other(2), stream(MASTER), other(3), FILE]
    const NEAR = [PAGE, PART, other(1).url]
    const addressesAsked = ({ ask }: Rig): string[] => ask.mock.calls.map(([url]) => url)

    it.each<[string, Partial<TabAsk>]>([
      ['the popup', {}],
      ['the button', { player: 'one' }],
      ['the button of a player that plays the part', { here: 0 }]
    ])('asks about all the others, at once and with the login, for %s', async (_name, over) => {
      const lone = hls({ [other(1).url]: null })
      const r = rig({ [PART]: ALONE, [other(1).url]: lone, [other(2).url]: after(20, NOT_FOUND) })
      const found = r.ask.getMockImplementation()
      let allAsked = false
      r.ask.mockImplementation(async (url, extra) => {
        if (url !== MASTER) return found!(url, extra)
        // Answered only when the last one was asked too.
        await pause(5)
        allAsked = addressesAsked(r).includes(other(3).url)
        return WHOLE
      })
      const offer = offered(await r.find({ media: far, cookies: [SID], ...over }))
      expect(offer.rows.map(({ line }) => line)).toEqual(['1080p · MP4', '720p · MP4', FILE_LINE])
      expect(offer.picks[0]).toMatchObject({
        video: { url: MASTER, headers: STREAM_HEADERS, cookies: [SID] }
      })
      expect(allAsked).toBe(true)
      expect(addressesAsked(r)).toEqual([...NEAR, other(2).url, MASTER, other(3).url])
      expect(r.ask.mock.lastCall?.[1]).toEqual({ headers: STREAM_HEADERS, cookies: [SID] })
    })

    it('takes the first that names it, in their order and not the fastest', async () => {
      const again = other(3).url
      const answers = { [PART]: ALONE, [MASTER]: after(40, WHOLE), [again]: hls({ [PART]: 1080 }) }
      const offer = await rig(answers).find({ media: far.slice(0, 5) })
      expect(addressesOf(offer)).toEqual([MASTER, MASTER])
    })

    it('stands for itself when none names it, and asks about each once', async () => {
      const lone = (url: string): Asked => hls({ [url]: null })
      const r = rig(Object.fromEntries(far.slice(0, 5).map(({ url }) => [url, lone(url)])))
      expect(addressesOf(await r.find({ media: far.slice(0, 5) }))).toEqual([PART])
      expect(addressesAsked(r)).toEqual([...NEAR, other(2).url, MASTER, other(3).url])
    })

    it.each<[string, Partial<TabAsk>]>([
      ['the button', { player: 'one' }],
      ['the button of a player that plays the part', { here: 0 }]
    ])('says that it is live when that one is, for %s', async (_name, over) => {
      const live = WHOLE.ok ? { ...(WHOLE.answer as object), is_live: true } : null
      const r = rig({ [PART]: ALONE, [MASTER]: { ok: true, answer: live } })
      const offer = await r.find({ media: far, ...over })
      expect(offer).toEqual({ ok: false, message: LIVE, protected: false })
    })

    it.each<[string, Answers, Partial<TabAsk>]>([
      ['the first stream has heights', { [PART]: video([1080]) }, {}],
      ['the first stream names lists itself', { [PART]: hls({ [MASTER]: 720 }) }, {}],
      ['the second stream names it', { [PART]: ALONE, [other(1).url]: WHOLE }, {}],
      ['the page has video', { [PAGE]: GENERIC, [PART]: ALONE }, {}],
      ['the page is of a known site', { [PAGE]: YOUTUBE, [PART]: ALONE }, { here: 0 }],
      ['no stream has video', { [PART]: LOGIN }, {}],
      ['the stream is live', { [PART]: video([], { is_live: true }) }, { here: 0 }]
    ])('asks nothing more when %s', async (_name, answers, over) => {
      const r = rig(answers)
      await r.find({ media: far, ...over })
      await pause(5)
      expect(addressesAsked(r)).toEqual(NEAR)
    })

    it('has eight questions running at most, for all looks together', async () => {
      const r = rig()
      let open = 0
      let most = 0
      r.ask.mockImplementation(async (url) => {
        most = Math.max(most, ++open)
        await pause(3)
        open--
        return url.includes('site.test') ? NOT_FOUND : hls({ [url]: null })
      })
      const nine = (n: number): SniffedMedia[] =>
        Array.from({ length: 9 }, (_, i) => stream(`https://cdn.test/${n}/${i}.m3u8`))
      const offers = await Promise.all([1, 2, 3].map((n) => r.find({ media: nine(n) })))
      expect(offers.map(addressesOf)).toEqual([1, 2, 3].map((n) => [nine(n)[0].url]))
      expect(most).toBe(8)
      expect(r.ask).toHaveBeenCalledTimes(30)
    })
  })
})

describe('a page with several videos', () => {
  const NONE = { ok: false, message: SEVERAL, protected: false }

  describe('that a known site lists', () => {
    it.each<[string, Asked]>([
      ['two', listed(2)],
      ['nobody knows how many', listed(null)],
      ['some, the first of them live', listed(9, 'Youtube', { is_live: true })]
    ])('gives the button none of them: %s', async (_name, page) => {
      const r = rig({ [PAGE]: page })
      expect(await r.find({ player: 'one', media: [] })).toEqual(NONE)
      // Somebody else's file says nothing about the clicked player either.
      expect(await r.find({ player: 'one' })).toEqual(NONE)
    })

    it('gives the one there is when it is a list of one', async () => {
      const offer = offered(await rig({ [PAGE]: listed(1) }).find({ player: 'one' }))
      expect(offer.title).toBe('Newest')
      expect(offer.rows.map(({ line }) => line)).toEqual(['1080p · MP4', '720p · MP4', FILE_LINE])
    })

    it('gives the popup the first one', async () => {
      const offer = offered(await rig({ [PAGE]: listed(2) }).find({ player: null }))
      expect(offer.title).toBe('Newest')
    })

    it('leaves the clicked player what is its own: its file, its stream, its frame', async () => {
      const r = rig({ [PAGE]: listed(2), [STREAM.url]: video([480]) })
      expect(linesOf(await r.find({ here: 1, media: [STREAM_2, FILE] }))).toEqual([HERE_LINE])
      expect(linesOf(await r.find({ here: 0, media: [STREAM] }))).toEqual(['480p · MP4'])
      expect(linesOf(await r.find({ player: 'one', media: [STREAM] }))).toEqual(['480p · MP4'])
      const inFrame = rig({ [PAGE]: listed(2), [FRAME]: YOUTUBE })
      const offer = await inFrame.find({ player: 'one', pages: [FRAME, PAGE], media: [] })
      expect(offered(offer).title).toBe('Site video')
    })
  })

  describe('that has several players fed by a script', () => {
    it.each<[string, Answers, Partial<TabAsk>]>([
      ['what was only found in the page', { [PAGE]: GENERIC }, { media: [] }],
      ['the first of what was only found in it', { [PAGE]: listed(3, 'Generic') }, { media: [] }],
      ['a stream, whosever it is', { [STREAM.url]: video([720]) }, { media: [STREAM, STREAM_2] }],
      ['files, whosever they are', { [PAGE]: GENERIC }, { media: [FILE] }],
      [
        'the reason of the second page',
        { [FRAME]: GENERIC, [PAGE]: LOGIN },
        { pages: [FRAME, PAGE], media: [] }
      ],
      ['what is live', { [PAGE]: video([720], { extractor_key: 'Generic', is_live: true }) }, {}]
    ])('does not offer %s', async (_name, answers, over) => {
      expect(await rig(answers).find({ player: 'several', ...over })).toEqual(NONE)
    })

    it('starts no program for its streams', async () => {
      const r = rig()
      await r.find({ player: 'several', media: [STREAM, STREAM_2, FILE] })
      expect(r.ask.mock.calls.map(([url]) => url)).toEqual([PAGE])
    })

    it.each<[string, Partial<TabAsk>]>([
      ['the page', {}],
      ['the frame', { pages: [FRAME, PAGE] }]
    ])('still gives the one video a known site has: %s', async (_name, over) => {
      const r = rig({ [over.pages?.[0] ?? PAGE]: YOUTUBE, [PAGE]: YOUTUBE })
      expect(offered(await r.find({ player: 'several', ...over })).title).toBe('Site video')
    })

    it.each<[string, Asked, string]>([
      ['nothing', NOT_FOUND, NO_VIDEO],
      ['a reason', LOGIN, 'This video needs a login']
    ])('says what the page came to when nothing was left out: %s', async (_name, page, message) => {
      const offer = await rig({ [PAGE]: page }).find({ player: 'several', media: [] })
      expect(offer).toEqual({ ok: false, message, protected: false })
    })

    const LIVE_THERE = video([720], { extractor_key: 'Youtube', is_live: true })
    const UPDATING = 'Video engine is being updated, try again in a moment'

    it.each<[string, Asked, string]>([
      ['is protected', GUARDED, PROTECTED],
      ['needs a login', LOGIN, 'This video needs a login'],
      ['is live', LIVE_THERE, LIVE],
      ['could not be reached', UNREACHED, 'Could not reach the site'],
      ['was not asked, as the engine is updated', { ok: false, reason: UPDATING }, UPDATING]
    ])('says first that the page %s, and offers no files', async (_name, page, message) => {
      const none = { ok: false, message, protected: message === PROTECTED }
      const asks: Array<Partial<TabAsk>> = [
        { media: [STREAM, STREAM_2] },
        { media: [STREAM, FILE] },
        { media: [STREAM], pages: [PAGE, FRAME] }
      ]
      for (const over of asks) {
        const r = rig({ [PAGE]: page, [FRAME]: GENERIC })
        expect(await r.find({ player: 'several', ...over })).toEqual(none)
      }
    })
  })

  it('names the reason of the frame before what the page around it lists', async () => {
    const r = rig({ [FRAME]: LOGIN, [PAGE]: listed(2) })
    const offer = await r.find({ player: 'one', pages: [FRAME, PAGE], media: [] })
    expect(offer).toMatchObject({ ok: false, message: 'This video needs a login' })
  })
})

describe('the login', () => {
  it('goes with every question and on every quality', async () => {
    const r = rig({ [STREAM.url]: video([720, 360]) })
    const offer = offered(await r.find({ pages: [FRAME, PAGE], cookies: [SID] }))
    expect(r.ask).toHaveBeenCalledTimes(3)
    for (const [, extra] of r.ask.mock.calls) expect(extra?.cookies).toEqual([SID])
    expect(offer.picks.slice(0, 2)).toMatchObject([
      { kind: 'video', video: { format: 'f720', cookies: [SID] } },
      { kind: 'video', video: { format: 'f360', cookies: [SID] } }
    ])
    // A file's cookies are read when its row is picked.
    expect(JSON.stringify(offer.picks[2])).not.toContain('abc')
    const known = offered(await rig({ [PAGE]: YOUTUBE }).find({ cookies: [SID] }))
    expect(known.picks[0]).toMatchObject({ kind: 'video', video: { cookies: [SID] } })
  })

  it("is not in what comes back, although the engine's answer repeats it", async () => {
    const told = video([1080, 720], { extractor_key: 'Youtube', cookies: 'sid=hush-hush' })
    if (told.ok) {
      const { formats } = told.answer as { formats: Array<Record<string, unknown>> }
      for (const format of formats) format.cookies = 'sid=hush-hush; Domain=site.test'
    }
    expect(JSON.stringify(told)).toContain('hush-hush')
    const offer = await rig({ [PAGE]: told, [STREAM.url]: told }).find()
    expect(linesOf(offer)).toHaveLength(3)
    expect(JSON.stringify(offer)).not.toContain('hush-hush')
  })
})

describe('nothing to offer', () => {
  it('offers nothing of a tab whose first page is protected', async () => {
    const r = rig({ [PAGE]: GUARDED, [STREAM.url]: never })
    expect(await r.find()).toEqual({ ok: false, message: PROTECTED, protected: true })
  })

  it('still offers the file when only the second page is protected', async () => {
    const r = rig({ [PAGE]: GUARDED })
    expect(linesOf(await r.find({ pages: [FRAME, PAGE] }))).toEqual([FILE_LINE])
  })

  it('still offers a stream when only the second page is protected', async () => {
    const r = rig({ [PAGE]: GUARDED, [STREAM.url]: video([720]) })
    expect(linesOf(await r.find({ pages: [FRAME, PAGE] }))).toEqual(['720p · MP4', FILE_LINE])
  })

  it('says so when the only stream is protected, unless there is a file', async () => {
    const r = rig({ [STREAM.url]: GUARDED })
    expect(await r.find({ media: [STREAM] })).toEqual({
      ok: false,
      message: PROTECTED,
      protected: true
    })
    expect(linesOf(await r.find())).toEqual([FILE_LINE])
  })

  it.each<[string, Asked, string]>([
    ['the page needs a login', LOGIN, 'This video needs a login'],
    ['the page has no video', NOT_FOUND, NO_VIDEO],
    ['the answer names no format', { ok: true, answer: { id: 'x', formats: [] } }, NO_VIDEO],
    ['the page is live', ON_AIR, LIVE]
  ])('says why when %s', async (_, answer, message) => {
    expect(await rig({ [PAGE]: answer }).find({ media: [] })).toEqual({
      ok: false,
      message,
      protected: false
    })
  })

  it.each<[string, Answers, string]>([
    [
      'the first page’s own reason before any other',
      { [FRAME]: UNREACHED, [PAGE]: LOGIN, [STREAM.url]: ON_AIR },
      'Could not reach the site'
    ],
    ['that a stream is live when no page has a video', { [STREAM.url]: ON_AIR }, LIVE],
    [
      'that a stream is live before the reason of another one',
      { [STREAM.url]: LOGIN, [STREAM_2.url]: ON_AIR },
      LIVE
    ],
    [
      'why a stream failed when no page has a video',
      { [STREAM.url]: LOGIN },
      'This video needs a login'
    ],
    [
      'the reason of the second page before that of a stream',
      { [PAGE]: UNREACHED, [STREAM.url]: LOGIN },
      'Could not reach the site'
    ],
    [
      'the reason of the second stream when the first has none',
      { [STREAM_2.url]: LOGIN },
      'This video needs a login'
    ],
    ['that there is no video when nobody says more', {}, NO_VIDEO]
  ])('tells %s', async (_, answers, message) => {
    const asked = { pages: [FRAME, PAGE], media: [STREAM, STREAM_2] }
    expect(await rig(answers).find(asked)).toEqual({ ok: false, message, protected: false })
  })

  describe('next to a file nobody asked about', () => {
    const SOUND: SniffedMedia = { ...FILE, url: 'https://site.test/intro-sound.mp3', mime: null }
    const SOUND_LINE = 'intro-sound.mp3 · MP3 · 5.0 MB'
    const media = [STREAM, SOUND]

    it.each<[string, Answers, string]>([
      ['the page needs a login', { [PAGE]: LOGIN }, 'This video needs a login'],
      ['the stream needs a login', { [STREAM.url]: LOGIN }, 'This video needs a login'],
      ['the page is live', { [PAGE]: ON_AIR }, LIVE],
      ['the stream is live', { [STREAM.url]: ON_AIR }, LIVE],
      ['the stream is protected', { [STREAM.url]: GUARDED }, PROTECTED]
    ])('tells the button what is certain: %s', async (_name, answers, message) => {
      const none = { ok: false, message, protected: message === PROTECTED }
      expect(await rig(answers).find({ player: 'one', media })).toEqual(none)
      // The popup clicked no player: there the file can be what is wanted.
      expect(linesOf(await rig(answers).find({ player: null, media }))).toEqual([SOUND_LINE])
    })

    it.each<[string, Answers]>([
      ['there is no video', {}],
      ['the site could not be reached', { [PAGE]: UNREACHED }],
      [
        'the site could not be reached, and the stream is live',
        { [PAGE]: UNREACHED, [STREAM.url]: ON_AIR }
      ]
    ])('leaves the button the file when all that is known is that %s', async (_name, answers) => {
      expect(linesOf(await rig(answers).find({ player: 'one', media }))).toEqual([SOUND_LINE])
    })

    it.each<[string, Answers]>([
      ['the page needs a login', { [PAGE]: LOGIN }],
      ['a stream of the page is live', { [STREAM.url]: ON_AIR }],
      ['a stream of the page is protected', { [STREAM.url]: GUARDED }]
    ])('leaves the clicked player the file it plays, also when %s', async (_name, answers) => {
      const offer = await rig(answers).find({ here: 1, media: [SOUND, FILE, STREAM] })
      expect(linesOf(offer)).toEqual([HERE_LINE, SOUND_LINE])
    })

    describe('when the clicked player plays a stream', () => {
      /** The clicked player plays the second stream. */
      const played = { media: [STREAM, STREAM_2, SOUND], here: 1 }

      it.each<[string, Asked, string]>([
        ['is live', ON_AIR, LIVE],
        ['is live, in the words of the engine', { ok: false, reason: LIVE, definite: true }, LIVE],
        ['is protected', GUARDED, PROTECTED],
        ['needs a login', LOGIN, 'This video needs a login']
      ])('says that it %s, whatever else there is to say', async (_name, own, message) => {
        const none = { ok: false, message, protected: message === PROTECTED }
        const others: Answers[] = [
          {},
          { [PAGE]: UNREACHED },
          { [PAGE]: LOGIN },
          { [PAGE]: ON_AIR },
          { [PAGE]: listed(2) },
          { [STREAM.url]: ON_AIR },
          { [STREAM.url]: LOGIN },
          // What these found belongs to another video.
          { [PAGE]: GENERIC },
          { [STREAM.url]: video([720]) },
          { [PAGE]: GENERIC, [STREAM.url]: video([720]) }
        ]
        for (const other of others) {
          const { find } = rig({ ...other, [STREAM_2.url]: own })
          expect(await find(played)).toEqual(none)
          expect(await find({ ...played, media: [STREAM, STREAM_2] })).toEqual(none)
        }
      })

      it.each<[string, Answers]>([
        ['holds no video', {}],
        ['cannot be reached', { [STREAM_2.url]: UNREACHED }],
        ['cannot be reached, and another one is live', { [STREAM.url]: ON_AIR }],
        ['holds no video, and the page needs a login', { [PAGE]: LOGIN }]
      ])('leaves the file when it %s', async (_name, answers) => {
        expect(linesOf(await rig(answers).find(played))).toEqual([SOUND_LINE])
      })

      it.each<[string, Asked]>([
        ['is live', ON_AIR],
        ['is protected', GUARDED],
        ['needs a login', LOGIN]
      ])('still gives the one video a known site has when it %s', async (_name, own) => {
        const answers = { [PAGE]: YOUTUBE, [STREAM_2.url]: own }
        expect(linesOf(await rig(answers).find(played))).toEqual([
          '1080p · MP4',
          '720p · MP4',
          SOUND_LINE
        ])
      })
    })
  })
})

describe('an engine that is not up yet', () => {
  it('is waited for once before the first question', async () => {
    const r = rig({ [PAGE]: YOUTUBE })
    let release!: () => void
    r.up.mockReturnValue(new Promise<void>((resolve) => (release = resolve)))
    const finding = r.find({ pages: [FRAME, PAGE] })
    await pause(20)
    expect(r.up).toHaveBeenCalledTimes(1)
    expect(r.ask).not.toHaveBeenCalled()
    release()
    expect(linesOf(await finding)).toHaveLength(3)
    expect(r.ask).toHaveBeenCalledTimes(3)
    expect(r.up).toHaveBeenCalledTimes(1)
  })

  it('is not waited for when nothing is asked', async () => {
    const r = rig()
    r.up.mockReturnValue(new Promise(() => {}))
    expect(linesOf(await r.find({ pages: [FILE.url], media: [FILE] }))).toEqual([FILE_LINE])
    expect(r.up).not.toHaveBeenCalled()
  })

  it('is asked all the same when waiting for it fails', async () => {
    const r = rig({ [PAGE]: YOUTUBE })
    r.up.mockRejectedValue(new Error('boom'))
    expect(linesOf(await r.find())).toEqual(['1080p · MP4', '720p · MP4', FILE_LINE])
    expect(r.up).toHaveBeenCalledTimes(1)
  })
})

describe('a question that goes wrong', () => {
  const fails = (): Promise<Asked> => Promise.reject(new Error('boom'))
  const throws = (): never => {
    throw new Error('boom')
  }

  it('counts as one that failed', async () => {
    for (const wrong of [fails, throws]) {
      const r = rig()
      r.ask.mockImplementation(wrong)
      expect(await r.find({ media: [STREAM] })).toEqual({
        ok: false,
        message: NO_VIDEO,
        protected: false
      })
      expect(r.ask).toHaveBeenCalledTimes(2)
      expect(linesOf(await r.find())).toEqual([FILE_LINE])
    }
  })

  it('does not stand in the way of the next one', async () => {
    const r = rig({ [PAGE]: fails, [STREAM.url]: video([720]) })
    expect(linesOf(await r.find())).toEqual(['720p · MP4', FILE_LINE])
    const live = rig({ [PAGE]: fails, [STREAM.url]: ON_AIR })
    expect(await live.find({ media: [STREAM] })).toMatchObject({ message: LIVE })
  })

  it('goes unnoticed when nobody waits for it any more', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const late = (): Promise<Asked> => pause(20).then(fails)
      const r = rig({ [FRAME]: YOUTUBE, [PAGE]: late, [STREAM.url]: fails })
      expect(linesOf(await r.find({ pages: [FRAME, PAGE] }))).toHaveLength(3)
      await pause(60)
      expect(r.ask).toHaveBeenCalledTimes(3)
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
})

describe('presses that come at once', () => {
  /** An engine that answers a question only when it is told to. */
  function held(): Rig & {
    asked: string[]
    answer(url: string, asked: Asked): Promise<void>
    /** How many questions have been asked and not been answered. */
    open(): number
  } {
    const r = rig()
    const open: Array<{ url: string; resolve: (asked: Asked) => void }> = []
    const asked: string[] = []
    r.ask.mockImplementation((url) => {
      asked.push(url)
      return new Promise((resolve) => open.push({ url, resolve }))
    })
    return {
      ...r,
      asked,
      async answer(url, answer) {
        const [question] = open.splice(
          open.findIndex((one) => one.url === url),
          1
        )
        question.resolve(answer)
        await pause(5)
      },
      open: () => open.length
    }
  }

  /** An ask of its own: two pages and two streams, four questions. */
  function four(n: number): Partial<TabAsk> {
    return {
      pages: [`https://site.test/frame/${n}`, `https://site.test/page/${n}`],
      media: [
        { ...STREAM, url: `https://cdn.test/${n}/a.m3u8` },
        { ...STREAM, url: `https://cdn.test/${n}/b.m3u8` }
      ]
    }
  }

  it('start the questions of the very same ask once, and all get its answer', async () => {
    const r = held()
    const over = { ...four(1), cookies: [SID] }
    // Each with objects of its own, as a browser's messages have them.
    const presses = [1, 2, 3, 4].map(() => r.find(structuredClone(over)))
    await pause(5)
    presses.push(r.find(structuredClone(over)))
    await pause(5)
    expect(r.asked).toHaveLength(4)
    expect(r.up).toHaveBeenCalledTimes(1)
    await r.answer(`https://site.test/frame/1`, YOUTUBE)
    for (const offer of await Promise.all(presses)) {
      expect(linesOf(offer)).toEqual(['1080p · MP4', '720p · MP4'])
    }
    expect(r.asked).toHaveLength(4)
  })

  it.each<[string, Partial<TabAsk>]>([
    ['tab', { tab: `${PAGE}#2` }],
    ['title', { title: 'Another' }],
    ['pages', { pages: [FRAME] }],
    ['media', { media: [{ ...STREAM, totalBytes: 1 }] }],
    ['here', { here: 0 }],
    ['player', { player: 'one' }],
    ['userAgent', { userAgent: 'UA 2' }],
    ['cookies', { cookies: [{ ...SID, value: 'abd' }] }]
  ])('ask for themselves when their %s differs', async (_, over) => {
    const r = held()
    const same = { media: [STREAM], player: null, cookies: [SID] }
    void r.find(same)
    void r.find({ ...same, ...over })
    await pause(5)
    expect(r.asked).toHaveLength(4)
  })

  it('ask again once the look is over, whatever it came to', async () => {
    const r = held()
    for (const answer of [YOUTUBE, NOT_FOUND, YOUTUBE]) {
      const finding = r.find({ media: [] })
      await pause(5)
      expect(r.open()).toBe(1)
      await r.answer(PAGE, answer)
      expect((await finding).ok).toBe(answer.ok)
    }
    expect(r.asked).toHaveLength(3)
  })

  it('have eight questions running at most: the rest wait their turn, in their order', async () => {
    const r = held()
    const presses = [1, 2, 3, 4].map((n) => r.find(four(n)))
    await pause(5)
    expect(r.asked).toHaveLength(8)
    // One that is answered makes room for one.
    await r.answer('https://cdn.test/2/b.m3u8', NOT_FOUND)
    expect(r.asked.slice(8)).toEqual(['https://site.test/frame/3'])
    await r.answer('https://site.test/frame/1', NOT_FOUND)
    expect(r.asked.slice(8)).toEqual(['https://site.test/frame/3', 'https://site.test/page/3'])
    while (r.asked.length < 16 || r.open() > 0) {
      expect(r.open()).toBeLessThanOrEqual(8)
      await r.answer(r.asked.findLast((url) => url.includes('site.test')) ?? '', NOT_FOUND)
    }
    for (const offer of await Promise.all(presses)) expect(offer).toMatchObject({ ok: false })
    expect(new Set(r.asked).size).toBe(16)
  })

  it('never start a question whose look is over', async () => {
    const r = held()
    void r.find(four(1))
    void r.find({ ...four(2), media: four(2).media?.slice(1) })
    const third = r.find(four(3))
    const fourth = r.find(four(4))
    await pause(5)
    // Seven of the first two asks, and the first question of the third.
    expect(r.asked).toHaveLength(8)
    expect(r.asked.at(-1)).toBe('https://site.test/frame/3')
    await r.answer('https://site.test/frame/3', YOUTUBE)
    expect((await third).ok).toBe(true)
    expect(r.asked.slice(8)).toEqual(['https://site.test/frame/4'])
    await r.answer('https://site.test/frame/4', YOUTUBE)
    expect((await fourth).ok).toBe(true)
    // Nobody waits: the next ask has the place.
    void r.find(four(5))
    await pause(5)
    expect(r.asked.slice(9)).toEqual(['https://site.test/frame/5'])
  })

  it('go on when a question goes wrong', async () => {
    const r = rig()
    r.ask.mockRejectedValue(new Error('boom'))
    const presses = [1, 2, 3, 4, 5].map((n) => r.find(four(n)))
    for (const offer of await Promise.all(presses)) expect(offer).toMatchObject({ ok: false })
    expect(r.ask).toHaveBeenCalledTimes(20)
  })
})

describe('fileLine', () => {
  const clip = (over: Partial<SniffedMedia>): SniffedMedia => ({ ...FILE, ...over })
  const PLAYBACK = 'https://cdn.test/videoplayback'

  it.each<[string, SniffedMedia, boolean, string]>([
    [
      'a name with a space and no size',
      clip({
        url: 'https://cdn.test/v/My%20Clip.webm?x=1',
        mime: 'video/webm',
        totalBytes: null
      }),
      false,
      'My Clip.webm · WEBM'
    ],
    [
      'a name of 60 characters',
      clip({ url: `https://cdn.test/${'n'.repeat(56)}.mp4`, totalBytes: null }),
      false,
      `${'n'.repeat(39)}… · MP4`
    ],
    [
      'a name of 40 characters',
      clip({ url: `https://cdn.test/${'n'.repeat(36)}.mp4`, totalBytes: null }),
      false,
      `${'n'.repeat(36)}.mp4 · MP4`
    ],
    [
      'a name without an ending',
      clip({ url: PLAYBACK, totalBytes: MB }),
      false,
      'videoplayback · MP4 · 1.0 MB'
    ],
    [
      'neither an ending nor a type',
      clip({ url: PLAYBACK, mime: null, totalBytes: MB }),
      false,
      'videoplayback · FILE · 1.0 MB'
    ],
    [
      'the file of the clicked player',
      clip({ url: PLAYBACK, totalBytes: MB }),
      true,
      "This player's file · MP4 · 1.0 MB"
    ],
    [
      'the kind of the clicked player’s file by its own ending',
      clip({ url: 'https://cdn.test/a.webm', mime: null, totalBytes: MB }),
      true,
      "This player's file · WEBM · 1.0 MB"
    ],
    [
      'a known type before the ending of the address',
      clip({ url: 'https://cdn.test/get.php?id=3' }),
      false,
      'get.php · MP4 · 5.0 MB'
    ],
    [
      'a known type by the ending of its files',
      clip({ url: PLAYBACK, mime: 'video/quicktime', totalBytes: null }),
      false,
      'videoplayback · MOV'
    ],
    [
      'the ending of the address before a type that is not known',
      clip({ url: 'https://cdn.test/a.webm', mime: 'video/3gpp', totalBytes: null }),
      false,
      'a.webm · WEBM'
    ],
    [
      'a type that is not known and has a short name',
      clip({ url: PLAYBACK, mime: 'video/3gpp', totalBytes: null }),
      false,
      'videoplayback · 3GPP'
    ],
    [
      'a type that is not known and has a long name',
      clip({ url: PLAYBACK, mime: 'video/x-msvideo', totalBytes: null }),
      false,
      'videoplayback · FILE'
    ],
    [
      'a type without a name',
      clip({ url: PLAYBACK, mime: 'video/', totalBytes: null }),
      false,
      'videoplayback · FILE'
    ],
    [
      'an ending that is too long',
      clip({ url: 'https://cdn.test/a.movie', totalBytes: null }),
      false,
      'a.movie · MP4'
    ],
    [
      'a name that cannot be decoded',
      clip({ url: 'https://cdn.test/100%.mp4', totalBytes: null }),
      false,
      '100%.mp4 · MP4'
    ],
    [
      'an address without a name',
      clip({ url: 'https://cdn.test/v/', totalBytes: MB }),
      false,
      'MP4 · 1.0 MB'
    ]
  ])('%s', (_, media, here, line) => {
    expect(fileLine(media, here)).toBe(line)
  })

  it.each([
    ['line breaks and a tab', 'a%0Ab%09c%E2%80%A8d.mp4', 'a b c d.mp4 · MP4'],
    ['NUL and another control character', 'a%00b%C2%85.mp4', 'ab.mp4 · MP4'],
    ['NUL between two spaces', 'a%20%00%20b.mp4', 'a b.mp4 · MP4'],
    ['a change of direction', '%E2%80%AE4pm.exe%E2%81%A9', '4pm.exe · EXE'],
    ['characters without a width', '%EF%BB%BFa%E2%80%8Bb%C2%AD.mp4', 'ab.mp4 · MP4'],
    ['spaces around it', '%20a.mp4%0A', 'a.mp4 · MP4'],
    ['spaces only', '%20%20', 'FILE'],
    ['nothing that shows', '%E2%80%8B%0A%E2%80%AE', 'FILE'],
    ['joiners only', '%E2%80%8D%20%E2%80%8C', 'FILE'],
    ['joiners around it', '%E2%80%8D%20a.mp4%E2%80%8C', 'a.mp4 · MP4']
  ])('cleans up a name with %s', (_, name, line) => {
    const url = `https://cdn.test/v/${name}`
    expect(fileLine(clip({ url, mime: null, totalBytes: null }), false)).toBe(line)
  })

  it('keeps the joiners in a name, but none where it is cut', () => {
    const line = (name: string): string =>
      fileLine(
        clip({ url: `https://cdn.test/${encodeURIComponent(name)}`, totalBytes: null }),
        false
      )
    expect(line(`${JOINED}.mp4`)).toBe(`${JOINED}.mp4 · MP4`)
    const n = 'n'.repeat(37)
    // The 39th character is the first joiner of the family.
    expect(line(`${n}👨\u200d👩\u200d👧.mp4`)).toBe(`${n}👨… · MP4`)
  })

  it('does not cut an emoji in two', () => {
    const url = `https://cdn.test/${encodeURIComponent('🎬'.repeat(50))}`
    expect(fileLine(clip({ url, totalBytes: null }), false)).toBe(`${'🎬'.repeat(39)}… · MP4`)
  })
})

describe('fallbackFileName', () => {
  const PLAIN = 'https://a.test/get'

  it.each<[string, string | null, string, string]>([
    ['AC/DC: Live', 'video/webm', PLAIN, 'AC-DC Live.webm'],
    ['AC/DC: Live', 'audio/mpeg', PLAIN, 'AC-DC Live.mp3'],
    ['AC/DC: Live', null, 'https://a.test/a.mov', 'AC-DC Live.mov'],
    ['AC/DC: Live', null, 'https://a.test/A.MOV?x=1.avi', 'AC-DC Live.mov'],
    ['AC/DC: Live', null, PLAIN, 'AC-DC Live.mp4'],
    ['AC/DC: Live', 'constructor', PLAIN, 'AC-DC Live.mp4'],
    ['AC/DC: Live', 'application/octet-stream', 'https://a.test/a.movie', 'AC-DC Live.mp4'],
    // The type says more than the address.
    ['AC/DC: Live', 'video/webm', 'https://a.test/a.php', 'AC-DC Live.webm'],
    ['', null, PLAIN, 'video.mp4'],
    ['', 'video/webm', PLAIN, 'video.webm'],
    ['Costs $& more', 'video/webm', PLAIN, 'Costs $& more.webm']
  ])('%j with the type %j at %s is %s', (title, mime, url, name) => {
    expect(fallbackFileName(title, { ...FILE, mime, url })).toBe(name)
  })

  it.each([
    ['video/mp4', 'mp4'],
    ['video/webm', 'webm'],
    ['video/quicktime', 'mov'],
    ['video/x-matroska', 'mkv'],
    ['video/ogg', 'ogv'],
    ['audio/mpeg', 'mp3'],
    ['audio/mp4', 'm4a'],
    ['audio/aac', 'aac'],
    ['audio/ogg', 'ogg'],
    ['audio/webm', 'weba'],
    ['audio/wav', 'wav'],
    ['audio/x-wav', 'wav'],
    ['audio/flac', 'flac']
  ])('%s ends in .%s', (mime, ending) => {
    expect(fallbackFileName('A', { ...FILE, mime, url: PLAIN })).toBe(`A.${ending}`)
  })
})

it('writes sizes and qualities with the words of the window', () => {
  expect(rendererFormat.formatBytes).toBe(formatBytes)
  expect(rendererFormat.choiceLine).toBe(choiceLine)
})
