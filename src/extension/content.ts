// Runs inside every page and frame, as a plain script: it has no imports, and nothing
// is declared here that the page could meet.
//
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
