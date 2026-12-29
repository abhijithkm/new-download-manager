import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isWorkFolder,
  moveFile,
  removeWorkFolder,
  unfinishedRoot,
  whyNotMoved,
  workFolderIn,
  type MoveOps
} from '../../src/main/files/unfinished'

const dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dm-unfinished-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The disk of one test: a map from a path to what the file holds. */
function memoryDisk(files: Record<string, string>): { ops: MoveOps; files: Map<string, string> } {
  const held = new Map(Object.entries(files))
  const ops: MoveOps = {
    async rename(from, to) {
      if (!held.has(from)) throw Object.assign(new Error('no such file'), { code: 'ENOENT' })
      held.set(to, held.get(from)!)
      held.delete(from)
    },
    async copy(from, to) {
      if (held.has(to)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      held.set(to, held.get(from)!)
    },
    size: async (file) => (held.get(file) ?? '').length,
    remove: async (file) => void held.delete(file),
    exists: (file) => held.has(file)
  }
  return { ops, files: held }
}

describe('unfinishedRoot', () => {
  const settings = { unfinishedOn: true, unfinishedFolder: '', baseFolder: 'D:\\Downloads' }

  it('is the folder Unfinished under the download folder when the owner named none', () => {
    expect(unfinishedRoot(settings)).toBe('D:\\Downloads\\Unfinished')
  })

  it('is the folder the owner named', () => {
    expect(unfinishedRoot({ ...settings, unfinishedFolder: 'E:\\Fast' })).toBe('E:\\Fast')
  })

  it('is nothing when it is switched off, whatever the folder', () => {
    expect(unfinishedRoot({ ...settings, unfinishedOn: false })).toBeNull()
    expect(
      unfinishedRoot({ ...settings, unfinishedOn: false, unfinishedFolder: 'E:\\Fast' })
    ).toBeNull()
  })
})

describe('the folder of one download', () => {
  it('is named by the download and a tag, and is one that this app made', () => {
    const folder = workFolderIn('D:\\Downloads\\Unfinished', 12, 'a1b2c3d4')
    expect(folder).toBe('D:\\Downloads\\Unfinished\\12-a1b2c3d4')
    expect(isWorkFolder(folder)).toBe(true)
  })

  it.each([
    'D:\\Downloads',
    'D:\\Downloads\\Unfinished',
    'D:\\Documents\\12-a1b2c3d4-not',
    'D:\\Documents\\a1b2c3d4',
    'D:\\Documents\\12-A1B2C3D4',
    'D:\\Documents\\12-a1b2c3',
    'C:\\'
  ])('is not one that this app made: %s', (folder) => {
    expect(isWorkFolder(folder)).toBe(false)
  })

  it('is removed with what stands in it', async () => {
    const root = tempDir()
    const folder = workFolderIn(root, 3, 'deadbeef')
    mkdirSync(folder)
    writeFileSync(join(folder, 'a.zip'), 'part')
    writeFileSync(join(folder, 'a.zip.aria2'), 'notes')
    await removeWorkFolder(folder)
    expect(existsSync(folder)).toBe(false)
    expect(existsSync(root)).toBe(true)
  })

  it('is no error when it is not there', async () => {
    await expect(removeWorkFolder(workFolderIn(tempDir(), 3, 'deadbeef'))).resolves.toBeUndefined()
  })

  it('never takes another folder: a folder not made for a download stays, with its files', async () => {
    const own = join(tempDir(), 'Holiday photos')
    mkdirSync(own)
    writeFileSync(join(own, 'one.jpg'), 'x')
    await removeWorkFolder(own)
    expect(readdirSync(own)).toEqual(['one.jpg'])
  })
})

describe('moveFile', () => {
  it('moves a file on the same drive', async () => {
    const dir = tempDir()
    const from = join(dir, 'from.bin')
    const to = join(dir, 'to.bin')
    writeFileSync(from, 'whole')
    await moveFile(from, to)
    expect(existsSync(from)).toBe(false)
    expect(readFileSync(to, 'utf8')).toBe('whole')
  })

  it('never goes over a file that is there', async () => {
    const dir = tempDir()
    const from = join(dir, 'from.bin')
    const to = join(dir, 'to.bin')
    writeFileSync(from, 'whole')
    writeFileSync(to, 'the owners own')
    await expect(moveFile(from, to)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(readFileSync(to, 'utf8')).toBe('the owners own')
    expect(readFileSync(from, 'utf8')).toBe('whole')
  })

  it('carries a failure of the move on, as it is', async () => {
    const dir = tempDir()
    const from = join(dir, 'from.bin')
    writeFileSync(from, 'whole')
    await expect(moveFile(from, join(dir, 'no-such-folder', 'to.bin'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    expect(existsSync(from)).toBe(true)
  })

  describe('a file that a virus scanner holds for a moment', () => {
    /** The first `times` renames of a file fail with the code, as Windows does while it is held. */
    function held(code: string, times: number): ReturnType<typeof memoryDisk> & { tries: number } {
      const disk = memoryDisk({ 'C:\\work\\a.zip': 'whole file' })
      const rename = disk.ops.rename
      const state = { ...disk, tries: 0 }
      disk.ops.rename = async (from, to) => {
        state.tries++
        if (state.tries <= times) throw Object.assign(new Error('held'), { code })
        await rename(from, to)
      }
      return state
    }

    it.each(['EBUSY', 'EPERM', 'EACCES'])('is waited for when Windows says %s', async (code) => {
      const disk = held(code, 3)
      await moveFile('C:\\work\\a.zip', 'C:\\dl\\a.zip', disk.ops, 0)
      expect(disk.tries).toBe(4)
      expect([...disk.files.keys()]).toEqual(['C:\\dl\\a.zip'])
    })

    it('never replaces a file that turns up under the name while the held file is waited for', async () => {
      const disk = memoryDisk({ 'C:\\work\\a.zip': 'whole file' })
      const rename = disk.ops.rename
      let tries = 0
      disk.ops.rename = async (from, to) => {
        tries++
        if (tries === 1) {
          // Another program saves a file under the real name while this one is held.
          disk.files.set('C:\\dl\\a.zip', 'the owners own')
          throw Object.assign(new Error('held'), { code: 'EBUSY' })
        }
        await rename(from, to)
      }
      await expect(moveFile('C:\\work\\a.zip', 'C:\\dl\\a.zip', disk.ops, 0)).rejects.toMatchObject(
        { code: 'EEXIST' }
      )
      expect(disk.files.get('C:\\dl\\a.zip')).toBe('the owners own')
      expect(disk.files.get('C:\\work\\a.zip')).toBe('whole file')
    })

    it('is given up on when it stays held, with what Windows said', async () => {
      const disk = held('EBUSY', Infinity)
      await expect(moveFile('C:\\work\\a.zip', 'C:\\dl\\a.zip', disk.ops, 0)).rejects.toMatchObject(
        { code: 'EBUSY' }
      )
      expect(disk.tries).toBeGreaterThan(5)
      expect(disk.files.get('C:\\work\\a.zip')).toBe('whole file')
    })

    it('is not waited for when the trouble is another one', async () => {
      const disk = held('ENOSPC', Infinity)
      await expect(moveFile('C:\\work\\a.zip', 'C:\\dl\\a.zip', disk.ops, 0)).rejects.toMatchObject(
        { code: 'ENOSPC' }
      )
      expect(disk.tries).toBe(1)
    })
  })

  describe('to another drive', () => {
    function acrossDrives(files: Record<string, string>): ReturnType<typeof memoryDisk> {
      const disk = memoryDisk(files)
      const rename = disk.ops.rename
      // A rename between drives is refused, a rename inside one is not.
      disk.ops.rename = async (from, to) => {
        if (from.startsWith('C:') !== to.startsWith('C:')) {
          throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
        }
        await rename(from, to)
      }
      return disk
    }

    it('copies it under a name that is not its own, and gives it its name only when whole', async () => {
      const disk = acrossDrives({ 'C:\\work\\a.zip': 'whole file' })
      const seen: string[][] = []
      const rename = disk.ops.rename
      disk.ops.rename = async (from, to) => {
        seen.push([...disk.files.keys()].sort())
        await rename(from, to)
      }
      await moveFile('C:\\work\\a.zip', 'D:\\dl\\a.zip', disk.ops)
      expect([...disk.files.keys()]).toEqual(['D:\\dl\\a.zip'])
      expect(disk.files.get('D:\\dl\\a.zip')).toBe('whole file')
      // Before the copy took its name it stood under another, and the real name was not there.
      expect(seen.at(-1)).toEqual(['C:\\work\\a.zip', 'D:\\dl\\a.zip.otter-part'])
    })

    it('leaves the real name empty and the source whole when the copy is short', async () => {
      const disk = acrossDrives({ 'C:\\work\\a.zip': 'whole file' })
      disk.ops.copy = async (from, to) => void disk.files.set(to, 'whole')
      await expect(moveFile('C:\\work\\a.zip', 'D:\\dl\\a.zip', disk.ops)).rejects.toMatchObject({
        code: 'ESHORT'
      })
      expect([...disk.files.keys()]).toEqual(['C:\\work\\a.zip'])
    })

    it('leaves the real name empty and the source whole when the disk is full', async () => {
      const disk = acrossDrives({ 'C:\\work\\a.zip': 'whole file' })
      disk.ops.copy = async (from, to) => {
        disk.files.set(to, 'whole')
        throw Object.assign(new Error('full'), { code: 'ENOSPC' })
      }
      await expect(moveFile('C:\\work\\a.zip', 'D:\\dl\\a.zip', disk.ops)).rejects.toMatchObject({
        code: 'ENOSPC'
      })
      expect([...disk.files.keys()]).toEqual(['C:\\work\\a.zip'])
    })

    it('replaces what an earlier copy that was cut off left', async () => {
      const disk = acrossDrives({
        'C:\\work\\a.zip': 'whole file',
        'D:\\dl\\a.zip.otter-part': 'cut'
      })
      await moveFile('C:\\work\\a.zip', 'D:\\dl\\a.zip', disk.ops)
      expect([...disk.files.keys()]).toEqual(['D:\\dl\\a.zip'])
    })

    it('never replaces a file that turns up under its name while the copy is made', async () => {
      const disk = acrossDrives({ 'C:\\work\\a.zip': 'whole file' })
      // Another program saves a file under the real name while the copy runs.
      const copy = disk.ops.copy
      disk.ops.copy = async (from, to) => {
        await copy(from, to)
        disk.files.set('D:\\dl\\a.zip', 'the owners own')
      }
      await expect(moveFile('C:\\work\\a.zip', 'D:\\dl\\a.zip', disk.ops)).rejects.toMatchObject({
        code: 'EEXIST'
      })
      expect(disk.files.get('D:\\dl\\a.zip')).toBe('the owners own')
      expect(disk.files.get('C:\\work\\a.zip')).toBe('whole file')
      expect(disk.files.has('D:\\dl\\a.zip.otter-part')).toBe(false)
    })

    it('has moved it when the source cannot be removed afterwards', async () => {
      const disk = acrossDrives({ 'C:\\work\\a.zip': 'whole file' })
      const remove = disk.ops.remove
      disk.ops.remove = async (file) => {
        if (file === 'C:\\work\\a.zip') {
          throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        }
        await remove(file)
      }
      await expect(moveFile('C:\\work\\a.zip', 'D:\\dl\\a.zip', disk.ops)).resolves.toBeUndefined()
      expect(disk.files.get('D:\\dl\\a.zip')).toBe('whole file')
    })
  })
})

describe('whyNotMoved', () => {
  it.each([
    ['ENOSPC', 'there is not enough space'],
    ['EACCES', 'access is denied'],
    ['EPERM', 'access is denied'],
    ['EBUSY', 'the file is in use'],
    ['ENOENT', 'the folder or its drive is not there'],
    ['EEXIST', 'a file with that name is there'],
    ['ESHORT', 'the copy came out short'],
    ['EWHATEVER', 'Windows did not allow it']
  ])('says what %s means, with no path in it', (code, words) => {
    expect(whyNotMoved(Object.assign(new Error('C:\\secret\\place'), { code }))).toBe(words)
  })

  it('reads the code of what an error was made of, as the one that makes a folder says it', () => {
    const cause = Object.assign(new Error('C:\\secret\\place'), { code: 'ENOENT' })
    expect(whyNotMoved(new Error('No such drive', { cause }))).toBe(
      'the folder or its drive is not there'
    )
  })

  it('has words for an error without a code', () => {
    expect(whyNotMoved(new Error('C:\\secret\\place'))).toBe('Windows did not allow it')
  })
})
