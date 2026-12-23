import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { markFromInternet, zoneText } from '../../src/main/files/internet-mark'

const FROM = { url: 'https://cdn.test/files/a.zip?token=2', page: 'https://page.test/dl' }

describe('what the mark says', () => {
  it('names the internet zone, the page and the address, a line each', () => {
    expect(zoneText(FROM)).toBe(
      '[ZoneTransfer]\r\n' +
        'ZoneId=3\r\n' +
        'ReferrerUrl=https://page.test/dl\r\n' +
        'HostUrl=https://cdn.test/files/a.zip?token=2\r\n'
    )
  })

  it('names no page when there was none', () => {
    expect(zoneText({ ...FROM, page: null })).toBe(
      '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://cdn.test/files/a.zip?token=2\r\n'
    )
  })

  it('leaves a name and password out of both addresses', () => {
    const text = zoneText({
      url: 'https://me:secret@cdn.test/a.zip',
      page: 'https://me:secret@page.test/dl'
    })
    expect(text).toContain('ReferrerUrl=https://page.test/dl\r\n')
    expect(text).toContain('HostUrl=https://cdn.test/a.zip\r\n')
    expect(text).not.toContain('secret')
  })

  it('leaves out an address that is none, and still names the zone', () => {
    expect(zoneText({ url: 'not an address', page: 'neither\r\nZoneId=0' })).toBe(
      '[ZoneTransfer]\r\nZoneId=3\r\n'
    )
  })
})

describe('marking a file', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dm-mark-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  // The mark is a second stream of the file, which the Windows file system has.
  it.runIf(process.platform === 'win32')(
    'puts the mark where Windows reads it, and leaves the file as it is',
    async () => {
      const file = join(dir, 'a.zip')
      writeFileSync(file, 'the file itself')
      await markFromInternet(file, FROM)
      expect(readFileSync(`${file}:Zone.Identifier`, 'utf8')).toBe(zoneText(FROM))
      expect(readFileSync(file, 'utf8')).toBe('the file itself')
    }
  )

  it('makes no file where there is none', async () => {
    const file = join(dir, 'gone.zip')
    await markFromInternet(file, FROM)
    expect(existsSync(file)).toBe(false)
  })

  it('writes to the stream of the file it was given', async () => {
    const written: [string, string][] = []
    await markFromInternet('C:\\dl\\a.zip', FROM, {
      exists: () => true,
      write: async (path, text) => void written.push([path, text])
    })
    expect(written).toEqual([['C:\\dl\\a.zip:Zone.Identifier', zoneText(FROM)]])
  })

  it('says nothing when the drive cannot hold the mark', async () => {
    await expect(
      markFromInternet('E:\\stick\\a.zip', FROM, {
        exists: () => true,
        write: async () => {
          throw new Error('ENOENT: no such file or directory')
        }
      })
    ).resolves.toBeUndefined()
  })
})
