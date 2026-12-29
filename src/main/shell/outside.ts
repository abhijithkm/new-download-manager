import type { AddResult, OutsideTorrent, StartBehaviour } from '../../shared/types'
import { magnetHash } from '../torrent/meta'
import type { TorrentLook } from '../torrent/service'

const MAX_ADDRESS_LENGTH = 8192
/** Windows' usual limit for a path. */
const MAX_PATH_LENGTH = 260
const WEB_ADDRESS = /^(https?|ftp):\/\/[^/\s]/i
const MAGNET = /^magnet:/i
const TORRENT_FILE = /\.torrent$/i
// A path on a drive. A second colon would name a stream of the file, not the file.
// Control characters are among what this pattern keeps out.
// eslint-disable-next-line no-control-regex
const PATH_ON_A_DRIVE = /^[a-z]:\\[^:<>"|?*\u0000-\u001f\u007f]*$/i

/** The title of a notification that says why something was not added. */
export const NOT_ADDED = 'Download not added'
const NO_MAGNET = 'This magnet link cannot be used'
const NOT_ON_A_DRIVE = 'This torrent file is not on a drive of this PC'
/** With the names of the two buttons that lead to the same file. */
const PATH_TOO_LONG =
  'The path of this torrent file is too long. Use Add URL and Open a .torrent file.'

/** What the app was handed on its command line. */
export type Handover =
  | { kind: 'address' | 'magnet' | 'torrentFile'; text: string }
  /**
   * It looks like a magnet link or a torrent file, and the app cannot take it. reason is for
   * the owner.
   */
  | { kind: 'refused'; text: string; reason: string }

/** The arguments before a "--" and those after it, without the program. after: null without one. */
function argumentsOf(argv: string[]): { before: string[]; after: string[] | null } {
  const all = argv.slice(1)
  const end = all.indexOf('--')
  return end < 0
    ? { before: all, after: null }
    : { before: all.slice(0, end), after: all.slice(end + 1) }
}

/** What one argument hands over. null: a switch, the path of any other file, any other address. */
function handoverOf(text: string): Handover | null {
  if (text.length <= MAX_ADDRESS_LENGTH && WEB_ADDRESS.test(text)) return { kind: 'address', text }
  if (MAGNET.test(text)) {
    return magnetHash(text) === null
      ? { kind: 'refused', text, reason: NO_MAGNET }
      : { kind: 'magnet', text }
  }
  if (!TORRENT_FILE.test(text)) return null
  // A path to another computer is not even looked at: Windows would greet that computer
  // with the owner's name and a proof of the password.
  if (!PATH_ON_A_DRIVE.test(text)) return { kind: 'refused', text, reason: NOT_ON_A_DRIVE }
  return text.length <= MAX_PATH_LENGTH
    ? { kind: 'torrentFile', text }
    : { kind: 'refused', text, reason: PATH_TOO_LONG }
}

/**
 * What the app was handed among the arguments it was started with. The program
 * itself is skipped.
 *
 * Windows hands a link or a file over as the one argument after a "--". A link
 * can hold a quote, which makes several arguments of it: none of them is what
 * was clicked, so none is taken. Without a "--" the first argument counts that
 * is something for the app.
 */
export function handoverFrom(argv: string[]): Handover | null {
  const { before, after } = argumentsOf(argv)
  if (after === null) {
    for (const argument of before) {
      const handover = handoverOf(argument)
      if (handover) return handover
    }
    return null
  }
  if (after.length === 0) return null
  if (after.length === 1) return handoverOf(after[0])
  return MAGNET.test(after[0]) ? { kind: 'refused', text: after[0], reason: NO_MAGNET } : null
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
  torrents: {
    fromFile(path: string): Promise<TorrentLook>
    /** Brings the window forward and hands it the torrent. */
    show(what: OutsideTorrent): void
  }
}

function addAddress(deps: OutsideAddDeps, address: string): void {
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
      if (result.ok) return announceOutside(deps, result.id, address, 'Download started')
      if (result.torrent) return deps.torrents.show({ offer: result.torrent })
      deps.notify(NOT_ADDED, result.message)
    })
    .catch(() => deps.notify(NOT_ADDED, address))
}

async function openTorrentFile(deps: OutsideAddDeps, path: string): Promise<void> {
  const look = await deps.torrents.fromFile(path)
  if (look.ok) deps.torrents.show({ offer: look.offer })
  else deps.notify(NOT_ADDED, look.message)
}

/**
 * Takes what was handed over from outside the window: an address, a magnet link
 * or a torrent file given to the exe. For a download that starts the window then
 * does what Settings says. A torrent never starts by itself: whatever Settings
 * says, the window comes forward and the owner chooses its files.
 *
 * New work stops a shut-down countdown, and it does so at once: the row only
 * appears after the server has been asked about the file, which can take
 * longer than the countdown has left.
 */
export function createOutsideAdd(deps: OutsideAddDeps): (handover: Handover) => void {
  return (handover) => {
    deps.stopCountdown()
    switch (handover.kind) {
      case 'address':
        return addAddress(deps, handover.text)
      case 'magnet':
        return deps.torrents.show({ magnet: handover.text })
      case 'torrentFile':
        return void openTorrentFile(deps, handover.text)
      case 'refused':
        // Without the link or the path: anybody can have written it.
        return deps.notify(NOT_ADDED, handover.reason)
    }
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

/**
 * Started by Windows at sign-in: straight to the tray, no window. What stands
 * after a "--" was handed over from outside and is no switch.
 */
export function startsHidden(argv: string[]): boolean {
  return argumentsOf(argv).before.includes('--hidden')
}

/**
 * Does the window open at the start of the app? Not when Windows started it at
 * sign-in, and not by itself when something was handed over. torrentWaits: a
 * torrent arrived while the engine came up. There was no window to bring
 * forward then, so it opens now, whatever the arguments say.
 */
export function opensWindow(argv: string[], handedOver: boolean, torrentWaits: boolean): boolean {
  return torrentWaits || (!startsHidden(argv) && !handedOver)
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
