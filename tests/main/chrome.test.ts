import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { TITLE_BAR } from '../../src/main/shell/chrome'

// The window has no Windows title bar: the page reaches the top edge and Windows draws only its
// three buttons over it. The main process and the page each hold these values, so they are
// compared here.
const css = readFileSync(
  fileURLToPath(new URL('../../src/renderer/src/theme.css', import.meta.url)),
  'utf8'
)

function token(name: string): string {
  const found = new RegExp(`--${name}:\\s*([^;]+);`).exec(css)
  if (!found) throw new Error(`theme.css has no --${name}`)
  return found[1].trim()
}

describe('the title bar the window draws for itself', () => {
  it('has the colour of the page behind the window buttons', () => {
    expect(TITLE_BAR.color).toBe(token('page-bg'))
  })

  it('draws the window buttons in the colour of the text', () => {
    expect(TITLE_BAR.symbolColor).toBe(token('text'))
  })

  it('is as tall as the strip the page keeps free at the top', () => {
    expect(`${TITLE_BAR.height}px`).toBe(token('titlebar-height'))
  })

  it('keeps that strip free: the page starts below it and the strip drags the window', () => {
    const strip = /\.titlebar\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(strip).toMatch(/height:\s*var\(--titlebar-height\)/)
    expect(strip).toMatch(/-webkit-app-region:\s*drag/)
    const app = /\.app\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(app).toMatch(/padding:\s*calc\(var\(--titlebar-height\)/)
  })
})
