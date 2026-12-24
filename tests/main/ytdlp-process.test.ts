import { execFile } from 'node:child_process'
import { endTree, imageOf } from '../../src/main/engine/ytdlp/process'

// Nothing is started here. tests/integration/tool-process.test.ts runs the real programs.
vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }))

type Done = (error: Error | null, stdout: string) => void

/** Lets the next program end at once, with this error or this output. */
function nextEnds(error: Error | null, stdout = ''): void {
  vi.mocked(execFile).mockImplementationOnce(((...given: unknown[]) => {
    ;(given[given.length - 1] as Done)(error, stdout)
  }) as unknown as typeof execFile)
}

beforeEach(() => {
  vi.mocked(execFile).mockReset()
  vi.stubEnv('SystemRoot', 'D:\\Win')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the programs of Windows', () => {
  it('ends a program with the taskkill of the system folder, and waits 5 seconds at most', async () => {
    nextEnds(null)
    await endTree(4321)
    expect(execFile).toHaveBeenCalledExactlyOnceWith(
      'D:\\Win\\System32\\taskkill.exe',
      ['/pid', '4321', '/t', '/f'],
      { windowsHide: true, timeout: 5000 },
      expect.any(Function)
    )
  })

  it('looks a number up with the tasklist of the system folder, and waits 5 seconds at most', async () => {
    nextEnds(null, '"yt-dlp.exe","4321","Console","1","20,000 K"\r\n')
    expect(await imageOf(4321)).toBe('yt-dlp.exe')
    expect(execFile).toHaveBeenCalledExactlyOnceWith(
      'D:\\Win\\System32\\tasklist.exe',
      ['/fi', 'PID eq 4321', '/fo', 'csv', '/nh'],
      { windowsHide: true, timeout: 5000 },
      expect.any(Function)
    )
  })

  it('goes on when one of them was ended for taking too long', async () => {
    nextEnds(new Error('ended'))
    await endTree(4321)
    nextEnds(new Error('ended'))
    expect(await imageOf(4321)).toBeNull()
  })
})
