import { isPublic } from '../../src/main/torrent/addresses'
import {
  MAX_PIECE_BYTES,
  MAX_TORRENT_BYTES,
  MAX_TORRENT_FILES,
  TorrentError,
  magnetFor,
  magnetHash,
  magnetToAsk,
  readTorrent,
  writeTorrent
} from '../../src/main/torrent/meta'
import { bencode, makeTorrent, type Value } from '../helpers/torrent'

type Keys = Record<string, Value>

const A = Buffer.alloc(1000, 1)
const B = Buffer.alloc(70000, 2)
const two = [
  { parts: ['readme.txt'], data: A },
  { parts: ['sub', 'film.mkv'], data: B }
]
/** A whole torrent file written out by hand: the info part, as it is given, is all it holds. */
const fileOf = (info: string): Buffer => Buffer.from(`d4:info${info}e`, 'latin1')
/** The end of such an info part: its last two keys, for one piece. */
const REST = `12:piece lengthi16384e6:pieces20:${'x'.repeat(20)}e`
/** A whole info part that is good, of one file. */
const GOOD = `d6:lengthi5e4:name1:a${REST}`
/** A file with a good info part, and this under the key x beside it. */
const beside = (x: string): Buffer => Buffer.from(`d4:info${GOOD}1:x${x}e`, 'latin1')
/** Lists inside one another. */
const lists = (deep: number): string => 'l'.repeat(deep) + 'e'.repeat(deep)

const NO_TORRENT = 'This is not a torrent file'
const DAMAGED = 'This torrent file is damaged'
const NEWER = 'This torrent is in a newer format this app cannot use'
const BAD_NAMES = 'This torrent has file names this app cannot use'
const TOO_MANY = 'This torrent has too many files for this app (5000 at most)'

/** Both the kind of the error and its words: the owner reads them. */
function expectRefusal(bytes: Uint8Array, message: string): void {
  const read = (): unknown => readTorrent(bytes)
  expect(read).toThrow(TorrentError)
  expect(read).toThrow(new TorrentError(message))
}

it('reads a torrent of several files', () => {
  const made = makeTorrent('Harbour', two)
  expect(readTorrent(made.bytes)).toMatchObject({
    hash: made.hash,
    name: 'Harbour',
    single: false,
    files: [
      { parts: ['readme.txt'], bytes: 1000, padding: false },
      { parts: ['sub', 'film.mkv'], bytes: 70000, padding: false }
    ]
  })
})

it('reads a torrent of one file', () => {
  const made = makeTorrent('film.mkv', B)
  expect(readTorrent(made.bytes)).toMatchObject({
    hash: made.hash,
    name: 'film.mkv',
    single: true,
    files: [{ parts: ['film.mkv'], bytes: 70000, padding: false }]
  })
})

describe('the way a torrent is written', () => {
  it.each([
    ['its keys out of order', `d4:name1:a6:lengthi5e${REST}`],
    ['a key twice', `d6:lengthi5e6:lengthi5e4:name1:a${REST}`],
    ['a number with a zero in front', `d6:lengthi05e4:name1:a${REST}`],
    ['a length with a zero in front', `d6:lengthi5e4:name01:a${REST}`],
    ['a minus before nothing', `d1:ai-0e6:lengthi5e4:name1:a${REST}`],
    ["a key's length with a zero in front", `d06:lengthi5e4:name1:a${REST}`],
    ['the keys of an inner dictionary out of order', `d1:ad1:b0:1:a0:e6:lengthi5e4:name1:a${REST}`]
  ])('refuses an info part with %s as damaged', (_what, info) => {
    expectRefusal(fileOf(info), DAMAGED)
  })

  it('refuses a key twice outside the info part as damaged', () => {
    expectRefusal(Buffer.from(`d8:announce1:x8:announce1:y4:info${GOOD}e`), DAMAGED)
    expectRefusal(Buffer.from(`d4:info${GOOD}4:info${GOOD}e`), DAMAGED)
    // Not one behind the other, which is no order either.
    expectRefusal(Buffer.from(`d1:x0:4:info${GOOD}1:x0:e`), DAMAGED)
    expectRefusal(beside('ld1:b0:1:a0:1:b0:ee'), DAMAGED)
  })

  it("refuses a key twice in a file's entry as damaged", () => {
    const entry = 'd6:lengthi5e6:lengthi5e4:pathl1:aee'
    expectRefusal(fileOf(`d5:filesl${entry}e4:name1:a${REST}`), DAMAGED)
  })

  it('is lenient outside the info part, where nothing hangs on it', () => {
    const loose = `d4:info${GOOD}08:announce01:x1:ni-0e1:mi007ee`
    expect(readTorrent(Buffer.from(loose)).trackers).toEqual([['x']])
  })
})

it('prefers the names written in UTF-8', () => {
  const made = makeTorrent('Harbour', two, {
    info: { 'name.utf-8': 'Hafen' },
    fileKeys: [{ 'path.utf-8': ['lies.txt'] }, {}]
  })
  const meta = readTorrent(made.bytes)
  expect(meta.name).toBe('Hafen')
  expect(meta.files.map((file) => file.parts)).toEqual([['lies.txt'], ['sub', 'film.mkv']])
})

it('reads names as UTF-8, also where they are none', () => {
  expect(readTorrent(makeTorrent('Видео 日本語', two).bytes).name).toBe('Видео 日本語')
  const latin = Buffer.from('Gr\u00fc\u00dfe', 'latin1')
  expect(readTorrent(makeTorrent('x', A, { info: { name: latin } }).bytes).name).toBe(
    'Gr\ufffd\ufffde'
  )
})

it('knows a filler by its mark, its folder and its name', () => {
  const files = [
    ['marked'],
    ['.pad', '64536'],
    ['_____padding_file_0_if you see this file…'],
    ['sub', '_____padding_file_1_'],
    ['.padlock.txt'],
    ['.padlock', 'a.txt'],
    ['.pad'],
    ['sub', '.pad'],
    ['executable']
  ].map((parts) => ({ parts, data: A }))
  const fileKeys = files.map(({ parts }): Keys => {
    if (parts[0] === 'marked') return { attr: 'hp' }
    return parts[0] === 'executable' ? { attr: 'x' } : {}
  })
  const meta = readTorrent(makeTorrent('Harbour', files, { fileKeys }).bytes)
  const fillers = files.slice(0, 4).map((file) => file.parts)
  expect(meta.files.filter((file) => file.padding).map((file) => file.parts)).toEqual(fillers)
  expect(meta.files).toHaveLength(files.length)
})

it('keeps a backslash, a colon and a device name for the layout to deal with', () => {
  const paths = [['..\\..\\evil.txt'], ['C:\\x.dll'], ['con', 'nul.txt']]
  const files = paths.map((parts) => ({ parts, data: A }))
  expect(readTorrent(makeTorrent('aux', files).bytes)).toMatchObject({
    name: 'aux',
    files: paths.map((parts) => ({ parts }))
  })
})

it('takes an empty file among others', () => {
  const files = [
    { parts: ['empty'], data: Buffer.alloc(0) },
    { parts: ['full'], data: A }
  ]
  expect(readTorrent(makeTorrent('Harbour', files).bytes).files.map((file) => file.bytes)).toEqual([
    0, 1000
  ])
})

describe('refuses what is no torrent file', () => {
  it('and reads what the rows below spoil', () => {
    expect(readTorrent(fileOf(GOOD)).files).toEqual([{ parts: ['a'], bytes: 5, padding: false }])
    expect(readTorrent(beside('0:')).name).toBe('a')
    // An info part deeper inside is not the torrent's.
    expect(readTorrent(beside('d4:info1:ae')).hash).toBe(readTorrent(fileOf(GOOD)).hash)
    // The file's own dictionary is the first of 40.
    expect(readTorrent(beside(lists(39))).name).toBe('a')
    const biggest = makeTorrent('a', A, { info: { 'piece length': MAX_PIECE_BYTES } })
    expect(MAX_PIECE_BYTES).toBe(268435456)
    expect(readTorrent(biggest.bytes).hash).toBe(biggest.hash)
  })

  it.each([
    ['another text', Buffer.from('hello')],
    ['nothing at all', Buffer.alloc(0)],
    ['a list at the top', Buffer.from('le')],
    ['a text at the top', Buffer.from('4:info')],
    ['no info part', Buffer.from('d8:announce1:xe')],
    ['an info part that is a list', Buffer.from('d4:infolee')],
    ['an info part that is a text', Buffer.from(`d4:info${GOOD.length}:${GOOD}e`)],
    ['a byte after the end', Buffer.concat([fileOf(GOOD), Buffer.from('\n')])],
    ['no end', fileOf(GOOD).subarray(0, -1)],
    ['40 lists inside one another', beside(lists(40))],
    ['five million lists inside one another', beside(lists(5000000))],
    ['a text longer than the file', beside('99:x')],
    ['a text whose length passes every number', beside(`${'9'.repeat(400)}:x`)],
    ['a text with another sign for its colon', beside('1xy')],
    ['a key that is no text', Buffer.from(`d4:info${GOOD}i1e1:x1:ye`)],
    ['a key without a value', Buffer.from(`d4:info${GOOD}1:xe`)],
    ['a number without digits', beside('ie')],
    ['a minus without digits', beside('i-e')],
    ['a plus', beside('i+5e')],
    ['a number without an end', beside('i5')],
    ['a number with another sign for its end', beside('i5x')],
    ['a length below nothing', makeTorrent('a', A, { info: { length: -1 } }).bytes],
    [
      'a length below nothing beside one that makes up for it',
      makeTorrent('Harbour', two, { fileKeys: [{ length: -1 }, { length: 71001 }] }).bytes
    ],
    ['a length with a part', fileOf(`d6:lengthi1.5e4:name1:a${REST}`)],
    ['a space before a length', fileOf(`d6:lengthi 5e4:name1:a${REST}`)],
    ['a letter before a length', fileOf(`d6:lengthix5e4:name1:a${REST}`)],
    ['a length that cannot be counted', fileOf(`d6:lengthi9007199254740993e4:name1:a${REST}`)],
    ['a length that is a text', makeTorrent('a', A, { info: { length: '1000' } }).bytes],
    ['no name', fileOf(`d6:lengthi5e${REST}`)],
    ['a name that is a number', makeTorrent('a', A, { info: { name: 5 } }).bytes],
    ['a name in UTF-8 that is a number', makeTorrent('a', A, { info: { 'name.utf-8': 5 } }).bytes],
    ['a name in UTF-8 only', fileOf(`d6:lengthi5e10:name.utf-81:a${REST}`)],
    ['pieces of 19 bytes', makeTorrent('a', A, { info: { pieces: 'x'.repeat(19) } }).bytes],
    ['a piece too few', makeTorrent('a', B, { info: { pieces: 'x'.repeat(20) } }).bytes],
    ['a piece too many', makeTorrent('a', A, { info: { pieces: 'x'.repeat(40) } }).bytes],
    ['pieces that are a list', makeTorrent('a', A, { info: { pieces: [] } }).bytes],
    ['no piece length', fileOf(`d6:lengthi5e4:name1:a6:pieces20:${'x'.repeat(20)}e`)],
    ['a piece length of 0', makeTorrent('a', A, { info: { 'piece length': 0 } }).bytes],
    [
      'a piece length of 268435457',
      makeTorrent('a', A, { info: { 'piece length': 268435457 } }).bytes
    ],
    [
      'a piece length that aria2 dies of',
      makeTorrent('a', A, { info: { 'piece length': 4294967296 } }).bytes
    ],
    ['a length and files together', makeTorrent('Harbour', two, { info: { length: 71000 } }).bytes],
    ['no length and no files', fileOf(`d4:name1:a${REST}`)],
    ['files that are a dictionary', makeTorrent('Harbour', two, { info: { files: {} } }).bytes],
    ['files that are an empty list', makeTorrent('Harbour', two, { info: { files: [] } }).bytes],
    ['a file that is a list', makeTorrent('Harbour', two, { info: { files: [[]] } }).bytes],
    [
      'a file without a length',
      makeTorrent('Harbour', two, { info: { files: [{ path: ['a'] }] } }).bytes
    ],
    [
      'a file without a path',
      makeTorrent('Harbour', two, { info: { files: [{ length: 71000 }] } }).bytes
    ],
    [
      'a path that is an empty list',
      makeTorrent('Harbour', two, { fileKeys: [{ path: [] }, {}] }).bytes
    ],
    [
      'a path that is a text',
      makeTorrent('Harbour', two, { fileKeys: [{ path: 'readme.txt' }, {}] }).bytes
    ],
    [
      'a path with a number in it',
      makeTorrent('Harbour', two, { fileKeys: [{}, { path: ['sub', 5] }] }).bytes
    ],
    [
      'a path in UTF-8 that is an empty list',
      makeTorrent('Harbour', two, { fileKeys: [{ 'path.utf-8': [] }, {}] }).bytes
    ],
    [
      'files that hold no bytes at all',
      makeTorrent('Harbour', [{ parts: ['a'], data: Buffer.alloc(0) }]).bytes
    ],
    [
      'files too big to be counted together',
      makeTorrent('Harbour', two, {
        fileKeys: [{ length: Number.MAX_SAFE_INTEGER }, { length: Number.MAX_SAFE_INTEGER }]
      }).bytes
    ]
  ])('%s', (_what, bytes) => expectRefusal(bytes, NO_TORRENT))

  it('at most a million values, within a second', () => {
    // Beside the list: two dictionaries, the four keys of the info part and what they hold,
    // the keys info and x, and the list itself.
    const others = 13
    const texts = (count: number): Buffer => beside(`l${'0:'.repeat(count)}e`)
    expect(readTorrent(texts(1000000 - others)).name).toBe('a')
    expectRefusal(texts(1000000 - others + 1), NO_TORRENT)

    const most = texts(8000000)
    const from = performance.now()
    expect(() => readTorrent(most)).toThrow(NO_TORRENT)
    expect(performance.now() - from).toBeLessThan(1000)
  })
})

it('refuses the newer format', () => {
  const info = { name: 'a', 'piece length': 16384, 'meta version': 2, 'file tree': {} }
  expectRefusal(bencode({ info }), NEWER)
  expectRefusal(bencode({ info: { 'meta version': 2 } }), NEWER)
  expectRefusal(bencode({ info: { 'file tree': {} } }), NEWER)
  const both = makeTorrent('Harbour', two, { info: { 'meta version': 2, 'file tree': {} } })
  expect(readTorrent(both.bytes)).toMatchObject({ hash: both.hash, name: 'Harbour' })
})

describe('refuses names it cannot use', () => {
  it.each([[''], ['..'], ['.'], ['a/b'], ['a\u0001b'], ['a\u0000']])('the name %j', (name) => {
    expectRefusal(makeTorrent(name, A).bytes, BAD_NAMES)
    expectRefusal(makeTorrent(name, two).bytes, BAD_NAMES)
    expectRefusal(makeTorrent('a', two, { info: { 'name.utf-8': name } }).bytes, BAD_NAMES)
  })

  it.each([[['..', 'x']], [['']], [['.']], [['x/y']], [['a\u007fb']], [['sub', '..', 'x']]])(
    'the path %j',
    (parts) => {
      expectRefusal(makeTorrent('Harbour', [...two, { parts, data: A }]).bytes, BAD_NAMES)
      const fileKeys: Keys[] = [{}, { 'path.utf-8': parts }]
      expectRefusal(makeTorrent('Harbour', two, { fileKeys }).bytes, BAD_NAMES)
    }
  )
})

it('refuses more files than it takes', () => {
  const files = Array.from({ length: MAX_TORRENT_FILES + 1 }, (_, n) => ({
    parts: [`${n}`],
    data: Buffer.from('x')
  }))
  expectRefusal(makeTorrent('Harbour', files).bytes, TOO_MANY)
  expect(readTorrent(makeTorrent('Harbour', files.slice(1)).bytes).files).toHaveLength(5000)
})

it('refuses a file bigger than it takes', () => {
  const tooBig = 'This torrent file is too big for this app (16 MB at most)'
  expectRefusal(Buffer.alloc(16777217), tooBig)
  expect(MAX_TORRENT_BYTES).toBe(16777216)
  expectRefusal(Buffer.alloc(MAX_TORRENT_BYTES), NO_TORRENT)
})

it('applies its rules in their order', () => {
  const twice = `d1:a0:1:a0:12:meta versioni2ee`
  // No torrent file before damaged, damaged before the newer format.
  expectRefusal(Buffer.concat([fileOf(twice), Buffer.from('x')]), NO_TORRENT)
  expectRefusal(fileOf(twice), DAMAGED)
  // The newer format before a name that is missing, the count of files before their names.
  expectRefusal(fileOf('d12:meta versioni2ee'), NEWER)
  const files = Array.from({ length: 5001 }, () => ({ parts: ['..'], data: Buffer.from('x') }))
  expectRefusal(makeTorrent('Harbour', files).bytes, TOO_MANY)
  // What a file is before how many there are.
  const last = files.map((_, n): Keys => (n === 5000 ? { length: 'x' } : {}))
  expectRefusal(makeTorrent('Harbour', files, { fileKeys: last }).bytes, NO_TORRENT)
})

it('takes trackers and web addresses as they stand, and passes over what is no text', () => {
  const read = (top: Parameters<typeof makeTorrent>[2]): unknown => {
    const { trackers, webSeeds } = readTorrent(makeTorrent('a', A, top).bytes)
    return { trackers, webSeeds }
  }
  expect(read({})).toEqual({ trackers: [], webSeeds: [] })
  expect(read({ announce: 'http://a', top: { 'url-list': 'http://c' } })).toEqual({
    trackers: [['http://a']],
    webSeeds: ['http://c']
  })
  const mixed = [['http://1', 5, 'http://2'], 7, 'http://3', [], [['http://4']], ['http://5']]
  expect(
    read({
      announce: 'http://a',
      top: { 'announce-list': mixed, 'url-list': ['http://c', 5, ['http://d'], 'http://e'] }
    })
  ).toEqual({
    trackers: [['http://1', 'http://2'], ['http://5']],
    webSeeds: ['http://c', 'http://e']
  })
  for (const none of [5, {}, [], [[]], 'http://x']) {
    expect(read({ announce: 'http://a', top: { 'announce-list': none, 'url-list': 5 } })).toEqual({
      trackers: [['http://a']],
      webSeeds: []
    })
  }
})

describe('writes the torrent file aria2 gets', () => {
  const list = [
    ['http://192.168.1.1/a?reboot=1', 'https://a.example/announce'],
    ['udp://127.0.0.1:80'],
    ['udp://b.example:1337']
  ]
  const seeds = ['http://router/x', 'https://c.example/files/']
  /** The info part of a made torrent, as it stands in the file: from its key to the last e. */
  const infoOf = (bytes: Buffer): Buffer => bytes.subarray(bytes.indexOf('4:info') + 6, -1)

  it('with the info part as it stands, the addresses it may ask, and nothing else', () => {
    const made = makeTorrent('Harbour', two, {
      announce: 'https://d.example/announce',
      top: {
        'announce-list': list,
        comment: 'made by hand',
        nodes: [['router.example', 6881]],
        'url-list': seeds
      }
    })
    const alone = makeTorrent('Harbour', two)
    const written = writeTorrent(readTorrent(made.bytes), isPublic)
    expect(written).toEqual(
      Buffer.concat([
        Buffer.from('d13:announce-list'),
        bencode([['https://a.example/announce'], ['udp://b.example:1337']]),
        Buffer.from('4:info'),
        infoOf(alone.bytes),
        Buffer.from('8:url-list'),
        bencode(['https://c.example/files/']),
        Buffer.from('e')
      ])
    )
    expect(readTorrent(written)).toEqual({
      ...readTorrent(made.bytes),
      trackers: [['https://a.example/announce'], ['udp://b.example:1337']],
      webSeeds: ['https://c.example/files/']
    })
    expect(readTorrent(written).hash).toBe(made.hash)
  })

  it('with the info part alone where every address is at home', () => {
    const top = { 'announce-list': [list[1]], 'url-list': seeds[0] }
    const made = makeTorrent('Harbour', two, { announce: 'https://d.example/', top })
    const alone = makeTorrent('Harbour', two)
    expect(writeTorrent(readTorrent(made.bytes), isPublic)).toEqual(alone.bytes)
  })

  it('with announce, where the list of trackers is none', () => {
    const top = { 'announce-list': 5 }
    const made = makeTorrent('Harbour', two, { announce: 'https://d.example/', top })
    const { trackers } = readTorrent(writeTorrent(readTorrent(made.bytes), isPublic))
    expect(trackers).toEqual([['https://d.example/']])
  })

  it('with addresses in every script', () => {
    const top = { 'url-list': 'https://c.example/Видео/' }
    const made = makeTorrent('Harbour', two, { announce: 'https://d.example/日本語', top })
    const meta = readTorrent(made.bytes)
    expect(readTorrent(writeTorrent(meta, isPublic))).toEqual(meta)
  })

  it('with 100 trackers and 20 web addresses at most, each once', () => {
    const trackers = Array.from({ length: 101 }, (_, n) => `udp://${n}.example:80`)
    const webSeeds = Array.from({ length: 21 }, (_, n) => `https://${n}.example/`)
    const top = {
      // The first is at home, the second stands there twice, and the last is one too many.
      'announce-list': [
        ['udp://10.0.0.1:80', trackers[0], trackers[0]],
        [trackers[0]],
        ...trackers.slice(1).map((tracker) => [tracker])
      ],
      'url-list': ['http://10.0.0.1/', webSeeds[0], ...webSeeds]
    }
    const made = readTorrent(makeTorrent('Harbour', two, { top }).bytes)
    const written = readTorrent(writeTorrent(made, isPublic))
    expect(written.trackers).toEqual(trackers.slice(0, 100).map((tracker) => [tracker]))
    expect(written.webSeeds).toEqual(webSeeds.slice(0, 20))
  })

  it('from what was read, whatever becomes of the bytes it was read from', () => {
    const { bytes } = makeTorrent('Harbour', two)
    const before = Buffer.from(bytes)
    const meta = readTorrent(bytes)
    bytes.fill(0)
    expect(writeTorrent(meta, isPublic)).toEqual(before)
  })
})

const H = 'd25e996ea688498df5ab6958152c1deeb0fc824c'
const NEWER_HASH = `1220${'ab'.repeat(32)}`
const FIRST = `magnet:?xt=urn:btih:${H.toUpperCase()}&dn=x`

describe('magnetHash', () => {
  it.each([
    [FIRST],
    [`magnet:?dn=x&xt=urn:btih:${H}`],
    ['MAGNET:?xt=urn:btih:2JPJS3VGRBEY35NLNFMBKLA552YPZASM'],
    ['magnet:?xt=urn:btih:2jpjs3vgrbey35nlnfmbkla552ypzasm'],
    [`${FIRST}&xt=urn:btih:${'a'.repeat(40)}`],
    [`magnet:?xt=urn:btmh:${NEWER_HASH}&xt=urn:btih:${H}`],
    [`magnet:?xt=urn%3Abtih%3A${H}`],
    [`magnet:?xt=%&xt=urn:btih:${H}`]
  ])('reads %s', (link) => expect(magnetHash(link)).toBe(H))

  it('reads a hash that starts with zeros', () => {
    expect(magnetHash(`magnet:?xt=urn:btih:${'A'.repeat(31)}B`)).toBe(`${'0'.repeat(39)}1`)
  })

  it.each([
    [`magnet:?xt=urn:btmh:${NEWER_HASH}`],
    ['magnet:?dn=x'],
    ['magnet:?'],
    ['magnet:?xt'],
    [`magnet:?xt:urn:btih:${H}`],
    ['magnet:?xt=urn:btih:abc'],
    [`magnet:?xt=urn:btih:${H}0`],
    [`magnet:?xt=urn:btih:${'1'.repeat(32)}`],
    [`magnet:?XT=urn:btih:${H}`],
    [`magnet:xt=urn:btih:${H}`],
    ['https://a.example/x'],
    [`https://a.example/magnet:?dn=x&xt=urn:btih:${H}`],
    [` ${FIRST}`],
    [`${FIRST} y`],
    [`${FIRST}\n`],
    [`${FIRST}\u007f`]
  ])('does not know %j', (link) => expect(magnetHash(link)).toBeNull())

  it('takes a link of 8192 characters, and none that is longer', () => {
    const longest = FIRST.padEnd(8192, 'x')
    expect(magnetHash(longest)).toBe(H)
    expect(magnetHash(`${longest}x`)).toBeNull()
  })
})

it('makes a magnet link of a hash and a name', () => {
  expect(magnetFor(H, 'A film & more')).toBe(
    'magnet:?xt=urn:btih:d25e996ea688498df5ab6958152c1deeb0fc824c&dn=A%20film%20%26%20more'
  )
})

describe('asks for a magnet link with its hash and its public trackers only', () => {
  const ask = (rest: string): string | null =>
    magnetToAsk(`MAGNET:?dn=x&xt=urn:btih:${H.toUpperCase()}${rest}`, isPublic)

  it('and leaves out its name, its web addresses and trackers at home', () => {
    expect(
      ask(
        '&tr=http%3A%2F%2F192.168.1.1%2Fa&tr=udp%3A%2F%2Fb.example%3A1337&ws=https%3A%2F%2Fc.example%2Ff'
      )
    ).toBe(`magnet:?xt=urn:btih:${H}&tr=udp%3A%2F%2Fb.example%3A1337`)
    expect(ask('')).toBe(`magnet:?xt=urn:btih:${H}`)
  })

  it('and gives none for a link it does not know', () => {
    expect(magnetToAsk('magnet:?dn=x&tr=udp%3A%2F%2Fb.example%3A1337', isPublic)).toBeNull()
  })

  it('and keeps 100 trackers at most, each once', () => {
    const trackers = Array.from({ length: 101 }, (_, n) => `&tr=udp%3A%2F%2F${n}.example%3A80`)
    expect(ask([trackers[0], ...trackers].join(''))).toBe(
      `magnet:?xt=urn:btih:${H}${trackers.slice(0, 100).join('')}`
    )
  })

  it('and lets no tracker change the link', () => {
    // A plus is a plus: only a form on a web page means a space by it.
    expect(
      ask('&tr=http%3A%2F%2Fa.example%2F%3Fk%3D1%2B2%26xt%3Durn:btih:0&tr=http://b.example/+')
    ).toBe(
      `magnet:?xt=urn:btih:${H}&tr=http%3A%2F%2Fa.example%2F%3Fk%3D1%2B2%26xt%3Durn%3Abtih%3A0&tr=http%3A%2F%2Fb.example%2F%2B`
    )
  })

  it('and passes over a tracker that is not written as it should be', () => {
    expect(ask('&tr=http://a.example/%&tr=http://b.example/%ff&tr&tr=')).toBe(
      `magnet:?xt=urn:btih:${H}`
    )
    // Half a character, as only a text inside the app can hold it.
    expect(ask('&tr=http://a.example/\ud83c')).toBe(
      `magnet:?xt=urn:btih:${H}&tr=http%3A%2F%2Fa.example%2F%EF%BF%BD`
    )
  })
})
