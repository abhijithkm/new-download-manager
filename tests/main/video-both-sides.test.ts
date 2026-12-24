/**
 * The extension's worker and the app, joined the way a browser joins them: what one side sends
 * reaches the other as JSON. Made up are only the browser itself and the video engine's answers.
 */
import type { AskedFrom, VideoList } from '../../src/extension/video'
import type { ClickedPlayer } from '../../src/shared/capture'
import { joinSides, TAB_ID, type BothSides } from '../helpers/both-sides'

const NO_VIDEO = 'No video found on this page'
const SEVERAL =
  'This page has several videos. Open the one you want on its own page and press the button there.'

/** The engine's answer for a video, in one quality that tells whose it is. */
function video(height: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  const format = { format_id: `f${height}`, ext: 'mp4', height, vcodec: 'avc1', acodec: 'mp4a' }
  return { extractor_key: 'Generic', title: 'master', formats: [format], ...over }
}

/** What the engine answers by address; a text is the reason why there is nothing. */
type Engine = Record<string, Record<string, unknown> | string>

function world(address: string, engine: Engine): BothSides {
  return joinSides(address, async (url) => {
    const answer = engine[url] ?? NO_VIDEO
    return typeof answer === 'string' ? { ok: false, reason: answer } : { ok: true, answer }
  })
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

  describe('that goes up to another quality', () => {
    const own = (name: string): string => `https://cdn.test/7/${name}.m3u8`
    /** A format of an HLS stream: its own list, and what the main list says of it. */
    const format = (name: string, says: Record<string, unknown>): Record<string, unknown> => ({
      format_id: name,
      protocol: 'm3u8_native',
      url: own(name),
      ...says
    })
    const picture = (height: number): Record<string, unknown> =>
      format(`v${height}`, { height, vcodec: 'avc1', acodec: 'none' })
    const sound = format('audio', { vcodec: 'none' })
    const ENGINE: Engine = {
      [LIST]: { extractor_key: 'Generic', formats: [sound, picture(720), picture(1080)] },
      // The own list of a quality tells neither its height nor that it is silent.
      [own('v1080')]: { extractor_key: 'Generic', formats: [format('v1080', {})] }
    }

    describe.each(['', '#', '#t=95', '#/clip/7', '?t=95'])(
      'after the address got "%s"',
      (change) => {
        it.each<[string, AskedFrom]>([
          ['the button', over(PAGE, null)],
          ['the popup', 'popup']
        ])('keeps all its qualities for %s', async (_name, from) => {
          const w = world(PAGE, ENGINE)
          await w.media.loaded(TAB_ID, PAGE)
          for (const url of [LIST, own('v720'), own('audio')]) await w.stream(url)
          if (change !== '') await w.media.moved(TAB_ID, PAGE + change)
          await w.stream(own('v1080'))

          const list = await w.find(from, 'Film 7')

          expect(linesOf(list)).toEqual(['1080p · MP4', '720p · MP4'])
          expect(await w.pick(list, from === 'popup' ? from : undefined)).toBe(LIST)
          expect(w.picked.at(-1)?.format).toBe('v1080+audio')
        })
      }
    )

    it('keeps them also when the tab had no room for one more stream', async () => {
      const w = world(PAGE, ENGINE)
      await w.media.loaded(TAB_ID, PAGE)
      await w.stream(LIST)
      for (let n = 1; n <= 7; n++) await w.stream(own(`v${n}`))
      await w.media.moved(TAB_ID, `${PAGE}?t=95`)
      await w.stream(own('v1080'))

      expect(await w.pick(await w.find(over(PAGE, null)))).toBe(LIST)
    })

    // The film before this one has its main list among the notes too, and that names other lists.
    it.each<[string, AskedFrom]>([
      ['the button', over(PAGE, null)],
      ['the popup', 'popup']
    ])('keeps them for %s after the next film and a place in it', async (_name, from) => {
      const before = 'https://cdn.test/6/master.m3u8'
      const w = world(PAGE, { ...ENGINE, [before]: video(480) })
      await w.media.loaded(TAB_ID, `${PAGE}?v=6`)
      for (const url of [before, 'https://cdn.test/6/v480.m3u8']) await w.stream(url)
      await w.media.moved(TAB_ID, `${PAGE}?v=7`)
      for (const url of [LIST, own('v720'), own('audio')]) await w.stream(url)
      await w.media.moved(TAB_ID, `${PAGE}?v=7&t=95`)
      await w.stream(own('v1080'))

      const list = await w.find(from, 'Film 7')

      expect(w.asked.slice(1)).toEqual([own('v1080'), LIST])
      expect(linesOf(list)).toEqual(['1080p · MP4', '720p · MP4'])
      expect(await w.pick(list, from === 'popup' ? from : undefined)).toBe(LIST)
      expect(w.picked.at(-1)?.format).toBe('v1080+audio')
    })
  })
})

describe('one of several players', () => {
  const FEED = 'https://feed.test/home'
  const streamOf = (n: number): string => `https://cdn.test/${n}/index.m3u8`

  /** A page with so many players, each with a stream of its own; the engine finds the first. */
  async function feed(players: number): Promise<BothSides> {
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

  describe("the video's own page, with another player fed by a script on it", () => {
    const WATCH = 'https://video.test/watch?v=7'
    const LOGIN = 'This video needs a login'
    const LOGIN_HINT =
      'Switch on "Use my login on this site" in the extension\'s popup and try again.'
    const LIVE_NOW = video(720, { extractor_key: 'Video', is_live: true })
    const FOUND_HINT =
      '"Find video on this page" in the extension\'s popup lists what it finds here.'

    it.each<[string, Engine[string], string, string | null]>([
      ['a login', LOGIN, LOGIN, LOGIN_HINT],
      ['live', LIVE_NOW, 'Live streams are not supported', null],
      ['not reached', 'Could not reach the site', 'Could not reach the site', null],
      ['nothing', NO_VIDEO, SEVERAL, FOUND_HINT]
    ])('gives the true reason: %s', async (_name, answer, message, hint) => {
      const w = world(WATCH, { [WATCH]: answer })
      await w.media.loaded(TAB_ID, WATCH)
      await w.stream('https://cdn.test/7/master.m3u8')
      await w.stream('https://cdn.test/advert/master.m3u8')
      await w.file('https://cdn.test/click.mp4')

      const list = await w.find(over(WATCH, null, 0, 'several'))

      expect(list).toEqual({ ok: false, message, protected: false, hint })
    })
  })

  it('gives no other video for the stream a player plays when that is live', async () => {
    const PAGE = 'https://films.test/live/7'
    const [own, other] = ['live', 'other'].map((name) => `https://cdn.test/${name}.m3u8`)
    const w = world(PAGE, {
      [PAGE]: video(1080),
      [own]: video(720, { is_live: true }),
      [other]: video(480)
    })
    await w.media.loaded(TAB_ID, PAGE)
    await w.stream(other)
    await w.stream(own)

    expect(await w.find(over(PAGE, own))).toMatchObject({
      ok: false,
      message: 'Live streams are not supported'
    })
  })

  const CHANNEL = 'https://video.test/@some/videos'
  const NEWEST = 'https://video.test/watch?v=newest'

  function channel(count: number): BothSides {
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
    expect(w.asked).toEqual([pageOf(3), streamOf(3), streamOf(2)])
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
