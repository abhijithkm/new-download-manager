import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, win32 } from 'node:path'
import {
  BROWSER_LABELS,
  EXTENSION_ORIGIN,
  HOST_NAME,
  LINKED_BROWSERS,
  type LinkedBrowser
} from '../../shared/capture'
import { APP_NAME } from '../../shared/name'

/**
 * How a browser finds the relay: a value in the registry names a manifest file, and
 * the manifest names the launcher next to it. All of it belongs to the current user.
 */
export const REGISTRY_KEYS: Record<LinkedBrowser, string> = {
  chrome: `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
  edge: `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${HOST_NAME}`,
  brave: `HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\${HOST_NAME}`
}

export const LAUNCHER_FILE = 'host.bat'
const MANIFEST_FILE = `${HOST_NAME}.json`
/**
 * While a file of this name lies next to the launcher, the launcher starts no relay.
 * The app puts it there before an installer replaces the app's files, and takes it away
 * when it starts: a relay is the app's own exe, and a browser would start one again
 * within seconds of the installer ending it, in the middle of the files being replaced.
 */
export const UPDATING_FILE = 'updating'

/** Keeps the launcher from starting relays while an installer replaces the app's files. */
export interface RelayHold {
  /**
   * Right before an installer takes over. With a time limit the hold lets go by itself
   * when this copy of the app still runs after it: an installer that started ends the
   * app within seconds, so an app that is still there was not replaced. Never throws.
   */
  hold(forMs?: number): void
  /** The app has started, so whatever update there was is over. Never throws. */
  release(): void
}

export function createRelayHold(dir: string): RelayHold {
  const file = join(dir, UPDATING_FILE)
  let limit: ReturnType<typeof setTimeout> | null = null

  function endLimit(): void {
    if (limit) clearTimeout(limit)
    limit = null
  }

  function release(): void {
    endLimit()
    try {
      rmSync(file, { force: true })
    } catch {
      // It stays until the app starts the next time.
    }
  }

  return {
    hold(forMs) {
      endLimit()
      try {
        mkdirSync(dir, { recursive: true })
        writeFileSync(file, '')
      } catch {
        // The update goes on without it.
        return
      }
      if (forMs !== undefined) limit = setTimeout(release, forMs)
    },
    release
  }
}

/** In a batch file a percent sign starts a variable, also between quotes. Doubled, it is itself. */
function batchPath(path: string): string {
  return path.replaceAll('%', '%%')
}

/**
 * host.bat: starts the app's own exe as plain Node on the relay script. It prints
 * nothing itself, because the browser reads everything on its output as a message.
 * Saved as UTF-8 without a byte order mark; "chcp 65001" makes the paths read as that.
 * While the app is being updated it starts nothing; "%~dp0" is the launcher's own folder.
 */
export function launcherText(p: { exe: string; script: string; linkFile: string }): string {
  return [
    '@echo off',
    `if exist "%~dp0${UPDATING_FILE}" exit /b 0`,
    'chcp 65001 >nul 2>&1',
    'set ELECTRON_RUN_AS_NODE=1',
    `"${batchPath(p.exe)}" "${batchPath(p.script)}" "--link=${batchPath(p.linkFile)}" %*`,
    ''
  ].join('\r\n')
}

/** The native messaging host's manifest. Only the extension is let in. */
export function hostManifestText(): string {
  return JSON.stringify(
    {
      name: HOST_NAME,
      description: `${APP_NAME} browser link`,
      path: LAUNCHER_FILE,
      type: 'stdio',
      allowed_origins: [EXTENSION_ORIGIN]
    },
    null,
    2
  )
}

export interface Registration {
  /** host.bat and the host's manifest, into the link folder. Touches no registry. */
  writeFiles(): Promise<void>
  /** Whose key points at this copy's manifest. */
  registered(): Promise<Record<LinkedBrowser, boolean>>
  /**
   * writeFiles, then the three values. Rejects naming the browsers it failed for, and
   * rejects at once in a copy that only reads.
   */
  repair(): Promise<void>
}

export interface RegistrationDeps {
  /** The link folder. */
  dir: string
  exe: string
  script: string
  linkFile: string
  /** Makes a folder, and the folders above it. */
  mkdir(path: string): Promise<void>
  writeFile(path: string, text: string): Promise<void>
  /** Runs reg.exe with these arguments. */
  reg(args: string[]): Promise<{ ok: boolean; out: string }>
  /**
   * For a copy that is not the installed app: it reads the keys and never writes one,
   * so that a copy under test cannot take the browsers away from the installed app.
   */
  readOnly?: boolean
}

/** "Chrome", "Chrome and Edge", "Chrome, Edge and Brave". */
function listOf(names: string[]): string {
  if (names.length < 2) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** The default value "reg query <key> /ve" printed. Its label is in the language of Windows. */
function defaultValue(out: string): string | null {
  const line = /^\s+\(.*?\)\s+REG_SZ\s+(.*?)\s*$/m.exec(out)
  return line ? line[1] : null
}

export function createRegistration(deps: RegistrationDeps): Registration {
  const manifestPath = win32.join(deps.dir, MANIFEST_FILE)

  /** A registry tool that cannot be started has not done what was asked. */
  async function reg(args: string[]): Promise<{ ok: boolean; out: string }> {
    try {
      return await deps.reg(args)
    } catch {
      return { ok: false, out: '' }
    }
  }

  async function writeFiles(): Promise<void> {
    await deps.mkdir(deps.dir)
    await deps.writeFile(win32.join(deps.dir, LAUNCHER_FILE), launcherText(deps))
    await deps.writeFile(manifestPath, hostManifestText())
  }

  return {
    writeFiles,

    async registered() {
      const found: Record<LinkedBrowser, boolean> = { chrome: false, edge: false, brave: false }
      for (const browser of LINKED_BROWSERS) {
        const result = await reg(['query', REGISTRY_KEYS[browser], '/ve'])
        const value = result.ok ? defaultValue(result.out) : null
        // Windows paths do not tell capitals from small letters.
        found[browser] = value !== null && value.toLowerCase() === manifestPath.toLowerCase()
      }
      return found
    },

    async repair() {
      if (deps.readOnly) throw new Error('Only the installed app can repair the browser link')
      // The files first: a key must never point at a manifest that is not there.
      await writeFiles()
      const failed: string[] = []
      for (const browser of LINKED_BROWSERS) {
        const key = REGISTRY_KEYS[browser]
        const result = await reg(['add', key, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'])
        if (!result.ok) failed.push(BROWSER_LABELS[browser])
      }
      if (failed.length > 0) {
        throw new Error(`Could not write the browser link for ${listOf(failed)}`)
      }
    }
  }
}
