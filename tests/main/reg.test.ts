import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReg } from '../../src/main/shell/reg'

// Node itself plays reg.exe: what counts is how a program ends, and these ends are real ones.
// The registry is not asked.

/** Long enough for Node to start on a busy PC. */
const LONG = 20000

function end(script: string, limit = LONG): ReturnType<ReturnType<typeof createReg>> {
  return createReg(process.execPath, limit)(['-e', script])
}

it('0 is a yes, with what was printed', async () => {
  expect(await end("console.log('a value')")).toEqual({ ok: true, out: 'a value\n', ran: true })
})

it('1 is a no, and an answer', async () => {
  expect(await end('process.exit(1)')).toEqual({ ok: false, out: '', ran: true })
})

// None of these says that a key is missing. Read as a no, each would let the app take a link.
describe('is no answer', () => {
  it.each([2, 0xc0000142])('when it ends with %i', async (code) => {
    expect(await end(`process.exit(${code})`)).toMatchObject({ ok: false, ran: false })
  })

  it('when it is ended for its time', async () => {
    // It would end by itself much later, so that nothing is left running should this fail.
    expect(await end('setTimeout(() => {}, 10000)', 300)).toMatchObject({ ok: false, ran: false })
  })

  it('when it is not there', async () => {
    const reg = createReg(join(tmpdir(), 'no such folder', 'reg.exe'), LONG)
    expect(await reg(['query'])).toMatchObject({ ok: false, ran: false })
  })

  it('when it prints more than is read', async () => {
    const script = "process.stdout.write('x'.repeat(3 * 1024 * 1024))"
    expect(await end(script)).toMatchObject({ ok: false, ran: false })
  })
})
