// Runs inside every page and frame, as a plain script: what it imports is built into it,
// and nothing is declared here that the page could meet. It imports only from ./page, and
// nothing else in the extension does: a file that two scripts share would become a file
// of its own, which a plain script cannot import.
import { startVideoButton } from './page/video-button'

// A click with Alt held means "the browser keeps the download that follows". The page
// cannot stop this listener: it is on the window and hears the click on its way down.
addEventListener(
  'click',
  (event) => {
    if (!event.altKey) return
    try {
      chrome.runtime.sendMessage({ type: 'alt-click' }).catch(() => undefined)
    } catch {
      // The extension was loaded again and this page still runs its old script: nobody listens.
    }
  },
  true
)

// The "Download video" button over a player. Whatever goes wrong with it stays here.
try {
  startVideoButton(window, { send: (message) => chrome.runtime.sendMessage(message) })
} catch {
  // The page is left as it is.
}
