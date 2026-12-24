import type { VideoChoice, VideoQuality } from '../../shared/types'

/** What an address offers: the video's title and page, whether it is live, and the qualities. */
export interface Found {
  title: string
  /** The video's own page, when yt-dlp names one. */
  pageUrl: string | null
  live: boolean
  /**
   * true when yt-dlp has no reader made for the site: it looked through the page for any video.
   * What it found there can still be a known site's video.
   */
  generic: boolean
  /** true when this is the first video of a list that holds more, or of which nobody can tell. */
  several: boolean
  /**
   * The address of each quality's and each sound's own list, for a stream that has them (HLS). Only
   * to tell which streams belong together: such an address can hold a secret and goes nowhere else.
   */
  lists: string[]
  choices: VideoChoice[]
}

type Raw = Record<string, unknown>

const MAX_CHOICES = 8

function isRaw(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function size(value: unknown): number | null {
  const n = num(value)
  return n !== null && n > 0 ? n : null
}

/** A format yt-dlp lists that can be downloaded and joined into a file. */
function usable(format: unknown): format is Raw {
  if (!isRaw(format)) return false
  const id = format.format_id
  if (typeof id !== 'string' || !/^\S+$/.test(id)) return false
  if (format.has_drm === true) return false
  if (format.ext === 'mhtml' || format.protocol === 'mhtml') return false
  return !(format.vcodec === 'none' && format.acodec === 'none')
}

/** 0 is the best picture codec to join into MP4. */
function pictureRank(format: Raw): number {
  const codec = typeof format.vcodec === 'string' ? format.vcodec.toLowerCase() : ''
  if (codec.startsWith('avc1') || codec.startsWith('h264')) return 0
  if (['hev1', 'hvc1', 'h265'].some((p) => codec.startsWith(p))) return 1
  if (codec.startsWith('vp09') || codec.startsWith('vp9')) return 2
  if (codec.startsWith('av01')) return 3
  return 4
}

function soundRank(format: Raw): number {
  const codec = typeof format.acodec === 'string' ? format.acodec.toLowerCase() : ''
  if (codec.startsWith('mp4a') || codec.startsWith('aac')) return 0
  if (codec.startsWith('opus')) return 1
  return 2
}

/** Negative when a is better than b. */
function comparePictures(a: Raw, b: Raw): number {
  return (
    pictureRank(a) - pictureRank(b) ||
    (num(b.fps) ?? -1) - (num(a.fps) ?? -1) ||
    (num(b.tbr) ?? -1) - (num(a.tbr) ?? -1)
  )
}

function compareSounds(a: Raw, b: Raw): number {
  return (
    (num(b.language_preference) ?? -1) - (num(a.language_preference) ?? -1) ||
    soundRank(a) - soundRank(b) ||
    (num(b.abr) ?? num(b.tbr) ?? -1) - (num(a.abr) ?? num(a.tbr) ?? -1)
  )
}

/** The best of the list by the comparison; among equals, the later one. */
function bestOf(list: Raw[], compare: (a: Raw, b: Raw) => number): Raw | null {
  let best: Raw | null = null
  for (const item of list) if (best === null || compare(item, best) <= 0) best = item
  return best
}

function heightOf(format: Raw): number | null {
  const h = num(format.height)
  return h !== null && Number.isInteger(h) && h > 0 ? h : null
}

/** The summed size of the parts: null if any part has none, approximate if any is an estimate. */
function sizeOf(parts: Raw[]): { totalBytes: number | null; approximate: boolean } {
  let total = 0
  let approximate = false
  for (const part of parts) {
    const exact = size(part.filesize)
    const estimate = size(part.filesize_approx)
    if (exact !== null) total += exact
    else if (estimate !== null) {
      total += estimate
      approximate = true
    } else return { totalBytes: null, approximate: false }
  }
  return { totalBytes: total, approximate }
}

function choicesOf(formats: Raw[]): VideoChoice[] {
  const sounds = formats.filter((f) => f.vcodec === 'none')
  const pictures = formats.filter((f) => f.vcodec !== 'none')
  const sound = bestOf(sounds, compareSounds)
  const groups = new Map<number | null, Raw[]>()
  for (const picture of pictures) {
    const height = heightOf(picture)
    groups.set(height, [...(groups.get(height) ?? []), picture])
  }
  const known = [...groups.keys()].filter((h): h is number => h !== null).sort((a, b) => b - a)
  const order = groups.has(null) ? [...known, null] : known
  const choices: VideoChoice[] = []
  for (const height of order) {
    const picture = bestOf(groups.get(height) ?? [], comparePictures)
    if (picture === null) continue
    const parts = picture.acodec === 'none' && sound !== null ? [picture, sound] : [picture]
    const fps = num(picture.fps)
    const label =
      height === null ? 'Original' : `${height}p${fps !== null && fps >= 50 ? Math.round(fps) : ''}`
    choices.push({
      format: parts.map((p) => p.format_id as string).join('+'),
      label,
      height,
      ...sizeOf(parts)
    })
  }
  return choices.slice(0, MAX_CHOICES)
}

function webPage(value: unknown): string | null {
  const address = text(value)
  if (address === null) return null
  try {
    const { protocol } = new URL(address)
    return protocol === 'http:' || protocol === 'https:' ? address : null
  } catch {
    return null
  }
}

/** In DASH a format's address is the manifest's, and a file's is the file's: neither is a list. */
function listsOf(formats: unknown[]): string[] {
  return formats.flatMap((format) => {
    if (!isRaw(format) || !text(format.protocol)?.startsWith('m3u8')) return []
    return text(format.url) ?? []
  })
}

/** Whether yt-dlp's general reader gave this answer. For a page's <video> element it names another. */
function readGenerally(answer: Raw): boolean {
  const key = text(answer.extractor_key)?.toLowerCase()
  const name = text(answer.extractor)?.toLowerCase()
  return key === 'generic' || key === 'html5mediaembed' || name === 'generic' || name === 'html5'
}

/** What yt-dlp's answer to --dump-single-json offers, or null when it holds no video. Never throws, whatever it is given. */
export function foundIn(answer: unknown): Found | null {
  if (!isRaw(answer)) return null
  let video: unknown = answer
  const isList = answer._type === 'playlist'
  if (isList) video = Array.isArray(answer.entries) ? answer.entries[0] : null
  if (!isRaw(video) || !Array.isArray(video.formats)) return null
  const choices = choicesOf(video.formats.filter(usable))
  if (choices.length === 0) return null
  return {
    title: text(video.title) ?? text(video.id) ?? 'video',
    pageUrl: webPage(video.webpage_url),
    live:
      video.is_live === true ||
      video.live_status === 'is_live' ||
      video.live_status === 'is_upcoming',
    generic: readGenerally(answer) || readGenerally(video),
    // Only the first entry is asked for, so n_entries is always 1. This is null where a site gives
    // its list page by page: yt-dlp has not looked how many there are.
    several: isList && answer.playlist_count !== 1,
    lists: listsOf(video.formats),
    choices
  }
}

/** The choice chosen first: the highest one not above the preferred quality, else the lowest with a known height, else 0. */
export function preferredIndex(choices: VideoChoice[], quality: VideoQuality): number {
  const limit = quality === 'best' ? Infinity : parseInt(quality, 10)
  let below = -1
  let lowest = -1
  choices.forEach((choice, i) => {
    const h = choice.height
    if (h === null) return
    if (h <= limit && (below < 0 || h > (choices[below].height as number))) below = i
    if (lowest < 0 || h < (choices[lowest].height as number)) lowest = i
  })
  return below >= 0 ? below : Math.max(lowest, 0)
}
