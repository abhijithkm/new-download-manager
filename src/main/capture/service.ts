import { PROTOCOL, ruleAgainst, type AppMessage, type ExtensionMessage } from '../../shared/capture'
import type { OutsideTorrent, Settings } from '../../shared/types'
import type { AddResult, CapturedDownload, CapturedResult, NewVideo } from '../downloads/manager'
import { captureRules } from '../settings/settings'
import { MAX_TORRENT_BYTES } from '../torrent/meta'
import type { TorrentLook, TorrentService } from '../torrent/service'
import type { TabAsk, TabOffer, TabPick } from '../video/tab'
import { askOf, laterAddressOf, offerIdOf, parseMessage, type Peer } from './messages'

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
  /** The video work. Without it browsers are told this app has none. */
  video?: {
    find(ask: TabAsk): Promise<TabOffer>
    addVideo(video: NewVideo): Promise<AddResult>
  }
  /** The torrent work. Without it a torrent file is a download like any other. */
  torrent?: {
    fromBrowser: TorrentService['fromBrowser']
    /** Brings the window forward and hands it the torrent. */
    show(what: OutsideTorrent): void
  }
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
/** How long a browser may pick from a list it was given. */
const LIST_MS = 600000
/** The lists one browser may pick from. */
const MAX_LISTS = 10

const STARTED = 'Download started'
const NO_ENGINE = 'Video engine could not start'
const NO_VIDEO = 'No video found on this page'
const OUT_OF_DATE = 'That list is out of date. Press the button again.'
const UNUSABLE = 'The browser sent something this app cannot use'
/** For "Download later" on a magnet link: nothing of a torrent starts before its files are chosen. */
const CLICK_IT = 'Click the magnet link itself, or paste it into Add URL, to choose its files'
const NOT_ADDED = 'Could not add the download'

type OfferMessage = Extract<ExtensionMessage, { type: 'offer' }>
type LaterMessage = Extract<ExtensionMessage, { type: 'later' }>
type VideoMessage = Extract<ExtensionMessage, { type: 'video' }>
type PickMessage = Extract<ExtensionMessage, { type: 'videoPick' }>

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

/** A tab is being looked at. A newer question under the same number takes this one's place. */
interface Looking {
  /** The questions its answer is for: its own, and those whose place it took. */
  questions: number
}

/** A list a browser was given. Its picks can hold a login: it is dropped as soon as it can be. */
interface VideoList {
  picks: TabPick[]
  /** One of its rows is being added. */
  adding: boolean
  timer: ReturnType<typeof setTimeout>
}

/** One browser's questions about video, by their number, for as long as it is connected. */
interface Viewer {
  looking: Map<number, Looking>
  /** The oldest first. */
  lists: Map<number, VideoList>
}

/** The part of the conversation that is about a tab's video. Every question and every pick is answered once. */
interface VideoTalk {
  ask(peer: Peer, message: VideoMessage): Promise<void>
  pick(peer: Peer, message: PickMessage): Promise<void>
  gone(peer: Peer): void
  stop(): void
}

function none(askId: number, message: string): AppMessage {
  return { type: 'videoNone', askId, message, protected: false }
}

function added(askId: number, ok: boolean, message: string): AppMessage {
  return { type: 'videoAdded', askId, ok, message }
}

function createVideoTalk(
  deps: Pick<CaptureDeps, 'video' | 'addCaptured' | 'stopCountdown' | 'announce'>,
  tell: (peer: Peer, message: AppMessage) => void
): VideoTalk {
  /** By the browser's id. A browser that is not in here any more is told nothing. */
  const viewers = new Map<number, Viewer>()

  function viewerOf(peer: Peer): Viewer {
    const known = viewers.get(peer.id)
    if (known) return known
    const viewer: Viewer = { looking: new Map(), lists: new Map() }
    viewers.set(peer.id, viewer)
    return viewer
  }

  function forget(viewer: Viewer, askId: number): void {
    clearTimeout(viewer.lists.get(askId)?.timer)
    viewer.lists.delete(askId)
  }

  function remember(viewer: Viewer, askId: number, picks: TabPick[]): void {
    const timer = setTimeout(() => viewer.lists.delete(askId), LIST_MS)
    timer.unref?.()
    viewer.lists.set(askId, { picks, adding: false, timer })
    for (const old of [...viewer.lists.keys()].slice(0, -MAX_LISTS)) forget(viewer, old)
  }

  function leave(viewer: Viewer): void {
    viewer.looking.clear()
    for (const askId of viewer.lists.keys()) forget(viewer, askId)
  }

  /** Never rejects. */
  async function look(
    video: NonNullable<CaptureDeps['video']>,
    m: VideoMessage
  ): Promise<TabOffer> {
    const { tab, title, pages, media, here, player, userAgent } = m
    const cookies = m.login ?? []
    try {
      return await video.find({ tab, title, pages, media, here, player, userAgent, cookies })
    } catch {
      return { ok: false, message: NO_VIDEO, protected: false }
    }
  }

  async function add(picked: TabPick, cookie: string): Promise<AddResult> {
    if (picked.kind === 'file') return deps.addCaptured({ ...picked.file, cookie })
    // Only an app with video work gives out a list.
    return deps.video?.addVideo(picked.video) ?? { ok: false, message: NO_ENGINE }
  }

  return {
    async ask(peer, message) {
      const { askId } = message
      if (!deps.video) return tell(peer, none(askId, NO_ENGINE))
      const viewer = viewerOf(peer)
      forget(viewer, askId)
      const looking = { questions: (viewer.looking.get(askId)?.questions ?? 0) + 1 }
      viewer.looking.set(askId, looking)
      const offer = await look(deps.video, message)
      // The browser went away, or it asked again under this number. In that case the newer
      // list answers both: a row picked from the older one would stand for another video.
      if (viewer.looking.get(askId) !== looking) return
      viewer.looking.delete(askId)
      if (offer.ok) remember(viewer, askId, offer.picks)
      const answer: AppMessage = offer.ok
        ? {
            type: 'videoOffer',
            askId,
            title: offer.title,
            rows: offer.rows,
            preferred: offer.preferred
          }
        : { type: 'videoNone', askId, message: offer.message, protected: offer.protected }
      for (let i = 0; i < looking.questions; i++) tell(peer, answer)
    },

    async pick(peer, { askId, choice, cookie }) {
      const viewer = viewerOf(peer)
      const list = viewer.lists.get(askId)
      const picked = list?.picks[choice]
      // One download comes of a list: while a row is added, no other one is taken.
      if (!list || !picked || list.adding) return tell(peer, added(askId, false, OUT_OF_DATE))
      list.adding = true
      let result: AddResult | null = null
      try {
        deps.stopCountdown()
        result = await add(picked, cookie)
      } catch {
        // Nobody knows how far it came. A second pick could start it twice, so there is none.
      }
      // Refused: nothing was started, and the browser may pick again. Its list can be gone by
      // now, or another one can stand under its number: that one is left alone.
      if (result?.ok === false) list.adding = false
      else if (viewer.lists.get(askId) === list) forget(viewer, askId)
      // Told before it is shown: whatever comes of that, the browser knows it was added.
      if (viewers.get(peer.id) === viewer) {
        const why = result === null ? NOT_ADDED : result.ok ? STARTED : result.message
        tell(peer, added(askId, result?.ok === true, why))
      }
      if (!result?.ok) return
      const name = picked.kind === 'video' ? picked.video.title : picked.file.url
      try {
        deps.announce(result.id, name, STARTED)
      } catch {
        // It is downloaded all the same.
      }
    },

    gone(peer) {
      const viewer = viewers.get(peer.id)
      if (!viewer) return
      leave(viewer)
      viewers.delete(peer.id)
    },

    stop() {
      for (const viewer of viewers.values()) leave(viewer)
      viewers.clear()
    }
  }
}

/** Is it worth asking whether this is a torrent file? One of an unknown size may be. */
function maybeTorrent(o: OfferMessage): boolean {
  const saysSo = /\.torrent$/i.test(o.fileName) || o.mime === 'application/x-bittorrent'
  return saysSo && (o.totalBytes === null || o.totalBytes <= MAX_TORRENT_BYTES)
}

/**
 * The app's side of the conversation with the browsers. A browser offers a download
 * and holds its own copy until it hears "accepted"; the app says so only once the
 * download is in its list, or once it has read the torrent file whose files the
 * window shows. When in doubt the browser keeps its copy: two copies can happen,
 * none cannot. The one exception is a torrent file whose files are shown: if the app
 * ends before the owner has chosen, that small file has to be fetched again.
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

  const videoTalk = createVideoTalk(deps, tell)

  function state(): AppMessage {
    const video = deps.video !== undefined
    return { type: 'state', protocol: PROTOCOL, video, ...captureRules(deps.settings()) }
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
    deps.announce(result.id, offer.fileName, STARTED)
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
    if (deps.torrent && maybeTorrent(o)) void lookFirst(deps.torrent, peer, o, key, asking)
    else add(peer, o, key, asking)
  }

  /** Asks whether it is a torrent. If it is none, it goes on as any other download. */
  async function lookFirst(
    torrent: NonNullable<CaptureDeps['torrent']>,
    peer: Peer,
    o: OfferMessage,
    key: string,
    asking: Asking
  ): Promise<void> {
    let look: TorrentLook | null = null
    try {
      look = await torrent.fromBrowser({
        // The cookie is the one for this address. Where the download started can be another site.
        url: o.finalUrl,
        referrer: o.referrer,
        cookie: o.cookie,
        userAgent: o.userAgent
      })
    } catch {
      // Nobody knows what it is: the server is asked for it as for any other download.
    }
    if (!look?.ok && !asking.withdrawn) return add(peer, o, key, asking)
    // It ends here, without a row: there is nothing to take out and nothing to take back.
    if (offers.get(key) === asking) offers.delete(key)
    // Withdrawn: the browser kept its copy. It is told nothing, and nothing is shown.
    if (!look?.ok || asking.withdrawn) return
    tell(peer, { type: 'accepted', offerId: o.offerId })
    torrent.show({ offer: look.offer })
  }

  function add(peer: Peer, o: OfferMessage, key: string, asking: Asking): void {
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

  /** A browser that waits for an answer gets one, also to what cannot be used. So does the owner. */
  function refuse(peer: Peer, raw: unknown): void {
    const offerId = offerIdOf(raw)
    if (offerId !== null) return tell(peer, { type: 'declined', offerId })
    const address = laterAddressOf(raw)
    if (address !== null) return deps.refused(/^magnet:/i.test(address) ? CLICK_IT : UNUSABLE)
    const about = askOf(raw)
    if (about === null) return
    const { type, askId } = about
    tell(peer, type === 'video' ? none(askId, UNUSABLE) : added(askId, false, UNUSABLE))
  }

  return {
    message(peer, raw) {
      const message = parseMessage(raw)
      if (message === null) return refuse(peer, raw)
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
        // The capture rules are not asked about a video: the owner clicked for it.
        case 'video':
          return void videoTalk.ask(peer, message)
        case 'videoPick':
          return void videoTalk.pick(peer, message)
      }
    },

    gone(peer) {
      videoTalk.gone(peer)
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
      videoTalk.stop()
      for (const [key, known] of offers) {
        if (known.state === 'asking') known.withdrawn = true
        forget(key)
      }
    }
  }
}
