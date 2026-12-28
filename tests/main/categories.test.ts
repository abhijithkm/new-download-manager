import { DEFAULT_CATEGORY_RULES, folderFor } from '../../src/main/files/categories'
import { categoryFor } from '../../src/shared/categories'
import { defaultSettings } from '../../src/main/settings/settings'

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

const base = defaultSettings('C:\\Users\\me\\Downloads')

it('maps categories to folders under the base folder', () => {
  expect(folderFor('video', base)).toBe('C:\\Users\\me\\Downloads\\Video')
  expect(folderFor('other', base)).toBe('C:\\Users\\me\\Downloads\\Other')
})

it("uses a category's own folder when one is set", () => {
  const own = { ...base, categoryFolders: { ...base.categoryFolders, music: 'D:\\Tunes' } }
  expect(folderFor('music', own)).toBe('D:\\Tunes')
  expect(folderFor('video', own)).toBe('C:\\Users\\me\\Downloads\\Video')
})
