// Stops a build that would ship without the download engine or its licence.
// Run by the build:unpack and build:win scripts.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'bin')
const missing = ['aria2c.exe', 'aria2-COPYING.txt'].filter((name) => !existsSync(join(bin, name)))

if (missing.length > 0) {
  console.error(
    `Missing in resources/bin: ${missing.join(', ')}. Run: pwsh scripts/fetch-tools.ps1`
  )
  process.exit(1)
}
