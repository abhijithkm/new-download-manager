import { siteOf, type CaptureRules } from '../shared/capture'
import type { LinkStatus } from './decide'
import { popupView, type PopupView } from './popup-view'
// The type only: the worker's code stays out of the popup.
import type { VideoList } from './video'

/** How long the app is given to say its new rules after the switch was used. */
const ASK_AGAIN_MS = 300

const STATUSES: LinkStatus[] = ['connected', 'app-not-running', 'not-linked']

const NO_ANSWER = 'Download Manager did not answer'

function part<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

const statusLine = part('status')
const noteLine = part('note')
const siteRow = part('site')
const switchLabel = part('switch-label')
const switchBox = part<HTMLInputElement>('switch')

const videoPart = part('video')
const findButton = part<HTMLButtonElement>('find')
const videoLine = part('video-line')
const videoHint = part('video-hint')
const videoList = part('video-list')
const loginBox = part<HTMLInputElement>('login')
const loginWarning = part('login-warning')

/** The site of the tab the popup was opened on, and that tab. */
let site: string | null = null
let tabId: number | null = null

/** Whether the site is on the login list. null until the worker was asked. */
let loginOn: boolean | null = null
/** How often the login box was used, and the video looked for: an older answer is dropped. */
let loginTurn = 0
let search = 0

/** The worker's answer; undefined when there is none. */
async function send(message: object): Promise<unknown> {
  try {
    return await chrome.runtime.sendMessage(message)
  } catch {
    return undefined
  }
}

/** Where the link stands, as the worker says. Without an answer the app counts as not running. */
async function ask(): Promise<{
  status: LinkStatus
  rules: CaptureRules | null
  video: boolean
}> {
  const answer = (await send({ type: 'status' })) as
    { status?: LinkStatus; rules?: CaptureRules | null; video?: unknown } | undefined
  if (answer?.status && STATUSES.includes(answer.status)) {
    return { status: answer.status, rules: answer.rules ?? null, video: answer.video === true }
  }
  return { status: 'app-not-running', rules: null, video: false }
}

/** site is null for a tab that is no site, such as the browser's own pages. */
async function activeTab(): Promise<{ id: number | null; site: string | null }> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    return { id: tab?.id ?? null, site: siteOf(tab?.url ?? null) }
  } catch {
    return { id: null, site: null }
  }
}

/** Reads whether the site's login may be used; on: says so first. null without an answer. */
async function login(host: string, on?: boolean): Promise<boolean | null> {
  const answer = (await send({ type: 'login', host, on })) as { on?: unknown } | undefined
  return typeof answer?.on === 'boolean' ? answer.on : null
}

function isList(answer: unknown): answer is VideoList {
  if (typeof answer !== 'object' || answer === null) return false
  const { ok, askId, title, lines, preferred, message, hint, ...rest } = answer as Record<
    string,
    unknown
  >
  if (ok === false) {
    return (
      typeof message === 'string' &&
      typeof rest.protected === 'boolean' &&
      (hint === null || typeof hint === 'string')
    )
  }
  return (
    ok === true &&
    typeof askId === 'number' &&
    typeof title === 'string' &&
    Array.isArray(lines) &&
    lines.every((line) => typeof line === 'string') &&
    typeof preferred === 'number'
  )
}

/** What is said under the find button. The words can come from web pages: never as markup. */
function say(line: string, hint: string | null = null): void {
  videoLine.textContent = line
  videoHint.textContent = hint ?? ''
}

/**
 * Switches a button off and on. Not with "disabled", which would take the focus from it:
 * its click handler looks at this instead.
 */
function setOff(button: Element, off: boolean): void {
  if (off) button.setAttribute('aria-disabled', 'true')
  else button.removeAttribute('aria-disabled')
}

function isOff(button: Element): boolean {
  return button.getAttribute('aria-disabled') === 'true'
}

async function pick(askId: number, choice: number): Promise<void> {
  const asked = search
  const rows = videoList.querySelectorAll('button')
  rows.forEach((row) => setOff(row, true))
  say('Starting…')
  const answer = (await send({ type: 'video-pick', askId, choice })) as
    { message?: unknown } | undefined
  // The video was looked for again meanwhile: this answer is about the old list.
  if (asked !== search) return
  rows.forEach((row) => setOff(row, false))
  say(typeof answer?.message === 'string' ? answer.message : NO_ANSWER)
}

function showList(list: Extract<VideoList, { ok: true }>): void {
  const title = document.createElement('p')
  title.className = 'video-title'
  title.dir = 'auto'
  title.textContent = list.title
  const rows = list.lines.map((line, choice) => {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = 'row'
    row.textContent = line
    if (choice === list.preferred) row.setAttribute('aria-current', 'true')
    row.addEventListener('click', () => {
      if (!isOff(row)) void pick(list.askId, choice)
    })
    return row
  })
  videoList.replaceChildren(title, ...rows)
}

async function find(): Promise<void> {
  if (tabId === null || isOff(findButton)) return
  search += 1
  setOff(findButton, true)
  videoList.replaceChildren()
  say('Looking for video…')
  const answer = await send({ type: 'video-find', tabId })
  setOff(findButton, false)
  if (!isList(answer)) say(NO_ANSWER)
  else if (!answer.ok) say(answer.message, answer.hint)
  else {
    say('')
    showList(answer)
  }
}

async function useLogin(): Promise<void> {
  if (site === null) return
  const on = loginBox.checked
  const turn = ++loginTurn
  loginOn = on
  const kept = await login(site, on)
  if (turn !== loginTurn) return
  // Without an answer nothing is known to have changed.
  loginOn = kept ?? !on
  loginBox.checked = loginOn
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
  // Only shown and hidden: a list or a running search stays as it is.
  videoPart.hidden = !view.video
  loginBox.checked = view.loginOn
  loginWarning.textContent = view.loginWarning ?? ''
  loginWarning.hidden = view.loginWarning === null
}

async function show(): Promise<void> {
  const [told, tab] = await Promise.all([ask(), activeTab()])
  site = tab.site
  tabId = tab.id
  // Read once: after that the box says what the owner made of it.
  if (loginOn === null && site !== null) loginOn = (await login(site)) ?? false
  const video = { has: told.video, login: loginOn ?? false }
  draw(told.status, popupView(told.status, told.rules, site, video))
}

switchBox.addEventListener('change', () => {
  if (site === null) return
  chrome.runtime
    .sendMessage({ type: 'site', host: site, capture: switchBox.checked })
    .catch(() => undefined)
  // The list of sites is the app's: what it says counts, not what was clicked here.
  setTimeout(() => void show(), ASK_AGAIN_MS)
})

findButton.addEventListener('click', () => void find())
loginBox.addEventListener('change', () => void useLogin())

void show()
