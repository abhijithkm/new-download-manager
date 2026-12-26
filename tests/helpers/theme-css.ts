import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** One rule of theme.css, with the @media it stands in. */
export interface CssRule {
  /** "@media (prefers-reduced-motion: reduce)", or null for a rule that always holds. */
  at: string | null
  selector: string
  /** "background" or "--page-bg", with its value. */
  declarations: [name: string, value: string][]
}

/** What stands outside each pair of braces, and what stands in them. Inner braces stay in the text. */
function blocks(text: string): { head: string; body: string }[] {
  const found: { head: string; body: string }[] = []
  let depth = 0
  let from = 0
  let head = ''
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      if (depth === 0) {
        head = text.slice(from, i).trim()
        from = i + 1
      }
      depth++
    } else if (text[i] === '}') {
      depth--
      if (depth === 0) {
        found.push({ head, body: text.slice(from, i) })
        from = i + 1
      }
    }
  }
  if (depth !== 0) throw new Error('theme.css has a brace too many or too few')
  return found
}

function declarations(body: string): [string, string][] {
  return body
    .split(';')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const colon = line.indexOf(':')
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()]
    })
}

/** Enough for theme.css: rules, and @media around rules. No strings with braces in them. */
export function readRules(css: string): CssRule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return blocks(text).flatMap(({ head, body }) =>
    head.startsWith('@')
      ? blocks(body).map((inner) => ({
          at: head,
          selector: inner.head,
          declarations: declarations(inner.body)
        }))
      : [{ at: null, selector: head, declarations: declarations(body) }]
  )
}

/** The rules of the window's style sheet, in their order. */
export const RULES = readRules(
  readFileSync(fileURLToPath(new URL('../../src/renderer/src/theme.css', import.meta.url)), 'utf8')
)

export const DARK = '@media (prefers-color-scheme: dark)'

/** The tokens one :root rule sets, without the two dashes. */
function tokensOf(at: string | null): Map<string, string> {
  const own = RULES.filter((rule) => rule.at === at && rule.selector === ':root')
  return new Map(
    own
      .flatMap((rule) => rule.declarations)
      .filter(([name]) => name.startsWith('--'))
      .map(([name, value]) => [name.slice(2), value])
  )
}

export const LIGHT_TOKENS = tokensOf(null)
export const DARK_TOKENS = tokensOf(DARK)

/** What a token comes to in a theme: one that refers to another is followed to its value. */
export function token(theme: 'light' | 'dark', name: string): string {
  const value = (theme === 'dark' ? DARK_TOKENS.get(name) : undefined) ?? LIGHT_TOKENS.get(name)
  if (value === undefined) throw new Error(`theme.css has no --${name}`)
  const other = /^var\(--([\w-]+)\)$/.exec(value)?.[1]
  return other === undefined ? value : token(theme, other)
}
