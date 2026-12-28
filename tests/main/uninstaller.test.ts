import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { UPDATING_FILE } from '../../src/main/capture/register'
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
  expect(code).toContain('\\browser-link\\host.bat')
  expect(code).toContain(`\\browser-link\\${UPDATING_FILE}" w`)
})

it('holds the browsers back before it ends what they started', () => {
  const ends = code.indexOf('!insertmacro KILL_PROCESS')
  expect(ends).toBeGreaterThan(code.lastIndexOf('!insertmacro holdLauncher'))
})
