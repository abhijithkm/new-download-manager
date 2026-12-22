import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { probeUrl } from '../../src/main/net/probe'
import { startRangeServer, type RangeServer, type RouteSpec } from '../helpers/range-server'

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

it('sends the given headers', async () => {
  const s = await serve({ '/a.zip': { body: Buffer.alloc(9) } })
  await probeUrl(s.url('/a.zip'), { Referer: 'https://page.example/' })
  expect(s.requests('/a.zip')[0].headers.referer).toBe('https://page.example/')
})

it('reports the content type without its parameters, and no validator when none is sent', async () => {
  const s = await serve({ '/v': { body: Buffer.alloc(9), contentType: 'video/mp4; codecs=avc1' } })
  expect(await probeUrl(s.url('/v'), {})).toMatchObject({ mimeType: 'video/mp4', validator: null })
})

it.each([
  [404, 'Server answered 404'],
  [403, 'Server answered 403']
])('fails on %i', async (status, reason) => {
  const s = await serve({ '/x': { body: Buffer.alloc(0), status } })
  expect(await probeUrl(s.url('/x'), {})).toEqual({ ok: false, reason })
})

it('fails when the server cannot be reached', async () => {
  expect(await probeUrl('http://127.0.0.1:9/x', {}, 5000)).toEqual({
    ok: false,
    reason: 'Could not reach server'
  })
})

it('fails when the server does not answer in time', async () => {
  // Accepts the connection and then says nothing.
  const silent = createServer(() => {})
  silent.listen(0, '127.0.0.1')
  await once(silent, 'listening')
  const { port } = silent.address() as AddressInfo
  try {
    expect(await probeUrl(`http://127.0.0.1:${port}/x`, {}, 300)).toEqual({
      ok: false,
      reason: 'Server did not answer'
    })
  } finally {
    silent.close()
  }
})
