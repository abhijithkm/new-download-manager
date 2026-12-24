import { readFileSync } from 'fs'
import { resolve } from 'path'
import { defineConfig, type Plugin } from 'vite'
import { manifest } from './src/extension/manifest'

const root = resolve('src/extension')

/** Writes manifest.json with the version in package.json, and puts the app's icon next to it. */
function extensionFiles(): Plugin {
  return {
    name: 'extension-files',
    generateBundle() {
      const { version } = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
        version: string
      }
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: `${JSON.stringify(manifest(version), null, 2)}\n`
      })
      this.emitFile({
        type: 'asset',
        fileName: 'icon.png',
        source: readFileSync(resolve('resources/icon.png'))
      })
    }
  }
}

// The browser extension, built into out/extension. The app copies it from there into a
// folder the browser can load it from. The manifest names its files, so their names are fixed.
export default defineConfig({
  root,
  base: './',
  publicDir: false,
  plugins: [extensionFiles()],
  build: {
    outDir: resolve('out/extension'),
    emptyOutDir: true,
    // The oldest browser the manifest lets in.
    target: 'chrome116',
    // Somebody who loads an unpacked extension should be able to read what it does.
    minify: false,
    modulePreload: false,
    rolldownOptions: {
      input: {
        'service-worker': resolve(root, 'service-worker.ts'),
        // What it imports is used by nothing else, so all of it is built into this one file:
        // the plain script a page needs. tests/main/extension/page-imports.test.ts watches that.
        content: resolve(root, 'content.ts'),
        popup: resolve(root, 'popup.html')
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name].js',
        assetFileNames: '[name][extname]'
      }
    }
  }
})
