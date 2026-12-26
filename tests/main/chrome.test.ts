import { paintWindow, TITLE_BAR, windowLook } from '../../src/main/shell/chrome'
import { RULES, token } from '../helpers/theme-css'

// The window has no Windows title bar: the page reaches the top edge and Windows draws only its
// three buttons over it. The main process and the page each hold these values, for both themes,
// so they are compared here.

function rule(selector: string): Map<string, string> {
  const found = RULES.find((r) => r.at === null && r.selector === selector)
  if (!found) throw new Error(`theme.css has no rule for ${selector}`)
  return new Map(found.declarations)
}

describe.each(['light', 'dark'] as const)('the title bar the window draws, %s', (theme) => {
  it('has the colour of the page behind the window buttons', () => {
    expect(TITLE_BAR[theme].color).toBe(token(theme, 'page-bg'))
  })

  it('draws the window buttons in the colour of the text', () => {
    expect(TITLE_BAR[theme].symbolColor).toBe(token(theme, 'text'))
  })

  const look = {
    titleBarOverlay: {
      color: token(theme, 'page-bg'),
      symbolColor: token(theme, 'text'),
      height: 36
    },
    backgroundColor: token(theme, 'page-bg')
  }

  it('the window is made with those colours, and with the page as its background', () => {
    expect(windowLook(theme === 'dark')).toEqual(look)
  })

  it('a window that is there is told both when the theme changes', () => {
    const win = { setTitleBarOverlay: vi.fn(), setBackgroundColor: vi.fn() }
    paintWindow(win, theme === 'dark')
    expect(win.setTitleBarOverlay.mock.calls).toEqual([[look.titleBarOverlay]])
    expect(win.setBackgroundColor.mock.calls).toEqual([[look.backgroundColor]])
  })
})

describe('the strip at the top of the page', () => {
  it('is as tall as the window buttons', () => {
    expect(`${TITLE_BAR.height}px`).toBe(token('light', 'titlebar-height'))
    expect(`${TITLE_BAR.height}px`).toBe(token('dark', 'titlebar-height'))
  })

  it('has the colour of the page', () => {
    expect(rule('.titlebar').get('background')).toBe('var(--page-bg)')
    expect(rule('body').get('background')).toBe('var(--page-bg)')
  })

  it('is kept free: the page starts below it and the strip drags the window', () => {
    expect(rule('.titlebar').get('height')).toBe('var(--titlebar-height)')
    expect(rule('.titlebar').get('-webkit-app-region')).toBe('drag')
    expect(rule('.app').get('padding')).toMatch(/^calc\(var\(--titlebar-height\)/)
  })
})
