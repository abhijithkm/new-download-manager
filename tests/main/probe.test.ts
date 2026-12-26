import { createServer as createHttpServer, type RequestListener } from 'node:http'
import { createServer } from 'node:net'
import { gzipSync } from 'node:zlib'
import { fetchSmall, probeUrl } from '../../src/main/net/probe'
import { listenLocal } from '../helpers/local-port'
import { startRangeServer, type RangeServer, type RouteSpec } from '../helpers/range-server'
import { until } from '../helpers/wait'

const servers: RangeServer[] = []

async function serve(routes: Record<string, RouteSpec>): Promise<RangeServer> {
  const s = await startRangeServer(routes)
  servers.push(s)
  return s
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
})

it('reads size, range support and validator', async () => {
  const s = await serve({ '/a.zip': { body: Buffer.alloc(5000), etag: '"v1"' } })
  expect(await probeUrl(s.url('/a.zip'), {})).toMatchObject({
    ok: true,
    fileName: 'a.zip',
    totalBytes: 5000,
    resumable: true,
    validator: '"v1"'
  })
})

it('reports no range support and does not read the body', async () => {
  const s = await serve({
    '/big.bin': { body: Buffer.alloc(50_000_000), ranges: false, throttleBps: 100_000 }
  })
  const t = Date.now()
  expect(await probeUrl(s.url('/big.bin'), {})).toMatchObject({
    ok: true,
    resumable: false,
    totalBytes: 50_000_000
  })
  expect(Date.now() - t).toBeLessThan(2000)
})

it('prefers the Content-Disposition name', async () => {
  const s = await serve({
    '/get': {
      body: Buffer.alloc(10),
      disposition: `attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf`
    }
  })
  expect(await probeUrl(s.url('/get'), {})).toMatchObject({ fileName: 'résumé.pdf' })
})

it('reads a quoted Content-Disposition name', async () => {
  const s = await serve({
    '/get': { body: Buffer.alloc(10), disposition: 'attachment; filename="my report.pdf"' }
  })
  expect(await probeUrl(s.url('/get'), {})).toMatchObject({ fileName: 'my report.pdf' })
})

it('reads a UTF-8 name that the server sent as raw bytes', async () => {
  // Many servers put UTF-8 straight into filename="…"; HTTP hands it over as Latin-1.
  const raw = Buffer.from('attachment; filename="résumé.pdf"', 'utf8').toString('latin1')
  const s = await serve({ '/get': { body: Buffer.alloc(10), disposition: raw } })
  expect(await probeUrl(s.url('/get'), {})).toMatchObject({ fileName: 'résumé.pdf' })
})

// Review Focus 1
it('builds a name from the content type when the address has none', async () => {
  const s = await serve({ '/get': { body: Buffer.alloc(10), contentType: 'video/mp4' } })
  expect(await probeUrl(s.url('/get') + '?id=5', {})).toMatchObject({ fileName: 'get.mp4' })
})

// Review Focus 1
it('falls back to "download" when nothing usable is left', async () => {
  const s = await serve({ '/': { body: Buffer.alloc(10), contentType: 'application/pdf' } })
  expect(await probeUrl(s.url('/'), {})).toMatchObject({ fileName: 'download.pdf' })
})

it('decodes the name taken from the address', async () => {
  const s = await serve({ '/my%20file.zip': { body: Buffer.alloc(10) } })
  expect(await probeUrl(s.url('/my%20file.zip'), {})).toMatchObject({ fileName: 'my file.zip' })
})

// Review Focus 2
it('reports unknown size when the server sends none', async () => {
  const s = await serve({ '/s': { body: Buffer.alloc(10), ranges: false, sendLength: false } })
  expect(await probeUrl(s.url('/s'), {})).toMatchObject({
    ok: true,
    totalBytes: null,
    resumable: false
  })
})

it('accepts an empty file', async () => {
  const s = await serve({ '/empty.txt': { body: Buffer.alloc(0) } })
  expect(await probeUrl(s.url('/empty.txt'), {})).toMatchObject({
    ok: true,
    fileName: 'empty.txt',
    totalBytes: 0,
    resumable: false
  })
})

it('follows redirects and reports the final address', async () => {
  const s = await serve({
    '/r': { body: Buffer.alloc(0), redirectTo: '/a.zip' },
    '/a.zip': { body: Buffer.alloc(9) }
  })
  expect(await probeUrl(s.url('/r'), {})).toMatchObject({
    ok: true,
    finalUrl: s.url('/a.zip'),
    fileName: 'a.zip'
  })
})

it('reports the address without its fragment', async () => {
  const s = await serve({ '/a.zip': { body: Buffer.alloc(9) } })
  expect(await probeUrl(s.url('/a.zip') + '#part', {})).toMatchObject({
    ok: true,
    finalUrl: s.url('/a.zip')
  })
})

describe('redirects', () => {
  const SENT = {
    Cookie: 'sid=1',
    Authorization: 'Basic x',
    Referer: 'https://page.test/',
    'User-Agent': 'UA/1'
  }
  const UNUSABLE = 'Server sent the download to an address this app cannot use'

  /** /r0 leads to /r1 and so on; the file is at the end of the chain. */
  function chain(redirects: number): Record<string, RouteSpec> {
    const routes: Record<string, RouteSpec> = { [`/r${redirects}`]: { body: Buffer.alloc(9) } }
    for (let i = 0; i < redirects; i++) {
      routes[`/r${i}`] = { body: Buffer.alloc(0), redirectTo: `/r${i + 1}` }
    }
    return routes
  }

  it('keeps Cookie and Authorization away from another site, and passes the rest on', async () => {
    const b = await serve({ '/file.bin': { body: Buffer.alloc(9) } })
    const a = await serve({ '/go': { body: Buffer.alloc(0), redirectTo: b.url('/file.bin') } })
    expect(await probeUrl(a.url('/go'), SENT)).toMatchObject({
      ok: true,
      finalUrl: b.url('/file.bin')
    })
    expect(a.requests('/go')[0].headers).toMatchObject({
      cookie: 'sid=1',
      authorization: 'Basic x',
      referer: 'https://page.test/',
      'user-agent': 'UA/1'
    })
    const other = b.requests('/file.bin')[0].headers
    expect(other).toMatchObject({ referer: 'https://page.test/', 'user-agent': 'UA/1' })
    expect(other).not.toHaveProperty('cookie')
    expect(other).not.toHaveProperty('authorization')
  })

  it('keeps both on a redirect inside the same site', async () => {
    const s = await serve({
      '/go': { body: Buffer.alloc(0), redirectTo: '/file.bin' },
      '/file.bin': { body: Buffer.alloc(9) }
    })
    await probeUrl(s.url('/go'), SENT)
    expect(s.requests('/go')[0].headers.cookie).toBe('sid=1')
    expect(s.requests('/file.bin')[0].headers).toMatchObject({
      cookie: 'sid=1',
      authorization: 'Basic x'
    })
  })

  it('sends the cookie again when another site sends the download back', async () => {
    const a = await serve({ '/file.bin': { body: Buffer.alloc(9) } })
    const b = await serve({ '/back': { body: Buffer.alloc(0), redirectTo: a.url('/file.bin') } })
    a.setRoute('/go', { body: Buffer.alloc(0), redirectTo: b.url('/back') })
    expect(await probeUrl(a.url('/go'), SENT)).toMatchObject({ ok: true })
    expect(b.requests('/back')[0].headers).not.toHaveProperty('cookie')
    expect(a.requests('/file.bin')[0].headers.cookie).toBe('sid=1')
  })

  it('says so when the way to the file led through another site and back', async () => {
    const a = await serve({ '/file.bin': { body: Buffer.alloc(9) } })
    const b = await serve({ '/back': { body: Buffer.alloc(0), redirectTo: a.url('/file.bin') } })
    a.setRoute('/go', { body: Buffer.alloc(0), redirectTo: b.url('/back') })
    expect(await probeUrl(a.url('/go'), {})).toMatchObject({
      ok: true,
      finalUrl: a.url('/file.bin'),
      viaOtherSite: true
    })
  })

  it('says so when the file is at another site', async () => {
    const b = await serve({ '/file.bin': { body: Buffer.alloc(9) } })
    const a = await serve({ '/go': { body: Buffer.alloc(0), redirectTo: b.url('/file.bin') } })
    expect(await probeUrl(a.url('/go'), {})).toMatchObject({ ok: true, viaOtherSite: true })
  })

  it('does not say so for a way that stayed inside the site, or for no redirect at all', async () => {
    const s = await serve({
      '/go': { body: Buffer.alloc(0), redirectTo: '/file.bin' },
      '/file.bin': { body: Buffer.alloc(9) }
    })
    const redirected = await probeUrl(s.url('/go'), {})
    expect(redirected).toMatchObject({ ok: true, finalUrl: s.url('/file.bin') })
    expect(redirected).not.toHaveProperty('viaOtherSite')
    expect(await probeUrl(s.url('/file.bin'), {})).not.toHaveProperty('viaOtherSite')
  })

  it.each([301, 303, 307, 308])('follows a %i', async (redirectStatus) => {
    const s = await serve({
      '/go': { body: Buffer.alloc(0), redirectTo: '/a.zip', redirectStatus },
      '/a.zip': { body: Buffer.alloc(9) }
    })
    expect(await probeUrl(s.url('/go'), {})).toMatchObject({ ok: true, finalUrl: s.url('/a.zip') })
  })

  it('asks for one byte at every address on the way', async () => {
    const s = await serve(chain(2))
    await probeUrl(s.url('/r0'), {})
    expect(['/r0', '/r1', '/r2'].map((path) => s.requests(path)[0].range)).toEqual([
      'bytes=0-0',
      'bytes=0-0',
      'bytes=0-0'
    ])
  })

  it('follows ten redirects in a row', async () => {
    const s = await serve(chain(10))
    expect(await probeUrl(s.url('/r0'), {})).toMatchObject({ ok: true, finalUrl: s.url('/r10') })
  })

  it('gives up at the eleventh', async () => {
    const s = await serve(chain(11))
    expect(await probeUrl(s.url('/r0'), {})).toEqual({
      ok: false,
      reason: 'Too many redirects',
      refused: true
    })
    expect(s.requests('/r11')).toHaveLength(0)
  })

  it.each(['ftp://x/y', 'file:///C:/x'])('does not follow one to %s', async (redirectTo) => {
    const s = await serve({ '/go': { body: Buffer.alloc(0), redirectTo } })
    expect(await probeUrl(s.url('/go'), {})).toEqual({ ok: false, reason: UNUSABLE, refused: true })
  })

  it('reports a redirect that names no address as the answer it is', async () => {
    const s = await serve({ '/x': { body: Buffer.alloc(0), status: 302 } })
    expect(await probeUrl(s.url('/x'), {})).toEqual({
      ok: false,
      reason: 'Server answered 302',
      refused: true
    })
  })
})

it('sends the given headers', async () => {
  const s = await serve({ '/a.zip': { body: Buffer.alloc(9) } })
  await probeUrl(s.url('/a.zip'), { Referer: 'https://page.example/' })
  expect(s.requests('/a.zip')[0].headers.referer).toBe('https://page.example/')
})

it('reports the content type without its parameters, and no validator when none is sent', async () => {
  const s = await serve({ '/v': { body: Buffer.alloc(9), contentType: 'video/mp4; codecs=avc1' } })
  expect(await probeUrl(s.url('/v'), {})).toMatchObject({ mimeType: 'video/mp4', validator: null })
})

it.each([401, 403, 404, 410, 429])(
  'fails on %i, and says that the server keeps the file back',
  async (status) => {
    const s = await serve({ '/x': { body: Buffer.alloc(0), status } })
    expect(await probeUrl(s.url('/x'), {})).toEqual({
      ok: false,
      reason: `Server answered ${status}`,
      refused: true
    })
  }
)

it.each([500, 502, 503])(
  'fails on %i, and does not take a server in trouble for one that keeps the file back',
  async (status) => {
    const s = await serve({ '/x': { body: Buffer.alloc(0), status } })
    expect(await probeUrl(s.url('/x'), {})).toEqual({
      ok: false,
      reason: `Server answered ${status}`
    })
  }
)

it('fails when the server cannot be reached', async () => {
  expect(await probeUrl('http://127.0.0.1:9/x', {}, 5000)).toEqual({
    ok: false,
    reason: 'Could not reach server'
  })
})

it('fails when the server does not answer in time', async () => {
  // Accepts the connection and then says nothing.
  const silent = createServer(() => {})
  const port = await listenLocal(silent)
  try {
    expect(await probeUrl(`http://127.0.0.1:${port}/x`, {}, 300)).toEqual({
      ok: false,
      reason: 'Server did not answer'
    })
  } finally {
    silent.close()
  }
})

describe('fetchSmall', () => {
  const closers: (() => void)[] = []

  afterEach(() => {
    for (const close of closers.splice(0)) close()
  })

  /** The address of a server that answers as told, also with what no whole answer looks like. */
  async function answering(listener: RequestListener): Promise<string> {
    const server = createHttpServer(listener)
    closers.push(() => {
      server.close()
      server.closeAllConnections()
    })
    return `http://127.0.0.1:${await listenLocal(server)}/x`
  }

  /** How long a question took that has no answer. */
  async function msToNull(asked: Promise<Buffer | null>): Promise<number> {
    const from = performance.now()
    expect(await asked).toBeNull()
    return performance.now() - from
  }

  it('gives the bytes of a 200, asked for as a whole', async () => {
    const body = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256))
    const s = await serve({ '/a.torrent': { body } })
    expect(await fetchSmall(s.url('/a.torrent'), { 'User-Agent': 'UA/1' }, 1000)).toEqual(body)
    expect(s.requests('/a.torrent')).toHaveLength(1)
    expect(s.requests('/a.torrent')[0].range).toBeNull()
    expect(s.requests('/a.torrent')[0].headers['user-agent']).toBe('UA/1')
  })

  it.each([204, 404, 500])('gives nothing for a %i', async (status) => {
    const s = await serve({ '/x': { body: Buffer.alloc(0), status } })
    expect(await fetchSmall(s.url('/x'), {}, 1000)).toBeNull()
  })

  it('stops in the middle of a body that grows too big, and closes the connection', async () => {
    let closed = false
    // It names no length, sends 2000 bytes, and would go on.
    const url = await answering((_, res) => {
      res.on('close', () => (closed = true))
      res.write(Buffer.alloc(2000))
    })
    expect(await msToNull(fetchSmall(url, {}, 1000))).toBeLessThan(2000)
    await until(() => closed)
  })

  it('does not wait for a body whose length is named and too big', async () => {
    const url = await answering((_, res) => {
      res.writeHead(200, { 'Content-Length': '1001' }).flushHeaders()
    })
    expect(await msToNull(fetchSmall(url, {}, 1000))).toBeLessThan(2000)
  })

  it('counts what a packed body unpacks to', async () => {
    const url = await answering((_, res) => {
      res.writeHead(200, { 'Content-Encoding': 'gzip' }).end(gzipSync(Buffer.alloc(100_000)))
    })
    expect(await fetchSmall(url, {}, 10_000)).toBeNull()
  })

  it('gives nothing when the body ends before its time', async () => {
    const url = await answering((_, res) => {
      res.writeHead(200, { 'Content-Length': '500' })
      res.write(Buffer.alloc(100), () => res.destroy())
    })
    expect(await fetchSmall(url, {}, 1000)).toBeNull()
  })

  it('gives up on a server that does not answer in time', async () => {
    const url = await answering(() => {})
    expect(await msToNull(fetchSmall(url, {}, 1000, 200))).toBeLessThan(2000)
  })

  it('waits fifteen seconds, when nothing else is said', async () => {
    let asked = false
    const url = await answering(() => (asked = true))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const settled = vi.fn()
      const answer = fetchSmall(url, {}, 1000)
      answer.then(settled, settled)
      const turns = async (count: number): Promise<void> => {
        for (let i = 0; i < count; i++) await new Promise((resolve) => setImmediate(resolve))
      }
      while (!asked) await turns(1)
      vi.advanceTimersByTime(14_999)
      await turns(50)
      expect(settled).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(await answer).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up on a body that does not come in time', async () => {
    const url = await answering((_, res) => void res.write(Buffer.alloc(10)))
    expect(await msToNull(fetchSmall(url, {}, 1000, 200))).toBeLessThan(2000)
  })

  it('follows a redirect to another site, and leaves the cookie behind', async () => {
    const body = Buffer.from('d4:infoe')
    const b = await serve({ '/a.torrent': { body } })
    const a = await serve({ '/go': { body: Buffer.alloc(0), redirectTo: b.url('/a.torrent') } })
    const headers = { Cookie: 'sid=1', Referer: 'https://page.test/' }
    expect(await fetchSmall(a.url('/go'), headers, 1000)).toEqual(body)
    expect(a.requests('/go')[0].headers.cookie).toBe('sid=1')
    expect(b.requests('/a.torrent')[0].headers).toMatchObject({ referer: 'https://page.test/' })
    expect(b.requests('/a.torrent')[0].headers).not.toHaveProperty('cookie')
  })

  it.each(['http://127.0.0.1:9/x', 'ftp://a.example/x', 'no address'])(
    'gives nothing for %s, and does not reject',
    async (url) => {
      expect(await fetchSmall(url, {}, 1000, 5000)).toBeNull()
    }
  )

  it('gives nothing when a header cannot be sent', async () => {
    const s = await serve({ '/x': { body: Buffer.alloc(9) } })
    expect(await fetchSmall(s.url('/x'), { Cookie: 'a=1\r\nHost: b' }, 1000)).toBeNull()
  })
})
