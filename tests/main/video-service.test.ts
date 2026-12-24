import type { Asked } from '../../src/main/engine/ytdlp/engine'
import type { ProbeResult } from '../../src/main/net/probe'
import { createVideoService, isPageOrStream } from '../../src/main/video/service'
import type { VideoQuality } from '../../src/shared/types'
import { firstAnswer } from '../helpers/video-answer'
import { pause } from '../helpers/wait'

const PAGE = 'https://video.test/watch?v=abc'
const OUT_OF_DATE = 'That list is out of date. Add the address again.'
const MINUTE = 60_000

describe('isPageOrStream', () => {
  it.each([
    ['text/html', 'https://a.test/x'],
    ['application/xhtml+xml', 'https://a.test/x'],
    ['application/vnd.apple.mpegurl', 'https://a.test/x'],
    ['application/x-mpegurl', 'https://a.test/x'],
    ['audio/mpegurl', 'https://a.test/x'],
    ['audio/x-mpegurl', 'https://a.test/x'],
    ['application/dash+xml', 'https://a.test/x'],
    ['Text/HTML; charset=utf-8', 'https://a.test/x'],
    [null, 'https://a.test/v/master.M3U8?t=1'],
    ['application/octet-stream', 'https://a.test/a.mpd']
  ])('%j at %s is a page or a stream', (type, address) => {
    expect(isPageOrStream(type, address)).toBe(true)
  })

  it.each([
    ['video/mp4', 'https://a.test/a.mp4'],
    [null, 'https://a.test/a.zip'],
    ['application/json', 'https://a.test/a.json'],
    [null, 'https://a.test/a.zip?name=x.m3u8']
  ])('%j at %s is neither', (type, address) => {
    expect(isPageOrStream(type, address)).toBe(false)
  })
})

interface Rig {
  service: ReturnType<typeof createVideoService>
  ask: ReturnType<typeof vi.fn<(url: string) => Promise<Asked>>>
  up: ReturnType<typeof vi.fn<() => Promise<void>>>
  /** Moves the clock on. */
  later(ms: number): void
  /** Changes "Preferred quality". */
  prefer(quality: VideoQuality): void
}

function rig(
  answer: () => Promise<Asked> = async () => ({ ok: true, answer: firstAnswer() }),
  quality: VideoQuality = '1080p'
): Rig {
  let at = Date.parse('2026-12-23T10:00:00.000Z')
  const ask = vi.fn<(url: string) => Promise<Asked>>(async () => answer())
  const up = vi.fn<() => Promise<void>>(async () => {})
  const service = createVideoService({ up, ask, quality: () => quality, now: () => new Date(at) })
  return {
    service,
    ask,
    up,
    later(ms) {
      at += ms
    },
    prefer(next) {
      quality = next
    }
  }
}

function okFirst(over: Partial<Extract<ProbeResult, { ok: true }>> = {}): ProbeResult {
  return {
    ok: true,
    finalUrl: PAGE,
    fileName: 'watch',
    totalBytes: null,
    resumable: false,
    mimeType: 'text/html',
    validator: null,
    ...over
  }
}

describe('inspect', () => {
  it('turns the answer into an offer, with the quality that is preferred', async () => {
    const r = rig()
    const result = await r.service.inspect(PAGE)
    expect(result).toMatchObject({
      ok: true,
      offer: { id: 1, title: 'A/B: test?', preferred: 1 }
    })
    if (result.ok) expect(result.offer.choices).toHaveLength(4)
    expect(r.ask).toHaveBeenCalledWith(PAGE)
  })

  it('gives the remembered offer to the same address for 5 minutes', async () => {
    const r = rig()
    await r.service.inspect(PAGE)
    expect(await r.service.inspect(PAGE)).toMatchObject({ ok: true, offer: { id: 1 } })
    r.later(4 * MINUTE)
    expect(await r.service.inspect(PAGE)).toMatchObject({ ok: true, offer: { id: 1 } })
    expect(r.ask).toHaveBeenCalledTimes(1)
    r.later(2 * MINUTE)
    expect(await r.service.inspect(PAGE)).toMatchObject({ ok: true, offer: { id: 2 } })
    expect(r.ask).toHaveBeenCalledTimes(2)
  })

  it('hands a remembered offer out with the quality that is preferred at that moment', async () => {
    const r = rig()
    const first = await r.service.inspect(PAGE)
    expect(first).toMatchObject({ ok: true, offer: { id: 1, preferred: 1 } })
    r.prefer('360p')
    expect(await r.service.inspect(PAGE)).toEqual({
      ok: true,
      offer: { ...(first.ok && first.offer), preferred: 3 }
    })
    expect(r.ask).toHaveBeenCalledTimes(1)
    expect(r.service.resolve(1, '18').ok).toBe(true)
  })

  it('asks once when the same address is asked twice before the answer comes', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const r = rig(async () => {
      await gate
      return { ok: true, answer: firstAnswer() }
    })
    const first = r.service.inspect(PAGE)
    const second = r.service.inspect(PAGE)
    release()
    expect(await first).toEqual(await second)
    expect(r.ask).toHaveBeenCalledTimes(1)
  })

  it('waits for the engine to be up before it asks, and asks once for two questions', async () => {
    const r = rig()
    let release!: () => void
    r.up.mockReturnValue(new Promise<void>((resolve) => (release = resolve)))
    const first = r.service.inspect(PAGE)
    const second = r.service.inspect(PAGE)
    await pause(20)
    expect(r.ask).not.toHaveBeenCalled()
    release()
    expect(await first).toMatchObject({ ok: true, offer: { id: 1 } })
    expect(await second).toEqual(await first)
    expect(r.ask).toHaveBeenCalledTimes(1)
    expect(r.up).toHaveBeenCalledTimes(1)
  })

  it('asks all the same when waiting for the engine fails', async () => {
    const r = rig()
    r.up.mockRejectedValue(new Error('boom'))
    expect(await r.service.inspect(PAGE)).toMatchObject({ ok: true, offer: { id: 1 } })
    expect(r.up).toHaveBeenCalledTimes(1)
    expect(r.ask).toHaveBeenCalledTimes(1)
  })

  it('passes on why the engine refused, and that the video is protected', async () => {
    const r = rig(async () => ({
      ok: false,
      reason: "Protected video, can't download",
      protected: true,
      definite: true
    }))
    expect(await r.service.inspect(PAGE)).toEqual({
      ok: false,
      reason: "Protected video, can't download",
      protected: true,
      definite: true
    })
  })

  it('passes on a plain reason without the protected mark', async () => {
    const r = rig(async () => ({ ok: false, reason: 'This video needs a login', definite: true }))
    expect(await r.service.inspect(PAGE)).toEqual({
      ok: false,
      reason: 'This video needs a login',
      definite: true
    })
  })

  it('passes on a reason that is not certain without a mark', async () => {
    const r = rig(async () => ({ ok: false, reason: 'Could not reach the site' }))
    expect(await r.service.inspect(PAGE)).toEqual({ ok: false, reason: 'Could not reach the site' })
  })

  it('says so when the answer holds no video', async () => {
    const r = rig(async () => ({ ok: true, answer: { title: 'x', formats: [] } }))
    expect(await r.service.inspect(PAGE)).toEqual({
      ok: false,
      reason: 'No video found on this page'
    })
  })

  it('does not take a live stream', async () => {
    const r = rig(async () => ({ ok: true, answer: { ...firstAnswer(), is_live: true } }))
    expect(await r.service.inspect(PAGE)).toEqual({
      ok: false,
      reason: 'Live streams are not supported',
      definite: true
    })
  })

  it('does not ask about an address that is not http or https', async () => {
    const r = rig()
    expect(await r.service.inspect('ftp://x/y')).toEqual({
      ok: false,
      reason: 'No video found on this page'
    })
    expect(await r.service.inspect('not an address')).toEqual({
      ok: false,
      reason: 'No video found on this page'
    })
    expect(r.ask).not.toHaveBeenCalled()
  })

  it('never rejects, also when the question fails', async () => {
    const r = rig(async () => {
      throw new Error('boom')
    })
    expect(await r.service.inspect(PAGE)).toEqual({
      ok: false,
      reason: 'No video found on this page'
    })
  })

  it('does not remember an answer that failed', async () => {
    const r = rig(async () => ({ ok: false, reason: 'This video needs a login' }))
    await r.service.inspect(PAGE)
    await r.service.inspect(PAGE)
    expect(r.ask).toHaveBeenCalledTimes(2)
  })
})

describe('resolve', () => {
  it('names the video, its address and the chosen format', async () => {
    const r = rig()
    await r.service.inspect('https://short.test/x')
    expect(r.service.resolve(1, '299+140')).toEqual({
      ok: true,
      video: { url: PAGE, title: 'A/B: test?', format: '299+140', totalBytes: 61000 }
    })
  })

  it('falls back on the address asked when the answer names no page', async () => {
    const answer = firstAnswer()
    delete answer.webpage_url
    const r = rig(async () => ({ ok: true, answer }))
    await r.service.inspect('https://short.test/x')
    expect(r.service.resolve(1, '18')).toMatchObject({
      ok: true,
      video: { url: 'https://short.test/x', totalBytes: 5000 }
    })
  })

  it('says the list is out of date for a format or an offer it does not know', async () => {
    const r = rig()
    await r.service.inspect(PAGE)
    expect(r.service.resolve(1, '999')).toEqual({ ok: false, message: OUT_OF_DATE })
    expect(r.service.resolve(77, '18')).toEqual({ ok: false, message: OUT_OF_DATE })
  })

  it('forgets an offer after 30 minutes', async () => {
    const r = rig()
    await r.service.inspect(PAGE)
    r.later(29 * MINUTE)
    expect(r.service.resolve(1, '18').ok).toBe(true)
    r.later(2 * MINUTE)
    expect(r.service.resolve(1, '18')).toEqual({ ok: false, message: OUT_OF_DATE })
  })

  it('keeps the newest 20 offers', async () => {
    const r = rig()
    for (let i = 0; i < 21; i++) await r.service.inspect(`https://video.test/watch?v=${i}`)
    expect(r.service.resolve(1, '18')).toEqual({ ok: false, message: OUT_OF_DATE })
    expect(r.service.resolve(2, '18').ok).toBe(true)
    expect(r.service.resolve(21, '18').ok).toBe(true)
  })

  it('asks again for an address whose offer was dropped', async () => {
    const r = rig()
    for (let i = 0; i < 21; i++) await r.service.inspect(`https://video.test/watch?v=${i}`)
    await r.service.inspect('https://video.test/watch?v=0')
    expect(r.ask).toHaveBeenCalledTimes(22)
  })
})

describe('offerFor', () => {
  it('turns a page with a video into the offer to choose from', async () => {
    const r = rig()
    const result = await r.service.offerFor(PAGE, okFirst())
    const inspected = await r.service.inspect(PAGE)
    expect(result).toEqual({
      ok: false,
      message: 'Choose a quality',
      video: inspected.ok ? inspected.offer : undefined
    })
  })

  it('says so for a page without a video', async () => {
    const r = rig(async () => ({ ok: true, answer: { title: 'x' } }))
    expect(await r.service.offerFor(PAGE, okFirst())).toEqual({
      ok: false,
      message: 'No video found on this page'
    })
  })

  it('says why a page holds a video that cannot be had', async () => {
    const r = rig(async () => ({ ok: true, answer: { ...firstAnswer(), is_live: true } }))
    expect(await r.service.offerFor(PAGE, okFirst())).toEqual({
      ok: false,
      message: 'Live streams are not supported'
    })
  })

  it('leaves a file alone and asks nothing', async () => {
    const r = rig()
    const first = okFirst({ finalUrl: 'https://video.test/a.mp4', mimeType: 'video/mp4' })
    expect(await r.service.offerFor('https://video.test/a.mp4', first)).toBeNull()
    expect(r.ask).not.toHaveBeenCalled()
  })

  it('takes a stream whose type says nothing when the address asked ends in .m3u8', async () => {
    const r = rig()
    const first = okFirst({ finalUrl: 'https://cdn.test/list', mimeType: null })
    expect(await r.service.offerFor('https://video.test/a.m3u8', first)).toMatchObject({
      ok: false,
      message: 'Choose a quality'
    })
  })

  it('takes a stream whose type says nothing when the server ended at an .m3u8 address', async () => {
    const r = rig()
    const first = okFirst({ finalUrl: 'https://cdn.test/master.m3u8?t=1', mimeType: null })
    expect(await r.service.offerFor('https://video.test/a.mp4', first)).toMatchObject({
      ok: false,
      message: 'Choose a quality'
    })
    expect(r.ask).toHaveBeenCalledWith('https://video.test/a.mp4')
  })

  it('goes on with a page the server refused, when there is a video in it', async () => {
    const r = rig()
    const first: ProbeResult = { ok: false, reason: 'Server answered 403', refused: true }
    expect(await r.service.offerFor(PAGE, first)).toMatchObject({
      ok: false,
      message: 'Choose a quality'
    })
  })

  const REFUSED: ProbeResult = { ok: false, reason: 'Server answered 403', refused: true }

  it.each<[string, Asked, string]>([
    [
      'a protected video',
      {
        ok: false,
        reason: "Protected video, can't download",
        protected: true,
        definite: true
      },
      "Protected video, can't download"
    ],
    [
      'a video that needs a login',
      { ok: false, reason: 'This video needs a login', definite: true },
      'This video needs a login'
    ],
    [
      'a live stream the engine refused',
      { ok: false, reason: 'Live streams are not supported', definite: true },
      'Live streams are not supported'
    ],
    [
      'a live stream in the answer',
      { ok: true, answer: { ...firstAnswer(), is_live: true } },
      'Live streams are not supported'
    ]
  ])('names %s behind a page the server refused', async (_, asked, message) => {
    const r = rig(async () => asked)
    expect(await r.service.offerFor(PAGE, REFUSED)).toEqual({ ok: false, message })
  })

  it.each<[string, Asked]>([
    ['the answer holds no video', { ok: true, answer: { title: 'x' } }],
    ['the engine found none', { ok: false, reason: 'No video found on this page' }],
    ['the engine was refused too', { ok: false, reason: 'The site refused the download' }]
  ])('leaves a refused page with the server’s own answer when %s', async (_, asked) => {
    const r = rig(async () => asked)
    expect(await r.service.offerFor(PAGE, REFUSED)).toBeNull()
  })

  it('leaves a server that could not be reached alone, and asks nothing', async () => {
    const r = rig()
    const first: ProbeResult = { ok: false, reason: 'Could not reach the server' }
    expect(await r.service.offerFor(PAGE, first)).toBeNull()
    expect(r.ask).not.toHaveBeenCalled()
  })
})
