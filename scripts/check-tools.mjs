// Stops a build that would ship without the programs or their licence texts.
// The names come from tool-files.json, the same list the installer filter uses.
// Run by the build:unpack and build:win scripts.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const bin = join(here, '..', 'resources', 'bin')
const names = JSON.parse(readFileSync(join(here, 'tool-files.json'), 'utf8'))
const missing = names.filter((name) => !existsSync(join(bin, name)))

if (missing.length > 0) {
  console.error(
    `Missing in resources/bin: ${missing.join(', ')}. Run: pwsh scripts/fetch-tools.ps1`
  )
  process.exit(1)
}
