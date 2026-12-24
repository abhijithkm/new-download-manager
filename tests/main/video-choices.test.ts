import { foundIn, preferredIndex } from '../../src/main/video/choices'
import type { VideoChoice } from '../../src/shared/types'
import { firstAnswer, pic, snd, type Raw } from '../helpers/video-answer'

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
    const found = foundIn(firstAnswer())
    expect(found).toEqual({
      title: 'A/B: test?',
      pageUrl: 'https://video.test/watch?v=abc',
      live: false,
      generic: false,
      several: false,
      lists: [],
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

  // What yt-dlp 2026.12.12 says when it is asked for the first entry only: n_entries is 1 then.
  it.each<[string, Raw, boolean]>([
    ['of two', { playlist_count: 2, requested_entries: [1] }, true],
    ['of one', { playlist_count: 1 }, false],
    ['of a site that does not say how many', { playlist_count: null }, true],
    ['that does not say it at all', {}, true],
    ['of something that is no number', { playlist_count: '1' }, true]
  ])('tells whether a list can hold more than one video: %s', (_name, over, several) => {
    const entries = [answer([pic('a', 720)], { n_entries: 1, playlist_index: 1 })]
    expect(foundIn({ _type: 'playlist', entries, ...over })?.several).toBe(several)
  })

  // The addresses as yt-dlp 2026.12.12 gives them. In DASH each format names the manifest itself.
  it('names the own list of each quality and sound of an HLS stream', () => {
    const own = (name: string, over: Raw = {}): Raw => ({
      protocol: 'm3u8_native',
      url: `https://cdn.test/${name}.m3u8`,
      manifest_url: 'https://cdn.test/master.m3u8',
      ...over
    })
    const formats = [
      snd('snd-English', own('audio')),
      pic('748', 720, own('v720', { has_drm: true })),
      pic('2752', 1080, own('v1080', { protocol: 'm3u8' })),
      pic('dash', 480, own('manifest', { protocol: 'http_dash_segments' })),
      pic('file', 360, own('clip', { protocol: 'https' })),
      pic('odd', 240, own('x', { url: 7 })),
      null
    ]
    expect(foundIn(answer(formats))?.lists).toEqual([
      'https://cdn.test/audio.m3u8',
      'https://cdn.test/v720.m3u8',
      'https://cdn.test/v1080.m3u8'
    ])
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

  it('tells the general page reader from one made for the site', () => {
    const formats = [pic('a', 720)]
    expect(foundIn({ formats, extractor_key: 'Generic' })?.generic).toBe(true)
    expect(foundIn({ formats, extractor_key: 'Youtube' })?.generic).toBe(false)
    expect(foundIn({ formats, extractor: 'generic' })?.generic).toBe(true)
    expect(foundIn({ formats, extractor: 'youtube' })?.generic).toBe(false)
    expect(foundIn({ formats })?.generic).toBe(false)
    expect(foundIn({ formats, extractor_key: 7, extractor: ['generic'] })?.generic).toBe(false)
  })

  it('counts the reader of a <video> element in a page as the general one', () => {
    const formats = [pic('a', 720)]
    // What yt-dlp 2026.12.12 says about a page with one <video src>.
    expect(
      foundIn({ formats, extractor_key: 'HTML5MediaEmbed', extractor: 'html5' })?.generic
    ).toBe(true)
    expect(foundIn({ formats, extractor_key: 'HTML5MediaEmbed' })?.generic).toBe(true)
    expect(foundIn({ formats, extractor_key: 'html5mediaembed' })?.generic).toBe(true)
    expect(foundIn({ formats, extractor: 'html5' })?.generic).toBe(true)
    expect(foundIn({ formats, extractor: 'HTML5' })?.generic).toBe(true)
  })

  it('looks at the reader of a playlist and at the one of its first entry', () => {
    const list = (entry: Raw, over: Raw = {}): boolean | undefined =>
      foundIn({
        _type: 'playlist',
        entries: [
          answer([pic('a', 720)], entry),
          answer([pic('b', 720)], { extractor_key: 'Generic' })
        ],
        ...over
      })?.generic
    // What yt-dlp 2026.12.12 says about a page with two <video src>.
    expect(
      list(
        { extractor_key: 'HTML5MediaEmbed', extractor: 'html5' },
        { extractor_key: 'Generic', extractor: 'generic' }
      )
    ).toBe(true)
    // A known site's video inside an ordinary page.
    expect(list({ extractor_key: 'Youtube' }, { extractor_key: 'Generic' })).toBe(true)
    expect(list({ extractor_key: 'Youtube' }, { extractor: 'generic' })).toBe(true)
    expect(list({ extractor_key: 'Generic' }, { extractor_key: 'Youtube' })).toBe(true)
    expect(list({}, { extractor_key: 'Generic' })).toBe(true)
    // The entries after the first one do not count.
    expect(list({ extractor_key: 'Youtube' }, { extractor_key: 'YoutubeTab' })).toBe(false)
    expect(list({})).toBe(false)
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
