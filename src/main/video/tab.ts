/** What can be downloaded from a browser's tab, as one list of qualities and files. */
import { isDeepStrictEqual } from 'node:util'
import {
  endingOf,
  type ClickedPlayer,
  type SiteCookie,
  type SniffedMedia,
  type VideoRow
} from '../../shared/capture'
import { choiceLine, formatBytes, SEPARATOR } from '../../shared/format'
import type { VideoChoice, VideoQuality } from '../../shared/types'
import {
  nameFromAddress,
  pageAddress,
  refererFor,
  type CapturedDownload,
  type NewVideo
} from '../downloads/manager'
import type { Asked } from '../engine/ytdlp/engine'
import { videoFileName } from '../files/names'
import { foundIn, preferredIndex, type Found } from './choices'

/** What a browser says about a tab, as parseMessage lets it through. */
export interface TabAsk {
  /** The tab's own address. */
  tab: string
  title: string
  /** What to ask the video engine about, the most likely first. */
  pages: string[]
  media: SniffedMedia[]
  /** The place in media of the file or the stream the clicked player plays. */
  here: number | null
  /** What is known of the clicked player; null when the popup asks. */
  player: ClickedPlayer | null
  userAgent: string
  /** Empty when the browser sent no login. */
  cookies: SiteCookie[]
}

/** The download a row stands for. */
export type TabPick =
  | { kind: 'video'; video: NewVideo }
  // The cookie is added when the row is picked.
  | { kind: 'file'; file: Omit<CapturedDownload, 'cookie'> }

export type TabOffer =
  | {
      ok: true
      title: string
      rows: VideoRow[]
      /** The place of the row that is chosen first. */
      preferred: number
      /** One for each row. */
      picks: TabPick[]
    }
  | { ok: false; message: string; protected: boolean }

export interface TabSearch {
  /** Never rejects. */
  find(ask: TabAsk): Promise<TabOffer>
}

const PROTECTED = "Protected video, can't download"
const NO_VIDEO = 'No video found on this page'
const LIVE = 'Live streams are not supported'
const SEVERAL =
  'This page has several videos. Open the one you want on its own page and press the button there.'
/** The engine's words. */
const NEEDS_LOGIN = 'This video needs a login'
/** The reasons that say something certain about the video, not only that nothing was found. */
const CERTAIN = [PROTECTED, NEEDS_LOGIN, LIVE]
const HERE = "This player's file"

/** So many questions run at a time, for all asks together. Each is a program of its own. */
const MAX_ASKING = 8
const MAX_STREAMS = 2
const MAX_FILES = 4
const MAX_TITLE = 120
const MAX_NAME = 40
const MAX_KIND = 5

const SHORT_ENDING = /^[a-z0-9]{2,4}$/
const ENDINGS = new Map([
  ['video/mp4', 'mp4'],
  ['video/webm', 'webm'],
  ['video/quicktime', 'mov'],
  ['video/x-matroska', 'mkv'],
  ['video/ogg', 'ogv'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp4', 'm4a'],
  ['audio/aac', 'aac'],
  ['audio/ogg', 'ogg'],
  ['audio/webm', 'weba'],
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/flac', 'flac']
])

/**
 * A text as it can stand in one line: without control characters, and without the ones nobody
 * sees that change the direction of what follows or hide in a name. The two joiners stay, since
 * some scripts and emoji need them, but not at an end. '' when nothing is left to see.
 */
function plain(text: string): string {
  // A line break or a tab is white space too, and becomes a space.
  return (
    text
      .replace(/(?![\u200c\u200d])\p{Cf}|(?!\s)\p{Cc}/gu, '')
      .replace(/\s+/g, ' ')
      // Looks at each row of these once: a page's title may hold any number of them.
      .replace(/^[ \u200c\u200d]+|(?<![ \u200c\u200d])[ \u200c\u200d]+$/g, '')
  )
}

/** The first characters of a text: no emoji is cut in half, and no joiner is left at the end. */
function start(text: string, count: number): string {
  return [...text]
    .slice(0, count)
    .join('')
    .replace(/[\u200c\u200d]+$/, '')
}

/** The name a file has in its address. '' when it has none. */
function nameOf(media: SniffedMedia): string {
  return plain(nameFromAddress(new URL(media.url)))
}

/** The ending of a file's kind in small letters: by its type, else by its address, else null. */
function endingFor(media: SniffedMedia): string | null {
  const known = ENDINGS.get(media.mime ?? '')
  if (known !== undefined) return known
  const ending = endingOf(nameOf(media))
  return SHORT_ENDING.test(ending) ? ending : null
}

function kindOf(media: SniffedMedia): string {
  const ending = endingFor(media)
  if (ending !== null) return ending.toUpperCase()
  const type = media.mime?.split('/')[1] ?? ''
  return type !== '' && type.length <= MAX_KIND ? type.toUpperCase() : 'FILE'
}

/** "clip.mp4 · MP4 · 3.2 MB" */
export function fileLine(media: SniffedMedia, here: boolean): string {
  const name = nameOf(media)
  const shown = [...name].length > MAX_NAME ? `${start(name, MAX_NAME - 1)}…` : name
  const parts = [here ? HERE : shown, kindOf(media)]
  if (media.totalBytes !== null) parts.push(formatBytes(media.totalBytes))
  // A file without a name, as at an address that ends in a slash, starts with its kind.
  return parts.filter((part) => part !== '').join(SEPARATOR)
}

/** The name a file gets when its server names none with an ending. */
export function fallbackFileName(title: string, media: SniffedMedia): string {
  return videoFileName(title).slice(0, -'mp4'.length) + (endingFor(media) ?? 'mp4')
}

/** One question to the video engine. */
interface Question {
  url: string
  /** false: about a stream the browser saw. */
  isPage: boolean
  /** About the stream the clicked player plays. */
  isHere: boolean
  /** Sent with a stream. For a page the engine knows best what a site expects. */
  headers?: Record<string, string>
}

/** What a question came to. */
interface Heard {
  found: Found | null
  /** Why there is no answer, when the engine says more than that it found no video. */
  reason: string | null
  isProtected: boolean
}

interface Answered {
  question: Question
  heard: Heard
}

/** A list's address as others name it: without what follows the "?", which can be a token. */
function listAddress(url: string): string | null {
  try {
    const { origin, pathname } = new URL(url)
    return origin + pathname
  } catch {
    return null
  }
}

/** The lists of the qualities and sounds that a stream's answer names, but not the stream itself. */
function partsOf({ question, heard }: Answered): string[] {
  const own = listAddress(question.url)
  const lists = (heard.found?.lists ?? []).flatMap((url) => listAddress(url) ?? [])
  return lists.filter((list) => list !== own)
}

/**
 * Whether a stream can be the list of one quality only. A player loads the main list of a stream
 * and the own list of each quality it plays, and the browser sees them all. Such an own list names
 * no other and tells no height, and not that its sound is elsewhere.
 */
function canBePart(answered: Answered): boolean {
  const { question, heard } = answered
  if (question.isPage || heard.found?.choices.some(({ height }) => height !== null)) return false
  return partsOf(answered).length === 0
}

/** The first of these answers that names this stream as one of its lists. */
async function wholeOf(
  part: Answered,
  answers: Array<Promise<Answered>>
): Promise<Answered | null> {
  const address = listAddress(part.question.url)
  if (address === null) return null
  for (const answer of answers) {
    const other = await answer
    if (!other.question.isPage && partsOf(other).includes(address)) return other
  }
  return null
}

/** Why there is no video to download in what was heard, when that is certain. */
function certainReason({ found, reason, isProtected }: Heard): string | null {
  if (isProtected) return PROTECTED
  if (found !== null) return LIVE
  return reason !== null && CERTAIN.includes(reason) ? reason : null
}

function withoutHash(address: string): string {
  return address.split('#')[0]
}

/**
 * The engine sends these headers with every request of a run, also to other sites. So they name
 * the site a stream was asked from and never the page, whose address can hold a secret.
 */
function streamQuestion(stream: SniffedMedia, userAgent: string): Omit<Question, 'isHere'> {
  const headers: Record<string, string> = {}
  const page = pageAddress(stream.from)
  if (page !== null && refererFor(page, new URL(stream.url)) !== null) {
    headers.Referer = `${page.origin}/`
  }
  if (userAgent !== '') headers['User-Agent'] = userAgent
  const question = { url: stream.url, isPage: false }
  return Object.keys(headers).length > 0 ? { ...question, headers } : question
}

/**
 * What is asked first: the pages, then the first streams, before them the one the clicked player
 * plays. later: the other streams, for when the main list of one of the first is missing. A page
 * that is a file has that file as its row already. Of several players nobody can tell whose a
 * stream is: then none is asked about.
 */
function questionsFor(ask: TabAsk): { first: Question[]; later: Question[] } {
  const files = ask.media.filter((m) => m.kind === 'file').map((m) => withoutHash(m.url))
  const pages = ask.pages.filter((url) => !files.includes(withoutHash(url)))
  const streams = ask.media.flatMap((media, place) =>
    media.kind === 'stream' ? [{ media, isHere: place === ask.here }] : []
  )
  streams.sort((a, b) => Number(b.isHere) - Number(a.isHere))
  const aboutStreams = (ask.player === 'several' ? [] : streams).map(({ media, isHere }) => ({
    ...streamQuestion(media, ask.userAgent),
    isHere
  }))
  return {
    first: [
      ...pages.map((url) => ({ url, isPage: true, isHere: false })),
      ...aboutStreams.slice(0, MAX_STREAMS)
    ],
    later: aboutStreams.slice(MAX_STREAMS)
  }
}

/** Whether what was found in a page can be another video of it than the clicked player's. */
function canBeAnothers(player: TabAsk['player'], { generic, several }: Found): boolean {
  if (player === null) return false
  return generic ? player === 'several' : several
}

/** One row of the list and what it stands for. */
interface Entry {
  row: VideoRow
  pick: TabPick
}

/** The file of the clicked player, then the others, the largest first. */
function fileEntries(ask: TabAsk): Entry[] {
  const files = ask.media.flatMap((media, place) =>
    media.kind === 'file' ? [{ media, place, here: place === ask.here }] : []
  )
  files.sort(
    (a, b) =>
      Number(b.here) - Number(a.here) || (b.media.totalBytes ?? -1) - (a.media.totalBytes ?? -1)
  )
  return files.slice(0, MAX_FILES).map(({ media, place, here }) => ({
    row: { line: fileLine(media, here), media: place },
    pick: {
      kind: 'file',
      file: {
        url: media.url,
        sourcePage: ask.tab,
        referrer: media.from,
        userAgent: ask.userAgent,
        expect: {
          totalBytes: media.totalBytes,
          mime: media.mime,
          // Not after the qualities' title: that can be another video of the page.
          fileName: fallbackFileName(ask.title, media)
        }
      }
    }
  }))
}

/** The answer the qualities come from, and the question it belongs to. */
interface Best {
  question: Question
  found: Found
}

function qualityEntry(
  ask: TabAsk,
  title: string,
  { question, found }: Best,
  choice: VideoChoice
): Entry {
  return {
    row: { line: choiceLine(choice), media: null },
    pick: {
      kind: 'video',
      video: {
        url: found.pageUrl ?? question.url,
        title,
        format: choice.format,
        totalBytes: choice.totalBytes,
        sourcePage: ask.tab,
        ...(question.headers && { headers: question.headers }),
        ...(ask.cookies.length > 0 && { cookies: ask.cookies })
      }
    }
  }
}

/** The list of a tab that has qualities, files or both. */
function offerOf(ask: TabAsk, best: Best | null, files: Entry[], quality: VideoQuality): TabOffer {
  const ownTitle = best?.question.isPage ? best.found.title : ''
  const title = start(plain(ownTitle) || ask.title || 'Video', MAX_TITLE)
  const choices = best?.found.choices ?? []
  const qualities = best ? choices.map((choice) => qualityEntry(ask, title, best, choice)) : []
  // A site yt-dlp knows by name gives the right video. Else the clicked player's file is surer.
  const siteKnown = best?.question.isPage === true && !best.found.generic
  const hereFirst = !siteKnown && files[0]?.row.media === ask.here
  const before = hereFirst ? 1 : 0
  const entries = [...files.slice(0, before), ...qualities, ...files.slice(before)]
  return {
    ok: true,
    title,
    rows: entries.map((entry) => entry.row),
    // Without a file in front of them the qualities are the first rows, in the same order.
    preferred: hereFirst ? 0 : preferredIndex(choices, quality),
    picks: entries.map((entry) => entry.pick)
  }
}

/** Finds what a tab offers: asks the video engine about it and adds the files the browser saw. */
export function createTabSearch(deps: {
  /** Settles when the engine can be asked, or when it is known that it cannot. */
  up(): Promise<void>
  ask(
    url: string,
    extra?: { headers?: Record<string, string>; cookies?: SiteCookie[] }
  ): Promise<Asked>
  quality(): VideoQuality
}): TabSearch {
  /**
   * Never rejects: nobody may be waiting any more. The engine's answer repeats the login, so
   * only what foundIn takes out of it goes on from here.
   */
  async function hear({ url, headers }: Question, cookies: SiteCookie[]): Promise<Heard> {
    let asked: Asked
    try {
      asked = await deps.ask(url, { ...(headers && { headers }), cookies })
    } catch {
      return { found: null, reason: null, isProtected: false }
    }
    if (asked.ok) return { found: foundIn(asked.answer), reason: null, isProtected: false }
    const reason = asked.reason === NO_VIDEO ? null : asked.reason
    return { found: null, reason, isProtected: asked.protected === true }
  }

  /** The looks that are running, by what was asked. */
  const looks = new Map<TabAsk, Promise<TabOffer>>()
  /** The questions of all looks that wait for their turn, the first ones first. */
  let waiting: Array<{ ask: TabAsk; start: () => Promise<void> }> = []
  let asking = 0

  function startNext(): void {
    while (asking < MAX_ASKING) {
      const next = waiting.shift()
      if (!next) return
      asking++
      void next.start().finally(() => {
        // Only after the look has heard the answer: when that ends it, its other questions are
        // no longer among those that wait.
        setImmediate(() => {
          asking--
          startNext()
        })
      })
    }
  }

  /** Never settles when the look is over before the question had its turn. */
  function hearInTurn(question: Question, ask: TabAsk): Promise<Heard> {
    return new Promise((resolve) => {
      waiting.push({ ask, start: async () => resolve(await hear(question, ask.cookies)) })
      startNext()
    })
  }

  async function look(ask: TabAsk): Promise<TabOffer> {
    const { first: questions, later } = questionsFor(ask)
    if (questions.length > 0) {
      try {
        await deps.up()
      } catch {
        // Asked all the same: the engine's own answer says what is wrong.
      }
    }
    const answersTo = (asked: Question[]): Array<Promise<Answered>> =>
      asked.map(async (question) => ({ question, heard: await hearInTurn(question, ask) }))
    const answers = answersTo(questions)
    let laterAnswers: Array<Promise<Answered>> | null = null

    /** The answer to a question, or that of the stream which the one asked about is a part of. */
    async function answerFor(i: number): Promise<Answered> {
      const own = await answers[i]
      if (!canBePart(own)) return own
      const whole = await wholeOf(own, answers)
      if (whole !== null || own.heard.found === null || own.heard.found.live) return whole ?? own
      // This list would be all there is to offer. Its main list was seen before it, but the
      // address may have changed any number of times since: so it can be any of the others.
      laterAnswers ??= answersTo(later)
      return (await wholeOf(own, laterAnswers)) ?? own
    }

    let best: Best | null = null
    let firstPageReason: string | null = null
    let otherReason: string | null = null
    // Why the stream the clicked player plays gives nothing, when that is certain.
    let ownReason: string | null = null
    let isProtected = false
    let isLive = false
    // Whether something is left out because it can be another video's than the clicked player's.
    let leftOut = ask.player === 'several' && ask.media.some(({ kind }) => kind === 'stream')
    const played = questions.findIndex((question) => question.isHere)
    // In the order of the questions, whichever is answered first. Those after the best are left.
    for (const i of questions.keys()) {
      // Found already. Only the clicked player's own stream, or a site known by name, is surer.
      if (best !== null && i > played) break
      const { question, heard } = await answerFor(i)
      if (question.isPage && heard.found !== null && canBeAnothers(ask.player, heard.found)) {
        leftOut = true
        continue
      }
      if (heard.found !== null && !heard.found.live) {
        const isSure = i === played || (question.isPage && !heard.found.generic)
        if (best === null || isSure) best = { question, found: heard.found }
        if (isSure) break
        continue
      }
      if (question.isPage && question.url === ask.pages[0]) {
        if (heard.isProtected) return { ok: false, message: PROTECTED, protected: true }
        firstPageReason = heard.found === null ? heard.reason : LIVE
      } else otherReason ??= heard.reason
      if (i === played) {
        ownReason = certainReason(heard)
        if (ownReason !== null) {
          // What was found so far, or is found in another stream, belongs to another video.
          best = null
          break
        }
      }
      isProtected ||= heard.isProtected
      isLive ||= heard.found !== null
    }

    const files = fileEntries(ask)
    if (best === null) {
      let message = firstPageReason ?? (isLive ? LIVE : (otherReason ?? NO_VIDEO))
      if (isProtected) message = PROTECTED
      // On the video's own page these words would send the owner to where they are.
      if (leftOut) message = firstPageReason ?? SEVERAL
      // Nothing says more about the clicked player than its own stream.
      if (ownReason !== null) message = ownReason
      // A clicked player that plays no file: the files are other sounds and clips of the page, and
      // a reason that is certain says more than they do, as does a video that was left out. When
      // it plays a stream, only the reason of that stream is.
      const isForClicked =
        ask.here === null ? leftOut || CERTAIN.includes(message) : ownReason !== null
      if (files.length === 0 || (ask.player !== null && isForClicked)) {
        return { ok: false, message, protected: message === PROTECTED }
      }
    }
    return offerOf(ask, best, files, deps.quality())
  }

  return {
    find(given) {
      // The button pressed again and again: one look answers all of them.
      for (const [other, offer] of looks) if (isDeepStrictEqual(other, given)) return offer
      // Cleaned here once: the title that is shown and the names of the files are made from it.
      const ask = { ...given, title: plain(given.title) }
      const offer = look(ask).finally(() => {
        looks.delete(given)
        waiting = waiting.filter((one) => one.ask !== ask)
      })
      looks.set(given, offer)
      return offer
    }
  }
}
