/** What the list under the button shows. */
export type ListView =
  { title: string; lines: string[]; preferred: number } | { note: string; hint?: string | null }

/** A place for the button in a player. */
export interface Place {
  side: 'right' | 'left'
  /** How far down it is, as a part of the player's height. */
  down: number
}

/** The places the button can have, in the order they are tried. */
export const PLACES: readonly Place[] = [
  { side: 'right', down: 0 },
  { side: 'left', down: 0 },
  { side: 'right', down: 1 / 3 },
  { side: 'left', down: 1 / 3 }
]

/** The button over a player and the list under it. */
export interface Overlay {
  /** The page cannot reach it: the root is closed. The script and its tests read it here. */
  root: ShadowRoot
  /** Puts the button at a place in a player's box, 8 px inside its edges and the window's. */
  showAt(box: DOMRect, place: Place): void
  /** Where the button is in the window, once it was put somewhere. */
  buttonBox(): DOMRect
  hide(): void
  /** Whether an event came from the button or its list. */
  owns(event: Event): boolean
  setButton(text: string, enabled: boolean): void
  /** null closes the list. */
  setList(view: ListView | null): void
  onButton(cb: (event: Event) => void): void
  onRow(cb: (index: number, event: Event) => void): void
}

const HTML = 'http://www.w3.org/1999/xhtml'

/** How far the button stays from the edges of the player and of the window. */
const GAP = 8

/** What the page does not hear when it happens on the button: the player under it would act on it. */
const KEPT = ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup']

/**
 * The panel is dark with a light edge, so that it stands out on a dark picture as well as
 * on a bright one. Only the button and the list take the pointer: what is beside them
 * belongs to the player. --room is the width the window has for them; showAt sets it.
 */
const STYLE = `
.frame {
  display: flex;
  flex-direction: column;
  gap: 6px;
  box-sizing: border-box;
  max-width: var(--room);
  color: #ffffff;
  color-scheme: dark;
  direction: ltr;
  font: 13px/1.45 system-ui, sans-serif;
  text-align: left;
  user-select: none;
}

button {
  box-sizing: border-box;
  margin: 0;
  color: inherit;
  font: inherit;
  text-align: inherit;
  cursor: pointer;
}

button:focus-visible {
  outline: 2px solid #7ea6f6;
  outline-offset: -2px;
}

.button,
.list {
  border: 1px solid rgba(255, 255, 255, 0.4);
  border-radius: 6px;
  background: rgba(20, 26, 40, 0.94);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
  pointer-events: auto;
}

.holder {
  display: flex;
  flex: none;
  cursor: default;
  pointer-events: auto;
}

.button {
  padding: 5px 12px;
  font-weight: 600;
  white-space: nowrap;
}

.button:hover:enabled {
  background: rgba(43, 54, 80, 0.97);
}

.button:disabled {
  color: #d5dae5;
  pointer-events: none;
}

.list {
  box-sizing: border-box;
  min-width: min(200px, var(--room));
  max-width: min(360px, var(--room));
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px;
  overflow-wrap: anywhere;
}

.list p {
  margin: 0;
  padding: 4px 8px;
}

.list .title {
  font-weight: 600;
}

.list .hint {
  color: #d5dae5;
}

.row {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 4px;
  background: none;
}

.row[aria-current='true'] {
  background: rgba(255, 255, 255, 0.14);
}

.row:hover {
  background: rgba(255, 255, 255, 0.24);
}
`

/**
 * Gives the root its style. A page may refuse style elements (its Content-Security-Policy);
 * a style sheet made in script is not one. The element is for where there is no such thing.
 */
function addStyle(doc: Document, root: ShadowRoot): void {
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(STYLE)
    root.adoptedStyleSheets = [sheet]
  } catch {
    const style = doc.createElementNS(HTML, 'style')
    style.textContent = STYLE
    root.append(style)
  }
}

/** The width of the window without its scroll bar, which "right" is not measured from. */
function widthOf(doc: Document): number {
  const measured = doc.compatMode === 'BackCompat' ? doc.body : doc.documentElement
  return measured?.clientWidth || doc.defaultView?.innerWidth || 0
}

/** Makes the button and its list for a document. Nothing is in the page before showAt. */
export function createOverlay(doc: Document): Overlay {
  function make(tag: string, className: string, text = ''): HTMLElement {
    const element = doc.createElementNS(HTML, tag) as HTMLElement
    element.className = className
    // Never as markup: titles and lines come from web pages.
    element.textContent = text
    return element
  }

  const host = doc.createElementNS(HTML, 'div') as HTMLElement
  /** With "important", so that a style sheet of the page cannot hide or move it by accident. */
  const place = (name: string, value: string): void =>
    host.style.setProperty(name, value, 'important')
  place('all', 'initial')
  place('position', 'fixed')
  place('z-index', '2147483647')
  place('pointer-events', 'none')
  place('display', 'none')
  for (const type of KEPT) host.addEventListener(type, (event) => event.stopPropagation())
  // A press takes the focus, and with it the keys: Space would press the button again
  // where it paused the video before.
  host.addEventListener('mousedown', (event) => event.preventDefault())

  const root = host.attachShadow({ mode: 'closed' })
  addStyle(doc, root)
  const frame = make('div', 'frame')
  const button = make('button', 'button') as HTMLButtonElement
  button.type = 'button'
  // A switched-off button hears no press, and the press takes the focus all the same.
  // What holds the button hears it in its place.
  const holder = make('div', 'holder')
  holder.append(button)
  frame.append(holder)
  root.append(frame)

  let list: HTMLElement | null = null
  let rowChosen: (index: number, event: Event) => void = () => undefined

  function rowsOf(lines: string[], preferred: number): HTMLElement[] {
    return lines.map((line, index) => {
      const row = make('button', 'row', line) as HTMLButtonElement
      row.type = 'button'
      if (index === preferred) row.setAttribute('aria-current', 'true')
      row.addEventListener('click', (event) => rowChosen(index, event))
      return row
    })
  }

  function contentOf(view: ListView): HTMLElement[] {
    if ('note' in view) {
      const note = make('p', 'note', view.note)
      note.setAttribute('role', 'status')
      return view.hint ? [note, make('p', 'hint', view.hint)] : [note]
    }
    const title = make('p', 'title', view.title)
    title.dir = 'auto'
    return [title, ...rowsOf(view.lines, view.preferred)]
  }

  return {
    root,
    showAt(box, { side, down }) {
      const width = widthOf(doc)
      const top = Math.max(GAP, box.top + Math.max(GAP, box.height * down))
      const beside = Math.max(GAP, (side === 'left' ? box.left : width - box.right) + GAP)
      place('top', `${top}px`)
      place('right', side === 'right' ? `${beside}px` : 'auto')
      place('left', side === 'left' ? `${beside}px` : 'auto')
      // The list begins at the same edge as the button and goes on into the window. It is no
      // wider than the room there, and scrolls inside itself when it is taller.
      frame.style.alignItems = side === 'left' ? 'flex-start' : 'flex-end'
      frame.style.setProperty('--room', `${width - beside - GAP}px`)
      frame.style.maxHeight = `calc(100vh - ${top + GAP}px)`
      place('display', 'block')
      // Not to the body: pages replace that one. A page that took the element out gets it again.
      if (host.parentNode !== doc.documentElement) doc.documentElement.append(host)
    },
    buttonBox: () => button.getBoundingClientRect(),
    hide: () => place('display', 'none'),
    owns: (event) => event.composedPath().includes(host),
    setButton(text, enabled) {
      if (button.textContent !== text) button.textContent = text
      button.disabled = !enabled
    },
    setList(view) {
      list?.remove()
      list = null
      if (view === null) return
      list = make('div', 'list')
      list.append(...contentOf(view))
      frame.append(list)
    },
    onButton(cb) {
      button.addEventListener('click', cb)
    },
    onRow(cb) {
      rowChosen = cb
    }
  }
}
