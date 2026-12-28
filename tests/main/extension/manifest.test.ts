import { readFileSync } from 'fs'
import { manifest } from '../../../src/extension/manifest'
import { EXTENSION_KEY } from '../../../src/shared/capture'
import build from '../../../vite.extension.config'

const m = manifest('0.2.0')

// The popup compares the two: were they not the same, it would ask for a reload for ever.
it('is built with the version of the app, and so is the popup', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
  const files: Record<string, string> = {}
  const [extensionFiles] = build.plugins as { generateBundle(): void }[]
  extensionFiles.generateBundle.call({
    emitFile: (file: { fileName: string; source: string }) => (files[file.fileName] = file.source)
  })
  expect(JSON.parse(files['manifest.json'])).toEqual(manifest(version))
  expect(build.define).toEqual({ __EXTENSION_VERSION__: JSON.stringify(version) })
})

it('is a version 3 manifest that carries the version it is given', () => {
  expect(m.manifest_version).toBe(3)
  expect(m.name).toBe('Otter Download Manager capture')
  expect(m.version).toBe('0.2.0')
  expect(manifest('1.4.2').version).toBe('1.4.2')
})

it('carries the key that gives the extension its fixed ID', () => {
  expect(m.key).toBe(EXTENSION_KEY)
})

it('needs a browser whose workers can keep a native port open', () => {
  expect(m.minimum_chrome_version).toBe('116')
})

it('starts one worker, as a module', () => {
  expect(m.background).toEqual({ service_worker: 'service-worker.js', type: 'module' })
})

it('asks for exactly what it uses', () => {
  expect(m.permissions).toEqual([
    'contextMenus',
    'cookies',
    'downloads',
    'nativeMessaging',
    'storage',
    'webNavigation',
    'webRequest'
  ])
  expect(m.host_permissions).toEqual(['<all_urls>'])
})

it('stays out of private windows', () => {
  expect(m.incognito).toBe('not_allowed')
})

it('puts one script into every page and frame, before the page runs', () => {
  expect(m.content_scripts).toEqual([
    {
      matches: ['<all_urls>'],
      js: ['content.js'],
      run_at: 'document_start',
      all_frames: true,
      match_about_blank: true
    }
  ])
})

it('has a button with a popup, and the icon of the app', () => {
  expect(m.action).toEqual({ default_popup: 'popup.html', default_icon: 'icon.png' })
  expect(m.icons).toEqual({ '128': 'icon.png' })
})

it('holds these fields and no others', () => {
  expect(Object.keys(m).sort()).toEqual([
    'action',
    'background',
    'content_scripts',
    'description',
    'host_permissions',
    'icons',
    'incognito',
    'key',
    'manifest_version',
    'minimum_chrome_version',
    'name',
    'permissions',
    'version'
  ])
  expect(typeof m.description).toBe('string')
})

it('can be written to a file as it is', () => {
  expect(JSON.parse(JSON.stringify(m))).toEqual(m)
})
