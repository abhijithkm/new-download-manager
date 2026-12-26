/**
 * The window has no Windows title bar of its own. The page reaches the top
 * edge, and Windows draws only the minimise, maximise and close buttons over
 * it. The page keeps a strip of this height free at the top; the strip drags
 * the window.
 *
 * The page holds the same values in src/renderer/src/theme.css, for both
 * themes. tests/main/chrome.test.ts compares the two.
 */
export const TITLE_BAR = {
  /** Height of the window buttons and of the strip, in pixels. */
  height: 36,
  /**
   * color is behind the window buttons: the page's background. symbolColor is
   * for the symbols on them: the page's text colour.
   */
  light: { color: '#eef2fb', symbolColor: '#1b2333' },
  dark: { color: '#10141d', symbolColor: '#e6eaf3' }
} as const

/** The colours of the window itself, in the words Electron's BrowserWindow has for them. */
export interface WindowLook {
  titleBarOverlay: { color: string; symbolColor: string; height: number }
  /** What the window shows until the page is drawn. */
  backgroundColor: string
}

export function windowLook(dark: boolean): WindowLook {
  const colours = dark ? TITLE_BAR.dark : TITLE_BAR.light
  return {
    titleBarOverlay: { ...colours, height: TITLE_BAR.height },
    backgroundColor: colours.color
  }
}

/** The few things asked of a window here. Electron's BrowserWindow has them. */
export interface PaintedWindow {
  setTitleBarOverlay(overlay: WindowLook['titleBarOverlay']): void
  setBackgroundColor(color: string): void
}

/** Gives a window that is there the colours of a theme. The page changes by itself. */
export function paintWindow(win: PaintedWindow, dark: boolean): void {
  const look = windowLook(dark)
  win.setTitleBarOverlay(look.titleBarOverlay)
  win.setBackgroundColor(look.backgroundColor)
}
