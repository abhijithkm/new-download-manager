import { siteOf, type CaptureRules } from '../shared/capture'
import { APP_NAME } from '../shared/name'
import type { LinkStatus } from './decide'
import { popupView } from './popup-view'
// The type only: the worker's code stays out of the popup.
import type { VideoList } from './video'

/** How long the app is given to say its new rules after the switch was used. */
const ASK_AGAIN_MS = 300

const STATUSES: LinkStatus[] = ['connected', 'app-not-running', 'not-linked']

const NO_ANSWER = `${APP_NAME} did not answer`
const UNUSABLE = 'This site cannot be used with a login.'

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
const videoTitle = part('video-title')
const videoList = part('video-list')
const loginBox = part<HTMLInputElement>('login')
const loginWarning = part('login-warning')

/** The tab the popup is drawn for, and its site. */
let site: string | null = null
let tabId: number | null = null

/** What the worker said last of the link. null until the first drawing. */
let told: Awaited<ReturnType<typeof ask>> | null = null

// The login of the drawn site.
/** What the worker last confirmed. null: not known. */
let loginOn: boolean | null = null
/** What the box was just set to, while there is no answer to that yet. */
let loginWanted: boolean | null = null
/** The worker would not switch it on for this site. */
let loginRefused = false

// An answer that something newer has overtaken is dropped: these count what there was.
let siteTurn = 0
let drawings = 0
let writes = 0
/** The write the worker confirmed last. */
let confirmed = 0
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
    { ok?: unknown; message?: unknown } | undefined
  // The video was looked for again meanwhile: this answer is about the old list.
  if (asked !== search) return
  // The app takes a list out once a row of it was added: after that its rows stay off.
  if (answer?.ok !== true) rows.forEach((row) => setOff(row, false))
  say(typeof answer?.message === 'string' ? answer.message : NO_ANSWER)
}

/** null takes the list away. */
function showList(list: Extract<VideoList, { ok: true }> | null): void {
  videoTitle.textContent = list?.title ?? ''
  // While a list is shown the status line keeps its height: the rows do not move.
  videoPart.classList.toggle('listed', list !== null)
  if (list === null) {
    videoList.replaceChildren()
    return
  }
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
  videoList.replaceChildren(...rows)
}

/** Takes the tab as the one drawn. true: it is on another site than the one drawn before. */
function adopt(tab: { id: number | null; site: string | null }): boolean {
  tabId = tab.id
  if (tab.site === site) return false
  site = tab.site
  // Nothing is known of this site's login, whatever was known of the other one's.
  siteTurn += 1
  loginOn = null
  loginWanted = null
  loginRefused = false
  return true
}

async function find(): Promise<void> {
  if (isOff(findButton)) return
  search += 1
  setOff(findButton, true)
  showList(null)
  say('Looking for video…')
  // The tab may have gone to another page since the popup was drawn.
  if (adopt(await activeTab())) {
    draw()
    void show()
  }
  if (tabId === null || site === null) {
    setOff(findButton, false)
    say('')
    return
  }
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
  const on = loginBox.checked
  const turn = ++writes
  const asked = siteTurn
  loginWanted = on
  loginRefused = false
  draw()
  // On another site than the one drawn nothing is written: the box was about the old one.
  if (adopt(await activeTab())) {
    draw()
    void show()
    return
  }
  if (asked !== siteTurn || site === null) return
  const kept = await login(site, on)
  if (asked !== siteTurn) return
  if (kept !== null && turn > confirmed) {
    loginOn = kept
    confirmed = turn
  }
  // Without an answer the box goes back to what was confirmed last.
  if (turn === writes) {
    loginWanted = null
    loginRefused = on && kept === false
  }
  draw()
}

function draw(): void {
  if (told === null) return
  const video = { has: told.video, login: loginWanted ?? loginOn ?? false }
  const view = popupView(told.status, told.rules, site, video)
  document.body.dataset.status = told.status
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
  loginBox.disabled = loginOn === null
  const warning = view.video && loginRefused ? UNUSABLE : view.loginWarning
  loginWarning.textContent = warning ?? ''
  loginWarning.hidden = warning === null
}

async function show(): Promise<void> {
  const drawing = ++drawings
  const [answer, tab] = await Promise.all([ask(), activeTab()])
  // A newer drawing is under way: what this one was told is older.
  if (drawing !== drawings) return
  told = answer
  adopt(tab)
  draw()
  if (site === null || loginOn !== null) return
  const asked = siteTurn
  const on = await login(site)
  // The tab has left that site meanwhile, or another read was quicker.
  if (asked !== siteTurn || loginOn !== null) return
  loginOn = on
  draw()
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
chrome.tabs.onUpdated.addListener((changed, change) => {
  if (changed === tabId && change.url !== undefined) void show()
})

// The app writes a new version into the extension's folder. The popup is read from there each
// time it opens, while the browser goes on with the worker and the manifest it has loaded.
part('updated').hidden = chrome.runtime.getManifest().version === __EXTENSION_VERSION__
part('reload').addEventListener('click', () => chrome.runtime.reload())

void show()
