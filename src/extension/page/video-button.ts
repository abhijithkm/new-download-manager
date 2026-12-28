import { createOverlay, PLACES, type ListView, type Overlay } from './overlay'
import { placeCheck } from './page-controls'
import { isPlayer, playerAt } from './players'

/** How the script reaches the extension's worker. */
export interface Messenger {
  send(message: unknown): Promise<unknown>
}

const DOWNLOAD = 'Download video'
const PROTECTED = "Protected video, can't download"
const LOOKING = 'Looking for video…'
const STARTING = 'Starting…'
const STARTED = 'Download started'
// Not from src/shared/name.ts: this script has to be one file (see vite.extension.config.ts).
const NO_ANSWER = 'Otter Download Manager did not answer'

/** The pointer, and what lies under the button, are looked at this often at most. */
const LOOK_MS = 100
/** How long the worker's word on whether the button may be shown counts. */
const ASK_AGAIN_MS = 5000
/** How long the button stays after the pointer left it and its player. */
const LEAVE_MS = 800
/** How long the list says that the download started before it closes. */
const STARTED_MS = 1500
/** How far from the pointer the button comes up at least, in pixels. */
const CLEAR = 8

const NEVER = -Infinity

/** The fields of a message, or none when it is not one. */
function fieldsOf(answer: unknown): Record<string, unknown> {
  return typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {}
}

type AskAnswer =
  | { ok: true; askId: number; title: string; lines: string[]; preferred: number }
  | { ok: false; message: string; protected: boolean; hint: string | null }

/** The worker's answer to "video-ask", or null when it is none. */
function askAnswerOf(answer: unknown): AskAnswer | null {
  const a = fieldsOf(answer)
  const isList =
    a.ok === true &&
    typeof a.askId === 'number' &&
    typeof a.title === 'string' &&
    typeof a.preferred === 'number' &&
    Array.isArray(a.lines) &&
    a.lines.every((line) => typeof line === 'string')
  const isReason =
    a.ok === false &&
    typeof a.message === 'string' &&
    typeof a.protected === 'boolean' &&
    (a.hint === null || typeof a.hint === 'string')
  return isList || isReason ? (a as AskAnswer) : null
}

/** The address a video plays, or null when it is no web address: a script feeds it, or nothing does. */
function webSrc({ currentSrc }: HTMLVideoElement): string | null {
  return /^https?:\/\//.test(currentSrc) ? currentSrc : null
}

function areaOf(video: HTMLVideoElement): number {
  const { width, height } = video.getBoundingClientRect()
  return width * height
}

/** What the list says after a row was picked, and whether that is a download. */
function pickAnswerOf(answer: unknown): { started: boolean; note: string } {
  const { ok, message } = fieldsOf(answer)
  if (ok === true) return { started: true, note: STARTED }
  const reason = ok === false && typeof message === 'string' ? message : ''
  return { started: false, note: reason || NO_ANSWER }
}

/**
 * Puts a "Download video" button over the player under the pointer, and the list of its
 * qualities under the button. All it does itself is show them: whether the button may be
 * there, what can be downloaded and the download itself are the worker's.
 *
 * It runs in every page. Until the first video loads it only listens for that. It never
 * throws: a worker that cannot be reached is one that did not answer.
 *
 * trusted decides whether a click counts as the owner's, and word of a protected video as
 * the browser's; left out, event.isTrusted does.
 */
export function startVideoButton(
  win: Window,
  messenger: Messenger,
  options: { trusted?: (event: Event) => boolean } = {}
): void {
  const doc = win.document
  const trusted = options.trusted ?? ((event) => event.isTrusted)

  /** The videos that were heard of. Weak: a page that drops a video is rid of it. */
  const seen = new WeakSet<HTMLVideoElement>()
  const protectedVideos = new WeakSet<HTMLVideoElement>()
  /** Whether the worker was told of a protected video, and not yet that it is gone. */
  let protectedTold = false
  let watching = false
  let announced = false

  /** Whether the button may be shown, as the worker said last, and when it said so. */
  let allowed = false
  let answeredAt = NEVER
  /** When the question went out that has no answer yet. */
  let askedAt = NEVER

  let overlay: Overlay | null = null
  /** The player the button is on; null while there is none to be seen. */
  let player: HTMLVideoElement | null = null
  /** Where in its player the button is. */
  let place = PLACES[0]
  /** null while the pointer is outside the window. */
  let pointer: { x: number; y: number; onOverlay: boolean } | null = null
  /** When the pointer, or the page under it, moved last. */
  let movedAt = NEVER
  /** Since when the pointer is on neither a player nor the overlay; null while it is on one. */
  let awayFrom: number | null = null
  let leaveTimer: ReturnType<typeof setTimeout> | undefined
  /** A look was taken less than LOOK_MS ago; another one is wanted when that time is over. */
  let resting = false
  let restTimer: ReturnType<typeof setTimeout> | undefined
  let wanted = false
  /** The places of the button were looked at less than LOOK_MS ago. */
  let placed = false

  let listOpen = false
  /** The list waits for the worker. */
  let waiting = false
  /** Goes up with everything that makes an answer still on its way one to take no notice of. */
  let turn = 0
  let askId: number | null = null

  // The browser's own clock can be set back; this one only runs on.
  const now = (): number => performance.now()

  /** An answer, or undefined. After a reload of the extension the call itself can throw. */
  async function call(message: unknown): Promise<unknown> {
    try {
      return await messenger.send(message)
    } catch {
      return undefined
    }
  }

  /** The videos that were heard of and are still in the document. */
  const videos = (): HTMLVideoElement[] =>
    [...doc.getElementsByTagName('video')].filter((video) => seen.has(video))

  function askWhetherToShow(): void {
    const at = now()
    if (at - Math.max(answeredAt, askedAt) < ASK_AGAIN_MS) return
    askedAt = at
    void call({ type: 'video-here' }).then((answer) => {
      const { button } = fieldsOf(answer)
      allowed = button === true
      if (typeof button === 'boolean') answeredAt = now()
      if (askedAt === at) askedAt = NEVER
      look()
    })
  }

  /** Lets the worker know, once, that this document has a player. */
  function announce(): void {
    if (announced || !videos().some(isPlayer)) return
    announced = true
    askWhetherToShow()
  }

  /**
   * Lets the worker know, once, that the document has no protected video any more. A page
   * that takes its player out and unloads it then does so where nobody hears of it, so
   * this is asked again whenever a video loads or the pointer is looked at.
   */
  function takeBackProtected(): void {
    if (!protectedTold || videos().some((video) => protectedVideos.has(video))) return
    protectedTold = false
    void call({ type: 'video-protected', on: false })
  }

  /**
   * Works out what the pointer is on, and shows, moves or hides the button accordingly.
   * Returns the player the worker is to be asked about.
   */
  function look(): HTMLVideoElement | null {
    if (player !== null && !player.isConnected) hide()
    let on: HTMLVideoElement | null = null
    if (pointer !== null) {
      on = pointer.onOverlay ? player : playerAt(videos(), pointer.x, pointer.y)
    }
    if (on !== null) awayFrom = null
    else awayFrom ??= movedAt

    clearTimeout(leaveTimer)
    if (listOpen) {
      // The list belongs to its player, wherever the pointer is.
      follow()
      return null
    }
    if (!allowed) hide()
    else if (on !== null && (player !== null || now() - answeredAt < ASK_AGAIN_MS)) show(on)
    else follow()
    if (player !== null && awayFrom !== null) {
      leaveTimer = setTimeout(hide, Math.max(0, awayFrom + LEAVE_MS - now()))
    }
    return on
  }

  /** Looks now, or when the last look is LOOK_MS old. */
  function wantLook(): void {
    if (resting) {
      wanted = true
      return
    }
    rest()
    announce()
    takeBackProtected()
    if (look() !== null) askWhetherToShow()
  }

  /** Puts off the next look until LOOK_MS from now. */
  function rest(): void {
    resting = true
    clearTimeout(restTimer)
    restTimer = setTimeout(() => {
      resting = false
      placed = false
      if (!wanted) return
      wanted = false
      wantLook()
    }, LOOK_MS)
  }

  /**
   * Whether the button would come up under the pointer, or right beside it. The click on its
   * way there is for something else: the page may show a control of its own there next.
   */
  function isUnderPointer({ left, top, right, bottom }: DOMRect): boolean {
    if (pointer === null) return false
    const { x, y } = pointer
    return x >= left - CLEAR && x <= right + CLEAR && y >= top - CLEAR && y <= bottom + CLEAR
  }

  /**
   * Puts the button over a player, where it covers no control of the page. It stays at its
   * place as long as that one is free, and takes the first free one otherwise, but never one
   * under the pointer. Without a free one there is no button: the popup finds the video too.
   */
  function show(video: HTMLVideoElement): void {
    // A picture or a data file that the browser shows by itself: a button has no place there.
    if (!(doc.documentElement instanceof HTMLElement)) return
    if (pointer?.onOverlay) {
      follow()
      return
    }
    if (placed) {
      // An answer of the worker brought this look so soon: the places wait for the next one.
      wanted = true
      follow()
      return
    }
    const made = (overlay ??= makeOverlay())
    /** Where it is to be seen on this player already: going to it there is what it is for. */
    const stays = video === player ? place : null
    if (stays === null) place = PLACES[0]
    player = video
    drawButton()
    const box = video.getBoundingClientRect()
    const isFree = placeCheck(video, made.root.host)
    const free = [...new Set([place, ...PLACES])].find((one) => {
      made.showAt(box, one)
      const button = made.buttonBox()
      return (one === stays || !isUnderPointer(button)) && isFree(button)
    })
    if (free === undefined) hide()
    else place = free
    placed = true
    rest()
  }

  function hide(): void {
    if (player === null) return
    clearTimeout(leaveTimer)
    player = null
    if (pointer !== null) pointer.onOverlay = false
    endList()
    overlay?.hide()
  }

  /** Puts the button where its player is now. */
  function follow(): void {
    if (player !== null) overlay?.showAt(player.getBoundingClientRect(), place)
  }

  function drawButton(): void {
    if (player === null) return
    const off = protectedVideos.has(player)
    overlay?.setButton(off ? PROTECTED : DOWNLOAD, !off)
  }

  function setList(view: ListView): void {
    listOpen = true
    overlay?.setList(view)
  }

  function endList(): void {
    listOpen = false
    waiting = false
    askId = null
    turn += 1
    overlay?.setList(null)
  }

  function closeList(): void {
    if (!listOpen) return
    endList()
    if (pointer?.onOverlay) {
      // What it was on may be gone: from here on its place counts.
      pointer.onOverlay = false
      movedAt = now()
    }
    look()
  }

  /** Shows a note while the worker is asked. null when the list was closed in the meantime. */
  async function askWorker(note: string, message: unknown): Promise<{ answer: unknown } | null> {
    turn += 1
    const mine = turn
    askId = null
    waiting = true
    setList({ note })
    look()
    const answer = await call(message)
    if (mine !== turn) return null
    waiting = false
    return { answer }
  }

  async function askForList(event: Event): Promise<void> {
    if (!trusted(event) || player === null || protectedVideos.has(player) || waiting) return
    const video = player
    const src = webSrc(video)
    // Fed by a script, like another player here: then nobody can tell which stream is whose. One
    // of less than half its size is a preview or an advert beside a film, and does not count.
    const isOneOfSeveral =
      src === null &&
      videos().some(
        (other) =>
          other !== video &&
          isPlayer(other) &&
          webSrc(other) === null &&
          areaOf(other) >= areaOf(video) / 2
      )
    const asked = await askWorker(LOOKING, {
      type: 'video-ask',
      src,
      player: isOneOfSeveral ? 'several' : 'one'
    })
    if (asked === null) return
    const answer = askAnswerOf(asked.answer)
    if (answer === null) {
      setList({ note: NO_ANSWER })
    } else if (answer.ok) {
      askId = answer.askId
      setList(answer)
    } else {
      setList({ note: answer.message, hint: answer.hint })
      if (answer.protected) protectedVideos.add(video)
      drawButton()
    }
  }

  async function pick(choice: number, event: Event): Promise<void> {
    if (!trusted(event) || askId === null) return
    const asked = await askWorker(STARTING, { type: 'video-pick', askId, choice })
    if (asked === null) return
    const { started, note } = pickAnswerOf(asked.answer)
    setList({ note })
    if (!started) return
    const mine = turn
    setTimeout(() => {
      if (mine === turn) closeList()
    }, STARTED_MS)
  }

  /** At the first show: the button, and what is listened to only while there is one. */
  function makeOverlay(): Overlay {
    const made = createOverlay(doc)
    made.onButton((event) => void askForList(event))
    made.onRow((index, event) => void pick(index, event))
    const moved = (): void => {
      if (player === null) return
      follow()
      movedAt = now()
      wantLook()
    }
    doc.addEventListener('scroll', moved, { capture: true, passive: true })
    win.addEventListener('resize', moved)
    // A press of Escape that closed the list is not the page's as well, from its start to
    // its end: what lies around the player, such as a lightbox, would close with the list.
    let pressTaken = false
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (event.type === 'keydown' && (listOpen || !event.repeat)) pressTaken = listOpen
      if (!pressTaken) return
      event.stopImmediatePropagation()
      closeList()
    }
    doc.addEventListener('keydown', escape, true)
    doc.addEventListener('keyup', escape, true)
    doc.addEventListener(
      'pointerdown',
      (event) => {
        if (!made.owns(event)) closeList()
      },
      true
    )
    return made
  }

  /** From the first video on: where the pointer is. */
  function watchPointer(): void {
    if (watching) return
    watching = true
    const at = (event: PointerEvent): void => {
      const onOverlay = player !== null && overlay !== null && overlay.owns(event)
      pointer = { x: event.clientX, y: event.clientY, onOverlay }
      movedAt = now()
      wantLook()
    }
    doc.addEventListener('pointermove', at, { capture: true, passive: true })
    // A frame of the page takes the moves over it for itself: this is all that is heard of them.
    doc.addEventListener('pointerover', at, { capture: true, passive: true })
    doc.addEventListener(
      'pointerout',
      (event) => {
        // Onto nothing: out of the window, or of the frame this script runs in.
        if (event.relatedTarget !== null) return
        pointer = null
        movedAt = now()
        wantLook()
      },
      { capture: true, passive: true }
    )
  }

  /** Listens for something that happens to a video. These events do not climb: they are caught. */
  function onVideo(type: string, then: (video: HTMLVideoElement, event: Event) => void): void {
    doc.addEventListener(
      type,
      (event) => {
        const video = event.target
        if (!(video instanceof HTMLVideoElement)) return
        seen.add(video)
        watchPointer()
        then(video, event)
      },
      true
    )
  }

  onVideo('loadedmetadata', () => {
    announce()
    takeBackProtected()
  })
  onVideo('playing', announce)
  // These two count from the browser only: a page could make up any number of them, and
  // each is a message to the worker.
  onVideo('encrypted', (video, event) => {
    if (!trusted(event) || protectedVideos.has(video)) return
    protectedVideos.add(video)
    protectedTold = true
    void call({ type: 'video-protected', on: true })
    drawButton()
  })
  onVideo('emptied', (video, event) => {
    if (!trusted(event)) return
    protectedVideos.delete(video)
    drawButton()
    takeBackProtected()
  })
}
