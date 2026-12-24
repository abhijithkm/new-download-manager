/**
 * The extension's worker and the app, joined the way a browser joins them: what one side sends
 * reaches the other as JSON. Made up are only the browser itself and the video engine's answers.
 */
import { createTabMedia, type TabMedia } from '../../src/extension/tab-media'
import {
  createVideoFlow,
  type AskedFrom,
  type VideoFlow,
  type VideoList
} from '../../src/extension/video'
import type { Peer } from '../../src/main/capture/messages'
import { createCapture } from '../../src/main/capture/service'
import { defaultSettings } from '../../src/main/settings/settings'
import { createTabSearch } from '../../src/main/video/tab'
import type { ClickedPlayer } from '../../src/shared/capture'

const TAB_ID = 5
const NO_VIDEO = 'No video found on this page'
const SEVERAL =
  'This page has several videos. Open the one you want on its own page and press the button there.'

function asJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** The engine's answer for a video, in one quality that tells whose it is. */
function video(height: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  const format = { format_id: `f${height}`, ext: 'mp4', height, vcodec: 'avc1', acodec: 'mp4a' }
  return { extractor_key: 'Generic', title: 'master', formats: [format], ...over }
}

/** What the engine answers by address; a text is the reason why there is nothing. */
type Engine = Record<string, Record<string, unknown> | string>

interface World {
  media: TabMedia
  /** The browser starts to get a stream for a frame of the tab. */
  stream(url: string, frameId?: number): Promise<void>
  file(url: string, frameId?: number): Promise<void>
  /** Somebody presses the button of a player, or opens the popup. */
  find(from: AskedFrom, title?: string): Promise<VideoList>
  /** Picks the row that is chosen first, and says which address is downloaded. */
  pick(list: VideoList, by?: 'popup'): Promise<string>
  /** The addresses the engine was asked about. */
  asked: string[]
}

function world(address: string, engine: Engine): World {
  const asked: string[] = []
  const downloads: string[] = []
  let tabUrl = address
  let flow: VideoFlow | null = null

  const search = createTabSearch({
    up: async () => {},
    ask: async (url) => {
      asked.push(url)
      const answer = engine[url] ?? NO_VIDEO
      return typeof answer === 'string' ? { ok: false, reason: answer } : { ok: true, answer }
    },
    quality: () => 'best'
  })
  const peer: Peer = { id: 1, browser: 'chrome', send: (message) => flow?.app(asJson(message)) }
  const capture = createCapture({
    settings: () => defaultSettings('C:\\Downloads'),
    updateSettings: () => {},
    onSettingsChange: () => () => {},
    peers: () => [peer],
    addCaptured: async ({ url }) => {
      downloads.push(url)
      return { ok: true, id: 1 }
    },
    drop: async () => {},
    engineUp: () => true,
    stopCountdown: () => {},
    announce: () => {},
    refused: () => {},
    video: {
      find: search.find,
      addVideo: async ({ url }) => {
        downloads.push(url)
        return { ok: true, id: 2 }
      }
    }
  })

  const kept = new Map<string, unknown>()
  const media = createTabMedia({
    get: async (key) => kept.get(key),
    set: async (key, value) => void kept.set(key, asJson(value)),
    remove: async (key) => void kept.delete(key)
  })
  flow = createVideoFlow({
    link: {
      status: () => 'connected',
      rules: () => ({ capture: true, blockedTypes: [], minBytes: null, offSites: [] }),
      video: () => true,
      send: (message) => {
        capture.message(peer, asJson(message))
        return true
      }
    },
    media,
    cookiesFor: async () => [],
    loginSites: async () => [],
    userAgent: 'UA 1',
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout)
  })
  const { find, pick } = flow

  const seen = (url: string, frameId: number, type: string, mime: string): Promise<void> =>
    media.seen(TAB_ID, frameId, undefined, {
      url,
      type,
      statusCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: mime }]
    })
  return {
    media: {
      ...media,
      moved: (tabId, to) => {
        tabUrl = to
        return media.moved(tabId, to)
      }
    },
    stream: (url, frameId = 0) => seen(url, frameId, 'xmlhttprequest', 'application/x-mpegurl'),
    file: (url, frameId = 0) => seen(url, frameId, 'media', 'video/mp4'),
    find: (from, title = 'The page') => find({ id: TAB_ID, url: tabUrl, title }, from),
    async pick(list, by = TAB_ID) {
      if (!list.ok) throw new Error(`nothing to pick: ${list.message}`)
      const answer = await pick(list.askId, list.preferred, by)
      expect(answer.ok).toBe(true)
      return downloads.at(-1) ?? 'nothing'
    },
    asked
  }
}

/** The button over a player, in the page itself when no frame is named. */
function over(
  frameUrl: string,
  src: string | null,
  frameId = 0,
  player: ClickedPlayer = 'one'
): AskedFrom {
  return { frameId, frameUrl, src, player }
}

function linesOf(list: VideoList): string[] {
  if (!list.ok) throw new Error(`no list: ${list.message}`)
  return list.lines
}

describe('the one player of a page', () => {
  const PAGE = 'https://films.test/watch/7'
  const LIST = 'https://cdn.test/7/master.m3u8'
  const CLIP = 'https://cdn.test/7/clip.mp4'

  it('gives the video of its page, under the name it has there', async () => {
    const w = world(PAGE, { [PAGE]: video(1080, { extractor_key: 'Films', title: 'Film 7' }) })
    await w.media.loaded(TAB_ID, PAGE)
    await w.stream(LIST)

    const list = await w.find(over(PAGE, null))

    expect(list).toMatchObject({ title: 'Film 7', lines: ['1080p · MP4'], preferred: 0 })
    expect(await w.pick(list)).toBe(PAGE)
  })

  it('gives its stream when the engine finds nothing in the page', async () => {
    const w = world(PAGE, { [LIST]: video(720) })
    await w.media.loaded(TAB_ID, PAGE)
    await w.stream(LIST)

    const list = await w.find(over(PAGE, null), 'Film 7')

    expect(list).toMatchObject({ title: 'Film 7', lines: ['720p · MP4'], preferred: 0 })
    expect(await w.pick(list)).toBe(LIST)
  })

  it('gives the file it plays', async () => {
    const w = world(PAGE, {})
    await w.media.loaded(TAB_ID, PAGE)
    await w.file(CLIP)

    const list = await w.find(over(PAGE, `${CLIP}#t=3`))

    expect(linesOf(list)).toEqual(["This player's file · MP4"])
    expect(await w.pick(list)).toBe(CLIP)
  })
})

describe('one of several players', () => {
  const FEED = 'https://feed.test/home'
  const streamOf = (n: number): string => `https://cdn.test/${n}/index.m3u8`

  /** A page with so many players, each with a stream of its own; the engine finds the first. */
  async function feed(players: number): Promise<World> {
    const numbers = Array.from({ length: players }, (_, i) => i + 1)
    const w = world(FEED, {
      [FEED]: video(100, { webpage_url: FEED }),
      ...Object.fromEntries(numbers.map((n) => [streamOf(n), video(100 + n)]))
    })
    await w.media.loaded(TAB_ID, FEED)
    for (const n of numbers) await w.stream(streamOf(n))
    return w
  }

  it.each<[string, number, number]>([
    ['the last of five', 5, 5],
    ['the first of five', 5, 1],
    // The tab keeps eight streams: the ninth was never noted.
    ['the ninth', 9, 9]
  ])('gives the stream it plays itself: %s', async (_name, players, clicked) => {
    const w = await feed(players)

    const list = await w.find(over(FEED, `${streamOf(clicked)}#t=1`), 'Home')

    expect(list).toMatchObject({ title: 'Home', preferred: 0 })
    expect(linesOf(list)).toEqual([`${100 + clicked}p · MP4`])
    expect(await w.pick(list)).toBe(streamOf(clicked))
  })

  it('gives the stream of its own frame, not that of an advert before it', async () => {
    const PAGE = 'https://films.test/movie/7'
    const ADVERT = 'https://ads.test/slot'
    const PLAYER = 'https://player.test/embed/7'
    const FILM = 'https://cdn.test/film7/master.m3u8'
    const w = world(PAGE, {
      'https://cdn.test/spot/master.m3u8': video(480),
      'https://cdn.test/spot/1080.m3u8': video(480),
      [FILM]: video(1080)
    })
    await w.media.loaded(TAB_ID, PAGE)
    await w.media.player(TAB_ID, 3, ADVERT)
    await w.stream('https://cdn.test/spot/master.m3u8', 3)
    await w.stream('https://cdn.test/spot/1080.m3u8', 3)
    await w.media.player(TAB_ID, 7, PLAYER)
    await w.stream(FILM, 7)

    const list = await w.find(over(PLAYER, null, 7), 'Film 7')

    expect(list).toMatchObject({ title: 'Film 7', lines: ['1080p · MP4'] })
    expect(await w.pick(list)).toBe(FILM)
  })
})

describe('a page whose videos nobody can tell apart', () => {
  it('gives no stream of a feed that a script feeds, but the popup the first', async () => {
    const FEED = 'https://feed.test/home'
    const streams = [1, 2, 3].map((n) => `https://cdn.test/${n}/master.m3u8`)
    const w = world(FEED, Object.fromEntries(streams.map((url) => [url, video(720)])))
    await w.media.loaded(TAB_ID, FEED)
    for (const url of streams) await w.stream(url)
    await w.file('https://cdn.test/click.mp4')

    expect(await w.find(over(FEED, null, 0, 'several'))).toMatchObject({
      ok: false,
      message: SEVERAL
    })
    expect(linesOf(await w.find('popup'))).toEqual(['720p · MP4', 'click.mp4 · MP4'])
  })

  const CHANNEL = 'https://video.test/@some/videos'
  const NEWEST = 'https://video.test/watch?v=newest'

  function channel(count: number): World {
    const entry = video(1080, {
      extractor_key: 'Video',
      title: 'The newest upload',
      webpage_url: NEWEST
    })
    const list = { _type: 'playlist', extractor_key: 'VideoTab', playlist_count: count }
    return world(CHANNEL, { [CHANNEL]: { ...list, entries: [entry] } })
  }

  it('does not give the newest video of a channel for a preview on its page', async () => {
    const w = channel(30)
    await w.media.loaded(TAB_ID, CHANNEL)

    expect(await w.find(over(CHANNEL, null))).toMatchObject({ ok: false, message: SEVERAL })
    expect(await w.pick(await w.find('popup'), 'popup')).toBe(NEWEST)
  })

  it('gives the video of a list that has only that one', async () => {
    const w = channel(1)
    await w.media.loaded(TAB_ID, CHANNEL)

    const list = await w.find(over(CHANNEL, null))

    expect(list).toMatchObject({ title: 'The newest upload', lines: ['1080p · MP4'] })
    expect(await w.pick(list)).toBe(NEWEST)
  })
})

describe('a page that goes on to the next video by itself', () => {
  const pageOf = (n: number): string => `https://films.test/watch?v=${n}`
  const streamOf = (n: number): string => `https://cdn.test/${n}/master.m3u8`

  it.each<[string, AskedFrom]>([
    ['the button', over(pageOf(3), null)],
    ['the popup', 'popup']
  ])('gives the present video to %s', async (_name, from) => {
    const w = world(pageOf(1), {
      [streamOf(1)]: video(101),
      [streamOf(2)]: video(102),
      [streamOf(3)]: video(103)
    })
    await w.media.loaded(TAB_ID, pageOf(1))
    await w.stream(streamOf(1))
    await w.media.moved(TAB_ID, pageOf(2))
    await w.stream(streamOf(2))
    await w.media.moved(TAB_ID, pageOf(3))
    await w.stream(streamOf(3))

    const list = await w.find(from, 'Third video')

    expect(list).toMatchObject({ title: 'Third video', lines: ['103p · MP4'] })
    expect(w.asked).toEqual([pageOf(3), streamOf(3), streamOf(1)])
  })

  it('still gives it after eight others', async () => {
    const w = world(pageOf(1), { [streamOf(8)]: video(108), [streamOf(9)]: video(109) })
    await w.media.loaded(TAB_ID, pageOf(1))
    for (let n = 1; n <= 8; n++) await w.stream(streamOf(n))
    await w.media.moved(TAB_ID, pageOf(9))
    await w.stream(streamOf(9))

    expect(await w.pick(await w.find(over(pageOf(9), null)))).toBe(streamOf(9))
  })
})
