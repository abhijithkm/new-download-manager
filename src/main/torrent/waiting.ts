import type { OutsideTorrent } from '../../shared/types'

/** The torrents from outside that wait until the window has shown them, the oldest first. */
export interface WaitingTorrents {
  add(what: OutsideTorrent): void
  /** It goes on waiting. */
  first(): OutsideTorrent | null
  /** The first one was shown: it waits no more. */
  shown(): void
}

/** How many may wait. */
const MOST_WAITING = 20
/** How long an offer waits. The torrent service knows its offers for the same time. */
const OFFER_LIFE_MS = 30 * 60_000

interface Waiting {
  what: OutsideTorrent
  since: number
}

/**
 * It holds the newest 20, and an offer for 30 minutes, as the service holds its offers. gone is
 * called for each one that is dropped.
 */
export function createWaitingTorrents(deps: { now(): Date; gone(): void }): WaitingTorrents {
  let list: Waiting[] = []
  /** The one first() gave last. One that arrives meanwhile may push it out of the list. */
  let given: Waiting | null = null

  function dropOutOfDate(): void {
    const now = deps.now().getTime()
    const fresh = list.filter((item) => 'magnet' in item.what || now - item.since <= OFFER_LIFE_MS)
    const dropped = list.length - fresh.length
    list = fresh
    for (let n = 0; n < dropped; n++) deps.gone()
  }

  return {
    add(what) {
      dropOutOfDate()
      list.push({ what, since: deps.now().getTime() })
      if (list.length > MOST_WAITING) {
        list.shift()
        deps.gone()
      }
    },

    first() {
      dropOutOfDate()
      given = list[0] ?? null
      return given?.what ?? null
    },

    shown() {
      // Only the one the window was given: another may be the first by now.
      list = list.filter((item) => item !== given)
      given = null
    }
  }
}
