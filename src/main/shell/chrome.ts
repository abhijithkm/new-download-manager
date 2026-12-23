/**
 * The window has no Windows title bar of its own. The page reaches the top
 * edge, and Windows draws only the minimise, maximise and close buttons over
 * it. The page keeps a strip of this height free at the top; the strip drags
 * the window.
 *
 * The page holds the same values in src/renderer/src/theme.css.
 * tests/main/chrome.test.ts compares the two.
 */
export const TITLE_BAR = {
  /** Height of the window buttons and of the strip, in pixels. */
  height: 36,
  /** Behind the window buttons: the page's background. */
  color: '#eef2fb',
  /** The symbols on the window buttons: the page's text colour. */
  symbolColor: '#1b2333'
} as const
