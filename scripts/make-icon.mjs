// Draws the app icon from build/icon.svg. Run it with Electron, which brings
// the browser that does the drawing:  npm run icon
//
//   build/icon.png      1024 px  the installer and the exe (electron-builder makes the .ico from it)
//   resources/icon.png   256 px  the window, the tray and the notifications
import { app, BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const svg = readFileSync(join(root, 'build', 'icon.svg'))

const sizes = [
  [join('build', 'icon.png'), 1024],
  [join('resources', 'icon.png'), 256]
]

// The browser wants a profile folder. Give it one inside node_modules, which git ignores,
// and use the same one every time, so that nothing piles up anywhere else.
app.setPath('userData', join(root, 'node_modules', '.cache', 'make-icon'))

// Never hang: a drawing that takes this long has failed.
setTimeout(() => {
  console.error('Drawing the icon took too long. Nothing more was written.')
  app.exit(1)
}, 30000).unref()

// Not "await app.whenReady()" here at the top: Electron holds the ready event back until this
// file has finished loading, so the two would wait for each other for ever.
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    await win.loadURL('about:blank')

    for (const [file, size] of sizes) {
      const dataUrl = await win.webContents.executeJavaScript(`(async () => {
        const image = new Image()
        await new Promise((resolve, reject) => {
          image.onload = resolve
          image.onerror = () => reject(new Error('build/icon.svg could not be drawn'))
          image.src = 'data:image/svg+xml;base64,${svg.toString('base64')}'
        })
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = ${size}
        canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size})
        return canvas.toDataURL('image/png')
      })()`)
      const png = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
      writeFileSync(join(root, file), png)
      console.log(`${file}  ${size} px`)
    }

    win.destroy()
    app.quit()
  })
  .catch((err) => {
    console.error(err)
    app.exit(1)
  })
