import { MEDIA_REQUEST_TYPES, mediaIn, mediaKey, namesStream } from '../../../src/extension/media'

interface Answer {
  url?: string
  type?: string
  status?: number
  headers?: Record<string, string>
}

const FILE_URL = 'https://cdn.test/v/clip.mp4'

/** mediaIn of an answer: a 200 to the browser's own player, unless told otherwise. */
function of({ url = FILE_URL, type = 'media', status = 200, headers }: Answer = {}): ReturnType<
  typeof mediaIn
> {
  return mediaIn({
    url,
    type,
    statusCode: status,
    responseHeaders: headers && Object.entries(headers).map(([name, value]) => ({ name, value }))
  })
}

describe('the requests the worker listens to', () => {
  it('are pages, frames, plug-ins, script requests, the player and the rest', () => {
    expect(MEDIA_REQUEST_TYPES).toEqual([
      'main_frame',
      'sub_frame',
      'object',
      'xmlhttprequest',
      'media',
      'other'
    ])
  })
})

describe('a stream', () => {
  it('is told by its type, whatever follows the semicolon and in any case', () => {
    const url = 'https://cdn.test/v/master.m3u8?t=1'
    expect(
      of({
        url,
        type: 'xmlhttprequest',
        headers: { 'Content-Type': 'application/vnd.apple.mpegURL; charset=utf-8' }
      })
    ).toEqual({ kind: 'stream', url, mime: 'application/vnd.apple.mpegurl', totalBytes: null })
  })

  it.each([
    'application/vnd.apple.mpegurl',
    'application/x-mpegurl',
    'audio/mpegurl',
    'audio/x-mpegurl',
    'application/dash+xml'
  ])('is told by the type %s alone', (mime) => {
    expect(
      of({
        url: 'https://cdn.test/manifest',
        type: 'xmlhttprequest',
        headers: { 'content-type': mime, 'content-length': '500' }
      })
    ).toEqual({ kind: 'stream', url: 'https://cdn.test/manifest', mime, totalBytes: null })
  })

  it('is told by how its path ends, in any case', () => {
    expect(
      of({
        url: 'https://cdn.test/a/manifest.MPD',
        type: 'xmlhttprequest',
        headers: { 'Content-Type': 'application/octet-stream' }
      })?.kind
    ).toBe('stream')
    expect(of({ url: 'https://cdn.test/x.m3u8?a=b.html', type: 'other' })?.kind).toBe('stream')
  })

  it('is not a web page whose path ends like one', () => {
    expect(
      of({
        url: 'https://cdn.test/x.m3u8',
        type: 'xmlhttprequest',
        headers: { 'Content-Type': 'text/html' }
      })
    ).toBeNull()
  })

  it('stays a stream when the player asked for it', () => {
    expect(
      of({
        url: 'https://cdn.test/live.m3u8',
        headers: { 'Content-Type': 'application/x-mpegurl' }
      })?.kind
    ).toBe('stream')
  })
})

describe('a file', () => {
  it('is what the player was answered, and a part of it says the whole size', () => {
    expect(
      of({
        status: 206,
        headers: { 'Content-Range': 'bytes 0-1048575/5238714', 'Content-Type': 'video/mp4' }
      })
    ).toEqual({ kind: 'file', url: FILE_URL, mime: 'video/mp4', totalBytes: 5238714 })
  })

  it('is kept when the part does not say the whole size', () => {
    const headers = { 'Content-Type': 'video/mp4', 'Content-Length': '100' }
    for (const range of ['bytes 0-99/*', 'bytes 0-99/many', 'bytes 0-99']) {
      expect(of({ status: 206, headers: { ...headers, 'Content-Range': range } })).toMatchObject({
        kind: 'file',
        totalBytes: null
      })
    }
  })

  it('takes its size from the length of a whole answer, type or no type', () => {
    expect(of({ headers: { 'content-length': '788493' } })).toEqual({
      kind: 'file',
      url: FILE_URL,
      mime: null,
      totalBytes: 788493
    })
    expect(of()).toEqual({ kind: 'file', url: FILE_URL, mime: null, totalBytes: null })
  })

  it('has no type and no size when the headers say nothing that can be read', () => {
    for (const length of ['-1', '1.5', '1e6', '', 'many']) {
      expect(of({ headers: { 'Content-Type': ' ; x=y', 'Content-Length': length } })).toEqual({
        kind: 'file',
        url: FILE_URL,
        mime: null,
        totalBytes: null
      })
    }
  })

  it('is kept without a size when the size is too large to count exactly', () => {
    const unknown = { kind: 'file', totalBytes: null }
    expect(of({ headers: { 'Content-Length': '9223372036854775807' } })).toMatchObject(unknown)
    expect(
      of({ status: 206, headers: { 'Content-Range': `bytes 0-1/${'9'.repeat(400)}` } })
    ).toMatchObject(unknown)
  })

  it.each([
    ['of 201 characters', `video/${'x'.repeat(195)}`],
    ['with a control character', 'video/mp\u00014'],
    ['with a delete character', 'video/mp\u007f4']
  ])('counts a type %s as no type', (_, mime) => {
    const headers = { 'Content-Type': mime }
    for (const url of [FILE_URL, 'https://cdn.test/watch']) {
      expect(of({ url, headers })).toEqual({ kind: 'file', url, mime: null, totalBytes: null })
      expect(of({ url, type: 'main_frame', headers })).toBeNull()
    }
  })

  it('keeps a type of 200 characters', () => {
    const mime = `video/${'x'.repeat(194)}`
    expect(of({ headers: { 'Content-Type': mime } })?.mime).toBe(mime)
  })

  it('is ignored when it is known to be under 100 KB', () => {
    expect(of({ headers: { 'Content-Length': '102400' } })?.totalBytes).toBe(102400)
    expect(of({ headers: { 'Content-Length': '102399' } })).toBeNull()
    expect(of({ headers: { 'Content-Length': '50000' } })).toBeNull()
    expect(of({ headers: { 'Content-Length': '0' } })).toBeNull()
    expect(of({ status: 206, headers: { 'Content-Range': 'bytes 0-1/50000' } })).toBeNull()
  })

  it('is not what a script of the page fetched', () => {
    expect(
      of({
        type: 'xmlhttprequest',
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': '3145728' }
      })
    ).toBeNull()
  })

  it('is a page or a frame that is itself a video or a sound', () => {
    expect(of({ type: 'main_frame', headers: { 'Content-Type': 'video/mp4' } })?.kind).toBe('file')
    expect(of({ type: 'sub_frame', headers: { 'Content-Type': 'audio/mpeg' } })?.kind).toBe('file')
    expect(of({ type: 'object', headers: { 'Content-Type': 'video/webm' } })?.kind).toBe('file')
    expect(of({ type: 'main_frame', headers: { 'Content-Type': 'text/html' } })).toBeNull()
    expect(
      of({
        url: 'https://cdn.test/a.mp4',
        type: 'main_frame',
        headers: { 'Content-Type': 'application/octet-stream' }
      })
    ).toBeNull()
  })

  it('is not words or a picture, even to the player', () => {
    expect(of({ headers: { 'Content-Type': 'text/vtt' } })).toBeNull()
    expect(of({ headers: { 'Content-Type': 'image/gif' } })).toBeNull()
  })
})

describe('nothing for the list', () => {
  it('a piece of a stream, by its type or how its path ends', () => {
    expect(of({ headers: { 'Content-Type': 'video/mp2t' } })).toBeNull()
    expect(of({ headers: { 'Content-Type': 'video/iso.segment' } })).toBeNull()
    for (const end of ['.m4s', '.ts?x=1', '.m4f', '.cmfv', '.cmfa', '.cmft', '.TS']) {
      expect(of({ url: `https://cdn.test/seg-12${end}` })).toBeNull()
    }
  })

  it('an answer that is not 200 or 206', () => {
    for (const status of [404, 301, 304]) expect(of({ status })).toBeNull()
  })

  it('an address that is not http or https, or is too long', () => {
    expect(of({ url: 'ftp://a.test/v.mp4' })).toBeNull()
    expect(of({ url: 'not an address' })).toBeNull()
    const longest = `https://a.test/${'v'.repeat(8192 - 'https://a.test/'.length)}`
    expect(of({ url: longest })?.url).toBe(longest)
    expect(of({ url: `${longest}v` })).toBeNull()
  })
})

describe('an address that names a stream', () => {
  it.each<[string, boolean]>([
    ['https://a.test/hls/master.m3u8', true],
    ['https://a.test/dash/MANIFEST.MPD?token=1#t=5', true],
    ['https://a.test/v.mp4', false],
    ['https://a.test/v.mp4?of=master.m3u8', false],
    ['https://a.test/play', false],
    ['blob:https://a.test/x.m3u8', false],
    ['x.m3u8', false]
  ])('is told by how its path ends: %s', (address, expected) => {
    expect(namesStream(address)).toBe(expected)
  })
})

describe('the same media', () => {
  it('is a file by its address up to #', () => {
    expect(mediaKey({ kind: 'file', url: 'https://a.test/v.mp4?x=1#t=10' })).toBe(
      'https://a.test/v.mp4?x=1'
    )
  })

  it('is a stream by its address up to ? or #', () => {
    expect(mediaKey({ kind: 'stream', url: 'https://a.test/hls/master.m3u8?token=1#x' })).toBe(
      'https://a.test/hls/master.m3u8'
    )
  })
})
