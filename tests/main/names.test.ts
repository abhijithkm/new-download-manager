import {
  cleanFileName,
  cutName,
  uniquePath,
  videoFileName,
  withoutDirectionSigns
} from '../../src/main/files/names'

/** One character that takes two places in a text. */
const FILM = '\u{1F3AC}'

it.each([
  ['report.pdf', 'report.pdf'],
  ['..\\..\\evil.exe', 'evil.exe'],
  ['a/b/c.zip', 'c.zip'],
  ['bad<>:"|?*name.txt', 'badname.txt'],
  ['trailing. . ', 'trailing'],
  ['  leading.txt', 'leading.txt'],
  ['CON.txt', '_CON.txt'],
  ['con .txt', '_con .txt'],
  ['PRN', '_PRN'],
  ['aux.tar.gz', '_aux.tar.gz'],
  ['lpt1', '_lpt1'],
  ['COM\u00b9.txt', '_COM\u00b9.txt'],
  ['conin$', '_conin$'],
  ['CONOUT$.log', '_CONOUT$.log'],
  ['', 'download'],
  ['...', 'download']
])('cleanFileName(%j) is %j', (raw, want) => expect(cleanFileName(raw)).toBe(want))

it('keeps the ending when shortening to 180 characters', () => {
  const out = cleanFileName('x'.repeat(300) + '.mp4')
  expect(out).toHaveLength(180)
  expect(out.endsWith('.mp4')).toBe(true)
})

it.each([
  [
    'a long rest is no ending',
    'a'.repeat(175) + '.exe ' + 'x'.repeat(190),
    'a'.repeat(175) + '.exe'
  ],
  ['no space at its end', 'a'.repeat(179) + ' ' + 'b'.repeat(5), 'a'.repeat(179)],
  ['nothing left', '.' + ' '.repeat(200) + 'x', 'download'],
  ["a device's name", 'nul' + ' '.repeat(190) + 'x', '_nul'],
  ['no half character', 'a' + FILM.repeat(91), 'a' + FILM.repeat(89)],
  [
    'an ending of 16 characters',
    'a'.repeat(200) + '.' + 'e'.repeat(15),
    'a'.repeat(164) + '.' + 'e'.repeat(15)
  ],
  ['an ending of 17 characters', 'a'.repeat(200) + '.' + 'e'.repeat(16), 'a'.repeat(180)],
  [
    'no space before the ending',
    'a'.repeat(170) + ' '.repeat(50) + '.mkv',
    'a'.repeat(170) + '.mkv'
  ],
  ["a device's name before the ending", 'con' + ' '.repeat(200) + 'x.txt', '_con.txt'],
  ['one more cut for the sign', 'con.' + 'a'.repeat(176), '_con.' + 'a'.repeat(175)]
])('what a cut leaves is a name again: %s', (_what, raw, want) => {
  expect(cleanFileName(raw)).toBe(want)
})

it('cuts one more character where the sign before a device makes a name too long', () => {
  expect(cutName('con   x', 4, false)).toBe('_con')
  expect(cutName('con   x', 3, false)).toBe('_co')
})

it('drops the signs that turn the writing round', () => {
  expect(cleanFileName('photo\u202Egpj.exe')).toBe('photogpj.exe')
  expect(cleanFileName('c\u2066on')).toBe('_con')
  expect(cleanFileName('name.\u202C')).toBe('name')
  const all = '\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069'
  expect(withoutDirectionSigns(`a${all}b${all}`)).toBe('ab')
  expect(withoutDirectionSigns('שלום, Видео 日本語 – x')).toBe('שלום, Видео 日本語 – x')
})

it('is quick with a name that is nearly all spaces', () => {
  const from = performance.now()
  expect(cleanFileName('a' + ' '.repeat(100000) + 'x')).toBe('a')
  expect(performance.now() - from).toBeLessThan(1000)
})

it('adds a number when the path is taken', () => {
  const taken = new Set(['C:\\dl\\a.zip', 'C:\\dl\\a (1).zip'])
  expect(uniquePath('C:\\dl', 'a.zip', (p) => taken.has(p))).toBe('C:\\dl\\a (2).zip')
  expect(uniquePath('C:\\dl', 'b.zip', () => false)).toBe('C:\\dl\\b.zip')
})

it('never leaves the folder', () => {
  expect(() => uniquePath('C:\\dl', '..\\x.zip', () => false)).toThrow('outside folder')
})

it.each([
  ['AC/DC: Live at "River Plate"?', 'AC-DC Live at River Plate.mp4'],
  ['Line one\nLine two', 'Line one Line two.mp4'],
  ['Wait...', 'Wait.mp4'],
  ['clip.MP4', 'clip.mp4'],
  ['CON', '_CON.mp4'],
  ['', 'video.mp4'],
  ['???', 'video.mp4'],
  [' . ', 'video.mp4'],
  ['download', 'download.mp4'],
  ['a'.repeat(300), 'a'.repeat(120) + '.mp4'],
  ['Видео 日本語', 'Видео 日本語.mp4']
])('videoFileName(%j) is %j', (title, want) => expect(videoFileName(title)).toBe(want))

it.each([
  ['no half character', 'a'.repeat(119) + FILM, 'a'.repeat(119) + '.mp4'],
  ["a device's name", 'con ' + '? '.repeat(150) + 'x', '_con.mp4'],
  ['nothing left', '.'.repeat(200) + 'x', 'video.mp4'],
  ['no ending of its own', 'a'.repeat(200) + '.txt', 'a'.repeat(120) + '.mp4']
])("the cut of a video's title leaves a name too: %s", (_what, title, want) => {
  expect(videoFileName(title)).toBe(want)
})
