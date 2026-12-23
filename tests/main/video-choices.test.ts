import { foundIn, preferredIndex } from '../../src/main/video/choices'
import type { VideoChoice } from '../../src/shared/types'

type Raw = Record<string, unknown>

function pic(id: string, height: number | null, over: Raw = {}): Raw {
  return {
    format_id: id,
    ext: 'mp4',
    height,
    fps: 30,
    vcodec: 'avc1.4d401f',
    acodec: 'none',
    tbr: 1000,
    filesize: 1000,
    ...over
  }
}

function snd(id: string, over: Raw = {}): Raw {
  return { format_id: id, ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 100, ...over }
}

function answer(formats: unknown, over: Raw = {}): Raw {
  return { id: 'abc', title: 'A video', formats, ...over }
}

function heightsOf(heights: Array<number | null>): VideoChoice[] {
  return heights.map((h) => ({
    format: String(h),
    label: h === null ? 'Original' : `${h}p`,
    height: h,
    totalBytes: null,
    approximate: false
  }))
}

describe('foundIn', () => {
  it('turns a typical answer into one choice per height', () => {
    const found = foundIn({
      id: 'abc',
      title: 'A/B: test?',
      webpage_url: 'https://video.test/watch?v=abc',
      formats: [
        {
          format_id: 'sb0',
          ext: 'mhtml',
          vcodec: 'none',
          acodec: 'none'
        },
        snd('139', { acodec: 'mp4a.40.5', abr: 48, filesize: 100 }),
        snd('140', { abr: 129, filesize: 1000, language_preference: 10 }),
        snd('140-dub', { abr: 129, filesize: 1000, language_preference: -1 }),
        snd('251', {
          ext: 'webm',
          acodec: 'opus',
          abr: 160,
          filesize: 1200,
          language_preference: 10
        }),
        {
          format_id: '18',
          ext: 'mp4',
          height: 360,
          fps: 30,
          vcodec: 'avc1.42001E',
          acodec: 'mp4a.40.2',
          tbr: 500,
          filesize_approx: 5000
        },
        pic('136', 720, { tbr: 1500, filesize: 20000 }),
        pic('247', 720, { ext: 'webm', vcodec: 'vp09.00.31.08', tbr: 1800, filesize: 18000 }),
        pic('137', 1080, { vcodec: 'avc1.640028', tbr: 4000, filesize: 40000 }),
        pic('299', 1080, { fps: 60, vcodec: 'avc1.64002a', tbr: 6000, filesize: 60000 }),
        pic('303', 1080, {
          ext: 'webm',
          fps: 60,
          vcodec: 'vp09.00.41.08',
          tbr: 5000,
          filesize: 50000
        }),
        pic('313', 2160, {
          ext: 'webm',
          vcodec: 'vp09.00.51.08',
          tbr: 15000,
          filesize: undefined
        })
      ]
    })
    expect(found).toEqual({
      title: 'A/B: test?',
      pageUrl: 'https://video.test/watch?v=abc',
      live: false,
      choices: [
        { format: '313+140', label: '2160p', height: 2160, totalBytes: null, approximate: false },
        {
          format: '299+140',
          label: '1080p60',
          height: 1080,
          totalBytes: 61000,
          approximate: false
        },
        { format: '136+140', label: '720p', height: 720, totalBytes: 21000, approximate: false },
        { format: '18', label: '360p', height: 360, totalBytes: 5000, approximate: true }
      ]
    })
  })

  it('keeps stream formats without sizes, highest first', () => {
    const both = {
      ext: 'mp4',
      fps: 30,
      vcodec: 'avc1.4d401f',
      acodec: 'mp4a.40.2',
      protocol: 'm3u8'
    }
    const found = foundIn(
      answer([
        { format_id: 'hls-500', height: 360, ...both },
        { format_id: 'hls-1500', height: 720, ...both }
      ])
    )
    expect(found?.choices).toEqual([
      { format: 'hls-1500', label: '720p', height: 720, totalBytes: null, approximate: false },
      { format: 'hls-500', label: '360p', height: 360, totalBytes: null, approximate: false }
    ])
  })

  it('groups formats without a height as Original', () => {
    const found = foundIn(
      answer([
        { format_id: '0', tbr: 800 },
        { format_id: '1', tbr: 2000 }
      ])
    )
    expect(found?.choices).toEqual([
      { format: '1', label: 'Original', height: null, totalBytes: null, approximate: false }
    ])
  })

  it('puts Original after every known height', () => {
    const found = foundIn(answer([{ format_id: 'x', tbr: 9 }, pic('a', 144), pic('b', 360)]))
    expect(found?.choices.map((c) => c.label)).toEqual(['360p', '144p', 'Original'])
  })

  it('uses the first entry of a playlist', () => {
    const first = answer([pic('a', 720)], { title: 'First' })
    const second = answer([pic('b', 1080)], { title: 'Second' })
    const found = foundIn({ _type: 'playlist', entries: [first, second] })
    expect(found?.title).toBe('First')
    expect(found?.choices.map((c) => c.format)).toEqual(['a'])
    expect(foundIn({ _type: 'playlist', entries: [] })).toBeNull()
    expect(foundIn({ _type: 'playlist' })).toBeNull()
    expect(foundIn({ _type: 'playlist', entries: [null] })).toBeNull()
  })

  it('leaves out protected formats', () => {
    expect(foundIn(answer([pic('a', 720, { has_drm: true })]))).toBeNull()
    const found = foundIn(answer([pic('a', 720, { has_drm: true }), pic('b', 480)]))
    expect(found?.choices.map((c) => c.format)).toEqual(['b'])
  })

  it('does not count sound-only answers as video', () => {
    expect(foundIn(answer([snd('140'), snd('251')]))).toBeNull()
    expect(foundIn(answer([]))).toBeNull()
    expect(foundIn({ id: 'x', title: 'y' })).toBeNull()
  })

  it('never throws, whatever it is given', () => {
    for (const v of [null, undefined, 'text', 42, true, [], [pic('a', 1)], { formats: 'x' }]) {
      expect(foundIn(v)).toBeNull()
    }
    const odd = foundIn(
      answer([null, 5, 'x', [], { format_id: 7, vcodec: 'avc1' }, pic('ok', 480)], {
        title: 7,
        webpage_url: 12
      })
    )
    expect(odd?.choices.map((c) => c.format)).toEqual(['ok'])
    expect(odd?.title).toBe('abc')
    expect(odd?.pageUrl).toBeNull()
  })

  it('reads the live flags', () => {
    expect(foundIn(answer([pic('a', 720)], { is_live: true }))?.live).toBe(true)
    expect(foundIn(answer([pic('a', 720)], { live_status: 'is_upcoming' }))?.live).toBe(true)
    expect(foundIn(answer([pic('a', 720)], { live_status: 'is_live' }))?.live).toBe(true)
    expect(foundIn(answer([pic('a', 720)], { live_status: 'not_live' }))?.live).toBe(false)
  })

  it('keeps the eight highest heights', () => {
    const heights = [144, 240, 360, 480, 720, 1080, 2160, 4320, 1440]
    const found = foundIn(answer(heights.map((h) => pic(`f${h}`, h))))
    expect(found?.choices.map((c) => c.height)).toEqual([
      4320, 2160, 1440, 1080, 720, 480, 360, 240
    ])
  })

  it('leaves out a format id with white space', () => {
    const found = foundIn(answer([pic('a b', 1080), pic('ok', 720)]))
    expect(found?.choices.map((c) => c.format)).toEqual(['ok'])
  })

  it('falls back to the id, then to "video", for the title', () => {
    const formats = [pic('a', 720)]
    expect(foundIn({ id: 'abc', formats })?.title).toBe('abc')
    expect(foundIn({ formats })?.title).toBe('video')
  })

  it('accepts only http and https page addresses', () => {
    const formats = [pic('a', 720)]
    expect(foundIn({ formats, webpage_url: 'http://a.test/x' })?.pageUrl).toBe('http://a.test/x')
    expect(foundIn({ formats, webpage_url: 'javascript:alert(1)' })?.pageUrl).toBeNull()
    expect(foundIn({ formats, webpage_url: 'file:///c:/x' })?.pageUrl).toBeNull()
    expect(foundIn({ formats, webpage_url: 'nonsense' })?.pageUrl).toBeNull()
  })

  it('does not know the size when any part lacks one', () => {
    const found = foundIn(answer([pic('v', 720), snd('a', { filesize: undefined })]))
    expect(found?.choices[0]).toMatchObject({ format: 'v+a', totalBytes: null })
  })

  it('marks a sum approximate when any part is an estimate', () => {
    const found = foundIn(
      answer([
        pic('v', 720, { filesize: 100 }),
        snd('a', { filesize: undefined, filesize_approx: 5 })
      ])
    )
    expect(found?.choices[0]).toMatchObject({ totalBytes: 105, approximate: true })
  })

  it('prefers AAC over Opus, then the higher bitrate, then the later one', () => {
    const v = pic('v', 720)
    const opus = snd('o', { acodec: 'opus', abr: 900 })
    const aac = snd('a1', { abr: 50 })
    expect(foundIn(answer([v, opus, aac]))?.choices[0].format).toBe('v+a1')
    const aac2 = snd('a2', { abr: 50 })
    expect(foundIn(answer([v, aac, aac2]))?.choices[0].format).toBe('v+a2')
    const aac3 = snd('a3', { abr: 80 })
    expect(foundIn(answer([v, aac3, aac2]))?.choices[0].format).toBe('v+a3')
  })

  it('shows no frame rate below 50 and rounds it from 50 up', () => {
    const at = (fps: number): string | undefined =>
      foundIn(answer([pic('a', 1080, { fps })]))?.choices[0].label
    expect(at(30)).toBe('1080p')
    expect(at(49.9)).toBe('1080p')
    expect(at(59.94)).toBe('1080p60')
  })
})

describe('preferredIndex', () => {
  const four = heightsOf([2160, 1080, 720, 360])

  it('takes the highest choice not above the quality', () => {
    expect(preferredIndex(four, 'best')).toBe(0)
    expect(preferredIndex(four, '1080p')).toBe(1)
    expect(preferredIndex(four, '1440p')).toBe(1)
    expect(preferredIndex(four, '480p')).toBe(3)
    expect(preferredIndex(four, '360p')).toBe(3)
  })

  it('takes the lowest known height when all are above', () => {
    expect(preferredIndex(heightsOf([1080, 720]), '480p')).toBe(1)
  })

  it('falls back to 0', () => {
    expect(preferredIndex(heightsOf([null]), '720p')).toBe(0)
    expect(preferredIndex(heightsOf([null]), 'best')).toBe(0)
    expect(preferredIndex(heightsOf([1080, null]), '720p')).toBe(0)
    expect(preferredIndex([], '720p')).toBe(0)
  })
})
