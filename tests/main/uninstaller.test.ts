import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { LAUNCHER_FILE, UPDATING_FILE } from '../../src/main/capture/register'
import { dataFolder } from '../../src/main/data-folder'

/**
 * build/installer.nsh runs in the uninstaller only, so no test runs it. These hold it to the names
 * the app uses: with another one it would hold nothing back, and nobody would notice.
 */
const script = readFileSync(join(__dirname, '../../build/installer.nsh'), 'utf8')
const code = script.replace(/^\s*[#;].*$/gm, '')

it('is taken into the uninstaller', () => {
  expect(code).toMatch(/^!macro customUnInit$/m)
  // electron-builder takes the file by this name from the folder of build resources.
  const yml = readFileSync(join(__dirname, '../../electron-builder.yml'), 'utf8')
  expect(yml).toMatch(/^ {2}buildResources: build$/m)
  expect(yml).not.toMatch(/^ {2}include:/m)
})

it('holds back the launcher in both data folders the app may use', () => {
  const root = mkdtempSync(join(tmpdir(), 'dm-un-'))
  try {
    const now = basename(dataFolder(root))
    mkdirSync(join(root, 'download-manager'))
    writeFileSync(join(root, 'download-manager', 'downloads.db'), '')
    const before = basename(dataFolder(root))
    expect(before).not.toBe(now)
    for (const name of [now, before]) {
      expect(code).toContain(`!insertmacro holdLauncher "${name}"`)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  const index = readFileSync(join(__dirname, '../../src/main/index.ts'), 'utf8')
  expect(index).toContain("join(app.getPath('userData'), 'browser-link')")
  expect(code).toContain(`\\browser-link\\${LAUNCHER_FILE}"`)
  expect(code).toContain(`\\browser-link\\${UPDATING_FILE}" w`)
})

it('holds the browsers back, then ends their launchers, then the programs of the app', () => {
  const held = code.lastIndexOf('!insertmacro holdLauncher')
  const launchers = code.indexOf(`download-manager\\browser-link\\${LAUNCHER_FILE}*'`)
  const programs = code.indexOf('.Path.StartsWith(')
  expect(held).toBeGreaterThan(-1)
  expect(launchers).toBeGreaterThan(held)
  expect(programs).toBeGreaterThan(launchers)
})

it('never ends itself, as the installer may run it from the folder of the app', () => {
  const programs = code.split('\n').filter((line) => line.includes('.Path.StartsWith('))
  expect(programs).toHaveLength(1)
  expect(programs[0]).toContain("$$_.ProcessId -ne '$pid'")
})

it('is still called by electron-builder, after the questions and the look for the app', () => {
  const template = readFileSync(
    join(__dirname, '../../node_modules/app-builder-lib/templates/nsis/uninstaller.nsh'),
    'utf8'
  )
  const called = template.indexOf('!insertmacro customUnInit')
  expect(called).toBeGreaterThan(template.indexOf('call un.checkAppRunning'))
  expect(called).toBeGreaterThan(template.indexOf('!insertmacro initMultiUser'))
})
