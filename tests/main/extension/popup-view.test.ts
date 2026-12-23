import type { LinkStatus } from '../../../src/extension/decide'
import { popupView } from '../../../src/extension/popup-view'
import type { CaptureRules } from '../../../src/shared/capture'

const RULES: CaptureRules = {
  capture: true,
  blockedTypes: [],
  minBytes: null,
  offSites: ['off.test']
}

it.each<[LinkStatus, string]>([
  ['connected', 'Connected to Download Manager'],
  ['app-not-running', 'Download Manager is not running. The browser downloads files itself.'],
  [
    'not-linked',
    'Not linked to Download Manager. Open its Settings and click "Repair browser link".'
  ]
])('says where the link stands: %s', (status, sentence) => {
  expect(popupView(status, status === 'connected' ? RULES : null, null).status).toBe(sentence)
})

it('has a switch for the site of the tab, on while its downloads are captured', () => {
  expect(popupView('connected', RULES, 'page.test')).toEqual({
    status: 'Connected to Download Manager',
    note: null,
    switchLabel: 'Capture downloads from page.test',
    switchOn: true,
    switchEnabled: true
  })
})

it('shows the switch off for a site where capture is off', () => {
  expect(popupView('connected', RULES, 'off.test')).toMatchObject({
    switchLabel: 'Capture downloads from off.test',
    switchOn: false,
    switchEnabled: true
  })
})

it('has no switch on a tab that is no site', () => {
  expect(popupView('connected', RULES, null)).toMatchObject({
    switchLabel: null,
    switchOn: false,
    switchEnabled: false
  })
})

it.each<LinkStatus>(['app-not-running', 'not-linked'])(
  'shows the switch but does not let it be used while the link is %s',
  (status) => {
    expect(popupView(status, null, 'page.test')).toMatchObject({
      switchLabel: 'Capture downloads from page.test',
      switchOn: false,
      switchEnabled: false,
      note: null
    })
  }
)

it('says so when capture is switched off in the app', () => {
  const view = popupView('connected', { ...RULES, capture: false }, 'page.test')
  expect(view.note).toBe("Capture is switched off in the app's Settings.")
  expect(view.status).toBe('Connected to Download Manager')
})

it('has no note while capture is on', () => {
  expect(popupView('connected', RULES, 'page.test').note).toBeNull()
  expect(popupView('connected', RULES, null).note).toBeNull()
})
