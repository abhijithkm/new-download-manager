import type { UpdateStatus } from '../../shared/types'

/** The part of electron-updater's autoUpdater this app uses. */
export interface UpdateBackend {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: string, cb: (...args: never[]) => void): unknown
}

export interface Updater {
  status(): UpdateStatus
  /** On: check on a timer, download in the background, install when the app quits. Off: nothing without a click. */
  setAutomatic(on: boolean): void
  /** Never rejects; the outcome is in status(). */
  check(): Promise<void>
  /** Downloads an update a check has found. Never rejects. */
  download(): Promise<void>
  /** Quits, installs and starts the app again. Does nothing unless an update is ready. */
  install(): void
  /**
   * From now on an update is not installed when the app quits. For the quit that follows
   * the app's own shut-down of Windows. The update stays ready and is found at the next start.
   */
  holdInstall(): void
  /**
   * Whether the back end installs the update by itself when the app quits now: one is
   * ready, updates are automatic, and the install is not held back.
   */
  installsOnQuit(): boolean
  onStatus(cb: (status: UpdateStatus) => void): () => void
  stop(): void
}

const FIRST_CHECK_MS = 10_000
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000
const NOT_INSTALLED = 'Updates work in the installed app'
const NO_INTERNET =
  /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_CONNECTION|ENOTFOUND|ENETUNREACH|EAI_AGAIN/i

function reasonFor(err: unknown, downloading: boolean): string {
  const text = err instanceof Error ? err.message : String(err)
  if (/checksum mismatch/i.test(text)) {
    return 'The downloaded update did not match its checksum and was not installed'
  }
  if (NO_INTERNET.test(text)) return 'No internet connection'
  return downloading ? 'Could not download the update' : 'Could not check for updates'
}

function versionOf(info: unknown): string | null {
  const version = (info as { version?: unknown } | null)?.version
  return typeof version === 'string' ? version : null
}

/**
 * Follows the app's releases through the back end (electron-updater in the
 * installed app, null otherwise) and keeps one plain status for the window.
 * Once an update is ready, nothing takes that away.
 */
export function createUpdater(deps: {
  backend: UpdateBackend | null
  currentVersion: string
  automatic: boolean
  now: () => Date
  /** Called just before the app is told to quit and install. */
  beforeInstall?: () => void
  firstCheckMs?: number
  everyMs?: number
}): Updater {
  const { backend } = deps
  const listeners = new Set<(status: UpdateStatus) => void>()
  let automatic = deps.automatic
  let held = false
  let firstTimer: ReturnType<typeof setTimeout> | null = null
  let everyTimer: ReturnType<typeof setInterval> | null = null
  let current: UpdateStatus = {
    state: backend ? 'idle' : 'off',
    currentVersion: deps.currentVersion,
    newVersion: null,
    percent: null,
    message: backend ? null : NOT_INSTALLED,
    checkedAt: null
  }

  function set(patch: Partial<UpdateStatus>): void {
    const next = { ...current, ...patch }
    const same = (Object.keys(next) as (keyof UpdateStatus)[]).every((k) => next[k] === current[k])
    if (same) return
    current = next
    for (const cb of [...listeners]) cb({ ...current })
  }

  function fail(err: unknown): void {
    if (current.state === 'ready') return
    set({
      state: 'failed',
      message: reasonFor(err, current.state === 'downloading'),
      newVersion: null,
      percent: null
    })
  }

  async function check(): Promise<void> {
    if (!backend) return
    if (['checking', 'downloading', 'ready'].includes(current.state)) return
    set({ state: 'checking', message: null })
    try {
      await backend.checkForUpdates()
      // The back end reports what it found through its events. If none came, nothing is newer.
      if (current.state === 'checking') {
        set({ state: 'idle', checkedAt: deps.now().toISOString() })
      }
    } catch (err) {
      if (current.state === 'checking') fail(err)
    }
  }

  async function download(): Promise<void> {
    if (!backend || current.state !== 'available') return
    set({ state: 'downloading', percent: 0, message: null })
    try {
      await backend.downloadUpdate()
    } catch (err) {
      fail(err)
    }
  }

  function stopTimers(): void {
    if (firstTimer) clearTimeout(firstTimer)
    if (everyTimer) clearInterval(everyTimer)
    firstTimer = null
    everyTimer = null
  }

  function startTimers(): void {
    stopTimers()
    firstTimer = setTimeout(() => void check(), deps.firstCheckMs ?? FIRST_CHECK_MS)
    everyTimer = setInterval(() => void check(), deps.everyMs ?? CHECK_EVERY_MS)
    firstTimer.unref?.()
    everyTimer.unref?.()
  }

  function apply(): void {
    if (!backend) return
    backend.autoDownload = automatic
    // The back end asks this again at the moment the app quits.
    backend.autoInstallOnAppQuit = automatic && !held
    if (automatic) startTimers()
    else stopTimers()
  }

  if (backend) {
    backend.on('checking-for-update', () => {
      if (current.state === 'idle' || current.state === 'failed' || current.state === 'available') {
        set({ state: 'checking', message: null })
      }
    })
    backend.on('update-available', (...args: unknown[]) => {
      if (current.state === 'ready' || current.state === 'downloading') return
      const newVersion = versionOf(args[0])
      // In automatic mode the back end starts the download by itself.
      if (automatic) set({ state: 'downloading', newVersion, percent: 0, message: null })
      else set({ state: 'available', newVersion, percent: null, message: null })
    })
    backend.on('update-not-available', () => {
      if (current.state === 'ready' || current.state === 'downloading') return
      set({
        state: 'idle',
        newVersion: null,
        percent: null,
        message: null,
        checkedAt: deps.now().toISOString()
      })
    })
    backend.on('download-progress', (...args: unknown[]) => {
      if (current.state !== 'downloading') return
      const percent = Number((args[0] as { percent?: unknown } | null)?.percent)
      if (Number.isFinite(percent))
        set({ percent: Math.max(0, Math.min(100, Math.floor(percent))) })
    })
    backend.on('update-downloaded', (...args: unknown[]) => {
      set({
        state: 'ready',
        newVersion: versionOf(args[0]) ?? current.newVersion,
        percent: null,
        message: null
      })
    })
    backend.on('error', (...args: unknown[]) => fail(args[0]))
    apply()
  }

  return {
    status: () => ({ ...current }),

    setAutomatic(on) {
      automatic = on
      apply()
      if (on) void download()
    },

    check,
    download,

    install() {
      if (!backend || current.state !== 'ready') return
      deps.beforeInstall?.()
      backend.quitAndInstall(true, true)
    },

    holdInstall() {
      held = true
      if (backend) backend.autoInstallOnAppQuit = false
    },

    installsOnQuit: () => backend !== null && current.state === 'ready' && automatic && !held,

    onStatus(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },

    stop: stopTimers
  }
}
