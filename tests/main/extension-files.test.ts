import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncExtension } from '../../src/main/capture/extension-files'

let folder: string
let from: string
let to: string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'dm-extension-'))
  from = join(folder, 'from')
  to = join(folder, 'to')
  mkdirSync(join(from, 'icons'), { recursive: true })
  writeFileSync(join(from, 'manifest.json'), '{"manifest_version":3}')
  writeFileSync(join(from, 'service-worker.js'), 'console.log(1)')
  writeFileSync(join(from, 'icons', 'icon.png'), Buffer.from([0, 255, 137, 80, 78, 71, 13, 10]))
})

afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

it('copies the files and a sub-folder into a folder it makes', async () => {
  to = join(folder, 'not', 'there', 'yet')
  await syncExtension(from, to)
  expect(readFileSync(join(to, 'manifest.json'), 'utf8')).toBe('{"manifest_version":3}')
  expect(readFileSync(join(to, 'service-worker.js'), 'utf8')).toBe('console.log(1)')
  expect(readFileSync(join(to, 'icons', 'icon.png'))).toEqual(
    Buffer.from([0, 255, 137, 80, 78, 71, 13, 10])
  )
})

it('writes a file again when its content is another', async () => {
  await syncExtension(from, to)
  writeFileSync(join(from, 'service-worker.js'), 'console.log(2)')
  await syncExtension(from, to)
  expect(readFileSync(join(to, 'service-worker.js'), 'utf8')).toBe('console.log(2)')
})

it('writes a file again when only its length is the same', async () => {
  await syncExtension(from, to)
  writeFileSync(join(to, 'service-worker.js'), 'console.log(9)')
  await syncExtension(from, to)
  expect(readFileSync(join(to, 'service-worker.js'), 'utf8')).toBe('console.log(1)')
})

it('leaves a file alone that is the same already', async () => {
  await syncExtension(from, to)
  const old = new Date('2020-01-01T00:00:00Z')
  utimesSync(join(to, 'manifest.json'), old, old)
  utimesSync(join(to, 'icons', 'icon.png'), old, old)
  await syncExtension(from, to)
  expect(statSync(join(to, 'manifest.json')).mtime).toEqual(old)
  expect(statSync(join(to, 'icons', 'icon.png')).mtime).toEqual(old)
})

it('leaves alone what only the target has', async () => {
  mkdirSync(to)
  writeFileSync(join(to, 'old-script.js'), 'old')
  await syncExtension(from, to)
  expect(readFileSync(join(to, 'old-script.js'), 'utf8')).toBe('old')
})

it('rejects when the source folder is missing, and makes nothing', async () => {
  await expect(syncExtension(join(folder, 'nowhere'), to)).rejects.toThrow()
  expect(existsSync(to)).toBe(false)
})
