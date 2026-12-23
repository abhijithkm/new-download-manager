export type Raw = Record<string, unknown>

/** A picture-only format of yt-dlp's list. */
export function pic(id: string, height: number | null, over: Raw = {}): Raw {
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

/** A sound-only format of yt-dlp's list. */
export function snd(id: string, over: Raw = {}): Raw {
  return { format_id: id, ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 100, ...over }
}

/**
 * yt-dlp's answer for the page https://video.test/watch?v=abc, titled "A/B: test?". It
 * offers four choices: 313+140 (2160p), 299+140 (1080p60), 136+140 (720p) and 18 (360p).
 */
export function firstAnswer(): Raw {
  return {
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
  }
}
