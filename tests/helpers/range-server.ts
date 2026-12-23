import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface RouteSpec {
  body: Buffer
  /** Honour Range requests. Default true. */
  ranges?: boolean
  /** Send Content-Length. Default true; false sends the body chunked. */
  sendLength?: boolean
  disposition?: string
  contentType?: string
  etag?: string
  /** Answer with this status and no body. */
  status?: number
  /** Answer with a redirect to this path or address. */
  redirectTo?: string
  /** The status of that redirect. Default 302. */
  redirectStatus?: number
  /** Bytes per second for the whole route, shared by its open connections. */
  throttleBps?: number
}

export interface RequestLog {
  range: string | null
  headers: Record<string, string>
  /** Every value the request carried under this header name, one per header line. */
  sent(name: string): string[]
  bytesSent: number
}

export interface RangeServer {
  url(path: string): string
  requests(path: string): RequestLog[]
  setRoute(path: string, spec: RouteSpec): void
  close(): Promise<void>
}

const TICK_MS = 50

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** A local HTTP server for download tests: ranges, slow bodies, missing sizes. */
export async function startRangeServer(routes: Record<string, RouteSpec>): Promise<RangeServer> {
  const table = new Map(Object.entries(routes))
  const logs = new Map<string, RequestLog[]>()
  const sending = new Map<string, number>()

  async function send(
    res: ServerResponse,
    path: string,
    data: Buffer,
    throttleBps: number | undefined,
    log: RequestLog
  ): Promise<void> {
    sending.set(path, (sending.get(path) ?? 0) + 1)
    try {
      let offset = 0
      while (offset < data.length) {
        if (res.destroyed) return
        const share = throttleBps
          ? Math.max(1, Math.floor((throttleBps * TICK_MS) / 1000 / (sending.get(path) ?? 1)))
          : 256 * 1024
        const chunk = data.subarray(offset, offset + share)
        const flushed = res.write(chunk)
        offset += chunk.length
        log.bytesSent += chunk.length
        if (throttleBps) await sleep(TICK_MS)
        else if (!flushed) await Promise.race([once(res, 'drain'), once(res, 'close')])
      }
      res.end()
    } finally {
      sending.set(path, (sending.get(path) ?? 1) - 1)
    }
  }

  function handle(req: IncomingMessage, res: ServerResponse): void {
    const path = new URL(req.url ?? '/', 'http://local').pathname
    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(req.headers)) {
      headers[name] = Array.isArray(value) ? value.join(', ') : (value ?? '')
    }
    const raw = req.rawHeaders
    const log: RequestLog = {
      range: req.headers.range ?? null,
      headers,
      sent: (name) =>
        raw.filter((_, i) => i % 2 === 1 && raw[i - 1].toLowerCase() === name.toLowerCase()),
      bytesSent: 0
    }
    if (!logs.has(path)) logs.set(path, [])
    logs.get(path)!.push(log)
    res.on('error', () => {})

    const spec = table.get(path)
    if (!spec) {
      res.writeHead(404).end()
      return
    }
    if (spec.redirectTo) {
      res.writeHead(spec.redirectStatus ?? 302, { Location: spec.redirectTo }).end()
      return
    }
    if (spec.status) {
      res.writeHead(spec.status).end()
      return
    }

    const ranges = spec.ranges !== false
    const out: Record<string, string> = {
      'Content-Type': spec.contentType ?? 'application/octet-stream'
    }
    if (spec.disposition) out['Content-Disposition'] = spec.disposition
    if (spec.etag) out['ETag'] = spec.etag
    if (ranges) out['Accept-Ranges'] = 'bytes'

    let status = 200
    let data = spec.body
    const total = spec.body.length
    const match = ranges ? /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '') : null
    if (match && (match[1] !== '' || match[2] !== '')) {
      let start: number
      let end: number
      if (match[1] === '') {
        start = Math.max(0, total - Number(match[2]))
        end = total - 1
      } else {
        start = Number(match[1])
        end = match[2] === '' ? total - 1 : Math.min(Number(match[2]), total - 1)
      }
      if (start >= total || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` }).end()
        return
      }
      status = 206
      data = spec.body.subarray(start, end + 1)
      out['Content-Range'] = `bytes ${start}-${end}/${total}`
    }
    if (spec.sendLength !== false) out['Content-Length'] = String(data.length)

    res.writeHead(status, out)
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    void send(res, path, data, spec.throttleBps, log)
  }

  const server = createServer(handle)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo

  return {
    url: (path) => `http://127.0.0.1:${port}${path}`,
    requests: (path) => logs.get(path) ?? [],
    setRoute: (path, spec) => void table.set(path, spec),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
  }
}
