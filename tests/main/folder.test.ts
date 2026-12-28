import { mkdir, mkdtemp, rm, statfs, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import { createFolderInfo, fullFolder } from '../../src/main/files/folder'

const NOT_FULL = 'Enter a full folder path, for example C:\\Downloads'

describe('fullFolder', () => {
  it.each([
    [' C:\\Downloads ', 'C:\\Downloads'],
    ['d:/a/../b/', 'd:\\b'],
    ['\\\\server\\share\\x', '\\\\server\\share\\x']
  ])('takes %j as %j', (given, folder) => {
    expect(fullFolder(given)).toBe(folder)
  })

  it.each([
    '',
    '  ',
    'Downloads',
    'C:',
    '\\x',
    'C:\\a|b',
    'C:\\a:b',
    `C:\\${'x'.repeat(240)}`,
    7,
    null
  ])('refuses %j', (given) => {
    expect(() => fullFolder(given)).toThrow(new Error(NOT_FULL))
  })
})

describe('folderInfo', () => {
  let base: string
  const info = createFolderInfo((category) => path.join(base, category))

  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'dm-folder-'))
  })

  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  /** Of the drive with the test's folder. Others write there meanwhile. */
  async function expectFree(freeBytes: number | null): Promise<void> {
    const { bavail, bsize } = await statfs(base)
    expect(Math.abs((freeBytes ?? 0) - bavail * bsize)).toBeLessThan(2 ** 30)
  }

  it('tells the free space of a folder', async () => {
    const answer = await info(base, 'video')
    expect(answer).toMatchObject({ folder: base, problem: null })
    await expectFree(answer.freeBytes)
  })

  it('tells of the folder a type has when none is given', async () => {
    await mkdir(path.join(base, 'torrents'))
    const answer = await info(null, 'torrents')
    expect(answer).toMatchObject({ folder: path.join(base, 'torrents'), problem: null })
    await expectFree(answer.freeBytes)
  })

  it('goes by the nearest folder above for one that is not there yet', async () => {
    const answer = await info(path.join(base, 'new', 'one'), 'video')
    expect(answer).toMatchObject({ folder: path.join(base, 'new', 'one'), problem: null })
    await expectFree(answer.freeBytes)
  })

  it.each(['taken', 'taken\\below'])('says that a file is in the way: %s', async (way) => {
    await writeFile(path.join(base, 'taken'), 'x')
    expect(await info(path.join(base, way), 'video')).toEqual({
      folder: path.join(base, way),
      freeBytes: null,
      problem: 'There is a file with this name'
    })
  })

  it('says that a drive is not there', async () => {
    const missing = (
      await Promise.all(
        [...'QRSTUVWXYZ'].map(async (letter) => {
          const there = await statfs(`${letter}:\\`).then(
            () => true,
            () => false
          )
          return there ? null : `${letter}:\\Films`
        })
      )
    ).find((folder) => folder !== null)
    expect(await info(missing!, 'video')).toEqual({
      folder: missing,
      freeBytes: null,
      problem: 'This drive cannot be reached'
    })
  })

  it('says what is wrong with a text that is no folder', async () => {
    expect(await info('Films', 'video')).toEqual({
      folder: 'Films',
      freeBytes: null,
      problem: NOT_FULL
    })
  })
})
