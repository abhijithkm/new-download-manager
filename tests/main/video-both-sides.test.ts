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

  describe('that goes from one quality to another', () => {
    const own = (name: string): string => `https://cdn.test/${name}.m3u8`
    const HEIGHTS = [360, 720, 1080]

    /** What the engine answers for a film: its main list, and each of the lists that names. */
    function film(n: number): Engine {
      const format = (name: string, says = {}): Record<string, unknown> => ({
        format_id: name,
        protocol: 'm3u8_native',
        url: own(`${n}/${name}`),
        ...says
      })
      const pictures = HEIGHTS.map((height) =>
        format(`v${height}`, { height, vcodec: 'avc1', acodec: 'none' })
      )
      // The own list of a quality tells neither its height nor that it is silent.
      const alone = ['audio', ...HEIGHTS.map((height) => `v${height}`)].map((name) => [
        own(`${n}/${name}`),
        { extractor_key: 'Generic', formats: [format(name)] }
      ])
      return {
        [own(`${n}/master`)]: {
          extractor_key: 'Generic',
          formats: [format('audio', { vcodec: 'none' }), ...pictures]
        },
        ...Object.fromEntries(alone)
      }
    }

    /** The tab goes through these: a change of its address, or a stream it is answered. */
    async function through(w: BothSides, steps: string): Promise<void> {
      await w.media.loaded(TAB_ID, PAGE)
      for (const step of steps.split(' ')) {
        if (/^[?#]/.test(step)) await w.media.moved(TAB_ID, PAGE + step)
        else await w.stream(own(step))
      }
    }

    const START = '7/master 7/v720 7/audio'
    const NEXT = `?v=6 6/master 6/v720 ?v=7 ${START}`

    // The last column: the streams the engine is asked about.
    describe.each<[string, string, string]>([
      ['with no change of the address', `${START} 7/v1080`, '7/master 7/v720'],
      ['after a "#"', `${START} # 7/v1080`, '7/master 7/v720'],
      ['after a place behind the "#"', `${START} #t=95 7/v1080`, '7/master 7/v720'],
      ['after a route behind the "#"', `${START} #/clip/7 7/v1080`, '7/v1080 7/master'],
      ['after a place behind the "?"', `${START} ?t=95 7/v1080`, '7/v1080 7/master'],
      ['after the next film and a place in it', `${NEXT} ?v=7&t=95 7/v1080`, '7/v1080 7/master'],
      [
        'after each of two places',
        `${START} ?t=9 7/v1080 ?t=95 7/v360`,
        '7/v360 7/v1080 7/master 7/v720 7/audio'
      ],
      [
        'after each of two places in the next film',
        `${NEXT} ?v=7&t=9 7/v1080 ?v=7&t=95 7/v360`,
        '7/v360 7/v1080 7/master 7/v720 7/audio 6/master 6/v720'
      ],
      [
        'after each of two places, with no room for one more stream',
        '7/master 7/1 7/2 7/3 7/4 7/5 7/v720 ?t=9 7/v1080 ?t=95 7/v360',
        // The eighth stream still waits for a place when the main list has answered.
        '7/v360 7/v1080 7/master 7/2 7/3 7/4 7/5'
      ]
    ])('%s', (_when, steps, asked) => {
      it.each<[string, AskedFrom]>([
        ['the button', over(PAGE, null)],
        ['the popup', 'popup']
      ])('keeps all its qualities for %s', async (_name, from) => {
        const w = world(PAGE, { ...film(6), ...film(7) })
        await through(w, steps)

        const list = await w.find(from, 'Film 7')

        expect(linesOf(list)).toEqual(['1080p · MP4', '720p · MP4', '360p · MP4'])
        expect(await w.pick(list, from === 'popup' ? from : undefined)).toBe(LIST)
        expect(w.picked.at(-1)?.format).toBe('v1080+audio')
        expect(w.asked.slice(1)).toEqual(asked.split(' ').map(own))
      })
    })

    it('gives the latest list of a site that has no main list', async () => {
      const w = world(PAGE, { ...film(7), [LIST]: NO_VIDEO })
      await through(w, '7/v720 7/audio ?t=9 7/v360 ?t=95 7/v1080')

      const list = await w.find(over(PAGE, null))

      expect(linesOf(list)).toEqual(['Original · MP4'])
      expect(await w.pick(list)).toBe(own('7/v1080'))
      const asked = '7/v1080 7/v360 7/v720 7/audio'.split(' ')
      expect(w.asked.slice(1)).toEqual(asked.map(own))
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
