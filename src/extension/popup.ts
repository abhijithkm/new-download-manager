import { siteOf, type CaptureRules } from '../shared/capture'
import type { LinkStatus } from './decide'
import { popupView, type PopupView } from './popup-view'

/** How long the app is given to say its new rules after the switch was used. */
const ASK_AGAIN_MS = 300

const STATUSES: LinkStatus[] = ['connected', 'app-not-running', 'not-linked']

function part<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

const statusLine = part('status')
const noteLine = part('note')
const siteRow = part('site')
const switchLabel = part('switch-label')
const switchBox = part<HTMLInputElement>('switch')

/** The site of the tab the popup was opened on. */
let site: string | null = null

/** Where the link stands, as the worker says. Without an answer the app counts as not running. */
async function ask(): Promise<{ status: LinkStatus; rules: CaptureRules | null }> {
  try {
    const answer = (await chrome.runtime.sendMessage({ type: 'status' })) as
      { status?: LinkStatus; rules?: CaptureRules | null } | undefined
    if (answer?.status && STATUSES.includes(answer.status)) {
      return { status: answer.status, rules: answer.rules ?? null }
    }
  } catch {
    // The worker did not answer.
  }
  return { status: 'app-not-running', rules: null }
}

/** null for a tab that is no site, such as the browser's own pages. */
async function tabSite(): Promise<string | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    return siteOf(tab?.url ?? null)
  } catch {
    return null
  }
}

function draw(status: LinkStatus, view: PopupView): void {
  document.body.dataset.status = status
  statusLine.textContent = view.status
  noteLine.textContent = view.note ?? ''
  noteLine.hidden = view.note === null
  siteRow.hidden = view.switchLabel === null
  switchLabel.textContent = view.switchLabel ?? ''
  switchBox.checked = view.switchOn
  switchBox.disabled = !view.switchEnabled
}

async function show(): Promise<void> {
  const [told, tab] = await Promise.all([ask(), tabSite()])
  site = tab
  draw(told.status, popupView(told.status, told.rules, site))
}

switchBox.addEventListener('change', () => {
  if (site === null) return
  chrome.runtime
    .sendMessage({ type: 'site', host: site, capture: switchBox.checked })
    .catch(() => undefined)
  // The list of sites is the app's: what it says counts, not what was clicked here.
  setTimeout(() => void show(), ASK_AGAIN_MS)
})

void show()
