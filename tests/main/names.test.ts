import { cleanFileName, uniquePath, videoFileName } from '../../src/main/files/names'

it.each([
  ['report.pdf', 'report.pdf'],
  ['..\\..\\evil.exe', 'evil.exe'],
  ['a/b/c.zip', 'c.zip'],
  ['bad<>:"|?*name.txt', 'badname.txt'],
  ['trailing. . ', 'trailing'],
  ['CON.txt', '_CON.txt'],
  ['lpt1', '_lpt1'],
  ['', 'download'],
  ['...', 'download']
])('cleanFileName(%j) is %j', (raw, want) => expect(cleanFileName(raw)).toBe(want))

it('keeps the ending when shortening to 180 characters', () => {
  const out = cleanFileName('x'.repeat(300) + '.mp4')
  expect(out).toHaveLength(180)
  expect(out.endsWith('.mp4')).toBe(true)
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
