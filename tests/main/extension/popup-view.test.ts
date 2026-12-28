import type { LinkStatus } from '../../../src/extension/decide'
import { isYouTube, popupView } from '../../../src/extension/popup-view'
import type { CaptureRules } from '../../../src/shared/capture'

const RULES: CaptureRules = {
  capture: true,
  blockedTypes: [],
  minBytes: null,
  offSites: ['off.test']
}

/** An app without video, and one with it on a site whose login is off. */
const NONE = { has: false, login: false }
const HAS = { has: true, login: false }
const WARNING = 'YouTube can flag an account that is used for downloads like this.'

it.each<[LinkStatus, string]>([
  ['connected', 'Connected to Otter Download Manager'],
  ['app-not-running', 'Otter Download Manager is not running. The browser downloads files itself.'],
  [
    'not-linked',
    'Not linked to Otter Download Manager. Open its Settings and click "Repair browser link".'
  ]
])('says where the link stands: %s', (status, sentence) => {
  expect(popupView(status, status === 'connected' ? RULES : null, null, NONE).status).toBe(sentence)
})

it('has a switch for the site of the tab, on while its downloads are captured', () => {
  expect(popupView('connected', RULES, 'page.test', NONE)).toEqual({
    status: 'Connected to Otter Download Manager',
    note: null,
    switchLabel: 'Capture downloads from page.test',
    switchOn: true,
    switchEnabled: true,
    video: false,
    loginOn: false,
    loginWarning: null
  })
})

it('shows the switch off for a site where capture is off', () => {
  expect(popupView('connected', RULES, 'off.test', NONE)).toMatchObject({
    switchLabel: 'Capture downloads from off.test',
    switchOn: false,
    switchEnabled: true
  })
})

it('has no switch on a tab that is no site', () => {
  expect(popupView('connected', RULES, null, NONE)).toMatchObject({
    switchLabel: null,
    switchOn: false,
    switchEnabled: false
  })
})

it.each<LinkStatus>(['app-not-running', 'not-linked'])(
  'shows the switch but does not let it be used while the link is %s',
  (status) => {
    expect(popupView(status, null, 'page.test', NONE)).toMatchObject({
      switchLabel: 'Capture downloads from page.test',
      switchOn: false,
      switchEnabled: false,
      note: null
    })
  }
)

it('says so when capture is switched off in the app', () => {
  const view = popupView('connected', { ...RULES, capture: false }, 'page.test', NONE)
  expect(view.note).toBe("Capture is switched off in the app's Settings.")
  expect(view.status).toBe('Connected to Otter Download Manager')
})

it('has no note while capture is on', () => {
  expect(popupView('connected', RULES, 'page.test', NONE).note).toBeNull()
  expect(popupView('connected', RULES, null, NONE).note).toBeNull()
})

it('has a video part while the app has video and the tab is a web page', () => {
  expect(popupView('connected', RULES, 'page.test', HAS)).toMatchObject({
    video: true,
    loginOn: false,
    loginWarning: null
  })
  expect(popupView('connected', RULES, 'page.test', { has: true, login: true })).toMatchObject({
    video: true,
    loginOn: true
  })
})

it.each<[string, LinkStatus, CaptureRules | null, string | null, boolean]>([
  ['the app is not running', 'app-not-running', null, 'www.youtube.com', true],
  ['the browser is not linked', 'not-linked', null, 'www.youtube.com', true],
  ['the app has no video', 'connected', RULES, 'www.youtube.com', false],
  ['the tab is no web page', 'connected', RULES, null, true]
])('has no video part while %s', (_why, status, rules, site, has) => {
  expect(popupView(status, rules, site, { has, login: true })).toMatchObject({
    video: false,
    loginOn: false,
    loginWarning: null
  })
})

it('warns about the login on YouTube', () => {
  expect(popupView('connected', RULES, 'www.youtube.com', HAS).loginWarning).toBe(WARNING)
})

it.each([
  'youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com'
])('takes %s for YouTube', (host) => {
  expect(isYouTube(host)).toBe(true)
})

it.each(['notyoutube.com', 'youtube.com.evil.test', 'page.test'])(
  'does not take %s for YouTube',
  (host) => {
    expect(isYouTube(host)).toBe(false)
  }
)
