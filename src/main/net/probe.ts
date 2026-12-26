import { win32 as path } from 'node:path'
import { cleanFileName } from '../files/names'

export type ProbeResult =
  | {
      ok: true
      finalUrl: string
      fileName: string
      totalBytes: number | null
      resumable: boolean
      mimeType: string | null
      validator: string | null
      /**
       * A redirect on the way led to another site than the address's own, whether the
       * file is there or the way came back. Whoever follows that way with a cookie in
       * hand passes it to that site.
       */
      viaOtherSite?: true
    }
  /**
   * refused: the server answered, but not with the file. A server that could not be
   * reached, or one that is in trouble itself (a status from 500 on), has refused nothing.
   */
  | { ok: false; reason: string; refused?: true }

const ENDING_BY_TYPE: Record<string, string> = {
  'video/mp4': '.mp4',
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'audio/mpeg': '.mp3',
  'image/jpeg': '.jpg',
  'image/png': '.png'
}

const MAX_REDIRECTS = 10
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308])
/** Headers that belong to the site they were given for, and to no other. */
const OWN_SITE_ONLY = new Set(['cookie', 'authorization'])
const TOO_MANY_REDIRECTS = 'Too many redirects'
const UNUSABLE_REDIRECT = 'Server sent the download to an address this app cannot use'

/** The server answered, and what it said ends the request. The message is the reason to show. */
class Refused extends Error {}

function decodeOrNull(text: string): string | null {
  try {
    return decodeURIComponent(text)
  } catch {
    return null
  }
}

/** Header values arrive as Latin-1; servers often send UTF-8 bytes anyway. */
function repairUtf8(text: string): string {
  const decoded = Buffer.from(text, 'latin1').toString('utf8')
  return decoded.includes('\ufffd') ? text : decoded
}

function nameFromDisposition(value: string | null): string | null {
  if (!value) return null
  const extended = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(value)
  if (extended) {
    const decoded = decodeOrNull(extended[1].trim())
    if (decoded) return decoded
  }
  const quoted = /filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(value)
  if (quoted) return repairUtf8(quoted[1].replace(/\\(.)/g, '$1'))
  const bare = /filename\s*=\s*([^;]+)/i.exec(value)
  return bare ? repairUtf8(bare[1].trim()) : null
}

function nameFromUrl(url: string): string {
  const segment = new URL(url).pathname.split('/').pop() ?? ''
  return decodeOrNull(segment) ?? segment
}

function fileNameFor(
  disposition: string | null,
  finalUrl: string,
  mimeType: string | null
): string {
  const name = cleanFileName(nameFromDisposition(disposition) ?? nameFromUrl(finalUrl))
  if (path.extname(name) !== '') return name
  const ending = mimeType ? ENDING_BY_TYPE[mimeType] : undefined
  return ending ? cleanFileName(name + ending) : name
}

function wholeNumber(text: string | null | undefined): number | null {
  return text != null && /^\d+$/.test(text.trim()) ? Number(text.trim()) : null
}

function headersFor(
  target: URL,
  first: URL,
  headers: Record<string, string>,
  withRange: boolean
): Headers {
  const all = new Headers()
  const otherSite = target.origin !== first.origin
  for (const [name, value] of Object.entries(headers)) {
    if (otherSite && OWN_SITE_ONLY.has(name.toLowerCase())) continue
    all.set(name, value)
  }
  all.set('Accept-Encoding', 'identity')
  if (withRange) all.set('Range', 'bytes=0-0')
  return all
}

/**
 * A GET that follows redirects itself, so that this app and not the runtime
 * decides which header goes to which site: a cookie is sent only to the site
 * it was given for. Returns the last answer and the address it came from.
 */
async function request(
  url: string,
  headers: Record<string, string>,
  withRange: boolean,
  signal: AbortSignal
): Promise<{ res: Response; finalUrl: string; viaOtherSite: boolean }> {
  const first = new URL(url)
  first.hash = ''
  let target = first
  let viaOtherSite = false
  for (let followed = 0; ; followed++) {
    const res = await fetch(target, {
      method: 'GET',
      headers: headersFor(target, first, headers, withRange),
      redirect: 'manual',
      signal
    })
    const location = REDIRECT_STATUS.has(res.status) ? res.headers.get('location') : null
    if (location === null) return { res, finalUrl: target.href, viaOtherSite }
    await res.body?.cancel()
    if (followed === MAX_REDIRECTS) throw new Refused(TOO_MANY_REDIRECTS)
    target = redirectTarget(location, target)
    if (target.origin !== first.origin) viaOtherSite = true
  }
}

function redirectTarget(location: string, from: URL): URL {
  let next: URL
  try {
    next = new URL(location, from)
  } catch {
    throw new Refused(UNUSABLE_REDIRECT)
  }
  if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Refused(UNUSABLE_REDIRECT)
  next.hash = ''
  return next
}

/**
 * The first request for a file: learns its name, size, whether the server
 * supports ranges, and a validator for later resumes. Asks for one byte and
 * never reads the body.
 */
export async function probeUrl(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 15000
): Promise<ProbeResult> {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  try {
    let { res, finalUrl, viaOtherSite } = await request(url, headers, true, controller.signal)
    if (res.status === 416) {
      // An empty file has no first byte to ask for.
      await res.body?.cancel()
      ;({ res, finalUrl, viaOtherSite } = await request(url, headers, false, controller.signal))
    }
    if (res.status !== 200 && res.status !== 206) {
      const reason = `Server answered ${res.status}`
      return res.status >= 500 ? { ok: false, reason } : { ok: false, reason, refused: true }
    }

    const resumable = res.status === 206
    const totalBytes = resumable
      ? wholeNumber(/\/\s*(\d+)\s*$/.exec(res.headers.get('content-range') ?? '')?.[1])
      : wholeNumber(res.headers.get('content-length'))
    const mimeType = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || null

    return {
      ok: true,
      finalUrl,
      fileName: fileNameFor(res.headers.get('content-disposition'), finalUrl, mimeType),
      totalBytes,
      resumable,
      mimeType,
      validator: res.headers.get('etag') ?? res.headers.get('last-modified') ?? null,
      ...(viaOtherSite ? { viaOtherSite: true as const } : {})
    }
  } catch (err) {
    if (err instanceof Refused) return { ok: false, reason: err.message, refused: true }
    return { ok: false, reason: timedOut ? 'Server did not answer' : 'Could not reach server' }
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

/**
 * The body of a small answer. null when the answer is not a 200, is bigger than maxBytes
 * (whatever its headers say), takes longer than timeoutMs (15000 unless given), or cannot
 * be had. Redirects are followed as probeUrl follows them: a cookie goes to its own site only.
 */
export async function fetchSmall(
  url: string,
  headers: Record<string, string>,
  maxBytes: number,
  timeoutMs = 15000
): Promise<Buffer | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs).unref()
  try {
    const { res } = await request(url, headers, false, controller.signal)
    if (res.status !== 200) return null
    if ((wholeNumber(res.headers.get('content-length')) ?? 0) > maxBytes) return null
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of res.body ?? []) {
      size += part.length
      if (size > maxBytes) return null
      parts.push(part)
    }
    return Buffer.concat(parts)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    // Whatever has not been read yet is not wanted: this closes the connection.
    controller.abort()
  }
}
