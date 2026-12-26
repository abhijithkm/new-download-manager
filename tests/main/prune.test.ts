import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prune } from '../../src/main/files/prune'

let base: string
let folder: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'dm-prune-'))
  folder = join(base, 'Harbour')
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

/** Makes these folders and files inside the folder. What ends in / is a folder. */
async function make(...ways: string[]): Promise<void> {
  for (const way of ways) {
    const isFolder = way.endsWith('/')
    await mkdir(join(folder, isFolder ? way : join(way, '..')), { recursive: true })
    if (!isFolder) await writeFile(join(folder, way), 'x')
  }
}

it('removes empty folders, the deepest first, and then the folder itself', async () => {
  await make('a/b/c/', 'a/d/', 'e/')
  await prune(folder)
  expect(existsSync(folder)).toBe(false)
  // Nothing beside it, and nothing above.
  expect(await readdir(base)).toEqual([])
})

it('leaves a folder that holds a file, and those above it', async () => {
  await make('a/b/film.mkv', 'a/empty/', 'z/')
  await prune(folder)
  expect((await readdir(folder, { recursive: true })).sort()).toEqual([
    'a',
    join('a', 'b'),
    join('a', 'b', 'film.mkv')
  ])
})

it('takes a folder that is not there for no failure', async () => {
  await expect(prune(folder)).resolves.toBeUndefined()
})

it('leaves a file alone that stands where the folder is looked for', async () => {
  await writeFile(folder, 'x')
  await prune(folder)
  expect(existsSync(folder)).toBe(true)
})

it('leaves a junction, and does not look into the folder it leads to', async () => {
  const other = join(base, 'other')
  await mkdir(join(other, 'empty'), { recursive: true })
  await make('a/', 'b/')
  await symlink(other, join(folder, 'a', 'way out'), 'junction')
  await prune(folder)
  expect(await readdir(folder)).toEqual(['a'])
  expect(await readdir(join(folder, 'a'))).toEqual(['way out'])
  expect(await readdir(other)).toEqual(['empty'])
})

it('leaves the folder itself when it is a junction', async () => {
  const other = join(base, 'other')
  await mkdir(join(other, 'empty'), { recursive: true })
  await symlink(other, folder, 'junction')
  await prune(folder)
  expect((await readdir(base)).sort()).toEqual(['Harbour', 'other'])
  expect(await readdir(other)).toEqual(['empty'])
})
