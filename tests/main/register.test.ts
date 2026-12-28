import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createRegistration,
  createRelayHold,
  hostManifestText,
  launcherText,
  REGISTRY_KEYS,
  UPDATING_FILE,
  type Registration
} from '../../src/main/capture/register'
import { EXTENSION_ORIGIN } from '../../src/shared/capture'

const DIR = 'C:\\Users\\me\\AppData\\Roaming\\otter-download-manager\\browser-link'
const PATHS = {
  exe: 'C:\\Apps\\dm\\download-manager.exe',
  script: 'C:\\Apps\\dm\\resources\\app.asar\\out\\main\\native-host.js',
  linkFile: 'C:\\Users\\me\\AppData\\Roaming\\otter-download-manager\\browser-link\\link.json'
}
const BAT = `${DIR}\\host.bat`
const MANIFEST = `${DIR}\\com.abhijithkm.download_manager.json`
const CHROME =
  'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.abhijithkm.download_manager'
const EDGE =
  'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.abhijithkm.download_manager'
const BRAVE =
  'HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\com.abhijithkm.download_manager'

type Reg = (args: string[]) => { ok: boolean; out: string } | Promise<{ ok: boolean; out: string }>

interface Rig {
  registration: Registration
  /** What was done, in order: 'mkdir <path>', 'write <path>', 'reg <first argument> <key>'. */
  log: string[]
  files: Map<string, string>
  /** The arguments of every call of reg. */
  calls: string[][]
}

function rig(reg: Reg = () => ({ ok: true, out: '' }), failWrite = false, readOnly = false): Rig {
  const r: Rig = {
    registration: undefined as unknown as Registration,
    log: [],
    files: new Map(),
    calls: []
  }
  r.registration = createRegistration({
    dir: DIR,
    ...PATHS,
    readOnly,
    mkdir: async (path) => void r.log.push(`mkdir ${path}`),
    writeFile: async (path, text) => {
      if (failWrite) throw new Error('EACCES')
      r.log.push(`write ${path}`)
      r.files.set(path, text)
    },
    reg: async (args) => {
      r.log.push(`reg ${args[0]} ${args[1]}`)
      r.calls.push(args)
      return reg(args)
    }
  })
  return r
}

/** What "reg query <key> /ve" prints for a key whose default value is this. */
function queried(key: string, value: string, label = '(Default)'): string {
  return `\r\n${key.replace('HKCU', 'HKEY_CURRENT_USER')}\r\n    ${label}    REG_SZ    ${value}\r\n\r\n`
}

describe('the registry keys', () => {
  it('are the three browsers own, under the current user', () => {
    expect(REGISTRY_KEYS).toEqual({ chrome: CHROME, edge: EDGE, brave: BRAVE })
  })
})

describe('launcherText', () => {
  it('is the five lines that start the relay, with line ends a batch file wants', () => {
    expect(launcherText(PATHS)).toBe(
      '@echo off\r\n' +
        'if exist "%~dp0updating" exit /b 0\r\n' +
        'chcp 65001 >nul 2>&1\r\n' +
        'set ELECTRON_RUN_AS_NODE=1\r\n' +
        '"C:\\Apps\\dm\\download-manager.exe" "C:\\Apps\\dm\\resources\\app.asar\\out\\main\\native-host.js" "--link=C:\\Users\\me\\AppData\\Roaming\\otter-download-manager\\browser-link\\link.json" %*\r\n'
    )
  })

  it('doubles every percent sign in a path, and only there', () => {
    const text = launcherText({
      exe: 'C:\\100%\\dm.exe',
      script: 'C:\\100%\\50%off\\native-host.js',
      linkFile: 'C:\\Users\\%me%\\link.json'
    })
    expect(text).toContain(
      '"C:\\100%%\\dm.exe" "C:\\100%%\\50%%off\\native-host.js" "--link=C:\\Users\\%%me%%\\link.json" %*\r\n'
    )
  })

  it('keeps letters outside ASCII as they are', () => {
    expect(launcherText({ ...PATHS, exe: 'C:\\Programme\\Größe\\dm.exe' })).toContain(
      '"C:\\Programme\\Größe\\dm.exe"'
    )
  })
})

// The real thing: the launcher as cmd.exe runs it for a browser, with a batch file that
// stands in for the app's exe and writes down how it was started.
describe.runIf(process.platform === 'win32')('the launcher, run by cmd.exe', () => {
  let dir: string
  let bat: string
  let ran: string

  /** Runs the launcher the way a browser does: its path in quotes, then what the browser adds. */
  function run(): Promise<{ code: number; out: string }> {
    return new Promise((resolve) => {
      const child = spawn(
        'cmd.exe',
        ['/d', '/c', `""${bat}" chrome-extension://abc/ --parent-window=0"`],
        { windowsVerbatimArguments: true, windowsHide: true }
      )
      let out = ''
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()))
      child.stderr.on('data', (chunk: Buffer) => (out += chunk.toString()))
      child.on('close', (code) => resolve({ code: code ?? -1, out }))
    })
  }

  beforeEach(() => {
    // A folder as awkward as a profile folder can be: a space, brackets and a percent sign.
    dir = mkdtempSync(join(tmpdir(), 'dm (x86) 100% launcher-'))
    bat = join(dir, 'host.bat')
    ran = join(dir, 'ran.txt')
    const exe = join(dir, 'stand-in.cmd')
    writeFileSync(
      exe,
      ['@echo off', '>"%~dp0ran.txt" echo %ELECTRON_RUN_AS_NODE% %*', 'exit /b 7', ''].join('\r\n')
    )
    writeFileSync(
      bat,
      launcherText({ exe, script: join(dir, 'native-host.js'), linkFile: join(dir, 'link.json') })
    )
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('starts the exe as plain Node on the relay script, passes on what the browser adds, and prints nothing', async () => {
    const result = await run()
    expect(result).toEqual({ code: 7, out: '' })
    expect(readFileSync(ran, 'utf8').trim()).toBe(
      `1 "${join(dir, 'native-host.js')}" "--link=${join(dir, 'link.json')}" chrome-extension://abc/ --parent-window=0`
    )
  })

  it('starts nothing, and prints nothing, while the relays are held back', async () => {
    createRelayHold(dir).hold()
    expect(await run()).toEqual({ code: 0, out: '' })
    expect(existsSync(ran)).toBe(false)
  })

  it('starts the relay again once they are let go', async () => {
    const relays = createRelayHold(dir)
    relays.hold()
    await run()
    relays.release()
    expect((await run()).code).toBe(7)
    expect(existsSync(ran)).toBe(true)
  })
})

describe('holding the relays back', () => {
  const MINUTE = 60_000
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dm-hold-'))
  })

  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  it('hold() puts the "updating" file into the link folder, and makes the folder when it is not there', () => {
    const folder = join(dir, 'browser-link')
    createRelayHold(folder).hold()
    expect(existsSync(join(folder, UPDATING_FILE))).toBe(true)
  })

  it('hold() says nothing when the folder cannot be made', () => {
    writeFileSync(join(dir, 'in-the-way'), '')
    expect(() => createRelayHold(join(dir, 'in-the-way', 'browser-link')).hold()).not.toThrow()
  })

  it('release() takes the file away again, and leaves the rest of the folder', () => {
    writeFileSync(join(dir, 'host.bat'), 'the launcher')
    const relays = createRelayHold(dir)
    relays.hold()
    relays.release()
    expect(existsSync(join(dir, UPDATING_FILE))).toBe(false)
    expect(readFileSync(join(dir, 'host.bat'), 'utf8')).toBe('the launcher')
  })

  it('release() takes away a file an earlier run of the app left', () => {
    createRelayHold(dir).hold()
    createRelayHold(dir).release()
    expect(existsSync(join(dir, UPDATING_FILE))).toBe(false)
  })

  it('release() says nothing when nothing was held, not even a folder', () => {
    expect(() => createRelayHold(join(dir, 'never-made')).release()).not.toThrow()
  })

  // An installer that started ends the app within seconds. An app that still runs a
  // minute later was not replaced, and the browsers must be able to link again.
  it('a hold with a time limit lets go by itself when the app still runs after it', () => {
    vi.useFakeTimers()
    createRelayHold(dir).hold(MINUTE)
    vi.advanceTimersByTime(MINUTE - 1)
    expect(existsSync(join(dir, UPDATING_FILE))).toBe(true)
    vi.advanceTimersByTime(1)
    expect(existsSync(join(dir, UPDATING_FILE))).toBe(false)
  })

  it('a hold without a time limit stays', () => {
    vi.useFakeTimers()
    createRelayHold(dir).hold()
    vi.advanceTimersByTime(60 * MINUTE)
    expect(existsSync(join(dir, UPDATING_FILE))).toBe(true)
  })

  it('a later hold without a time limit takes the limit off', () => {
    vi.useFakeTimers()
    const relays = createRelayHold(dir)
    relays.hold(MINUTE)
    relays.hold()
    vi.advanceTimersByTime(MINUTE)
    expect(existsSync(join(dir, UPDATING_FILE))).toBe(true)
  })

  it('a release ends the time limit of the hold before it', () => {
    vi.useFakeTimers()
    const relays = createRelayHold(dir)
    relays.hold(MINUTE)
    relays.release()
    relays.hold()
    vi.advanceTimersByTime(MINUTE)
    expect(existsSync(join(dir, UPDATING_FILE))).toBe(true)
  })
})

describe('hostManifestText', () => {
  it('names the launcher next to it and lets only the extension in', () => {
    expect(JSON.parse(hostManifestText())).toEqual({
      name: 'com.abhijithkm.download_manager',
      description: 'Otter Download Manager browser link',
      path: 'host.bat',
      type: 'stdio',
      allowed_origins: [EXTENSION_ORIGIN]
    })
  })
})

describe('writeFiles()', () => {
  it('writes the launcher and the manifest into the link folder, and touches no registry', async () => {
    const r = rig()
    await r.registration.writeFiles()
    expect(r.log).toEqual([`mkdir ${DIR}`, `write ${BAT}`, `write ${MANIFEST}`])
    expect(r.files.get(BAT)).toBe(launcherText(PATHS))
    expect(r.files.get(MANIFEST)).toBe(hostManifestText())
    expect(r.calls).toEqual([])
  })
})

describe('repair()', () => {
  it('writes the files, then the three values, Chrome, Edge and Brave in that order', async () => {
    const r = rig()
    await r.registration.repair()
    expect(r.log).toEqual([
      `mkdir ${DIR}`,
      `write ${BAT}`,
      `write ${MANIFEST}`,
      `reg add ${CHROME}`,
      `reg add ${EDGE}`,
      `reg add ${BRAVE}`
    ])
    expect(r.calls).toEqual([
      ['add', CHROME, '/ve', '/t', 'REG_SZ', '/d', MANIFEST, '/f'],
      ['add', EDGE, '/ve', '/t', 'REG_SZ', '/d', MANIFEST, '/f'],
      ['add', BRAVE, '/ve', '/t', 'REG_SZ', '/d', MANIFEST, '/f']
    ])
  })

  it('still writes the other two when one fails, and says which one', async () => {
    const r = rig((args) => ({ ok: args[1] !== EDGE, out: '' }))
    await expect(r.registration.repair()).rejects.toThrow(
      /^Could not write the browser link for Edge$/
    )
    expect(r.calls.map((args) => args[1])).toEqual([CHROME, EDGE, BRAVE])
  })

  it.each<[string, string[]]>([
    ['Chrome and Brave', [CHROME, BRAVE]],
    ['Chrome, Edge and Brave', [CHROME, EDGE, BRAVE]]
  ])('names every browser it failed for: %s', async (names, failing) => {
    const r = rig((args) => ({ ok: !failing.includes(args[1]), out: '' }))
    await expect(r.registration.repair()).rejects.toThrow(
      new RegExp(`^Could not write the browser link for ${names}$`)
    )
  })

  it('counts a registry tool that cannot be started as a failure', async () => {
    const r = rig((args) => {
      if (args[1] === BRAVE) throw new Error('spawn reg.exe ENOENT')
      return { ok: true, out: '' }
    })
    await expect(r.registration.repair()).rejects.toThrow(
      /^Could not write the browser link for Brave$/
    )
  })

  it('is refused, with the reason, in a copy that only reads: no file is written and no key', async () => {
    const r = rig(undefined, false, true)
    await expect(r.registration.repair()).rejects.toThrow(
      'Only the installed app can repair the browser link'
    )
    expect(r.log).toEqual([])
  })

  it('points no browser at files that could not be written', async () => {
    const r = rig(undefined, true)
    await expect(r.registration.repair()).rejects.toThrow()
    expect(r.calls).toEqual([])
  })
})

describe('registered()', () => {
  it('asks for the value of each key', async () => {
    const r = rig()
    await r.registration.registered()
    expect(r.calls).toEqual([
      ['query', CHROME, '/ve'],
      ['query', EDGE, '/ve'],
      ['query', BRAVE, '/ve']
    ])
    expect(r.log.filter((entry) => !entry.startsWith('reg query'))).toEqual([])
  })

  it("is true for a key that points at this copy's manifest", async () => {
    const r = rig((args) => ({ ok: true, out: queried(args[1], MANIFEST) }))
    expect(await r.registration.registered()).toEqual({ chrome: true, edge: true, brave: true })
  })

  it('tells the browsers apart', async () => {
    const r = rig((args) => {
      if (args[1] === CHROME) return { ok: true, out: queried(CHROME, MANIFEST) }
      if (args[1] === EDGE) return { ok: true, out: queried(EDGE, 'D:\\other\\host.json') }
      return {
        ok: false,
        out: 'ERROR: The system was unable to find the specified registry key or value.'
      }
    })
    expect(await r.registration.registered()).toEqual({ chrome: true, edge: false, brave: false })
  })

  it.each<[string, string, boolean]>([
    ['the same path in other capitals', queried(CHROME, MANIFEST.toUpperCase()), true],
    ['a label in another language', queried(CHROME, MANIFEST, '(Standard)'), true],
    ['a label of several words', queried(CHROME, MANIFEST, '(Par défaut)'), true],
    [
      'another copy of the app',
      queried(CHROME, 'D:\\old\\com.abhijithkm.download_manager.json'),
      false
    ],
    ['a longer path that starts the same', queried(CHROME, MANIFEST + '.bak'), false],
    ['a value that is not set', queried(CHROME, '(value not set)'), false],
    ['nothing at all', '', false]
  ])('reads %s', async (_name, out, want) => {
    const r = rig(() => ({ ok: true, out }))
    expect((await r.registration.registered()).chrome).toBe(want)
  })

  it('is false when the registry tool cannot be started', async () => {
    const r = rig(() => {
      throw new Error('spawn reg.exe ENOENT')
    })
    expect(await r.registration.registered()).toEqual({ chrome: false, edge: false, brave: false })
  })
})

describe('a copy that only reads', () => {
  it('still writes its own files and reads the keys, and never asks reg to change one', async () => {
    const r = rig((args) => ({ ok: true, out: queried(args[1], MANIFEST) }), false, true)
    await r.registration.writeFiles()
    expect([...r.files.keys()]).toEqual([BAT, MANIFEST])
    expect(await r.registration.registered()).toEqual({ chrome: true, edge: true, brave: true })
    await r.registration.repair().catch(() => undefined)
    expect(r.calls.map((args) => args[0])).toEqual(['query', 'query', 'query'])
  })
})
