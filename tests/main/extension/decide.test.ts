import {
  decide,
  subjectOf,
  type DownloadLike,
  type LinkStatus
} from '../../../src/extension/decide'
import type { CaptureRules } from '../../../src/shared/capture'

const NOW = Date.parse('2026-12-23T10:00:00.000Z')
const RULES: CaptureRules = { capture: true, blockedTypes: [], minBytes: null, offSites: [] }

/** A download the browser has just started: when it began, as seconds before now. */
function item(over: Partial<DownloadLike> = {}, secondsAgo = 1): DownloadLike {
  return {
    id: 7,
    url: 'https://page.test/get',
    finalUrl: 'https://cdn.test/a.zip',
    filename: 'a.zip',
    mime: 'application/zip',
    totalBytes: 5000000,
    referrer: 'https://page.test/dl',
    state: 'in_progress',
    danger: 'safe',
    incognito: false,
    startTime: new Date(NOW - secondsAgo * 1000).toISOString(),
    ...over
  }
}

interface Ctx {
  status: LinkStatus
  rules: CaptureRules | null
  altClickAt: number
  now: number
}

function ask(download: DownloadLike, ctx: Partial<Ctx> = {}): string | null {
  return decide(download, { status: 'connected', rules: RULES, altClickAt: 0, now: NOW, ...ctx })
}

describe('decide', () => {
  it('offers an ordinary new download to the app', () => {
    expect(ask(item())).toBeNull()
  })

  it.each<[string, Partial<Ctx>]>([
    ['the app is not running', { status: 'app-not-running' }],
    ['the browser is not linked', { status: 'not-linked' }],
    ['the app has not said its rules', { rules: null }]
  ])('leaves it to the browser when %s', (_name, ctx) => {
    expect(ask(item(), ctx)).toBe('app-not-running')
  })

  it.each<[string, DownloadLike, string | null]>([
    ['one that is finished', item({ state: 'complete' }), 'not-new'],
    ['one that was interrupted', item({ state: 'interrupted' }), 'not-new'],
    ['one that started 31 seconds ago', item({}, 31), 'not-new'],
    ['one that started 30 seconds ago', item({}, 30), null],
    ['one whose start cannot be read', item({ startTime: 'yesterday' }), 'not-new'],
    ['one from a private window', item({ incognito: true }), 'private-window'],
    ['one another extension started', item({ byExtensionId: 'abc' }), 'other-extension'],
    ['one the browser warns about', item({ danger: 'file' }), 'flagged'],
    ['one the browser finds uncommon', item({ danger: 'uncommon' }), 'flagged'],
    ['one whose warning the user accepted', item({ danger: 'accepted' }), null],
    ['a web page', item({ mime: 'text/html' }), 'web-page'],
    ['a web page in XML', item({ mime: 'application/xhtml+xml' }), 'web-page'],
    ['a web page saved whole', item({ mime: 'multipart/related' }), 'web-page'],
    [
      'a web page whose type has more to say',
      item({ mime: 'Text/HTML; charset=utf-8' }),
      'web-page'
    ],
    ['one without a type', item({ mime: '' }), null]
  ])('%s', (_name, download, want) => {
    expect(ask(download)).toBe(want)
  })

  it.each<[number, string | null]>([
    [4999, 'alt'],
    [0, 'alt'],
    [5000, null],
    [5001, null]
  ])('a click with Alt held %i ms ago', (ago, want) => {
    expect(ask(item(), { altClickAt: NOW - ago })).toBe(want)
  })

  it('asks the rules of the app last', () => {
    expect(ask(item(), { rules: { ...RULES, capture: false } })).toBe('capture-off')
    expect(ask(item(), { rules: { ...RULES, offSites: ['page.test'] } })).toBe('site-off')
    expect(ask(item({ totalBytes: 100 }), { rules: { ...RULES, minBytes: 1024 } })).toBe(
      'too-small'
    )
  })

  it('reads the ending from the last part of the name the browser suggests', () => {
    const rules = { ...RULES, blockedTypes: ['pdf'] }
    expect(ask(item({ filename: 'sub\\a.PDF' }), { rules })).toBe('blocked-type')
    expect(ask(item({ filename: 'sub.pdf/a.zip' }), { rules })).toBeNull()
  })

  it('takes a size the browser does not know for big enough', () => {
    expect(ask(item({ totalBytes: -1 }), { rules: { ...RULES, minBytes: 1024 } })).toBeNull()
  })

  it('judges the address the browser ended up at, or the first one when there is no other', () => {
    expect(ask(item({ finalUrl: '' }))).toBeNull()
    expect(ask(item({ finalUrl: '', url: 'ftp://x/f' }))).toBe('address')
    expect(ask(item({ finalUrl: 'blob:https://x/1' }))).toBe('address')
    expect(ask(item({ finalUrl: 'data:text/plain,hi' }))).toBe('address')
  })

  it('names the first reason that applies', () => {
    const everything = item(
      {
        state: 'complete',
        incognito: true,
        byExtensionId: 'abc',
        danger: 'file',
        mime: 'text/html'
      },
      1
    )
    const ctx: Partial<Ctx> = { rules: { ...RULES, capture: false }, altClickAt: NOW - 10 }
    const reasons: (string | null)[] = [ask(everything, { ...ctx, status: 'not-linked' })]
    reasons.push(ask(everything, ctx))
    reasons.push(ask({ ...everything, state: 'in_progress' }, ctx))
    reasons.push(ask({ ...everything, state: 'in_progress', incognito: false }, ctx))
    const plain = {
      ...everything,
      state: 'in_progress',
      incognito: false,
      byExtensionId: undefined
    }
    reasons.push(ask(plain, ctx))
    reasons.push(ask({ ...plain, danger: 'safe' }, ctx))
    reasons.push(ask({ ...plain, danger: 'safe', mime: 'application/zip' }, ctx))
    reasons.push(
      ask({ ...plain, danger: 'safe', mime: 'application/zip' }, { ...ctx, altClickAt: 0 })
    )
    expect(reasons).toEqual([
      'app-not-running',
      'not-new',
      'private-window',
      'other-extension',
      'flagged',
      'web-page',
      'alt',
      'capture-off'
    ])
  })
})

describe('subjectOf', () => {
  it('is what the rules are asked about', () => {
    expect(subjectOf(item({ filename: 'Downloads\\sub/a.zip' }))).toEqual({
      url: 'https://cdn.test/a.zip',
      fileName: 'a.zip',
      totalBytes: 5000000,
      sourcePage: 'https://page.test/dl'
    })
  })

  it('knows what the browser does not know', () => {
    expect(subjectOf(item({ finalUrl: '', totalBytes: -1, referrer: '', filename: '' }))).toEqual({
      url: 'https://page.test/get',
      fileName: '',
      totalBytes: null,
      sourcePage: null
    })
  })

  it('takes an empty file for a size that is known', () => {
    expect(subjectOf(item({ totalBytes: 0 })).totalBytes).toBe(0)
  })
})
