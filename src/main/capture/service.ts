import { PROTOCOL, ruleAgainst, type AppMessage, type ExtensionMessage } from '../../shared/capture'
import type { Settings } from '../../shared/types'
import type { CapturedDownload, CapturedResult } from '../downloads/manager'
import { captureRules } from '../settings/settings'
import { offerIdOf, parseMessage, type Peer } from './messages'

export interface CaptureDeps {
  settings(): Settings
  updateSettings(patch: Partial<Settings>): void
  onSettingsChange(cb: (now: Settings, changed: (keyof Settings)[]) => void): () => void
  peers(): Peer[]
  addCaptured(d: CapturedDownload): Promise<CapturedResult>
  /** Takes a row out again, with what it has on disk. */
  drop(id: number): Promise<void>
  engineUp(): boolean
  stopCountdown(): void
  announce(id: number, fallbackName: string, title: string): void
  refused(message: string): void
}

export interface Capture {
  /** Something a browser sent. It is checked here before anything acts on it. */
  message(peer: Peer, raw: unknown): void
  /** A browser's connection ended. */
  gone(peer: Peer): void
  stop(): void
}

/** How long after "accepted" a browser may still take its download back. */
const TAKE_BACK_MS = 60000
/** The settings a browser decides by. A change of one of them goes to every browser. */
const RULE_KEYS: (keyof Settings)[] = [
  'captureOn',
  'blockedTypes',
  'captureMinSizeOn',
  'captureMinSizeKb',
  'captureOffSites'
]

type OfferMessage = Extract<ExtensionMessage, { type: 'offer' }>
type LaterMessage = Extract<ExtensionMessage, { type: 'later' }>

/** The server is being asked. withdrawn: the browser keeps its copy, whatever the answer. */
interface Asking {
  state: 'asking'
  withdrawn: boolean
}

/** The browser was told "accepted". For a while it may still take the download back. */
interface Accepted {
  state: 'accepted'
  rowId: number
  /** The row was in the list before the offer: it is not this offer's to take out. */
  continued: boolean
  timer: ReturnType<typeof setTimeout>
}

/**
 * The app's side of the conversation with the browsers. A browser offers a download
 * and holds its own copy until it hears "accepted"; the app says so only once the
 * download is in its list. When in doubt the browser keeps its copy: two copies can
 * happen, none cannot.
 */
export function createCapture(deps: CaptureDeps): Capture {
  /** Offers that are open or can still be taken back, by browser and offer id. */
  const offers = new Map<string, Asking | Accepted>()

  function keyOf(peer: Peer, offerId: number): string {
    return `${peer.id}:${offerId}`
  }

  /** A browser whose connection has just ended cannot be told anything, and need not be. */
  function tell(peer: Peer, message: AppMessage): void {
    try {
      peer.send(message)
    } catch {
      // Its side of an open offer is settled by gone().
    }
  }

  function state(): AppMessage {
    return { type: 'state', protocol: PROTOCOL, video: false, ...captureRules(deps.settings()) }
  }

  function drop(id: number): void {
    deps.drop(id).catch(() => {})
  }

  function forget(key: string): void {
    const known = offers.get(key)
    if (known?.state === 'accepted') clearTimeout(known.timer)
    offers.delete(key)
  }

  function answered(
    peer: Peer,
    offer: OfferMessage,
    key: string,
    asking: Asking,
    result: CapturedResult
  ): void {
    if (offers.get(key) === asking) offers.delete(key)
    if (!result.ok) {
      if (!asking.withdrawn) tell(peer, { type: 'declined', offerId: offer.offerId })
      return
    }
    const continued = result.continued === true
    if (asking.withdrawn) {
      // The browser kept its copy and was told nothing: this one goes again.
      if (!continued) drop(result.id)
      return
    }
    tell(peer, { type: 'accepted', offerId: offer.offerId })
    deps.announce(result.id, offer.fileName, 'Download started')
    const timer = setTimeout(() => {
      const known = offers.get(key)
      if (known?.state === 'accepted' && known.timer === timer) offers.delete(key)
    }, TAKE_BACK_MS)
    timer.unref?.()
    offers.set(key, { state: 'accepted', rowId: result.id, continued, timer })
  }

  function offer(peer: Peer, o: OfferMessage): void {
    // New work stops a shut-down countdown at once: the answer may take longer than it has left.
    deps.stopCountdown()
    const key = keyOf(peer, o.offerId)
    // The same offer again while the server is asked: the one answer will do for both.
    if (offers.get(key)?.state === 'asking') return
    forget(key)
    const subject = {
      url: o.finalUrl,
      fileName: o.fileName,
      totalBytes: o.totalBytes,
      sourcePage: o.referrer
    }
    if (!deps.engineUp() || ruleAgainst(subject, captureRules(deps.settings())) !== null) {
      tell(peer, { type: 'declined', offerId: o.offerId })
      return
    }
    const asking: Asking = { state: 'asking', withdrawn: false }
    offers.set(key, asking)
    deps
      .addCaptured({
        url: o.finalUrl,
        sourcePage: o.referrer,
        cookie: o.cookie,
        userAgent: o.userAgent,
        expect: { totalBytes: o.totalBytes, mime: o.mime, fileName: o.fileName }
      })
      .then(
        (result) => answered(peer, o, key, asking, result),
        () => answered(peer, o, key, asking, { ok: false, message: '' })
      )
  }

  function withdraw(peer: Peer, offerId: number): void {
    const key = keyOf(peer, offerId)
    const known = offers.get(key)
    if (!known) return
    if (known.state === 'asking') {
      known.withdrawn = true
      return
    }
    forget(key)
    if (!known.continued) drop(known.rowId)
  }

  function later(l: LaterMessage): void {
    deps.stopCountdown()
    deps
      .addCaptured({
        url: l.url,
        sourcePage: l.referrer,
        cookie: l.cookie,
        userAgent: l.userAgent,
        later: true
      })
      .then(
        (result) => {
          if (result.ok) deps.announce(result.id, l.url, 'Saved for later')
          else deps.refused(result.message)
        },
        () => deps.refused(l.url)
      )
  }

  function site(host: string, capture: boolean): void {
    const before = deps.settings().captureOffSites
    const listed = before.includes(host)
    if (capture !== listed) return
    try {
      deps.updateSettings({
        captureOffSites: capture ? before.filter((name) => name !== host) : [...before, host]
      })
    } catch {
      // The list is full. It stays as it is, and the popup shows that when it asks again.
    }
  }

  const stopListening = deps.onSettingsChange((_now, changed) => {
    if (!changed.some((key) => RULE_KEYS.includes(key))) return
    const message = state()
    for (const peer of deps.peers()) tell(peer, message)
  })

  return {
    message(peer, raw) {
      const message = parseMessage(raw)
      if (message === null) {
        const offerId = offerIdOf(raw)
        if (offerId !== null) tell(peer, { type: 'declined', offerId })
        return
      }
      switch (message.type) {
        case 'hello':
          return tell(peer, state())
        case 'offer':
          return offer(peer, message)
        case 'withdraw':
          return withdraw(peer, message.offerId)
        case 'later':
          return later(message)
        case 'site':
          return site(message.host, message.capture)
      }
    },

    gone(peer) {
      const mine = `${peer.id}:`
      for (const [key, known] of offers) {
        if (!key.startsWith(mine)) continue
        // It never heard "accepted": its copy is the one that stays.
        if (known.state === 'asking') known.withdrawn = true
        // It did hear "accepted" and may have let go of its copy: the row stays.
        else forget(key)
      }
    },

    stop() {
      stopListening()
      for (const [key, known] of offers) {
        if (known.state === 'asking') known.withdrawn = true
        forget(key)
      }
    }
  }
}
