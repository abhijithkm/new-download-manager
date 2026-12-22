// One-off check: does the bundled Electron ship node:sqlite?
// Run: npx electron scripts/check-sqlite.cjs
// A CommonJS script: require() is how it loads modules.
/* eslint-disable @typescript-eslint/no-require-imports */
const { app } = require('electron')

app.whenReady().then(() => {
  try {
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(':memory:')
    const row = db.prepare('select sqlite_version() as v').get()
    db.close()
    console.log(`sqlite ok ${row.v}`)
    app.exit(0)
  } catch (err) {
    console.error(`sqlite failed: ${err.message}`)
    app.exit(1)
  }
})
