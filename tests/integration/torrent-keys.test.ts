import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ELECTRON = resolve('node_modules/electron/dist/electron.exe')
const META = pathToFileURL(resolve('src/main/torrent/meta.ts')).href
/** Without its guard the reader needs some six minutes for the file below. */
const LIMIT_MS = 20000

const READ = `
  import { readFileSync } from 'node:fs'
  const [meta, file] = process.argv.slice(1)
  const { readTorrent } = await import(meta)
  const bytes = readFileSync(file)
  const from = performance.now()
  const { hash } = readTorrent(bytes)
  console.log(JSON.stringify({ hash, tookMs: performance.now() - from }))
`

/** Reads a torrent file in the app's own Electron, run as plain node: it opens no window. */
function readInElectron(file: string): Promise<{ hash: string; tookMs: number }> {
  return new Promise((done, failed) => {
    execFile(
      ELECTRON,
      ['--input-type=module', '-e', READ, META, file],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        windowsHide: true,
        timeout: LIMIT_MS
      },
      (error, stdout, stderr) => {
        if (error?.killed) failed(new Error(`still reading after ${LIMIT_MS / 1000} seconds`))
        else if (error) failed(new Error(stderr))
        else done(JSON.parse(stdout))
      }
    )
  })
}

// The V8 of Electron files texts that look like whole numbers under a hash anyone can work out:
// all multiples of 65536 end up in one place. The Node that runs these tests does not, so in it
// the same file is read quickly with or without a guard.
describe.skipIf(!existsSync(ELECTRON))('a torrent file made to freeze the app', () => {
  let folder: string

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'torrent-keys-'))
  })

  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('is read in a few seconds, whatever its keys are', async () => {
    const numbers = Array.from({ length: 32768 }, (_, at) => String((at + 1) * 65536)).sort()
    const keys = `d${numbers.map((key) => `${key.length}:${key}0:`).join('')}e`
    const pieces = `20:${'x'.repeat(20)}`
    // As many of these dictionaries as one file may hold: one in the info part, which the app
    // keeps and reads again, and the others beside it.
    const info = `d5:extra${keys}6:lengthi5e4:name1:a12:piece lengthi65536e6:pieces${pieces}e`
    const file = join(folder, 'made.torrent')
    writeFileSync(file, `d4:info${info}5:extral${keys.repeat(14)}ee`)

    const { hash, tookMs } = await readInElectron(file)

    expect(hash).toBe(createHash('sha1').update(info).digest('hex'))
    expect(tookMs).toBeLessThan(5000)
  })
})
