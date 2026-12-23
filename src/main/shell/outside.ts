import type { AddResult, StartBehaviour } from '../../shared/types'

const MAX_ADDRESS_LENGTH = 8192
const WEB_ADDRESS = /^(https?|ftp):\/\/[^/\s]/i

/**
 * The first web address among the arguments the app was started with. The
 * program itself is skipped. Only http, https and ftp count: a file path, a
 * switch or any other kind of address is never taken for a download.
 */
export function addressFrom(argv: string[]): string | null {
  for (const argument of argv.slice(1)) {
    if (argument.length <= MAX_ADDRESS_LENGTH && WEB_ADDRESS.test(argument)) return argument
  }
  return null
}

/** The few things asked of the app window here. Electron's BrowserWindow has them. */
export interface AppWindow {
  isVisible(): boolean
  isMinimized(): boolean
  minimize(): void
}

/**
 * Is the window on screen or on the taskbar? On Windows a minimised window
 * says that it is not visible, so both questions are asked.
 */
export function onScreenOrTaskbar(win: Pick<AppWindow, 'isVisible' | 'isMinimized'>): boolean {
  return win.isVisible() || win.isMinimized()
}

/**
 * Makes sure there is a taskbar button, without putting the window on screen.
 * minimize() does that for a hidden window too. The window is never shown
 * first: it would flash onto the screen before it went down to the taskbar.
 */
export function sendToTaskbar(win: Pick<AppWindow, 'isMinimized' | 'minimize'>): void {
  if (!win.isMinimized()) win.minimize()
}

/** What adding from outside the window needs from the rest of the app. */
export interface OutsideAddDeps {
  addUrl(address: string): Promise<AddResult>
  /** Adds the quality of an offer that addUrl answered with. */
  addVideo(offerId: number, format: string): Promise<AddResult>
  /** Stops a shut-down countdown that is running. */
  stopCountdown(): void
  behaviour(): StartBehaviour
  windowOnScreenOrTaskbar(): boolean
  showWindow(): void
  windowToTaskbar(): void
  /** The file name the download got, if it is in the list. */
  fileNameOf(id: number): string | undefined
  notify(title: string, body: string): void
}

/**
 * Adds a download that starts from outside the window: today an address given
 * to the exe. The window then does what Settings says.
 *
 * New work stops a shut-down countdown, and it does so at once: the row only
 * appears after the server has been asked about the file, which can take
 * longer than the countdown has left.
 */
export function createOutsideAdd(deps: OutsideAddDeps): (address: string) => void {
  return (address) => {
    deps.stopCountdown()
    void deps
      .addUrl(address)
      .then((result) => {
        // A page with a video in it: the quality that is preferred is added.
        const offer = result.ok ? undefined : result.video
        if (offer && offer.choices.length > 0) {
          return deps.addVideo(offer.id, offer.choices[offer.preferred].format)
        }
        return result
      })
      .then((result) => {
        if (!result.ok) return deps.notify('Download not added', result.message)
        announceOutside(deps, result.id, address, 'Download started')
      })
      .catch(() => deps.notify('Download not added', address))
  }
}

/**
 * A download was added from outside the window: the window does what Settings says,
 * and unless it comes forward a notification names the file under this title.
 * fallbackName is what the notification names when the row is no longer in the list.
 */
export function announceOutside(
  deps: Pick<
    OutsideAddDeps,
    | 'behaviour'
    | 'windowOnScreenOrTaskbar'
    | 'showWindow'
    | 'windowToTaskbar'
    | 'fileNameOf'
    | 'notify'
  >,
  id: number,
  fallbackName: string,
  title: string
): void {
  const action = windowAction(deps.behaviour(), deps.windowOnScreenOrTaskbar())
  if (action === 'show') return deps.showWindow()
  if (action === 'minimize') deps.windowToTaskbar()
  deps.notify(title, deps.fileNameOf(id) ?? fallbackName)
}

/** Started by Windows at sign-in: straight to the tray, no window. */
export function startsHidden(argv: string[]): boolean {
  return argv.includes('--hidden')
}

/**
 * What the window does when a download starts from outside it.
 * windowVisible: it is on screen or has a taskbar button. The two quiet
 * modes never touch such a window.
 */
export function windowAction(
  behaviour: StartBehaviour,
  windowVisible: boolean
): 'show' | 'minimize' | 'none' {
  if (behaviour === 'show') return 'show'
  if (behaviour === 'minimized' && !windowVisible) return 'minimize'
  return 'none'
}
