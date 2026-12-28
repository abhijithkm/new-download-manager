import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dataFolder, removeOldUpdates } from '../../src/main/data-folder'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dm-data-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** A folder below the test's own, with these empty files in it. */
function folder(name: string, ...files: string[]): string {
  mkdirSync(join(root, name), { recursive: true })
  for (const file of files) writeFileSync(join(root, name, file), '')
  return join(root, name)
}

describe('dataFolder', () => {
  const now = (): string => join(root, 'otter-download-manager')
  const before = (): string => join(root, 'download-manager')

  it('is the new one on a PC that never had the app', () => {
    expect(dataFolder(root)).toBe(now())
  })

  it('stays the old one where the app kept its list before', () => {
    folder('download-manager', 'downloads.db')
    expect(dataFolder(root)).toBe(before())
  })

  // Electron may make the new folder by itself before the app has said which one it wants.
  it('stays the old one when the new one is there without a list', () => {
    folder('download-manager', 'downloads.db')
    folder('otter-download-manager', 'Preferences')
    expect(dataFolder(root)).toBe(before())
  })

  it('is the new one as soon as that holds a list, whatever the old one holds', () => {
    folder('download-manager', 'downloads.db')
    folder('otter-download-manager', 'downloads.db')
    expect(dataFolder(root)).toBe(now())
  })

  // The browsers load it from there, and only the folder in use gets the extension of an update.
  it('stays the old one while that holds the extension, also when its list was deleted', () => {
    folder('download-manager/extension', 'manifest.json')
    expect(dataFolder(root)).toBe(before())
  })

  it('is the new one when the old one holds neither', () => {
    folder('download-manager', 'Preferences')
    expect(dataFolder(root)).toBe(now())
  })
})

describe('removeOldUpdates', () => {
  it('removes the updates kept under the old name, and nothing beside them', async () => {
    folder('download-manager-updater', 'installer.exe')
    folder('download-manager-updater/pending', 'download-manager-0.9.0-setup.exe')
    folder('otter-download-manager-updater', 'installer.exe')
    folder('download-manager', 'downloads.db')
    await removeOldUpdates(root)
    expect(readdirSync(root).sort()).toEqual(['download-manager', 'otter-download-manager-updater'])
  })

  it('does nothing where there are none, or where Windows names no folder', async () => {
    folder('something else')
    await removeOldUpdates(root)
    await removeOldUpdates(undefined)
    await removeOldUpdates('')
    expect(readdirSync(root)).toEqual(['something else'])
  })
})
