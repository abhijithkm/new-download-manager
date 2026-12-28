import { mkdir, mkdtemp, rm, statfs, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import { createFolderInfo, fullFolder, kindOf, makeFolder } from '../../src/main/files/folder'

const NOT_FULL = 'Enter a full folder path, for example C:\\Downloads'

describe('fullFolder', () => {
  it.each([
    [' C:\\Downloads ', 'C:\\Downloads'],
    ['d:/a/../b/', 'd:\\b'],
    ['\\\\server\\share\\x', '\\\\server\\share\\x'],
    ['d:\\', 'd:\\'],
    // aria2 and Windows leave these out, and Node does not: the file would lie in another folder.
    ['D:\\Bills\\Acme Inc.', 'D:\\Bills\\Acme Inc'],
    ['D:\\Bills. .\\a.b \\c.', 'D:\\Bills\\a.b\\c']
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
    'C:\\a\\...\\b',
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

  it('says that a network share is not there', async () => {
    const folder = '\\\\127.0.0.1\\no share of this name\\Films'
    expect(await info(folder, 'video')).toEqual({
      folder,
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

describe('makeFolder', () => {
  let base: string

  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'dm-make-'))
  })

  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  it('makes a folder and those above it, and is content with one that is there', async () => {
    const folder = path.join(base, 'new', 'one')
    await makeFolder(folder)
    await makeFolder(folder)
    expect(await kindOf(folder)).toBe('folder')
  })

  // Windows refuses to make it, although it is there.
  it('is content with the root of a drive', async () => {
    await expect(makeFolder(path.parse(base).root)).resolves.toBeUndefined()
  })

  it.each(['taken', 'taken\\below'])('says that a file is in the way: %s', async (way) => {
    await writeFile(path.join(base, 'taken'), 'x')
    await expect(makeFolder(path.join(base, way))).rejects.toThrow(
      new Error('There is a file with this name')
    )
  })

  it('says that a network share is not there', async () => {
    await expect(makeFolder('\\\\127.0.0.1\\no share of this name\\Films')).rejects.toThrow(
      new Error('This drive cannot be reached')
    )
  })

  it('says so when Windows does not let it', async () => {
    const locked = path.join(path.parse(base).root, 'System Volume Information', 'dm-test')
    await expect(makeFolder(locked)).rejects.toThrow(new Error('Could not make the folder'))
  })
})

it('kindOf tells a file from a folder and from nothing', async () => {
  expect(await kindOf(__filename)).toBe('file')
  expect(await kindOf(tmpdir())).toBe('folder')
  expect(await kindOf(path.join(tmpdir(), 'nothing of this name'))).toBeNull()
})
