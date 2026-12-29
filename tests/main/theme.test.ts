import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DARK, DARK_TOKENS, LIGHT_TOKENS, RULES, token } from '../helpers/theme-css'

// The page has two themes and one style sheet. A colour is a token with a light and a dark value,
// so that no component needs a rule of its own for a theme.

/** Every colour word of CSS. "transparent", "inherit" and "currentcolor" bring no colour in. */
const NAMED =
  /^(aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|blue|blueviolet|brown|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|cyan|dark[a-z]+|deeppink|deepskyblue|dimgr[ae]y|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|gr[ae]y|green|greenyellow|honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|light[a-z]+|lime|limegreen|linen|magenta|maroon|medium[a-z]+|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|olivedrab|orange|orangered|orchid|pale[a-z]+|papayawhip|peachpuff|peru|pink|plum|powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|seashell|sienna|silver|skyblue|slateblue|slategr[ae]y|snow|springgreen|steelblue|tan|teal|thistle|tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen)$/i
const WRITTEN = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i

/** Does this value say a colour itself, rather than name a token? */
function saysColour(value: string): boolean {
  // The names of the tokens are no colours: var(--red-fg).
  const own = value.replace(/var\([^)]*\)/g, ' ')
  return WRITTEN.test(own) || own.split(/[^\w-]+/).some((word) => NAMED.test(word))
}

describe('the two themes in theme.css', () => {
  it('lets the browser draw its own parts, like scroll bars and tick boxes, in both', () => {
    const root = RULES[0]
    expect(root).toMatchObject({ at: null, selector: ':root' })
    expect(root.declarations).toContainEqual(['color-scheme', 'light dark'])
  })

  it('has the line of a half-ticked box drawn as in light: in dark it would be dark on blue', () => {
    const own = RULES.slice(2).filter((rule) =>
      rule.declarations.some(([name]) => name === 'color-scheme')
    )
    expect(own).toEqual([
      {
        at: null,
        selector: ".check input[type='checkbox']:indeterminate",
        declarations: [['color-scheme', 'light']]
      }
    ])
  })

  it('has the dark values in one place, right after the light ones', () => {
    expect(RULES[1]).toMatchObject({ at: DARK, selector: ':root' })
    expect(RULES.filter((rule) => /color-scheme/.test(rule.at ?? ''))).toEqual([RULES[1]])
    expect(RULES.filter((rule) => rule.selector.includes(':root'))).toHaveLength(2)
  })

  it('gives every colour of the light list a dark value', () => {
    const coloured = [...LIGHT_TOKENS].filter(([, value]) => saysColour(value))
    expect(coloured.length).toBeGreaterThan(30)
    expect(coloured.map(([name]) => name).filter((name) => !DARK_TOKENS.has(name))).toEqual([])
  })

  it('a token that refers to another ends, in both themes, at one that says a colour', () => {
    const referring = [...LIGHT_TOKENS].filter(([, value]) => value.includes('var('))
    expect(referring.length).toBeGreaterThan(10)
    for (const [name] of referring) {
      expect(saysColour(token('light', name)), `--${name}, light`).toBe(true)
      expect(saysColour(token('dark', name)), `--${name}, dark`).toBe(true)
    }
  })

  it('has no dark value for something the light list does not know, and none that is no colour', () => {
    expect(RULES[1].declarations.filter(([name]) => !LIGHT_TOKENS.has(name.slice(2)))).toEqual([])
    expect([...DARK_TOKENS.values()].filter((value) => !saysColour(value))).toEqual([])
  })

  it('names only tokens that are there', () => {
    // Those of one rule: it sets them itself, or a component does.
    const components = join(__dirname, '../../src/renderer/src/components')
    const written = readdirSync(components, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.tsx'))
      .map((name) => readFileSync(join(components, name), 'utf8'))
    const own = [
      ...RULES.slice(2).flatMap((rule) => rule.declarations.map(([name]) => name)),
      ...written.flatMap((text) => [...text.matchAll(/'(--[\w-]+)'[:,]/g)].map((match) => match[1]))
    ].filter((name) => name.startsWith('--'))
    expect(own).toContain('--full')
    const known = new Set([...LIGHT_TOKENS.keys(), ...own.map((name) => name.slice(2))])
    const named = RULES.flatMap((rule) => rule.declarations)
      .flatMap(([, value]) => [...value.matchAll(/var\(--([\w-]+)/g)])
      .map((match) => match[1])
    expect([...new Set(named)].filter((name) => !known.has(name))).toEqual([])
  })

  it('has no colour outside the two lists', () => {
    const own = RULES.slice(2)
      .filter((rule) => rule.declarations.some(([, value]) => saysColour(value)))
      .map((rule) => rule.selector)
    expect(own).toEqual([])
  })
})

it.each([
  ['#fff', true],
  ['1px solid #cfd6e4', true],
  ['0 1px 2px rgb(0 0 0 / 20%)', true],
  ['linear-gradient(white, var(--page-bg))', true],
  ['1px solid DarkSlateGray', true],
  ['1px solid var(--red-fg)', false],
  ['var(--track) transparent', false],
  // Mixed of two tokens it is right in both themes.
  ['color-mix(in srgb, var(--red-fg) 10%, var(--track))', false],
  ['color-mix(in srgb, white 10%, var(--track))', true],
  ['inherit', false],
  ["'Segoe UI', system-ui, sans-serif", false]
])('knows whether %s says a colour itself: %s', (value, says) => {
  expect(saysColour(value)).toBe(says)
})

/** The light of a colour as WCAG counts it, from 0 for black to 1 for white. */
function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`${hex} is not written as #rrggbb`)
  const [r, g, b] = [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(one: string, other: string): number {
  const [dim, bright] = [luminance(one), luminance(other)].sort((a, b) => a - b)
  return (bright + 0.05) / (dim + 0.05)
}

it('counts contrast as WCAG does', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
  expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
})

/** Where text stands: the page, a card, and a row under the pointer, chosen, or greyed out. */
const GROUNDS = ['page-bg', 'card-bg', 'hover-bg', 'selected-bg', 'neutral-bg']
const TILES = ['blue', 'teal', 'orange', 'purple', 'green', 'rose', 'slate', 'red']

/** What is drawn on what, in both themes. */
const TEXT: [drawn: string, ground: string][] = [
  ...GROUNDS.flatMap((ground): [string, string][] => [
    ['text', ground],
    ['text-muted', ground]
  ]),
  // Pills, tags and the days of the schedule.
  ['blue-text', 'blue-bg'],
  ['orange-text', 'orange-bg'],
  ['green-text', 'green-bg'],
  ['purple-text', 'purple-bg'],
  // "Browser link repaired."
  ['green-text', 'card-bg'],
  // The banner and the pill, a refusal under a field, and a failed row, also hovered and chosen.
  ['red-fg', 'red-bg'],
  ['red-fg', 'card-bg'],
  ['red-fg', 'hover-bg'],
  ['red-fg', 'selected-bg'],
  ['primary-text', 'primary'],
  ['primary-text', 'primary-hover'],
  // A dialog's main button.
  ['primary-ink', 'card-bg']
]
const ICONS: [drawn: string, ground: string][] = TILES.map((tile) => [`${tile}-fg`, `${tile}-bg`])

/** The ring around what the keyboard is on, and the dialog's main button under the pointer. */
const RING: [drawn: string, ground: string][] = GROUNDS.map((ground) => ['focus-ring', ground])
const MAIN_BUTTON_HOVERED: [drawn: string, ground: string] = ['primary-ink', 'hover-bg']

describe.each([
  // Left out, because the light colours stay as they were: the focus ring, which has 2.42 on a
  // card, 2.28 on a hovered row, 2.16 on the page and on grey and 2.13 on a chosen row, where 3 is
  // wanted; and the main button of a dialog under the pointer, which has 4.28 where 4.5 is wanted.
  { theme: 'light' as const, text: TEXT, shapes: ICONS },
  { theme: 'dark' as const, text: [...TEXT, MAIN_BUTTON_HOVERED], shapes: [...ICONS, ...RING] }
])('contrast, $theme', ({ theme, text, shapes }) => {
  it.each(text)('%s can be read on %s', (drawn, ground) => {
    expect(contrast(token(theme, drawn), token(theme, ground))).toBeGreaterThanOrEqual(4.5)
  })

  it.each(shapes)('%s can be seen on %s', (drawn, ground) => {
    expect(contrast(token(theme, drawn), token(theme, ground))).toBeGreaterThanOrEqual(3)
  })
})

/** The token a rule names for a property: "track" for "background: var(--track)". */
function used(selector: string, property: string): string {
  const rule = RULES.find((one) => one.at === null && one.selector === selector)
  const value = rule?.declarations.find(([name]) => name === property)?.[1] ?? ''
  const named = /^var\(--([\w-]+)\)$/.exec(value)?.[1]
  if (named === undefined) throw new Error(`${selector} names no token for ${property}`)
  return named
}

// Asked of the rules, and not of the tokens alone: --primary and --primary-ink are the same in
// light, so a rule that names the wrong one shows in dark only.
describe.each(['light', 'dark'] as const)('the primary colour, %s', (theme) => {
  it('can be seen as the bar of a running download', () => {
    const bar = token(theme, used('.progress-fill', 'background'))
    const track = token(theme, used('.progress', 'background'))
    expect(contrast(bar, track)).toBeGreaterThanOrEqual(3)
  })

  it("can be read on a dialog's main button", () => {
    const letters = token(theme, used('.button.strong', 'color'))
    expect(contrast(letters, token(theme, 'card-bg'))).toBeGreaterThanOrEqual(4.5)
  })
})

/** The rules for this selector, alone or in a list, that hold in every window. */
function rulesFor(selector: string): [name: string, value: string][] {
  return RULES.filter(
    (one) => one.at === null && one.selector.split(',').some((part) => part.trim() === selector)
  ).flatMap((one) => one.declarations)
}

describe('the Settings page', () => {
  // The buttons that change the number stand under the drawing. If it grew with the number, the
  // button would move away from the mouse, and the second of two clicks would miss it.
  it('draws ten downloads as high as one', () => {
    expect(rulesFor('.lanes').find(([name]) => name === 'height')?.[1]).toMatch(/^\d+px$/)
    expect(rulesFor('.lane').map(([name]) => name)).not.toContain('height')
  })

  it('leaves the heading of a dialog that a section opens as it is in every dialog', () => {
    expect(rulesFor('.dialog h2').length).toBeGreaterThan(0)
    expect(rulesFor('.section h2')).toEqual([])
  })

  it("keeps its marks and drawings in Windows' contrast themes", () => {
    for (const shape of ['.entry[aria-current]', '.hours', '.stretch', '.piece', '.piece-fill']) {
      expect(rulesFor(shape), shape).toContainEqual(['forced-color-adjust', 'none'])
    }
  })

  // The switch of a section turns a group off with a disabled fieldset: it has no frame of its own,
  // and it is dimmed as a whole, so that what is in it is not dimmed twice.
  it('draws a group that is off without a frame, dimmed once', () => {
    expect(rulesFor('.section-body')).toEqual(
      expect.arrayContaining([
        ['margin', '0'],
        ['padding', '0'],
        ['border', '0'],
        ['min-width', '0']
      ])
    )
    expect(rulesFor('.section-body:disabled')).toContainEqual(['opacity', '0.6'])
    // Not through rulesFor: the comma inside :is() is not one between two selectors.
    const inside = RULES.find(
      (one) =>
        one.at === null && one.selector === '.section-body:disabled :is(.switch, .button):disabled'
    )
    expect(inside?.declarations).toContainEqual(['opacity', '1'])
  })

  it('draws a switch and a button that are off with the arrow, not the hand', () => {
    expect(rulesFor('.switch:disabled')).toContainEqual(['cursor', 'default'])
    expect(rulesFor('.button:disabled')).toContainEqual(['cursor', 'default'])
  })

  // The line through the steps ends at the second to last child of the list. Notifications and App
  // share the last one, which has no line of its own.
  it('draws no line through the group at the end of the list', () => {
    expect(rulesFor('.step.apart::before')).toContainEqual(['content', 'none'])
    expect(rulesFor('.step:nth-last-child(2)::before').map(([name]) => name)).toContain('bottom')
  })
})

/** The token a rule names, wherever in the value: "var(--primary)" in "2px solid var(--primary)". */
function tokenIn(selector: string, property: string): string {
  const value = rulesFor(selector).find(([name]) => name === property)?.[1] ?? ''
  const named = /var\(--([\w-]+)\)/.exec(value)?.[1]
  if (named === undefined) throw new Error(`${selector} names no token for ${property}`)
  return named
}

// The tick box of a row, and the one over the list for all of them. Both are the browser's
// checkbox, drawn by the page: the browser's own would not be the same size in every theme.
describe('the tick boxes of the list', () => {
  it('are drawn by the page: 18px, with corners rounded by 5px, in no browser style', () => {
    expect(rulesFor('.pick')).toEqual(
      expect.arrayContaining([
        ['appearance', 'none'],
        ['width', '18px'],
        ['height', '18px'],
        ['border-radius', '5px']
      ])
    )
  })

  it("keep their fill and their marks in Windows' contrast themes", () => {
    expect(rulesFor('.pick')).toContainEqual(['forced-color-adjust', 'none'])
  })

  it('draw a tick for a ticked box and a dash for a half ticked one, in the colour for text on it', () => {
    expect(rulesFor('.pick:checked:not(:indeterminate)::after').length).toBeGreaterThan(0)
    expect(rulesFor('.pick:indeterminate::after').length).toBeGreaterThan(0)
    expect(tokenIn('.pick:checked:not(:indeterminate)::after', 'border')).toBe('primary-text')
    expect(tokenIn('.pick:indeterminate::after', 'background')).toBe('primary-text')
  })

  it('are filled with the primary colour when ticked or half ticked', () => {
    expect(tokenIn('.pick:checked', 'background')).toBe('primary')
    expect(tokenIn('.pick:indeterminate', 'background')).toBe('primary')
  })

  // On the card, under the pointer, and chosen: where a row and the bar over the rows can stand.
  describe.each(['light', 'dark'] as const)('can be seen, %s', (theme) => {
    it.each(['card-bg', 'hover-bg', 'selected-bg'])('empty, and ticked, on %s', (ground) => {
      const edge = token(theme, tokenIn('.pick', 'border'))
      const fill = token(theme, tokenIn('.pick:checked', 'background'))
      expect(contrast(edge, token(theme, ground))).toBeGreaterThanOrEqual(3)
      expect(contrast(fill, token(theme, ground))).toBeGreaterThanOrEqual(3)
    })

    it('with the mark readable on the fill', () => {
      const mark = token(theme, tokenIn('.pick:indeterminate::after', 'background'))
      const fill = token(theme, tokenIn('.pick:indeterminate', 'background'))
      expect(contrast(mark, fill)).toBeGreaterThanOrEqual(4.5)
    })
  })

  it('show the ring of the keyboard, which nothing here takes away', () => {
    expect(rulesFor(':focus-visible').map(([name]) => name)).toContain('outline')
    const own = RULES.filter(
      (one) => one.at === null && /\.(pick|list-all|row-pick)\b/.test(one.selector)
    )
    expect(own.length).toBeGreaterThan(0)
    expect(own.flatMap((one) => one.declarations).filter(([name]) => name === 'outline')).toEqual(
      []
    )
  })

  it('have the pointer of a control', () => {
    expect(rulesFor('.pick')).toContainEqual(['cursor', 'pointer'])
    expect(rulesFor('.row-pick')).toContainEqual(['cursor', 'pointer'])
    expect(rulesFor('.list-all')).toContainEqual(['cursor', 'pointer'])
  })

  // A box in front of the icon takes room from the name, and never from the edge of the window:
  // in the narrowest window a long name gets shorter, and no row grows sideways.
  it('leave the name of a row the room that is left, whatever its length', () => {
    expect(rulesFor('.row')).toContainEqual(['grid-template-columns', 'auto minmax(0, 1fr) auto'])
    expect(rulesFor('.row-main')).toContainEqual([
      'grid-template-columns',
      'auto minmax(0, 1fr) auto'
    ])
    expect(rulesFor('.row-pick')).toContainEqual(['align-self', 'stretch'])
    expect(rulesFor('.row-name')).toEqual(
      expect.arrayContaining([
        ['overflow', 'hidden'],
        ['text-overflow', 'ellipsis'],
        ['white-space', 'nowrap']
      ])
    )
  })

  it('keep the bar over the rows in place while the rows scroll', () => {
    expect(rulesFor('.list-head')).toContainEqual(['flex', 'none'])
    expect(rulesFor('.list-scroll')).toContainEqual(['overflow-y', 'auto'])
  })
})
