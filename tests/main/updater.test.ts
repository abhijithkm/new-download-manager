import { createUpdater, type UpdateBackend, type Updater } from '../../src/main/updates/updater'
import type { UpdateStatus } from '../../src/shared/types'

const TEN_SECONDS = 10_000
const SIX_HOURS = 6 * 60 * 60 * 1000
const NOW = '2026-12-22T10:00:00.000Z'

type Handler = (...args: unknown[]) => void

interface Fake {
  backend: UpdateBackend
  /** 'check', 'download', 'install:true:true', in order. */
  calls: string[]
  fire(event: string, ...args: unknown[]): void
  /** The next check or download rejects with this. */
  failNext(err: Error): void
}

/** Stands in for electron-updater's autoUpdater: records calls, and the test fires its events. */
function fakeBackend(): Fake {
  const handlers = new Map<string, Handler[]>()
  const calls: string[] = []
  let failure: Error | null = null
  function maybeFail(): void {
    const err = failure
    failure = null
    if (err) throw err
  }
  const backend: UpdateBackend = {
    // electron-updater's own defaults, so the test shows the updater sets them.
    autoDownload: true,
    autoInstallOnAppQuit: true,
    async checkForUpdates() {
      calls.push('check')
      maybeFail()
      return null
    },
    async downloadUpdate() {
      calls.push('download')
      maybeFail()
      return []
    },
    quitAndInstall(isSilent, isForceRunAfter) {
      calls.push(`install:${isSilent}:${isForceRunAfter}`)
    },
    on(event, cb) {
      handlers.set(event, [...(handlers.get(event) ?? []), cb as Handler])
      return backend
    }
  }
  return {
    backend,
    calls,
    fire: (event, ...args) => (handlers.get(event) ?? []).forEach((cb) => cb(...args)),
    failNext: (err) => void (failure = err)
  }
}

function make(
  automatic: boolean,
  over: { beforeInstall?: () => void } = {}
): { fake: Fake; updater: Updater; seen: UpdateStatus[] } {
  const fake = fakeBackend()
  const updater = createUpdater({
    backend: fake.backend,
    currentVersion: '0.2.0',
    automatic,
    now: () => new Date(NOW),
    ...over
  })
  const seen: UpdateStatus[] = []
  updater.onStatus((s) => seen.push(s))
  return { fake, updater, seen }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a copy that was not installed', () => {
  it('has no updates and says why', async () => {
    const updater = createUpdater({
      backend: null,
      currentVersion: '0.2.0',
      automatic: true,
      now: () => new Date(NOW)
    })
    expect(updater.status()).toEqual({
      state: 'off',
      currentVersion: '0.2.0',
      newVersion: null,
      percent: null,
      message: 'Updates work in the installed app',
      checkedAt: null
    })
    await updater.check()
    await updater.download()
    updater.install()
    updater.setAutomatic(false)
    vi.advanceTimersByTime(SIX_HOURS)
    expect(updater.status().state).toBe('off')
  })
})

describe('automatic', () => {
  it('lets the back end download and install on quit, and starts idle', () => {
    const { fake, updater } = make(true)
    expect(fake.backend.autoDownload).toBe(true)
    expect(fake.backend.autoInstallOnAppQuit).toBe(true)
    expect(updater.status()).toEqual({
      state: 'idle',
      currentVersion: '0.2.0',
      newVersion: null,
      percent: null,
      message: null,
      checkedAt: null
    })
  })

  it('checks 10 seconds after the start and then every 6 hours', async () => {
    const { fake } = make(true)
    await vi.advanceTimersByTimeAsync(TEN_SECONDS - 1)
    expect(fake.calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.calls).toEqual(['check'])
    fake.fire('update-not-available', { version: '0.2.0' })
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(fake.calls).toEqual(['check', 'check'])
  })

  it('goes from found to downloading to ready, telling listeners each step', () => {
    const { fake, updater, seen } = make(true)
    fake.fire('checking-for-update')
    fake.fire('update-available', { version: '0.3.0' })
    expect(updater.status()).toMatchObject({
      state: 'downloading',
      newVersion: '0.3.0',
      percent: 0
    })
    fake.fire('download-progress', { percent: 41.7 })
    expect(updater.status().percent).toBe(41)
    fake.fire('update-downloaded', { version: '0.3.0' })
    expect(updater.status()).toMatchObject({ state: 'ready', newVersion: '0.3.0', percent: null })
    expect(seen.map((s) => s.state)).toEqual(['checking', 'downloading', 'downloading', 'ready'])
    // The back end downloads by itself in this mode; nobody asks it to.
    expect(fake.calls).not.toContain('download')
  })

  it('checks no more by itself once an update is downloading or ready', async () => {
    const { fake } = make(true)
    await vi.advanceTimersByTimeAsync(TEN_SECONDS)
    fake.fire('update-available', { version: '0.3.0' })
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    fake.fire('update-downloaded', { version: '0.3.0' })
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 3)
    expect(fake.calls).toEqual(['check'])
  })

  it('stops checking by itself when switched off, and stop() ends it too', async () => {
    const a = make(true)
    a.updater.setAutomatic(false)
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 2)
    expect(a.fake.calls).toEqual([])
    expect(a.fake.backend.autoDownload).toBe(false)
    expect(a.fake.backend.autoInstallOnAppQuit).toBe(false)

    const b = make(true)
    b.updater.stop()
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 2)
    expect(b.fake.calls).toEqual([])
  })
})

describe('not automatic', () => {
  it('downloads and installs nothing by itself, and checks only when asked', async () => {
    const { fake, updater } = make(false)
    expect(fake.backend.autoDownload).toBe(false)
    expect(fake.backend.autoInstallOnAppQuit).toBe(false)
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 2)
    expect(fake.calls).toEqual([])

    await updater.check()
    fake.fire('checking-for-update')
    fake.fire('update-available', { version: '0.3.0' })
    expect(updater.status()).toMatchObject({
      state: 'available',
      newVersion: '0.3.0',
      percent: null
    })
    expect(fake.calls).toEqual(['check'])
  })

  it('downloads when asked, once', async () => {
    const { fake, updater } = make(false)
    await updater.download()
    expect(fake.calls).toEqual([])

    fake.fire('update-available', { version: '0.3.0' })
    await updater.download()
    expect(updater.status()).toMatchObject({ state: 'downloading', percent: 0 })
    await updater.download()
    expect(fake.calls).toEqual(['download'])
  })

  it('starts the download when switched to automatic with an update waiting', async () => {
    const { fake, updater } = make(false)
    fake.fire('update-available', { version: '0.3.0' })
    updater.setAutomatic(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.calls).toEqual(['download'])
    expect(fake.backend.autoInstallOnAppQuit).toBe(true)
  })
})

describe('checking', () => {
  it('records when a check found nothing newer', () => {
    const { fake, updater } = make(true)
    fake.fire('checking-for-update')
    fake.fire('update-not-available', { version: '0.2.0' })
    expect(updater.status()).toMatchObject({ state: 'idle', newVersion: null, checkedAt: NOW })
  })

  it('does not start a second check while one is running', async () => {
    const { fake, updater } = make(false)
    await updater.check()
    fake.fire('checking-for-update')
    await updater.check()
    expect(fake.calls).toEqual(['check'])
  })

  it('never rejects, and shows a failed check', async () => {
    const { fake, updater } = make(false)
    fake.failNext(new Error('HttpError: 503'))
    await expect(updater.check()).resolves.toBeUndefined()
    expect(updater.status()).toMatchObject({
      state: 'failed',
      message: 'Could not check for updates'
    })
    // A later check may succeed.
    await updater.check()
    expect(fake.calls).toEqual(['check', 'check'])
  })
})

describe('when something goes wrong', () => {
  it.each<[string, string]>([
    ['HttpError: 404', 'Could not check for updates'],
    ['net::ERR_INTERNET_DISCONNECTED', 'No internet connection'],
    ['getaddrinfo ENOTFOUND github.com', 'No internet connection'],
    ['net::ERR_NAME_NOT_RESOLVED', 'No internet connection']
  ])('an error "%s" while checking reads "%s"', (text, message) => {
    const { fake, updater } = make(true)
    fake.fire('checking-for-update')
    fake.fire('error', new Error(text))
    expect(updater.status()).toMatchObject({ state: 'failed', message, newVersion: null })
  })

  it('an error while downloading says the download failed', () => {
    const { fake, updater } = make(true)
    fake.fire('update-available', { version: '0.3.0' })
    fake.fire('error', new Error('socket hang up'))
    expect(updater.status()).toMatchObject({
      state: 'failed',
      message: 'Could not download the update'
    })
  })

  it('a file that does not match its checksum is not installed, and it says so', () => {
    const { fake, updater } = make(true)
    fake.fire('update-available', { version: '0.3.0' })
    fake.fire('error', new Error('sha512 checksum mismatch, expected abc, got def'))
    expect(updater.status()).toMatchObject({
      state: 'failed',
      message: 'The downloaded update did not match its checksum and was not installed'
    })
    updater.install()
    expect(fake.calls).toEqual([])
  })

  // Review Focus: a check that fails after an update is already downloaded.
  it('an error after an update is ready leaves it ready', () => {
    const { fake, updater } = make(true)
    fake.fire('update-available', { version: '0.3.0' })
    fake.fire('update-downloaded', { version: '0.3.0' })
    fake.fire('checking-for-update')
    fake.fire('error', new Error('net::ERR_INTERNET_DISCONNECTED'))
    fake.fire('update-not-available', { version: '0.2.0' })
    expect(updater.status()).toMatchObject({ state: 'ready', newVersion: '0.3.0' })
  })

  it('a failed download asked for by hand does not reject', async () => {
    const { fake, updater } = make(false)
    fake.fire('update-available', { version: '0.3.0' })
    fake.failNext(new Error('socket hang up'))
    await expect(updater.download()).resolves.toBeUndefined()
    expect(updater.status()).toMatchObject({
      state: 'failed',
      message: 'Could not download the update'
    })
  })
})

describe('installing', () => {
  it('does nothing before an update is ready', () => {
    const { fake, updater } = make(true)
    updater.install()
    fake.fire('update-available', { version: '0.3.0' })
    updater.install()
    expect(fake.calls).toEqual([])
  })

  it('tells the app first, then installs silently and starts the app again', () => {
    const order: string[] = []
    const { fake, updater } = make(true, { beforeInstall: () => order.push('before') })
    fake.fire('update-available', { version: '0.3.0' })
    fake.fire('update-downloaded', { version: '0.3.0' })
    updater.install()
    expect(order).toEqual(['before'])
    expect(fake.calls).toEqual(['install:true:true'])
  })
})

describe('holding an install back', () => {
  it('keeps a ready update from installing when the app quits, and it stays ready', () => {
    const { fake, updater } = make(true)
    fake.fire('update-downloaded', { version: '0.3.0' })
    expect(fake.backend.autoInstallOnAppQuit).toBe(true)

    updater.holdInstall()
    expect(fake.backend.autoInstallOnAppQuit).toBe(false)
    expect(updater.status()).toMatchObject({ state: 'ready', newVersion: '0.3.0' })
  })

  it('stays held when the setting is applied again', () => {
    const { fake, updater } = make(true)
    updater.holdInstall()
    updater.setAutomatic(true)
    expect(fake.backend.autoInstallOnAppQuit).toBe(false)
  })
})

describe('whether an install follows when the app quits', () => {
  it('does once an update is ready, while updates are automatic', () => {
    const { fake, updater } = make(true)
    expect(updater.installsOnQuit()).toBe(false)
    fake.fire('update-available', { version: '0.3.0' })
    expect(updater.installsOnQuit()).toBe(false)
    fake.fire('update-downloaded', { version: '0.3.0' })
    expect(updater.installsOnQuit()).toBe(true)
  })

  it('does not while updates are not automatic, and does once they are switched on', () => {
    const { fake, updater } = make(false)
    fake.fire('update-downloaded', { version: '0.3.0' })
    expect(updater.installsOnQuit()).toBe(false)
    updater.setAutomatic(true)
    expect(updater.installsOnQuit()).toBe(true)
  })

  it('does not once the install is held back', () => {
    const { fake, updater } = make(true)
    fake.fire('update-downloaded', { version: '0.3.0' })
    updater.holdInstall()
    expect(updater.installsOnQuit()).toBe(false)
  })

  it('never does in a copy that was not installed', () => {
    const updater = createUpdater({
      backend: null,
      currentVersion: '0.2.0',
      automatic: true,
      now: () => new Date(NOW)
    })
    expect(updater.installsOnQuit()).toBe(false)
  })
})

it('stops telling a listener that asked to stop', () => {
  const { fake, updater } = make(true)
  const cb = vi.fn()
  const off = updater.onStatus(cb)
  off()
  fake.fire('checking-for-update')
  expect(cb).not.toHaveBeenCalled()
})
