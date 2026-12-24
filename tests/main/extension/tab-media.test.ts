import type { ResponseLike } from '../../../src/extension/media'
import {
  createTabMedia,
  MAX_FILES,
  MAX_PLAYERS,
  MAX_STREAMS,
  type TabMedia,
  type TabState,
  type TabStore
} from '../../../src/extension/tab-media'

const EMPTY: TabState = { address: null, changes: 0, notes: [], players: {}, protectedFrames: [] }
const PAGE = 'https://player.test'

interface FakeStore extends TabStore {
  kept: Map<string, unknown>
  gets: number
  sets: number
}

function fakeStore(): FakeStore {
  const store: FakeStore = {
    kept: new Map(),
    gets: 0,
    sets: 0,
    async get(key) {
      store.gets++
      return store.kept.get(key)
    },
    async set(key, value) {
      store.sets++
      store.kept.set(key, value)
    },
    async remove(key) {
      store.kept.delete(key)
    }
  }
  return store
}

function response(url: string, contentType: string, type = 'xmlhttprequest'): ResponseLike {
  return {
    url,
    type,
    statusCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: contentType }]
  }
}

function stream(url = 'https://cdn.test/master.m3u8'): ResponseLike {
  return response(url, 'application/x-mpegurl')
}

function file(url = 'https://cdn.test/clip.mp4'): ResponseLike {
  return response(url, 'video/mp4', 'media')
}

let store: FakeStore
let tabs: TabMedia

beforeEach(() => {
  store = fakeStore()
  tabs = createTabMedia(store)
})

async function see(...answers: ResponseLike[]): Promise<void> {
  for (const answer of answers) await tabs.seen(5, 0, PAGE, answer)
}

async function urls(): Promise<string[]> {
  return (await tabs.read(5)).notes.map((note) => note.url)
}

describe('what a tab has been answered', () => {
  it('is noted in order, with the frame and who asked', async () => {
    await tabs.seen(5, 0, PAGE, stream())
    await tabs.seen(5, 3, 'https://embed.test', file())

    expect((await tabs.read(5)).notes).toEqual([
      {
        kind: 'stream',
        url: 'https://cdn.test/master.m3u8',
        mime: 'application/x-mpegurl',
        totalBytes: null,
        frameId: 0,
        initiator: PAGE,
        after: 0
      },
      {
        kind: 'file',
        url: 'https://cdn.test/clip.mp4',
        mime: 'video/mp4',
        totalBytes: null,
        frameId: 3,
        initiator: 'https://embed.test',
        after: 0
      }
    ])
    expect([...store.kept.keys()]).toEqual(['tab:5'])
  })

  it('is read back by a worker that was asleep', async () => {
    await see(stream(), file())

    expect(await createTabMedia(store).read(5)).toEqual(await tabs.read(5))
  })

  it('is noted once, and nothing is written when nothing differs', async () => {
    await see(file())
    await see(file(), file())

    expect(await urls()).toEqual(['https://cdn.test/clip.mp4'])
    expect(store.sets).toBe(1)
  })

  it('takes the new address of a stream seen again, in its old place', async () => {
    await see(stream('https://cdn.test/master.m3u8?t=1'), file())
    await see(stream('https://cdn.test/master.m3u8?t=2'))

    expect(await urls()).toEqual(['https://cdn.test/master.m3u8?t=2', 'https://cdn.test/clip.mp4'])
    expect(store.sets).toBe(3)
  })

  it('keeps the first streams and the newest files', async () => {
    const streams = Array.from({ length: MAX_STREAMS + 1 }, (_, i) => `https://a.test/${i}.m3u8`)
    const files = Array.from({ length: MAX_FILES + 1 }, (_, i) => `https://a.test/${i}.mp4`)
    await see(...streams.map((url) => stream(url)))
    await see(...files.map((url) => file(url)))

    expect([MAX_STREAMS, MAX_FILES]).toEqual([8, 12])
    expect(await urls()).toEqual([...streams.slice(0, 8), ...files.slice(1)])
  })

  it('is nothing for a request of no tab', async () => {
    await tabs.seen(-1, 0, PAGE, file())

    expect([store.gets, store.sets]).toEqual([0, 0])
  })

  it('does not reach the store when it is no media', async () => {
    await tabs.seen(5, 0, PAGE, response('https://a.test/app.js', 'text/javascript', 'script'))

    expect([store.gets, store.sets]).toEqual([0, 0])
  })

  it('names who asked only when that is a web origin', async () => {
    await tabs.seen(5, 0, undefined, file('https://a.test/1.mp4'))
    await tabs.seen(5, 0, 'null', file('https://a.test/2.mp4'))
    await tabs.seen(5, 0, 'chrome-extension://abc', file('https://a.test/3.mp4'))
    await tabs.seen(5, 0, 'http://a.test', file('https://a.test/4.mp4'))

    expect((await tabs.read(5)).notes.map((note) => note.initiator)).toEqual([
      null,
      null,
      null,
      'http://a.test'
    ])
  })

  it('counts both of two answers that arrive together', async () => {
    await Promise.all([tabs.seen(5, 0, PAGE, stream()), tabs.seen(5, 0, PAGE, file())])

    expect(await urls()).toHaveLength(2)
    expect(await createTabMedia(store).read(5)).toEqual(await tabs.read(5))
  })

  it('is handed out as a copy', async () => {
    await see(file())
    const copy = await tabs.read(5)
    copy.notes.pop()
    copy.players['1'] = PAGE

    expect(await tabs.read(5)).toMatchObject({ notes: [{ kind: 'file' }], players: {} })
  })
})

describe('a new page in the tab', () => {
  it('empties what was known', async () => {
    await see(stream(), file())
    await tabs.player(5, 0, 'https://a.test/old')
    await tabs.protectedPlayer(5, 0, true)

    await tabs.loaded(5, 'https://a.test/watch')

    expect(await tabs.read(5)).toEqual({ ...EMPTY, address: 'https://a.test/watch' })
  })

  it('keeps the note of a video file shown by itself', async () => {
    await see(file('https://a.test/clip.mp4'), stream())

    await tabs.loaded(5, 'https://a.test/clip.mp4#t=3')

    expect(await urls()).toEqual(['https://a.test/clip.mp4'])
  })

  it('starts the count of the changes again, also for the note that stays', async () => {
    await tabs.loaded(5, 'https://a.test/clip.mp4')
    await tabs.moved(5, 'https://a.test/clip.mp4?t=1')
    await see(file('https://a.test/clip.mp4'))
    expect(await tabs.read(5)).toMatchObject({ changes: 1, notes: [{ after: 1 }] })

    await tabs.loaded(5, 'https://a.test/clip.mp4')

    expect(await tabs.read(5)).toMatchObject({ changes: 0, notes: [{ after: 0 }] })
    expect(await createTabMedia(store).read(5)).toEqual(await tabs.read(5))
  })
})

describe('an address that changes without a load', () => {
  const FROM = 'https://a.test/watch?v=1'

  async function moveTo(address: string): Promise<TabState> {
    await tabs.loaded(5, FROM)
    await see(file(FROM), stream())
    await tabs.player(5, 0, FROM)
    await tabs.protectedPlayer(5, 0, true)
    await tabs.moved(5, address)
    return tabs.read(5)
  }

  it.each(['https://a.test/watch?v=2', 'https://a.test/watch?v=1#x'])(
    'keeps everything on the same path: %s',
    async (address) => {
      const state = await moveTo(address)

      expect(state.address).toBe(address)
      expect(state.changes).toBe(address.includes('#') ? 0 : 1)
      expect(state.notes).toHaveLength(2)
      expect(state.players).toEqual({ '0': FROM })
      expect(state.protectedFrames).toEqual([0])
    }
  )

  it.each(['https://a.test/other', 'https://b.test/watch?v=1', 'http://a.test/watch?v=1'])(
    'empties everything for another page: %s',
    async (address) => {
      expect(await moveTo(address)).toEqual({ ...EMPTY, address })
    }
  )

  it('keeps the notes of a tab whose address was never seen', async () => {
    await see(file())

    await tabs.moved(5, 'https://a.test/watch')

    expect(await tabs.read(5)).toMatchObject({
      address: 'https://a.test/watch',
      notes: [{ kind: 'file' }]
    })
  })

  /** The names of the noted streams, those from before the last change in brackets. */
  async function streams(): Promise<string> {
    const { notes, changes } = await tabs.read(5)
    const nameOf = (url: string): string => /(\w+)\.m3u8/.exec(url)?.[1] ?? url
    return notes
      .filter((note) => note.kind === 'stream')
      .map((note) => (note.after < changes ? `(${nameOf(note.url)})` : nameOf(note.url)))
      .join(' ')
  }
  const named = (name: string): ResponseLike => stream(`https://cdn.test/${name}.m3u8`)

  it.each<[string, string]>([
    [FROM, 'https://a.test/watch?v=2'],
    [FROM, 'https://a.test/watch?v=1&t=95'],
    [FROM, 'https://a.test/watch'],
    [FROM, 'https://a.test/watch?v=2#t=95'],
    // A page made by a script can name what it shows after the "#".
    [FROM, `${FROM}#/clip/2`],
    [FROM, `${FROM}#!clip`],
    [`${FROM}#/clip/1`, `${FROM}#/clip/2`]
  ])(
    'tells what was noted before it from what is noted after it: from %s to %s',
    async (from, to) => {
      await tabs.loaded(5, from)
      await see(named('a'), named('b'))
      expect(await streams()).toBe('a b')

      await tabs.moved(5, to)
      await see(named('c'))

      expect(await streams()).toBe('(a) (b) c')
    }
  )

  it.each<[string, string]>([
    [FROM, `${FROM}#`],
    [FROM, `${FROM}#t=95`],
    [FROM, `${FROM}#comments/3`],
    [`${FROM}#t=95`, FROM],
    [`${FROM}#/clip/1`, `${FROM}#t=95`]
  ])('is no news when only a place in the page is named: from %s to %s', async (from, to) => {
    await tabs.loaded(5, from)
    await see(named('a'), named('b'))

    await tabs.moved(5, to)
    await see(named('c'))

    expect(await streams()).toBe('a b c')
    expect((await tabs.read(5)).address).toBe(to)
  })

  it('makes a stream that is seen again a new one, after those already seen since', async () => {
    await tabs.loaded(5, FROM)
    await see(named('a'), named('b'))
    await tabs.moved(5, 'https://a.test/watch?v=2')
    await see(named('c'), named('a'))
    expect(await streams()).toBe('(b) c a')

    await see(named('c'))

    // Since the change it is no news any more.
    expect(await streams()).toBe('(b) c a')
  })

  it('leaves a file that is seen again in its place', async () => {
    const files = ['https://a.test/1.mp4', 'https://a.test/2.mp4']
    await tabs.loaded(5, FROM)
    await see(...files.map((url) => file(url)))
    await tabs.moved(5, 'https://a.test/watch?v=2')
    await see(file(files[0]))

    expect((await tabs.read(5)).notes).toMatchObject([
      { url: files[0], after: 1 },
      { url: files[1], after: 0 }
    ])
  })

  it('gives a new stream the place of the oldest from before, and that of the first of those last', async () => {
    await tabs.loaded(5, FROM)
    for (let i = 1; i <= MAX_STREAMS; i++) await see(named(`a${i}`))
    await tabs.moved(5, 'https://a.test/watch?v=2')
    await see(named('b1'))
    expect(await streams()).toBe('(a1) (a3) (a4) (a5) (a6) (a7) (a8) b1')
    await see(named('a1'), named('b2'))
    expect(await streams()).toBe('(a3) (a5) (a6) (a7) (a8) b1 a1 b2')

    for (let i = 3; i <= 6; i++) await see(named(`b${i}`))
    expect(await streams()).toBe('(a3) b1 a1 b2 b3 b4 b5 b6')

    await see(named('b7'), named('b8'))

    expect(await streams()).toBe('b1 a1 b2 b3 b4 b5 b6 b7')
  })

  // The first stream of each number can be the main list of those that came later.
  it('counts the changes, and gives up the first stream of each number last', async () => {
    await tabs.loaded(5, FROM)
    await see(named('a1'), named('a2'), named('a3'))
    await tabs.moved(5, 'https://a.test/watch?v=2')
    await see(named('b1'), named('b2'), named('b3'))
    await tabs.moved(5, 'https://a.test/watch?v=2#t=9')
    await tabs.moved(5, 'https://a.test/watch?v=2&t=95')
    await see(named('c1'), named('c2'))
    const { changes, notes } = await tabs.read(5)
    expect(changes).toBe(2)
    expect(notes.map((note) => note.after)).toEqual([0, 0, 0, 1, 1, 1, 2, 2])

    const left: string[] = []
    for (let i = 3; i <= MAX_STREAMS + 1; i++) {
      await see(named(`c${i}`))
      left.push(await streams())
    }

    expect(left).toEqual([
      '(a1) (a3) (b1) (b2) (b3) c1 c2 c3',
      '(a1) (b1) (b2) (b3) c1 c2 c3 c4',
      '(a1) (b1) (b3) c1 c2 c3 c4 c5',
      '(a1) (b1) c1 c2 c3 c4 c5 c6',
      '(b1) c1 c2 c3 c4 c5 c6 c7',
      'c1 c2 c3 c4 c5 c6 c7 c8',
      'c1 c2 c3 c4 c5 c6 c7 c8'
    ])
  })

  it('keeps the first stream there is from before, also when changes brought none', async () => {
    await tabs.loaded(5, FROM)
    for (let i = 1; i <= MAX_STREAMS; i++) await see(named(`a${i}`))
    await tabs.moved(5, `${FROM}&t=10`)
    await tabs.moved(5, `${FROM}&t=20`)
    await see(named('b1'))

    expect(await streams()).toBe('(a1) (a3) (a4) (a5) (a6) (a7) (a8) b1')
  })

  it('counts what was stored without a number as noted before the first change', async () => {
    const note = { kind: 'stream', mime: null, totalBytes: null, frameId: 0, initiator: null }
    store.kept.set('tab:5', {
      address: FROM,
      notes: [{ ...note, url: 'https://cdn.test/a.m3u8' }],
      players: {},
      protectedFrames: []
    })
    expect(await tabs.read(5)).toMatchObject({ changes: 0, notes: [{ after: 0 }] })

    await tabs.moved(5, 'https://a.test/watch?v=2')
    await see(named('b'))

    expect(await tabs.read(5)).toMatchObject({ changes: 1, notes: [{ after: 0 }, { after: 1 }] })
  })

  it('is still known to a worker that was ended and started again', async () => {
    await tabs.loaded(5, FROM)
    await see(named('a'))
    await tabs.moved(5, 'https://a.test/watch?v=2')
    tabs = createTabMedia(store)
    await see(named('b'))

    expect(await streams()).toBe('(a) b')
  })

  it('writes nothing when nothing changed', async () => {
    await tabs.loaded(5, FROM)
    await tabs.moved(5, FROM)
    await tabs.loaded(5, FROM)

    expect(store.sets).toBe(1)
  })
})

describe('the players in a tab', () => {
  it('are noted by their frame, web addresses only', async () => {
    await tabs.player(5, 3, 'https://embed.test/p/1')
    await tabs.player(5, 4, 'about:blank')
    await tabs.player(5, 5, null)

    expect((await tabs.read(5)).players).toEqual({ '3': 'https://embed.test/p/1' })
  })

  it('are ten frames at most', async () => {
    for (let frame = 0; frame <= MAX_PLAYERS; frame++) {
      await tabs.player(5, frame, `https://a.test/${frame}`)
    }
    await tabs.player(5, 0, 'https://a.test/again')

    const { players } = await tabs.read(5)
    expect(MAX_PLAYERS).toBe(10)
    expect(Object.keys(players)).toHaveLength(10)
    expect(players['10']).toBeUndefined()
    expect(players['0']).toBe('https://a.test/again')
  })

  it('are marked while they show protected video', async () => {
    await tabs.protectedPlayer(5, 0, true)
    await tabs.protectedPlayer(5, 0, true)
    expect((await tabs.read(5)).protectedFrames).toEqual([0])

    await tabs.protectedPlayer(5, 0, false)
    await tabs.protectedPlayer(5, 0, false)

    expect((await tabs.read(5)).protectedFrames).toEqual([])
    expect(store.sets).toBe(2)
  })
})

describe('a closed tab', () => {
  it('is forgotten', async () => {
    await see(file())

    await tabs.closed(5)

    expect(store.kept.has('tab:5')).toBe(false)
    expect(await tabs.read(5)).toEqual(EMPTY)
  })

  it('stays forgotten when the store cannot remove it', async () => {
    store.remove = () => Promise.reject(new Error('no'))
    await see(file())

    await tabs.closed(5)

    expect(await tabs.read(5)).toEqual(EMPTY)
  })
})

describe('a store that fails', () => {
  it.each([
    'junk',
    null,
    { address: 1, notes: [], players: {}, protectedFrames: [] },
    { address: null, notes: [null], players: {}, protectedFrames: [] },
    { address: null, notes: [], players: null, protectedFrames: [] }
  ])('counts what cannot be read as an empty tab: %j', async (kept) => {
    store.kept.set('tab:5', kept)

    expect(await tabs.read(5)).toEqual(EMPTY)
  })

  it('counts a tab the store cannot give as an empty one', async () => {
    store.get = () => Promise.reject(new Error('no'))

    expect(await tabs.read(5)).toEqual(EMPTY)
    await see(file())
    expect(await urls()).toHaveLength(1)
  })

  it('keeps in memory what cannot be written', async () => {
    store.set = () => Promise.reject(new Error('full'))

    await expect(tabs.seen(5, 0, PAGE, file())).resolves.toBeUndefined()

    expect(await urls()).toEqual(['https://cdn.test/clip.mp4'])
  })
})
