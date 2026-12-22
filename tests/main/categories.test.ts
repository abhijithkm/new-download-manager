import { DEFAULT_CATEGORY_RULES, categoryFor, folderFor } from '../../src/main/files/categories'

it.each([
  ['Movie.MP4', 'video'],
  ['song.flac', 'music'],
  ['a.pdf', 'documents'],
  ['setup.exe', 'programs'],
  ['ubuntu.iso', 'archives'],
  ['x.torrent', 'torrents'],
  ['noending', 'other'],
  ['weird.xyz', 'other']
])('categoryFor(%j) is %j', (n, c) => expect(categoryFor(n, DEFAULT_CATEGORY_RULES)).toBe(c))

it('maps categories to folders under the base folder', () => {
  expect(folderFor('video', 'C:\\Users\\me\\Downloads')).toBe('C:\\Users\\me\\Downloads\\Video')
  expect(folderFor('other', 'C:\\Users\\me\\Downloads')).toBe('C:\\Users\\me\\Downloads\\Other')
})
