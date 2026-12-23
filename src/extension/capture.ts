import { OFFER_ANSWER_MS, type AppMessage } from '../shared/capture'
import { decide, subjectOf, type DownloadLike } from './decide'
import type { Link } from './link'

/** 'b=2; a=1': longer paths first. */
export function cookieHeader(cookies: { name: string; value: string; path: string }[]): string {
  return [...cookies]
    .sort((a, b) => b.path.length - a.path.length)
    .map((cookie) => (cookie.name === '' ? cookie.value : `${cookie.name}=${cookie.value}`))
    .join('; ')
}

/**
 * What happens to a download between the browser and the app. The browser holds a
 * download until keep() is called. The flow calls it exactly once for every download,
 * except after a cancel that worked: then the app has the download and the browser's
 * copy is gone. In every doubt the browser keeps its copy; two copies can happen,
 * none cannot.
 */
export interface CaptureFlow {
  /** A download has started. keep: "the browser keeps this download". */
  download(item: DownloadLike, keep: () => void): void
  /** Something the app said. */
  app(message: AppMessage): void
  /** The link's status or rules are others now. */
  linkChanged(): void
  /** A click with Alt held: the download that follows stays with the browser. */
  altClick(): void
  /** "Download later" on a link. */
  later(link: { url: string; page: string | null }): void
}

export interface CaptureFlowEnv {
  link: Pick<Link, 'status' | 'rules' | 'send'>
  /** The Cookie header the browser would send to this address. */
  cookieFor(address: string): Promise<string>
  cancel(id: number): Promise<void>
  /** Takes a download off the browser's list. */
  erase(id: number): Promise<void>
  userAgent: string
  now(): number
  setTimeout(cb: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
}

/** A download the app has been asked about, or is about to be. */
interface Offer {
  /** The browser's id of the download. */
  downloadId: number
  keep: () => void
  timer: unknown
  /** The offer has gone out to the app. */
  sent: boolean
}

export function createCaptureFlow(env: CaptureFlowEnv): CaptureFlow {
  const offers = new Map<number, Offer>()
  let nextOfferId = 1
  let altClickAt = Number.NEGATIVE_INFINITY

  /** The browser keeps this download. Only the first call for an offer does anything. */
  function handBack(offerId: number): void {
    const offer = offers.get(offerId)
    if (!offer) return
    offers.delete(offerId)
    env.clearTimeout(offer.timer)
    offer.keep()
  }

  /** '' when the browser cannot name the cookies: the download is offered without them. */
  async function cookieOf(address: string): Promise<string> {
    try {
      return await env.cookieFor(address)
    } catch {
      return ''
    }
  }

  /** The app has the download in its list: the browser's copy goes. */
  async function takeOver(offerId: number, offer: Offer): Promise<void> {
    try {
      await env.cancel(offer.downloadId)
    } catch {
      // The browser could not let go of its copy, so the app is told to let go of its own.
      env.link.send({ type: 'withdraw', offerId })
      offer.keep()
      return
    }
    try {
      await env.erase(offer.downloadId)
    } catch {
      // It is cancelled. A line in the browser's list is all that stays.
    }
  }

  return {
    download(item, keep) {
      const why = decide(item, {
        status: env.link.status(),
        rules: env.link.rules(),
        altClickAt,
        now: env.now()
      })
      if (why !== null) return keep()
      const subject = subjectOf(item)
      const offerId = nextOfferId++
      const offer: Offer = {
        downloadId: item.id,
        keep,
        sent: false,
        // No answer in time: the app is told to let go, and the browser keeps the download.
        timer: env.setTimeout(() => {
          if (offers.get(offerId) !== offer) return
          if (offer.sent) env.link.send({ type: 'withdraw', offerId })
          handBack(offerId)
        }, OFFER_ANSWER_MS)
      }
      offers.set(offerId, offer)
      void cookieOf(subject.url).then((cookie) => {
        // Handed back meanwhile: the link went down, or the time ran out.
        if (offers.get(offerId) !== offer) return
        offer.sent = env.link.send({
          type: 'offer',
          offerId,
          url: item.url,
          finalUrl: subject.url,
          fileName: subject.fileName,
          mime: item.mime || null,
          totalBytes: subject.totalBytes,
          referrer: subject.sourcePage,
          cookie,
          userAgent: env.userAgent
        })
        if (!offer.sent) handBack(offerId)
      })
    },

    app(message) {
      if (message.type !== 'accepted' && message.type !== 'declined') return
      const offer = offers.get(message.offerId)
      // An answer that crossed a give-up finds no offer: the browser has kept its copy.
      if (!offer || !offer.sent) return
      if (message.type === 'declined') return handBack(message.offerId)
      offers.delete(message.offerId)
      env.clearTimeout(offer.timer)
      void takeOver(message.offerId, offer)
    },

    linkChanged() {
      if (env.link.status() === 'connected') return
      // Nobody is left to answer: every download that waits goes back to the browser.
      for (const offerId of [...offers.keys()]) handBack(offerId)
    },

    altClick() {
      altClickAt = env.now()
    },

    later(link) {
      if (env.link.status() !== 'connected') return
      void cookieOf(link.url).then((cookie) => {
        env.link.send({
          type: 'later',
          url: link.url,
          referrer: link.page,
          cookie,
          userAgent: env.userAgent
        })
      })
    }
  }
}
