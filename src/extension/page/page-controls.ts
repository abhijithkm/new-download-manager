/** What takes a click in a page. A frame counts as one: what is in it cannot be seen from here. */
const CONTROLS = [
  ':any-link',
  'iframe',
  'button',
  'input',
  'select',
  'textarea',
  'label',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role^="menuitem"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[contenteditable]:not([contenteditable="false"])'
].join()

/**
 * The points of the button that are looked at: its corners, its middle, and two more beside
 * that, so that a small control does not fit between them. The corners are taken 1 px
 * inside: a box ends before its right and its bottom edge.
 */
function pointsOf({ left, top, width, height }: DOMRect): [number, number][] {
  const right = left + width - 1
  const bottom = top + height - 1
  const middle = top + height / 2
  return [
    [left + 1, top + 1],
    [right, top + 1],
    [left + 1, bottom],
    [right, bottom],
    [left + width / 4, middle],
    [left + width / 2, middle],
    [left + (width * 3) / 4, middle]
  ]
}

/**
 * What a click at a point of the window meets, leaving our own element out; undefined
 * outside the window. The document names a web component as one thing: what it is made of
 * is asked of the component.
 */
function hitAt(doc: Document, x: number, y: number, own: Element): Element | undefined {
  let hit = doc.elementsFromPoint(x, y).find((element) => element !== own)
  for (;;) {
    const root = hit?.shadowRoot
    const inner = root?.elementsFromPoint(x, y).find((element) => element.getRootNode() === root)
    if (inner === undefined) return hit
    hit = inner
  }
}

/** What holds an element, as it is on the screen: also a part of a web component it was put into. */
function holderOf(element: Element): Element | null {
  const root = element.getRootNode()
  return (
    element.assignedSlot ?? element.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
  )
}

/** Whether an element lies over more than half of a box. */
function coversMost(element: Element, box: DOMRect): boolean {
  const own = element.getBoundingClientRect()
  const width = Math.min(own.right, box.right) - Math.max(own.left, box.left)
  const height = Math.min(own.bottom, box.bottom) - Math.max(own.top, box.top)
  return width > 0 && height > 0 && width * height > (box.width * box.height) / 2
}

/** Nine points spread over the part of a box that is in the window, three by three. */
function spreadOver(box: DOMRect): [number, number][] {
  const left = Math.max(0, box.left)
  const top = Math.max(0, box.top)
  const width = Math.min(window.innerWidth, box.right) - left
  const height = Math.min(window.innerHeight, box.bottom) - top
  const parts = [1 / 6, 1 / 2, 5 / 6]
  return parts.flatMap((down) =>
    parts.map((along): [number, number] => [left + width * along, top + height * down])
  )
}

/** How many of the nine points a control takes to be a sheet over the player: a third. */
const SHEET_POINTS = 3

/**
 * Tells of a place over a player whether the button can be there: all of it is in the
 * window, and no control of the page is under it. own is our own element, which may be
 * there already. Made anew for every look: it looks at the player as a whole once at most.
 */
export function placeCheck(player: HTMLVideoElement, own: Element): (button: DOMRect) => boolean {
  const doc = player.ownerDocument
  const playerBox = player.getBoundingClientRect()
  /** The controls that take a click at the nine points. */
  let spread: (Element | null)[] | undefined

  function controlAt(x: number, y: number): Element | null {
    let at = hitAt(doc, x, y, own) ?? null
    while (at !== null && !at.matches(CONTROLS)) at = holderOf(at)
    return at
  }

  /**
   * Whether a control takes the clicks on much of the player. Its own box does not tell: a
   * ::before or ::after that reaches further is not in it, and a sheet can be made of two or
   * three controls side by side. Of a frame the box does tell, and a large one can be a
   * sign-in.
   */
  function isSheet(control: Element): boolean {
    if (control.matches('iframe')) return false
    spread ??= spreadOver(playerBox).map(([x, y]) => controlAt(x, y))
    return spread.filter((one) => one === control).length >= SHEET_POINTS
  }

  /**
   * Whether a click on an element of the page is for a control in the player or over it.
   * What holds the player itself, or lies over most of it, is none: every place is under
   * such a one.
   */
  function isForControl(hit: Element): boolean {
    for (let at: Element | null = hit; at !== null; at = holderOf(at)) {
      if (at.contains(player) || coversMost(at, playerBox)) return false
      if (at.matches(CONTROLS)) return !isSheet(at)
    }
    return false
  }

  return (button) =>
    pointsOf(button).every(([x, y]) => {
      const hit = hitAt(doc, x, y, own)
      return hit !== undefined && !isForControl(hit)
    })
}
