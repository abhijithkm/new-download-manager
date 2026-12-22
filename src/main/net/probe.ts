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
    }
  | { ok: false; reason: string }

const ENDING_BY_TYPE: Record<string, string> = {
  'video/mp4': '.mp4',
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'audio/mpeg': '.mp3',
  'image/jpeg': '.jpg',
  'image/png': '.png'
}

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

function request(
  url: string,
  headers: Record<string, string>,
  withRange: boolean,
  signal: AbortSignal
): Promise<Response> {
  const all = new Headers(headers)
  all.set('Accept-Encoding', 'identity')
  if (withRange) all.set('Range', 'bytes=0-0')
  return fetch(url, { method: 'GET', headers: all, redirect: 'follow', signal })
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
    let res = await request(url, headers, true, controller.signal)
    if (res.status === 416) {
      // An empty file has no first byte to ask for.
      await res.body?.cancel()
      res = await request(url, headers, false, controller.signal)
    }
    if (res.status !== 200 && res.status !== 206) {
      return { ok: false, reason: `Server answered ${res.status}` }
    }

    const resumable = res.status === 206
    const totalBytes = resumable
      ? wholeNumber(/\/\s*(\d+)\s*$/.exec(res.headers.get('content-range') ?? '')?.[1])
      : wholeNumber(res.headers.get('content-length'))
    const mimeType = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || null

    return {
      ok: true,
      finalUrl: res.url,
      fileName: fileNameFor(res.headers.get('content-disposition'), res.url, mimeType),
      totalBytes,
      resumable,
      mimeType,
      validator: res.headers.get('etag') ?? res.headers.get('last-modified') ?? null
    }
  } catch {
    return { ok: false, reason: timedOut ? 'Server did not answer' : 'Could not reach server' }
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}
