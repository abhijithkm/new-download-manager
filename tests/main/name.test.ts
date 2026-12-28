import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { EXTENSION_ID } from '../../src/shared/capture'

const root = resolve(__dirname, '../..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')

/** Every text file people or the build read the app's name from. */
function sources(path: string): string[] {
  if (statSync(join(root, path)).isFile()) return [path]
  return readdirSync(join(root, path)).flatMap((name) => sources(`${path}/${name}`))
}

/** "Download Manager" as a name, with nothing or another word than these before it. */
const OLD_NAME = /(?:(\S+)\s+)?Download\s+[Mm]anager\b/g
const WHOLE_NAMES = /(?:Otter|Free|Internet|Neat|Xtreme)$/
/** The one place that says what it was called. */
const HISTORY = 'called Download Manager up to version 0.8.0'

it('is called Otter Download Manager wherever its name stands', () => {
  const files = [
    'src',
    'website',
    'README.md',
    'download-manager-design.md',
    // It lies in the install folder.
    'THIRD-PARTY-NOTICES.md',
    'electron-builder.yml'
  ]
    .flatMap(sources)
    .filter((path) => /\.(tsx?|html|css|js|md|yml)$/.test(path))
  expect(files.length).toBeGreaterThan(50)
  const old = files.flatMap((path) =>
    [...read(path).replace(HISTORY, '').matchAll(OLD_NAME)]
      .filter(([, before]) => !WHOLE_NAMES.test(before ?? ''))
      .map(([found]) => `${path}: ${found}`)
  )
  expect(old).toEqual([])
})

it('has its name in the installer, the shortcuts and the list of installed apps', () => {
  const yml = read('electron-builder.yml')
  expect(yml).toMatch(/^productName: Otter Download Manager$/m)
  expect(yml).toMatch(/^ {2}shortcutName: \$\{productName\}$/m)
  expect(yml).toMatch(/^ {2}uninstallDisplayName: \$\{productName\}$/m)
})

// By these Windows, the updater and the data folder know an installed copy. With another one an
// update would be a second app beside the first, with an empty list.
it('keeps what an installed copy is known by', () => {
  const yml = read('electron-builder.yml')
  expect(yml).toMatch(/^appId: com\.abhijithkm\.download-manager$/m)
  expect(yml).toMatch(/^ {2}executableName: download-manager$/m)
  expect(yml).toMatch(/^ {2}artifactName: \$\{name\}-\$\{version\}-setup\.\$\{ext\}$/m)
  expect(yml).toMatch(/^ {2}owner: abhijithkm$/m)
  expect(yml).toMatch(/^ {2}repo: new-download-manager$/m)
  const pkg = JSON.parse(read('package.json')) as Record<string, unknown>
  expect(pkg.name).toBe('download-manager')
  // Electron names the data folder after this where it is there, and after "name" where it is not.
  expect(pkg).not.toHaveProperty('productName')
  // The app tells Windows the id its shortcuts carry. With another one it shows no notification.
  expect(read('src/main/index.ts')).toContain("const APP_ID = 'com.abhijithkm.download-manager'\n")
  // The browsers know a loaded extension by this one, and the app lets no other in.
  expect(EXTENSION_ID).toBe('ghojaedineiebemlgnahefejjongcfkc')
})
