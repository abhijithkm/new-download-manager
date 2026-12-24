import {
  siteOf,
  VIDEO_ADD_MS,
  VIDEO_ANSWER_MS,
  type AppMessage,
  type ClickedPlayer,
  type ExtensionMessage,
  type SiteCookie,
  type SniffedMedia,
  type VideoRow
} from '../shared/capture'
import { cookieHeader } from './capture'
import type { Link } from './link'
import { mediaKey, namesStream } from './media'
import type { MediaNote, TabMedia, TabState } from './tab-media'

export interface TabInfo {
  id: number
  /** null when the browser does not say. */
  url: string | null
  title: string
}

/** Who asks: the button in a frame, or the popup. */
export type AskedFrom =
  | {
      frameId: number
      frameUrl: string | null
      /** The address the player plays, when it is a web address. */
      src: string | null
      player: ClickedPlayer
    }
  | 'popup'

/** What the list in a page or in the popup shows. */
export type VideoList =
  | { ok: true; askId: number; title: string; lines: string[]; preferred: number }
  | {
      ok: false
      message: string
      protected: boolean
      /** A second line, or null. */
      hint: string | null
    }

/** What happens between a tab with a video in it and the app. No call rejects. */
export interface VideoFlow {
  /**
   * A frame holds a player: whether the button may show there. appKnown: over once it is known
   * whether the app is there. The frame is noted before that: the tab can show another page by
   * then, and the frame must not end up among that page's.
   */
  here(
    tab: TabInfo,
    frameId: number,
    frameUrl: string | null,
    appKnown?: Promise<void>
  ): Promise<{ button: boolean }>
  find(tab: TabInfo, from: AskedFrom): Promise<VideoList>
  /** by: the tab the pick comes from, or 'popup'. */
  pick(
    askId: number,
    choice: number,
    by: number | 'popup'
  ): Promise<{ ok: boolean; message: string }>
  /** Something the app said. */
  app(message: AppMessage): void
  /** The link's status or rules are others now. */
  linkChanged(): void
}

export interface VideoFlowEnv {
  link: Pick<Link, 'status' | 'rules' | 'video' | 'send'>
  media: Pick<TabMedia, 'read' | 'player'>
  cookiesFor(address: string): Promise<chrome.cookies.Cookie[]>
  /** The sites whose login the owner lets the video engine use. */
  loginSites(): Promise<string[]>
  userAgent: string
  setTimeout(cb: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
  /**
   * The number of the first ask, 1 when it is left out. A page can still show the list of
   * a worker that has ended: with a start of its own for each worker, a row of that list
   * is never taken for one of a new list.
   */
  firstAskId?: number
}

// What the app takes, see parseMessage. It refuses a message as a whole when one part of it
// is out of bounds, so nothing that is ever leaves here.
const MAX_ADDRESS = 8192
const MAX_TITLE = 300
const MAX_MEDIA = 20
const MAX_LOGIN_COOKIES = 300
const MAX_LOGIN_BYTES = 600000
const MAX_COOKIE = 65536

/** How many lists a row can still be picked of. */
const MAX_LISTS = 10

const NO_VIDEO = 'No video found on this page'
const NOT_RUNNING = 'Download Manager is not running'
const NO_ANSWER = 'Download Manager did not answer'
const TOO_OLD = 'This version of Download Manager cannot download video. Update the app.'
const PROTECTED = "Protected video, can't download"
const OUT_OF_DATE = 'That list is out of date. Press the button again.'
/** The app's words. */
const NEEDS_LOGIN = 'This video needs a login'
const LOGIN_HINT = 'Switch on "Use my login on this site" in the extension\'s popup and try again.'
const RELOAD_HINT = 'Reload the page and try again.'
/** The app's words, for a player whose video nobody can tell from the others of the page. */
const SEVERAL =
  'This page has several videos. Open the one you want on its own page and press the button there.'
const SEVERAL_HINT = '"Find video on this page" in the extension\'s popup lists what it finds here.'

type VideoMessage = Extract<ExtensionMessage, { type: 'video' }>
type PickMessage = Extract<ExtensionMessage, { type: 'videoPick' }>
type FoundMessage = Extract<AppMessage, { type: 'videoOffer' | 'videoNone' }>
type AddedMessage = Extract<AppMessage, { type: 'videoAdded' }>
/** Who waits for an answer, by the number of the ask. A text says why there is none. */
type Waiting<Answer> = Map<number, (answer: Answer | string) => void>

/** A list somebody was shown. */
interface List {
  by: number | 'popup'
  media: SniffedMedia[]
  rows: VideoRow[]
  /** One of its rows is on its way to the app. */
  picking: boolean
}

/**
 * An http or https address the way a request carries it, else null. One that is too long
 * for the app is none. Its length is counted as in a message, where a "\" takes two: so no
 * page can make a message too big for a frame, which would end the connection to the app.
 */
export function webAddress(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_ADDRESS) return null
  if (!/^https?:\/\//.test(value)) return null
  let address: string
  try {
    address = new URL(value).href
  } catch {
    return null
  }
  return JSON.stringify(address).length - 2 > MAX_ADDRESS ? null : address
}

function isControl(char: string): boolean {
  return char <= '\x1f' || char === '\x7f'
}

function titleOf(tab: TabInfo): string {
  return Array.from(tab.title, (char) => (isControl(char) ? ' ' : char))
    .join('')
    .slice(0, MAX_TITLE)
}

/** A browser's cookie as the app takes it: the domain without a dot in front, expires in whole seconds or null. */
export function siteCookie(cookie: chrome.cookies.Cookie): SiteCookie {
  const { domain, hostOnly, path, secure, httpOnly, session, expirationDate, name, value } = cookie
  return {
    domain: domain.replace(/^\./, ''),
    hostOnly,
    path,
    secure,
    httpOnly,
    expires: session || expirationDate === undefined ? null : Math.floor(expirationDate),
    name,
    value
  }
}

/** The cookies from the front that the app takes in one message. */
function cutLogin(cookies: SiteCookie[]): SiteCookie[] {
  const utf8 = new TextEncoder()
  // The "[" of the list. After each cookie comes a "," or the "]".
  let bytes = 1
  const kept: SiteCookie[] = []
  for (const cookie of cookies.slice(0, MAX_LOGIN_COOKIES)) {
    bytes += utf8.encode(JSON.stringify(cookie)).length + 1
    if (bytes > MAX_LOGIN_BYTES) break
    kept.push(cookie)
  }
  return kept
}

/** The pages to ask about, the most likely first. None is named twice. */
function pagesOf(tabUrl: string, from: AskedFrom, state: TabState): string[] {
  if (from === 'popup') {
    // The numbers among an object's keys always come in rising order.
    const frame = Object.keys(state.players).find((frameId) => Number(frameId) > 0)
    const address = frame === undefined ? null : webAddress(state.players[frame])
    return address === null || address === tabUrl ? [tabUrl] : [tabUrl, address]
  }
  const address = from.frameId === 0 ? null : webAddress(from.frameUrl)
  return address === null || address === tabUrl ? [tabUrl] : [address, tabUrl]
}

/** An address as it is asked for: without what follows the "#". */
function asAsked(url: string): string {
  return mediaKey({ kind: 'file', url })
}

/**
 * What the tab was answered, the streams first, and the place of what the clicked player plays.
 * The app asks about the first streams only, so they come in this order: the player's own, then
 * those of its frame, then the others; and in each group those seen after the latest change of the
 * tab's address first.
 */
function mediaOf(
  tabUrl: string,
  from: AskedFrom,
  state: TabState
): { media: SniffedMedia[]; here: number | null } {
  const clicked = from === 'popup' ? null : from
  const src = asAsked(webAddress(clicked?.src) ?? '')
  const plays = (url: string): boolean => asAsked(url) === src
  const rank = ({ url, frameId }: MediaNote): number =>
    plays(url) ? 0 : frameId === clicked?.frameId ? 1 : 2

  const streams = state.notes.filter((note) => note.kind === 'stream')
  streams.sort((a, b) => rank(a) - rank(b) || b.after - a.after)
  // A player that goes up to another quality loads that one's own list, and the address can have
  // changed before. The main list was seen before that change then. So the first one seen before
  // it, of the same group, stands second: the app asks about both, and sees that the one is a
  // part of the other.
  const [first] = streams
  const before = streams.findIndex((note) => rank(note) === rank(first) && note.after < first.after)
  if (before > 1) streams.splice(1, 0, ...streams.splice(before, 1))

  const files = state.notes.filter((note) => note.kind === 'file')
  const media = [...streams, ...files].flatMap(
    ({ kind, url, mime, totalBytes, frameId, initiator }): SniffedMedia[] => {
      const address = webAddress(url)
      if (address === null) return []
      const asker =
        frameId === 0 ? tabUrl : (webAddress(state.players[frameId]) ?? webAddress(initiator))
      return [{ kind, url: address, mime, totalBytes, from: asker }]
    }
  )

  if (src !== '' && !media.slice(0, MAX_MEDIA).some(({ url }) => plays(url))) {
    // Never noted, or the one too many. An address that differs from a noted stream's only after
    // the "?" names a stream too, but it can be another video's: the player's own goes out.
    const own = { kind: 'stream', url: src } as const
    const isStream = streams.some((note) => mediaKey(note) === mediaKey(own)) || namesStream(src)
    media.unshift({
      kind: isStream ? 'stream' : 'file',
      url: src,
      mime: null,
      totalBytes: null,
      from: webAddress(clicked?.frameUrl) ?? tabUrl
    })
  }
  const sent = media.slice(0, MAX_MEDIA)
  const here = sent.findIndex(({ url }) => plays(url))
  return { media: sent, here: here < 0 ? null : here }
}

/**
 * How a login can be switched on for a video that needs one. The popup's switch counts for the
 * site of the tab it is opened over, so a player inside another site's page is opened by itself
 * for it. null when the switch of the page's site is on already.
 */
function loginHint(page: string, tabUrl: string, sitesOn: string[]): string | null {
  const site = siteOf(page)
  if (site === null || sitesOn.includes(site)) return null
  if (site === siteOf(tabUrl)) return LOGIN_HINT
  return `Open ${site} in a tab, switch on "Use my login on this site" in the extension's popup there, and try again.`
}

function refused(message: string, isProtected = false, hint: string | null = null): VideoList {
  return { ok: false, message, protected: isProtected, hint }
}

export function createVideoFlow(env: VideoFlowEnv): VideoFlow {
  const finding: Waiting<FoundMessage> = new Map()
  const adding: Waiting<AddedMessage> = new Map()
  /** The newest lists by the number of their ask, the oldest first. */
  const lists = new Map<number, List>()
  let nextAskId = env.firstAskId ?? 1

  /** Sends a message and waits for the app's answer to it. A text says why there is none. */
  function ask<Answer>(
    waiting: Waiting<Answer>,
    message: VideoMessage | PickMessage,
    ms: number
  ): Promise<Answer | string> {
    return new Promise((resolve) => {
      const over = (answer: Answer | string): void => {
        waiting.delete(message.askId)
        env.clearTimeout(timer)
        resolve(answer)
      }
      const timer = env.setTimeout(() => over(NO_ANSWER), ms)
      waiting.set(message.askId, over)
      if (!env.link.send(message)) over(NOT_RUNNING)
    })
  }

  /** None when the browser does not give them. */
  async function cookiesOf(address: string): Promise<chrome.cookies.Cookie[]> {
    try {
      return await env.cookiesFor(address)
    } catch {
      return []
    }
  }

  /** The sites whose login the owner switched on. None when the browser does not say. */
  async function sitesWithLogin(): Promise<string[]> {
    try {
      return await env.loginSites()
    } catch {
      return []
    }
  }

  /** The cookies of those pages whose site is among these. null: there is no such page. */
  async function loginFor(pages: string[], sites: string[]): Promise<SiteCookie[] | null> {
    const allowed = pages.filter((page) => sites.includes(siteOf(page) ?? ''))
    if (allowed.length === 0) return null
    const cookies = (await Promise.all(allowed.map(cookiesOf))).flat()
    // By the browser's own domain: with a dot in front it is another cookie than without.
    const once = new Map(
      cookies.map((cookie) => [JSON.stringify([cookie.domain, cookie.path, cookie.name]), cookie])
    )
    return cutLogin([...once.values()].map(siteCookie))
  }

  /** The Cookie header for a row's file. '' for a quality, and when the app would not take it. */
  async function cookieFor(list: List, row: VideoRow): Promise<string> {
    const file = row.media === null ? undefined : list.media[row.media]
    if (file?.kind !== 'file') return ''
    const cookies = await cookiesOf(file.url)
    // A browser lets a tab into a cookie; the app would refuse the whole pick for it.
    const plain = cookies.filter(({ name, value }) => ![...name, ...value].some(isControl))
    const header = cookieHeader(plain)
    return header.length > MAX_COOKIE ? '' : header
  }

  return {
    async here(tab, frameId, frameUrl, appKnown) {
      void env.media.player(tab.id, frameId, webAddress(frameUrl))
      await appKnown
      const rules = env.link.rules()
      const site = siteOf(webAddress(tab.url))
      const connected = env.link.status() === 'connected' && env.link.video()
      const captures = rules !== null && rules.capture
      return { button: connected && captures && site !== null && !rules.offSites.includes(site) }
    },

    async find(tab, from) {
      const tabUrl = webAddress(tab.url)
      if (tabUrl === null) return refused(NO_VIDEO)
      if (env.link.status() !== 'connected') return refused(NOT_RUNNING)
      if (!env.link.video()) return refused(TOO_OLD)
      const state = await env.media.read(tab.id)
      if (from === 'popup' && state.protectedFrames.length > 0) return refused(PROTECTED, true)

      const pages = pagesOf(tabUrl, from, state)
      const { media, here } = mediaOf(tabUrl, from, state)
      const sitesOn = await sitesWithLogin()
      const login = await loginFor(pages, sitesOn)
      const askId = nextAskId++
      const answer = await ask(
        finding,
        {
          type: 'video',
          askId,
          tab: tabUrl,
          title: titleOf(tab),
          pages,
          media,
          here,
          player: from === 'popup' ? null : from.player,
          userAgent: env.userAgent,
          login
        },
        VIDEO_ANSWER_MS
      )
      if (typeof answer === 'string') return refused(answer)
      if (answer.type === 'videoNone') {
        let hint: string | null = null
        if (answer.message === NEEDS_LOGIN) hint = loginHint(pages[0], tabUrl, sitesOn)
        // What the tab was answered is forgotten when the extension is reloaded, and after "Back"
        // to a page the browser kept: a reload shows it again.
        if (answer.message === NO_VIDEO && from !== 'popup') hint = RELOAD_HINT
        if (answer.message === SEVERAL && from !== 'popup') hint = SEVERAL_HINT
        return refused(answer.message, answer.protected, hint)
      }
      const { title, rows, preferred } = answer
      lists.set(askId, { by: from === 'popup' ? from : tab.id, media, rows, picking: false })
      for (const oldest of [...lists.keys()].slice(0, -MAX_LISTS)) lists.delete(oldest)
      return { ok: true, askId, title, lines: rows.map((row) => row.line), preferred }
    },

    async pick(askId, choice, by) {
      const list = lists.get(askId)
      const row = list?.rows[choice]
      // One row of a list at a time: the app's answer names the list, but not the row.
      if (!list || !row || list.by !== by || list.picking) {
        return { ok: false, message: OUT_OF_DATE }
      }
      list.picking = true
      const cookie = await cookieFor(list, row)
      const answer = await ask(adding, { type: 'videoPick', askId, choice, cookie }, VIDEO_ADD_MS)
      list.picking = false
      // The answer can still come, and would then be taken for that to the next row picked.
      if (answer === NO_ANSWER) lists.delete(askId)
      if (typeof answer === 'string') return { ok: false, message: answer }
      return { ok: answer.ok, message: answer.message }
    },

    app(message) {
      // An answer that comes too late finds nobody waiting.
      if (message.type === 'videoOffer' || message.type === 'videoNone') {
        finding.get(message.askId)?.(message)
      } else if (message.type === 'videoAdded') {
        adding.get(message.askId)?.(message)
      }
    },

    linkChanged() {
      if (env.link.status() === 'connected') return
      for (const over of [...finding.values(), ...adding.values()]) over(NOT_RUNNING)
    }
  }
}
