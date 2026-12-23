import type { IpcMain } from 'electron'
import { CHANNELS } from '../shared/api'
import type { BrowserLinkStatus } from '../shared/types'
import type { BrowserLink } from './capture/link'
import type { Registration } from './capture/register'

export interface LinkIpcDeps {
  ipcMain: Pick<IpcMain, 'handle'>
  link: Pick<BrowserLink, 'peers' | 'onChange'>
  registration: Pick<Registration, 'registered' | 'repair'>
  /** Where this copy's extension files lie: the folder to pick with "Load unpacked". */
  extensionFolder: string
  /** Opens a folder in Explorer. May reject with the reason it could not. */
  showFolder(path: string): void | Promise<void>
  /** Sends to the window, when there is one. */
  send(channel: string, payload: unknown): void
}

/**
 * What the Settings screen asks about the link to the browsers. The window
 * names nothing here: the folder and the registry keys are the app's own.
 */
export function registerLinkIpc(deps: LinkIpcDeps): void {
  const { ipcMain, link, registration, extensionFolder, showFolder, send } = deps

  async function status(): Promise<BrowserLinkStatus> {
    const registered = await registration.registered()
    // Looked at last: a browser may have come or gone while the registry was read.
    const there = new Set(link.peers().map((peer) => peer.browser))
    return {
      browsers: {
        chrome: { registered: registered.chrome, connected: there.has('chrome') },
        edge: { registered: registered.edge, connected: there.has('edge') },
        brave: { registered: registered.brave, connected: there.has('brave') }
      },
      extensionFolder
    }
  }

  /** The end of what was asked before, whether it worked or not. */
  let before: Promise<unknown> = Promise.resolve()

  /** One at a time, in the order asked: no answer is older than one given before it. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = before.then(work)
    before = mine.catch(() => undefined)
    return mine
  }

  ipcMain.handle(CHANNELS.linkStatus, () => inTurn(status))

  ipcMain.handle(CHANNELS.repairLink, () =>
    inTurn(async () => {
      await registration.repair()
      return status()
    })
  )

  ipcMain.handle(CHANNELS.showExtensionFolder, async () => {
    await showFolder(extensionFolder)
  })

  /** A read that has not begun covers every change until it ends: one is enough for a burst. */
  let waiting = false
  link.onChange(() => {
    if (waiting) return
    waiting = true
    inTurn(() => {
      waiting = false
      return status()
    })
      .then((now) => send(CHANNELS.linkChanged, now))
      // Nothing to tell: the registry could not be read, or the window is gone.
      .catch(() => undefined)
  })
}
