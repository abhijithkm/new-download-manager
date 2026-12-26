import WebSocket from 'ws'
import type { Aria2Endpoint } from './process'

export interface Aria2Rpc {
  /** Calls an aria2 method. The secret is added as the first parameter. */
  call<T>(method: string, ...params: unknown[]): Promise<T>
  /** Notifications such as aria2.onDownloadComplete, with the job's gid. */
  onNotification(cb: (method: string, gid: string) => void): () => void
  close(): void
}

interface Pending {
  resolve(value: unknown): void
  reject(reason: Error): void
}

interface AnsweredError {
  code: number
  message: string
}

/** A call that never went out: the connection was closed before. aria2 knows nothing of it. */
export class NeverSent extends Error {}

/**
 * The code of the answer to a call aria2 could not read. It does not say which call that was,
 * so every call that waits fails with it, also those that aria2 read and carried out.
 */
export const UNREADABLE = -32700

function errorFrom({ code, message }: AnsweredError): Error {
  return Object.assign(new Error(message), { code })
}

/** JSON-RPC over WebSocket to an aria2 on this machine. */
export function connectAria2Rpc(endpoint: Aria2Endpoint): Promise<Aria2Rpc> {
  return new Promise((resolveConnect, rejectConnect) => {
    const socket = new WebSocket(`ws://127.0.0.1:${endpoint.port}/jsonrpc`)
    const pending = new Map<number, Pending>()
    const listeners = new Set<(method: string, gid: string) => void>()
    let nextId = 1

    function failAll(reason: Error): void {
      for (const p of pending.values()) p.reject(reason)
      pending.clear()
    }

    const rpc: Aria2Rpc = {
      call<T>(method: string, ...params: unknown[]): Promise<T> {
        return new Promise<T>((resolve, reject) => {
          if (socket.readyState !== WebSocket.OPEN) {
            reject(new NeverSent('aria2 connection closed'))
            return
          }
          const id = nextId++
          pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
          socket.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              method,
              params: [`token:${endpoint.secret}`, ...params]
            })
          )
        })
      },
      onNotification(cb) {
        listeners.add(cb)
        return () => void listeners.delete(cb)
      },
      close() {
        socket.close()
      }
    }

    socket.once('open', () => resolveConnect(rpc))
    socket.on('error', (err) => {
      rejectConnect(err)
      failAll(err)
    })
    socket.on('close', () => failAll(new Error('aria2 connection closed')))
    socket.on('message', (data) => {
      let message: {
        id?: number | null
        result?: unknown
        error?: AnsweredError
        method?: string
        params?: { gid?: string }[]
      }
      try {
        message = JSON.parse(data.toString())
      } catch {
        return
      }
      if (typeof message.id === 'number') {
        const waiting = pending.get(message.id)
        if (!waiting) return
        pending.delete(message.id)
        if (message.error) waiting.reject(errorFrom(message.error))
        else waiting.resolve(message.result)
      } else if (message.id === null && message.error) {
        // aria2 could not read a request, such as one that is too big, and cannot tell which.
        // The call behind it gets no other answer: it would wait for ever.
        failAll(errorFrom(message.error))
      } else if (message.method) {
        const gid = message.params?.[0]?.gid ?? ''
        for (const cb of listeners) cb(message.method, gid)
      }
    })
  })
}
