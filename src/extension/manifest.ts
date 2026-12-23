import { EXTENSION_KEY } from '../shared/capture'

/**
 * The extension's manifest. The key gives it the same ID in every browser and on
 * every computer, and that ID is the one the app's native messaging host lets in.
 */
export function manifest(version: string): Record<string, unknown> {
  return {
    manifest_version: 3,
    name: 'Download Manager capture',
    version,
    description: 'Hands downloads over to the Download Manager app on this computer.',
    key: EXTENSION_KEY,
    // From this version on a worker stays awake while its native port is open.
    minimum_chrome_version: '116',
    background: { service_worker: 'service-worker.js', type: 'module' },
    permissions: ['contextMenus', 'cookies', 'downloads', 'nativeMessaging'],
    // Cookies are read for the address of a download, wherever it is.
    host_permissions: ['<all_urls>'],
    content_scripts: [
      {
        matches: ['<all_urls>'],
        js: ['content.js'],
        run_at: 'document_start',
        all_frames: true,
        match_about_blank: true
      }
    ],
    action: { default_popup: 'popup.html', default_icon: 'icon.png' },
    icons: { '128': 'icon.png' }
  }
}
