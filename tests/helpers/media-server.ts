import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse
} from 'node:http'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { listenLocal } from './local-port'

export interface MediaServer {
  /** http://127.0.0.1:<port>/ — the folder's root, ending in a slash. */
  url: string
  /** Every request so far, with the path as it was requested. */
  requests: { path: string; headers: IncomingHttpHeaders }[]
  close(): Promise<void>
}

/** An answer given in place of a file: a refusal, a way to another address, or a page. */
export interface OwnAnswer {
  status: number
  headers?: Record<string, string>
  body?: string
}

const TYPES: Record<string, string> = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.mpd': 'application/dash+xml',
  '.ts': 'video/mp2t',
  '.mp4': 'video/mp4',
  '.m4s': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.html': 'text/html; charset=utf-8'
}

/** The file under the folder that a request path names, or null when it would lie outside it. */
function fileFor(folder: string, requestUrl: string | undefined): string | null {
  let path: string
  try {
    path = decodeURIComponent(new URL(requestUrl ?? '/', 'http://local').pathname)
  } catch {
    return null
  }
  const file = resolve(folder, '.' + path)
  const inside = relative(folder, file)
  return inside === '' || inside.startsWith('..') || isAbsolute(inside) ? null : file
}

/**
 * Serves a folder on 127.0.0.1 for the video tests: playlists, manifests, pieces, MP4 and pages,
 * 404 for what is not there, and each .ts answer held back by segmentDelayMs. answer is asked
 * first, with the path as it was requested: what it gives is sent, null leaves the file to be served.
 */
export async function startMediaServer(
  folder: string,
  options: { segmentDelayMs?: number; answer?: (path: string) => OwnAnswer | null } = {}
): Promise<MediaServer> {
  const root = resolve(folder)
  const delay = options.segmentDelayMs ?? 0
  const requests: MediaServer['requests'] = []

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    requests.push({ path: req.url ?? '/', headers: req.headers })
    res.on('error', () => {})
    const own = options.answer?.(req.url ?? '/') ?? null
    if (own !== null) {
      res.writeHead(own.status, own.headers).end(req.method === 'HEAD' ? undefined : own.body)
      return
    }
    const file = fileFor(root, req.url)
    const info = file === null ? null : await stat(file).catch(() => null)
    if (file === null || info === null || !info.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
      return
    }
    const ext = extname(file).toLowerCase()
    if (ext === '.ts' && delay > 0) await new Promise((r) => setTimeout(r, delay))
    if (res.destroyed) return
    res.writeHead(200, {
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      'Content-Length': String(info.size)
    })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res)
  }

  const server = createServer((req, res) => void handle(req, res))
  const port = await listenLocal(server)

  return {
    url: `http://127.0.0.1:${port}/`,
    requests,
    close: () =>
      new Promise((done) => {
        server.close(() => done())
        server.closeAllConnections()
      })
  }
}
