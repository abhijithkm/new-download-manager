import type { StartBehaviour } from '../../shared/types'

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
