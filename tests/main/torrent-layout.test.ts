import { win32 as path } from 'node:path'
import {
  MAX_PATH_LENGTH,
  numbersOf,
  placesOf,
  selectWords,
  topNameOf
} from '../../src/main/torrent/layout'
import { TorrentError, magnetFor, readTorrent, type TorrentMeta } from '../../src/main/torrent/meta'
import { makeTorrent } from '../helpers/torrent'

const ROOT = 'C:\\Dl\\Torrents\\Harbour'
/** The longest folder several files may go into. It leaves 39 characters for a name. */
const LONG_ROOT = 'C:\\' + 'r'.repeat(197)
/** One character that takes two places in a text. */
const FILM = '\u{1F3AC}'
const TOO_LONG = 'The path of the Torrents folder is too long for this torrent'

/** A torrent of several files, read by the app's own reader. One file is one byte. */
function several(files: string[][], name = 'Harbour'): TorrentMeta {
  const data = Buffer.alloc(1)
  return readTorrent(
    makeTorrent(
      name,
      files.map((parts) => ({ parts, data }))
    ).bytes
  )
}

function oneFile(name: string): TorrentMeta {
  return readTorrent(makeTorrent(name, Buffer.alloc(1)).bytes)
}

/** The places of a torrent's files, below its folder. */
function placesBelow(root: string, files: string[][]): string[] {
  const places = placesOf(several(files), root)
  for (const place of places) expect(place.startsWith(`${root}\\`)).toBe(true)
  return places.map((place) => place.slice(root.length + 1))
}

interface Row {
  files: string[][]
  want: string[]
}

const deep = Array.from({ length: 12 }, (_, n) => `${n}`.padStart(20, 'f'))

const HARMLESS: [parts: string[], want: string][] = [
  [['sub', 'film.mkv'], 'sub\\film.mkv'],
  [['..\\..\\evil.txt'], 'evil.txt'],
  [['C:\\Windows\\x.dll'], 'x.dll'],
  [['con', 'nul.txt'], '_con\\_nul.txt'],
  [['a.txt:hidden'], 'a.txthidden'],
  [['q"?<>|*.txt'], 'q.txt'],
  [['dir. ', 'name. '], 'dir\\name'],
  [['   '], 'download'],
  [['LONGFI~1.TXT'], 'LONGFI_1.TXT'],
  [['LONGFI~1.TXT. '], 'LONGFI_1.TXT'],
  [['LONGFI~1', 'A~2~3', 'B~C.txt'], 'LONGFI_1\\A_2_3\\B~C.txt'],
  [['longer name~1.txt'], 'longer name~1.txt'],
  [['resume.aria2'], 'resume.aria2_'],
  [['Resume.ARIA2__temp'], 'Resume.ARIA2__temp_'],
  [['notes.aria2', 'a.txt'], 'notes.aria2_\\a.txt'],
  [['sub', 'resume.aria2'], 'sub\\resume.aria2'],
  [['resume.aria2. '], 'resume.aria2_'],
  [['photo\u202Egpj.exe'], 'photogpj.exe'],
  [['...readme.txt'], '...readme.txt']
]

const NUMBERED: Row[] = [
  { files: [['A.txt'], ['a.txt'], ['a.txt']], want: ['A.txt', 'a (1).txt', 'a (2).txt'] },
  { files: [['a.txt'], ['a (1).txt'], ['a.txt']], want: ['a.txt', 'a (1).txt', 'a (2).txt'] },
  { files: [['ΑΣ'], ['ασ']], want: ['ΑΣ', 'ασ (1)'] },
  {
    files: [
      ['Sub', 'x.y', 'a'],
      ['sub', 'X.Y', 'A'],
      ['SUB', 'b']
    ],
    want: ['Sub\\x.y\\a', 'sub\\X.Y\\A (1)', 'SUB\\b']
  },
  { files: [['a?.txt'], ['a.txt'], ['a.txt.']], want: ['a.txt', 'a (1).txt', 'a (2).txt'] },
  { files: [['a.aria2'], ['a.aria2']], want: ['a.aria2_', 'a (1).aria2_'] },
  { files: [['A~1'], ['A_1']], want: ['A_1', 'A_1 (1)'] }
]

const APART: Row[] = [
  { files: [['a'], ['a', 'b.txt']], want: ['a', 'b.txt'] },
  { files: [['A'], ['a', 'b.txt']], want: ['A', 'b.txt'] },
  { files: [['a', 'b.txt'], ['a']], want: ['a\\b.txt', 'a (1)'] },
  { files: [['n.aria2'], ['n.aria2', 'a.txt']], want: ['n.aria2_', 'a.txt'] },
  { files: [['a'], ['a', 'x.aria2']], want: ['a', 'x.aria2_'] },
  {
    files: [
      ['x', 'a'],
      ['x', 'a', 'b', 'c.txt']
    ],
    want: ['x\\a', 'c.txt']
  },
  {
    files: [['x', 'a', 'b', 'c.txt'], ['X'], ['x', 'A']],
    want: ['x\\a\\b\\c.txt', 'X (1)', 'x\\A (1)']
  },
  // A number leads into no folder, and a numbered file is a file for what comes behind it.
  { files: [['a (1)', 'b'], ['a'], ['a']], want: ['a (1)\\b', 'a', 'a (2)'] },
  { files: [['a'], ['a'], ['a (1)', 'b']], want: ['a', 'a (1)', 'b'] }
]

const TOO_DEEP: Row[] = [
  { files: [[...deep, 'film.mkv']], want: ['film.mkv'] },
  { files: [[...deep, 'Harbour.aria2']], want: ['Harbour.aria2_'] },
  { files: [['film.mkv'], [...deep, 'FILM.mkv']], want: ['film.mkv', 'FILM (1).mkv'] },
  { files: [[...Array<string>(100000).fill('f'), 'A~1.mkv']], want: ['A_1.mkv'] }
]

/** In LONG_ROOT, which leaves 39 characters. */
const CUT: [name: string, want: string][] = [
  ['x'.repeat(39), 'x'.repeat(39)],
  ['x'.repeat(100) + '.mkv', 'x'.repeat(35) + '.mkv'],
  ['x'.repeat(34) + ' ' + 'y'.repeat(60) + '.mkv', 'x'.repeat(34) + '.mkv'],
  ['b'.repeat(70) + '.' + 'e'.repeat(100), 'b'.repeat(39)],
  ['.' + ' '.repeat(100) + 'x', 'download'],
  ['x'.repeat(33) + '.aria2.' + 'e'.repeat(60), 'x'.repeat(33) + '.aria_'],
  // The sign behind it makes this one too long. It keeps the sign.
  ['x'.repeat(33) + '.aria2', 'x'.repeat(32) + '.aria2_'],
  // A cut can leave a name as Windows makes them up.
  ['LONGFI~1' + ' '.repeat(100) + '.TXT', 'LONGFI_1.TXT'],
  ['a' + FILM.repeat(30), 'a' + FILM.repeat(19)]
]

const EVERY_ROW: { root: string; files: string[][] }[] = [
  ...HARMLESS.map(([parts]) => ({ root: ROOT, files: [parts] })),
  ...[...NUMBERED, ...APART, ...TOO_DEEP].map(({ files }) => ({ root: ROOT, files })),
  ...CUT.map(([name]) => ({ root: LONG_ROOT, files: [[name]] })),
  { root: LONG_ROOT, files: CUT.flatMap(([name]) => [[name], [name, name], [name]]) }
]

it('one file goes where the row says', () => {
  const place = 'C:\\Dl\\Torrents\\film.mkv'
  expect(placesOf(oneFile('film.mkv'), place)).toEqual([place])
  // The row's own name, which can have a number, and not the torrent's.
  expect(placesOf(oneFile('..\\other.mkv'), place)).toEqual([place])
})

it.each(HARMLESS)('gives every file a harmless place: %j', (parts, want) => {
  expect(placesBelow(ROOT, [parts])).toEqual([want])
})

it.each(NUMBERED)('numbers files that would share a place: $want', ({ files, want }) => {
  expect(placesBelow(ROOT, files)).toEqual(want)
})

it('numbers 5000 files of one name within a second', () => {
  const meta = several(Array.from({ length: 5000 }, () => ['a.txt']))
  const from = performance.now()
  const places = placesOf(meta, ROOT)
  expect(performance.now() - from).toBeLessThan(1000)
  expect(places.at(-1)).toBe(`${ROOT}\\a (4999).txt`)
  expect(new Set(places).size).toBe(5000)
})

it.each(APART)('keeps a file and a folder of one name apart: $want', ({ files, want }) => {
  expect(placesBelow(ROOT, files)).toEqual(want)
})

it.each(TOO_DEEP)('puts a file whose path is too long directly in the folder: $want', (row) => {
  expect(placesBelow(ROOT, row.files)).toEqual(row.want)
})

it('leaves a path of 240 characters as it is, and no longer one', () => {
  const folders = ['f'.repeat(100), 'g'.repeat(100)]
  const name = 'x'.repeat(MAX_PATH_LENGTH - [ROOT, ...folders, ''].join('\\').length)
  const [fits] = placesOf(several([[...folders, name]]), ROOT)
  expect(fits).toBe([ROOT, ...folders, name].join('\\'))
  expect(fits).toHaveLength(240)
  expect(placesBelow(ROOT, [[...folders, `${name}x`]])).toEqual([`${name}x`])
})

it.each(CUT)('cuts a name that is too long: %s', (name, want) => {
  expect(LONG_ROOT).toHaveLength(200)
  expect(placesBelow(LONG_ROOT, [[name]])).toEqual([want])
})

it('refuses a root that leaves no room', () => {
  const root = (length: number): string => 'C:\\' + 'r'.repeat(length - 3)
  const files = several([['a.txt'], ['b.txt']])
  expect(() => placesOf(files, root(201))).toThrow(new TorrentError(TOO_LONG))
  expect(() => placesOf(files, root(201))).toThrow(TorrentError)
  expect(placesOf(files, root(200))).toHaveLength(2)
  expect(() => placesOf(oneFile('a.txt'), root(241))).toThrow(new TorrentError(TOO_LONG))
  expect(() => placesOf(oneFile('a.txt'), root(241))).toThrow(TorrentError)
  expect(placesOf(oneFile('a.txt'), root(240))).toEqual([root(240)])
})

it('gives a filler a place too', () => {
  const files = [['a.mkv'], ['.pad', '64536'], ['_____padding_file_0_'], ['b.mkv']]
  const meta = several(files)
  expect(meta.files.map((file) => file.padding)).toEqual([false, true, true, false])
  expect(placesBelow(ROOT, files)).toEqual([
    'a.mkv',
    '.pad\\64536',
    '_____padding_file_0_',
    'b.mkv'
  ])
})

/** What is wrong with the places of a torrent's files. Whatever their names are: nothing. */
function faultsOf(places: string[], root: string): string[] {
  const files = new Set(places.map((place) => place.toUpperCase()))
  const faults = files.size === places.length ? [] : ['two files have one place']
  for (const place of places) {
    const names = place.slice(root.length + 1).split('\\')
    const folders = names.slice(1).map((_, n) => [root, ...names.slice(0, n + 1)].join('\\'))
    const checks: [what: string, isWrong: boolean][] = [
      ['is outside the folder', !place.startsWith(`${root}\\`)],
      ['is another path for Windows', path.resolve(place) !== place],
      ['is too long', place.replace(/ \(\d+\)(?=(\.[^.\\]*)?$)/, '').length > 240],
      ['ends loosely', names.some((name) => /[. ]$/.test(name))],
      ['is a device', names.some((name) => /^(con|prn|aux|nul|(com|lpt)\d) *(\.|$)/i.test(name))],
      // eslint-disable-next-line no-control-regex
      ['has a sign it must not have', /[\u0000-\u001f\u007f<>"|?*/\u202a-\u202e]/.test(place)],
      ['has a second colon', place.lastIndexOf(':') !== 1],
      ['is a short name', names.some((name) => name.length <= 12 && /~\d/.test(name))],
      ['has half a character', !place.isWellFormed()],
      ['is a control file', /\.aria2(__temp)?$/i.test(names[0])],
      ['has a file for a folder', folders.some((folder) => files.has(folder.toUpperCase()))]
    ]
    faults.push(...checks.filter(([, isWrong]) => isWrong).map(([what]) => `${place} ${what}`))
  }
  return faults
}

it('no place ends in a space or a full stop, and none is too long, in every row above', () => {
  for (const { root, files } of EVERY_ROW) {
    expect(faultsOf(placesOf(several(files), root), root)).toEqual([])
  }
})

it('gives the names of every row above harmless places in one torrent too', () => {
  const names = [...new Set(EVERY_ROW.flatMap(({ files }) => files.flat()))]
  const pairs = names.flatMap((first) => names.map((second) => [first, second]))
  for (const root of [ROOT, LONG_ROOT]) {
    for (const files of [pairs, [...pairs].reverse()]) {
      const some = [...names.map((name) => [name]), ...files].slice(0, 5000)
      expect(faultsOf(placesOf(several(some), root), root)).toEqual([])
    }
  }
})

const TOP_NAMES: [what: string, meta: () => TorrentMeta, want: string][] = [
  ['a name', () => several([['a']], 'Harbour'), 'Harbour'],
  ['a way out of the folder', () => several([['a']], '..\\..\\evil'), 'evil'],
  ["a device's name", () => several([['a']], 'con'), '_con'],
  ['the name of a control file', () => several([['a']], 'Harbour.aria2'), 'Harbour.aria2_'],
  ['the same in capitals', () => oneFile('Film.MKV.ARIA2__TEMP'), 'Film.MKV.ARIA2__TEMP_'],
  ['a long name', () => several([['a']], 'x'.repeat(200)), 'x'.repeat(120)],
  ['a space at the cut', () => several([['a']], 'x'.repeat(119) + ' y'), 'x'.repeat(119)],
  ['a long file', () => oneFile('x'.repeat(200) + '.mkv'), 'x'.repeat(116) + '.mkv'],
  [
    'a folder, which has no ending',
    () => several([['a']], 'x'.repeat(200) + '.mkv'),
    'x'.repeat(120)
  ],
  ['nothing left', () => several([['a']], '.' + ' '.repeat(150) + 'x'), 'download'],
  ['a device left', () => several([['a']], 'con' + ' '.repeat(130) + 'x'), '_con'],
  ['half a character', () => several([['a']], 'a' + FILM.repeat(70)), 'a' + FILM.repeat(59)],
  [
    'a control file left',
    () => several([['a']], 'x'.repeat(100) + '.aria2' + ' '.repeat(50) + 'y'),
    'x'.repeat(100) + '.aria2_'
  ],
  // One more character would make these too long, so it takes the place of the last one.
  [
    'a control file and no room',
    () => several([['a']], 'x'.repeat(114) + '.aria2'),
    'x'.repeat(114) + '.aria_'
  ],
  [
    'a control file of one file and no room',
    () => oneFile('x'.repeat(200) + '.aria2'),
    'x'.repeat(114) + '.aria_'
  ]
]

it.each(TOP_NAMES)("names a torrent's file or folder: %s", (_what, meta, want) => {
  const name = topNameOf(meta())
  expect(name).toBe(want)
  expect(name.length).toBeLessThanOrEqual(120)
  // Half a character would make this throw.
  expect(magnetFor('d25e996ea688498df5ab6958152c1deeb0fc824c', name)).toContain('&dn=')
})

it.each([
  [[1, 2, 3, 7, 9, 10], '1-3,7,9-10'],
  [[5], '5'],
  [[3, 1, 2], '1-3'],
  [[10, 9, 2], '2,9-10'],
  [[4, 4, 5], '4-5'],
  [[], '']
])('selectWords(%j) is %j', (numbers, want) => {
  const given = [...numbers]
  expect(selectWords(numbers)).toBe(want)
  expect(numbers).toEqual(given)
})

it.each([
  ['1-3,7', [1, 2, 3, 7]],
  ['5', [5]],
  ['1-3,7,9-10', [1, 2, 3, 7, 9, 10]],
  ['5000', [5000]]
])('numbersOf(%j) is %j', (words, want) => expect(numbersOf(words)).toEqual(want))

it.each([
  '',
  '0',
  '3-1',
  'a',
  '1,,2',
  '1-5001',
  '2,1',
  '0-3',
  '5001',
  '1,1',
  '1-3,3',
  '1-3,2-5',
  '1-',
  '-1',
  '1-2-3',
  '1,',
  ' 1',
  '1\n',
  '1.5',
  '1e3',
  '+1',
  '01',
  '1-99999999999999999999'
])('numbersOf(%j) is null', (words) => expect(numbersOf(words)).toBeNull())

it('reads back every set of numbers it writes', () => {
  const all = Array.from({ length: 5000 }, (_, n) => n + 1)
  const thirds = all.filter((n) => n % 3 !== 0)
  for (const numbers of [all, thirds]) expect(numbersOf(selectWords(numbers))).toEqual(numbers)
})
