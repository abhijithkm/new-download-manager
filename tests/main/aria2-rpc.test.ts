import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { connectAria2Rpc, NeverSent, UNREADABLE } from '../../src/main/engine/aria2/rpc'

it('tells a call that never went out from one that got no answer', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const rpc = await connectAria2Rpc({ port, secret: 's' })
  try {
    const sent = rpc.call('aria2.addTorrent', 'x').catch((err: unknown) => err)
    rpc.close()
    // The closing takes a moment. What is asked in it does not go out any more.
    const tooLate = await rpc.call('aria2.addTorrent', 'x').catch((err: unknown) => err)
    expect(tooLate).toBeInstanceOf(NeverSent)
    expect(await sent).toBeInstanceOf(Error)
    expect(await sent).not.toBeInstanceOf(NeverSent)
    const afterwards = await rpc.call('aria2.addTorrent', 'x').catch((err: unknown) => err)
    expect(afterwards).toBeInstanceOf(NeverSent)
  } finally {
    rpc.close()
    server.close()
  }
})

/** What aria2 answers to a request it cannot read, such as one that is too big for it. */
const PARSE_ERROR = '{"id":null,"jsonrpc":"2.0","error":{"code":-32700,"message":"Parse error."}}'

it('an answer that names no call fails the oldest call that waits, and no other', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const ids: number[] = []
  server.on('connection', (socket) => {
    socket.on('message', (data) => {
      ids.push((JSON.parse(data.toString()) as { id: number }).id)
      if (ids.length < 4) return
      const answers = ids.splice(0).map((id, at) => {
        return at === 1 ? PARSE_ERROR : JSON.stringify({ id, jsonrpc: '2.0', result: `${at}` })
      })
      for (const answer of answers) socket.send(answer)
    })
  })
  const { port } = server.address() as AddressInfo
  const rpc = await connectAria2Rpc({ port, secret: 's' })
  try {
    // The first has its answer by then: three wait, and the oldest of them is the second.
    const calls = ['getVersion', 'addTorrent', 'tellActive', 'unpause'].map((method) =>
      rpc.call(`aria2.${method}`).catch((err: unknown) => err)
    )
    const [first, unread, ...others] = await Promise.all(calls)
    expect(unread).toMatchObject({ message: 'Parse error.', code: UNREADABLE })
    expect([first, ...others]).toEqual(['0', '2', '3'])
  } finally {
    rpc.close()
    server.close()
  }
})
