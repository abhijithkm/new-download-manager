import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { connectAria2Rpc } from '../../src/main/engine/aria2/rpc'

/** What aria2 answers to a request it cannot read, such as one that is too big for it. */
const PARSE_ERROR = '{"id":null,"jsonrpc":"2.0","error":{"code":-32700,"message":"Parse error."}}'

it('an answer that names no call fails every call that waits', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  let asked = 0
  server.on('connection', (socket) => {
    socket.on('message', (data) => {
      asked++
      if (asked === 2) socket.send(PARSE_ERROR)
      if (asked === 3) {
        const { id } = JSON.parse(data.toString()) as { id: number }
        socket.send(JSON.stringify({ id, jsonrpc: '2.0', result: 'OK' }))
      }
    })
  })
  const { port } = server.address() as AddressInfo
  const rpc = await connectAria2Rpc({ port, secret: 's' })
  try {
    const waiting = [rpc.call('aria2.tellActive'), rpc.call('aria2.addTorrent', 'too big')]
    await Promise.all(waiting.map((call) => expect(call).rejects.toThrow('Parse error.')))
    // The connection is as good as before.
    expect(await rpc.call('aria2.unpause', 'x')).toBe('OK')
  } finally {
    rpc.close()
    server.close()
  }
})
