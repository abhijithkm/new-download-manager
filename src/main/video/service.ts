import type { AddResult, VideoOffer, VideoQuality } from '../../shared/types'
import type { Asked } from '../engine/ytdlp/engine'
import type { ProbeResult } from '../net/probe'
import type { NewVideo } from '../downloads/manager'
import { foundIn, preferredIndex } from './choices'

/** What asking about an address came to: an offer of qualities, or why there is none. */
export type Inspection = { ok: true; offer: VideoOffer } | Extract<Asked, { ok: false }>

export interface VideoService {
  /** Asks what an address offers and remembers the answer. Never rejects. */
  inspect(url: string): Promise<Inspection>
  /** For ManagerDeps.offerFor. */
  offerFor(url: string, first: ProbeResult): Promise<AddResult | null>
  /** The download a remembered offer and a choice from it stand for. */
  resolve(
    offerId: number,
    format: string
  ): { ok: true; video: NewVideo } | { ok: false; message: string }
}

const NO_VIDEO = 'No video found on this page'
const LIVE = 'Live streams are not supported'
const OUT_OF_DATE = 'That list is out of date. Add the address again.'
const CHOOSE = 'Choose a quality'

/** The same address asked again within this time gets the offer it got. */
const SAME_ANSWER_MS = 5 * 60_000
/** An offer can be chosen from for this long. */
const OFFER_LIFE_MS = 30 * 60_000
const OFFERS_KEPT = 20

const PAGE_OR_STREAM_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'application/dash+xml'
])
const STREAM_ENDING = /\.(m3u8|mpd)$/i

function webAddress(text: string): URL | null {
  try {
    const url = new URL(text)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** Whether a server's first answer is a web page or a list of streams. */
export function isPageOrStream(mimeType: string | null, address: string): boolean {
  const type = mimeType?.split(';')[0].trim().toLowerCase() ?? ''
  if (PAGE_OR_STREAM_TYPES.has(type)) return true
  let path = address.split(/[?#]/)[0]
  try {
    path = new URL(address).pathname
  } catch {
    // Not an address: the text before any ? or # is all there is to look at.
  }
  return STREAM_ENDING.test(path)
}

interface Remembered {
  offer: VideoOffer
  /** What was asked. */
  asked: string
  /** What is downloaded: the video's own page, else the address asked. */
  url: string
  at: number
}

/**
 * Remembers what the video engine said about addresses, as offers with a number each,
 * so that a choice can be made from one later.
 */
export function createVideoService(deps: {
  /** Settles when the engine can be asked, or when it is known that it cannot. */
  up(): Promise<void>
  ask(url: string): Promise<Asked>
  quality(): VideoQuality
  now(): Date
}): VideoService {
  /** Oldest first. */
  let kept: Remembered[] = []
  const asking = new Map<string, Promise<Inspection>>()
  let lastId = 0

  function age(item: Remembered): number {
    return deps.now().getTime() - item.at
  }

  async function question(url: string): Promise<Inspection> {
    try {
      await deps.up()
    } catch {
      // Asked all the same: the engine's own answer says what is wrong.
    }
    let asked: Asked
    try {
      asked = await deps.ask(url)
    } catch {
      return { ok: false, reason: NO_VIDEO }
    }
    if (!asked.ok) return asked
    const found = foundIn(asked.answer)
    if (found === null) return { ok: false, reason: NO_VIDEO }
    if (found.live) return { ok: false, reason: LIVE, definite: true }
    const offer: VideoOffer = {
      id: ++lastId,
      title: found.title,
      choices: found.choices,
      preferred: preferredIndex(found.choices, deps.quality())
    }
    kept = [...kept, { offer, asked: url, url: found.pageUrl ?? url, at: deps.now().getTime() }]
    kept = kept.slice(-OFFERS_KEPT)
    return { ok: true, offer }
  }

  async function inspect(url: string): Promise<Inspection> {
    if (webAddress(url) === null) return { ok: false, reason: NO_VIDEO }
    const remembered = kept.findLast((item) => item.asked === url && age(item) < SAME_ANSWER_MS)
    if (remembered) {
      // "Preferred quality" may have been changed since the offer was made.
      const { offer } = remembered
      return {
        ok: true,
        offer: { ...offer, preferred: preferredIndex(offer.choices, deps.quality()) }
      }
    }
    const running = asking.get(url)
    if (running) return running
    const next = question(url).finally(() => asking.delete(url))
    asking.set(url, next)
    return next
  }

  return {
    inspect,

    async offerFor(url, first) {
      if (first.ok) {
        // The server may end at the stream's own address, whatever it was asked for.
        if (!isPageOrStream(first.mimeType, url) && !isPageOrStream(null, first.finalUrl)) {
          return null
        }
      } else if (first.refused !== true) {
        return null
      }
      const inspected = await inspect(url)
      if (inspected.ok) return { ok: false, message: CHOOSE, video: inspected.offer }
      // A site may refuse the plain request and still tell the engine about the video. Only a
      // reason that is certain then says more than the server's own answer.
      return first.ok || inspected.definite ? { ok: false, message: inspected.reason } : null
    },

    resolve(offerId, format) {
      const item = kept.find((entry) => entry.offer.id === offerId)
      const choice = item?.offer.choices.find((c) => c.format === format)
      if (!item || !choice || age(item) > OFFER_LIFE_MS) return { ok: false, message: OUT_OF_DATE }
      return {
        ok: true,
        video: {
          url: item.url,
          title: item.offer.title,
          format: choice.format,
          totalBytes: choice.totalBytes
        }
      }
    }
  }
}
