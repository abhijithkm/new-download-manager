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

// By these Windows, the browsers and the updater know an installed copy. With another one an update
// would be a second app beside the first, or the last one that copy finds.
it('keeps what an installed copy is known by', () => {
  const yml = read('electron-builder.yml')
  expect(yml).toMatch(/^appId: com\.abhijithkm\.download-manager$/m)
  expect(yml).toMatch(/^ {2}executableName: download-manager$/m)
  expect(yml).toMatch(/^ {2}artifactName: \$\{name\}-\$\{version\}-setup\.\$\{ext\}$/m)
  expect(yml).toMatch(/^ {2}owner: abhijithkm$/m)
  expect(yml).toMatch(/^ {2}repo: otter-download-manager$/m)
  const pkg = JSON.parse(read('package.json')) as Record<string, unknown>
  // The installer names the program folder and its own file after this. An update stays in the
  // folder the app is in.
  expect(pkg.name).toBe('otter-download-manager')
  // Electron would name its own folders after this one.
  expect(pkg).not.toHaveProperty('productName')
  // Which data folder it is has to be settled before the first thing that is kept there.
  const main = read('src/main/index.ts')
  const settled = main.indexOf(
    "\nif (usesOwnFolder) app.setPath('userData', dataFolder(app.getPath('appData')))\n"
  )
  expect(settled).toBeGreaterThan(0)
  expect(settled).toBeLessThan(main.indexOf('app.requestSingleInstanceLock()'))
  // A copy under test has a folder of its own. It must not open the real list, nor delete anything.
  expect(main).toContain("\nconst usesOwnFolder = !app.commandLine.hasSwitch('user-data-dir')\n")
  expect(main).toContain('\n  const ownsLink = app.isPackaged && usesOwnFolder\n')
  expect(main).toContain("\n  if (ownsLink) void removeOldUpdates(process.env['LOCALAPPDATA'])\n")
  // The list the choice looks for is the one the app opens.
  expect(main).toContain("join(app.getPath('userData'), LIST_FILE)")
  // The app tells Windows the id its shortcuts carry. With another one it shows no notification.
  expect(main).toContain("const APP_ID = 'com.abhijithkm.download-manager'\n")
  // The browsers know a loaded extension by this one, and the app lets no other in.
  expect(EXTENSION_ID).toBe('ghojaedineiebemlgnahefejjongcfkc')
})
