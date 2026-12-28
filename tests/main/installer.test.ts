import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { LAUNCHER_FILE, UPDATING_FILE } from '../../src/main/capture/register'
import { dataFolder } from '../../src/main/data-folder'

/**
 * build/installer.nsh runs in the installer and the uninstaller only, so no test runs it. These hold
 * it to the names the app uses: with another one it would hold nothing back, and nobody would notice.
 */
const template = (file: string): string =>
  readFileSync(join(__dirname, '../../node_modules/app-builder-lib/templates/nsis', file), 'utf8')
const script = readFileSync(join(__dirname, '../../build/installer.nsh'), 'utf8')
const code = script.replace(/^\s*[#;].*$/gm, '')

it('is taken into the installer and the uninstaller', () => {
  expect(code).toMatch(/^!macro customCheckAppRunning$/m)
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
  const programs = code.lastIndexOf('.Path.StartsWith(')
  expect(held).toBeGreaterThan(-1)
  expect(launchers).toBeGreaterThan(held)
  expect(programs).toBeGreaterThan(launchers)
})

it('never ends itself, as the installer may run it from the folder of the app', () => {
  const programs = code.split('\n').filter((line) => line.includes('.Path.StartsWith('))
  expect(programs).toHaveLength(2)
  for (const line of programs) expect(line).toContain("$$_.ProcessId -ne '$pid'")
  expect(code.indexOf('${GetProcessInfo} 0 $pid ')).toBeGreaterThan(-1)
  expect(code.indexOf('${GetProcessInfo} 0 $pid ')).toBeLessThan(code.indexOf(programs[0]))
})

it('takes a helper for a helper, and anything else of the app for the app that runs', () => {
  const index = readFileSync(join(__dirname, '../../src/main/index.ts'), 'utf8')
  const helper = /script: join\(__dirname, '([^']+)'\)/.exec(index)?.[1]
  expect(helper).toBeTruthy()
  expect(code).toContain(`$$_.CommandLine -notlike '*\\${helper}*'`)
  // Turned round, or without the folder, it would end the app without electron-builder's question.
  expect(code).toMatch(
    /\{ exit 0 \} else \{ exit 1 \}"`\s+Pop \$R9\s+\$\{endif\}\s+\$\{if\} \$R9 != 1\s+!insertmacro _CHECK_APP_RUNNING\s+\$\{endif\}/
  )
  const folder = code.indexOf('SetEnvironmentVariable(t "DM_APP_FOLDER", t "$INSTDIR")')
  expect(folder).toBeGreaterThan(-1)
  expect(folder).toBeLessThan(code.indexOf('$$env:DM_APP_FOLDER'))
})

it('keeps the look of electron-builder, with its question to close the app, and comes after it', () => {
  const hook = code.slice(code.indexOf('!macro customCheckAppRunning'))
  const look = hook.indexOf('!insertmacro _CHECK_APP_RUNNING')
  expect(look).toBeGreaterThan(hook.indexOf('!insertmacro IS_POWERSHELL_AVAILABLE'))
  expect(look).toBeGreaterThan(-1)
  expect(look).toBeLessThan(hook.indexOf('!insertmacro holdLauncher'))
  const include = template('include/allowOnlyOneInstallerInstance.nsh')
  expect(include).toContain('!insertmacro customCheckAppRunning')
  expect(include).toContain('!macro _CHECK_APP_RUNNING')
})

it('runs in the installer before the old version is uninstalled', () => {
  // The uninstaller of the version before may be one that overlooks a helper.
  const section = template('installSection.nsh')
  const look = section.indexOf('!insertmacro CHECK_APP_RUNNING')
  expect(look).toBeGreaterThan(-1)
  expect(look).toBeLessThan(section.indexOf('!insertmacro uninstallOldVersion'))
})

it('runs in the uninstaller after its question', () => {
  const start = template('uninstaller.nsh')
  const question = start.indexOf('$(areYouSureToUninstall)')
  expect(question).toBeGreaterThan(-1)
  expect(start.indexOf('call un.checkAppRunning', question)).toBeGreaterThan(question)
  expect(start.slice(0, question)).toMatch(/\$\{If\} \$\{Silent\}\s+call un\.checkAppRunning/)
})
