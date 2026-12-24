/** A response, as the browser's request events describe it. */
export interface ResponseLike {
  url: string
  /** 'media', 'xmlhttprequest', 'main_frame', … */
  type: string
  statusCode: number
  responseHeaders?: { name: string; value?: string }[]
}

/** A stream or a media file found in a response. */
export interface MediaFound {
  kind: 'stream' | 'file'
  url: string
  mime: string | null
  totalBytes: number | null
}

/** The kinds of request the worker listens to. */
export const MEDIA_REQUEST_TYPES = [
  'main_frame',
  'sub_frame',
  'object',
  'xmlhttprequest',
  'media',
  'other'
]

/** A file known to be smaller than this is a page sound or a tiny loop. */
export const MIN_FILE_BYTES = 102400

const MAX_URL = 8192
const MAX_MIME = 200
/** The types of a list of stream pieces. */
const STREAM_TYPES = [
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'application/dash+xml'
]
const STREAM_PATH = /\.(m3u8|mpd)$/i
/** The pieces a player loads itself: none of them is a whole file. */
const PIECE_TYPES = ['video/mp2t', 'video/iso.segment']
const PIECE_PATH = /\.(ts|m4s|m4f|cmfv|cmfa|cmft)$/i
/** Requests whose answer is shown as it is: a video or sound file there is the page itself. */
const DOCUMENT_REQUESTS = ['main_frame', 'sub_frame', 'object']

/** The path of an http or https address that is not too long, or null. */
function pathOf(address: string): string | null {
  if (address.length > MAX_URL) return null
  try {
    const { protocol, pathname } = new URL(address)
    return protocol === 'http:' || protocol === 'https:' ? pathname : null
  } catch {
    return null
  }
}

function header(response: ResponseLike, name: string): string | undefined {
  return response.responseHeaders?.find((entry) => entry.name.toLowerCase() === name)?.value
}

/** null for anything else than a number that can be counted exactly. */
function wholeNumber(text: string | undefined): number | null {
  if (text === undefined || !/^\s*\d+\s*$/.test(text)) return null
  const count = Number(text)
  return Number.isSafeInteger(count) ? count : null
}

/** The type the server names, without its parameters. null when it names none the app would take. */
function mimeOf(response: ResponseLike): string | null {
  const mime = header(response, 'content-type')?.split(';')[0].trim().toLowerCase()
  if (!mime || mime.length > MAX_MIME) return null
  return [...mime].some((char) => char <= '\x1f' || char === '\x7f') ? null : mime
}

/** How big the whole file is: a part of it (206) names that after the "/". */
function sizeOf(response: ResponseLike): number | null {
  if (response.statusCode === 200) return wholeNumber(header(response, 'content-length'))
  return wholeNumber(header(response, 'content-range')?.split('/')[1])
}

/** Whether an address ends as that of a list of stream pieces does. */
export function namesStream(address: string): boolean {
  return STREAM_PATH.test(pathOf(address) ?? '')
}

/** What a response is for the tab's list of media, or null when it is nothing for it. */
export function mediaIn(response: ResponseLike): MediaFound | null {
  const { url, type, statusCode } = response
  if (statusCode !== 200 && statusCode !== 206) return null
  const path = pathOf(url)
  if (path === null) return null
  const mime = mimeOf(response)

  if (
    (mime !== null && STREAM_TYPES.includes(mime)) ||
    (STREAM_PATH.test(path) && mime !== 'text/html')
  ) {
    return { kind: 'stream', url, mime, totalBytes: null }
  }
  if ((mime !== null && PIECE_TYPES.includes(mime)) || PIECE_PATH.test(path)) return null

  const played = type === 'media' && !/^(text|image)\//.test(mime ?? '')
  const shown = DOCUMENT_REQUESTS.includes(type) && /^(video|audio)\//.test(mime ?? '')
  if (!played && !shown) return null
  const totalBytes = sizeOf(response)
  if (totalBytes !== null && totalBytes < MIN_FILE_BYTES) return null
  return { kind: 'file', url, mime, totalBytes }
}

/** What makes two answers the same media: a file's address without what follows #, a stream's without what follows ? as well. */
export function mediaKey(found: Pick<MediaFound, 'kind' | 'url'>): string {
  return found.url.split(found.kind === 'stream' ? /[?#]/ : '#')[0]
}
