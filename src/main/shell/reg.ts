import { execFile } from 'node:child_process'

export interface RegAnswer {
  /** It ended in time and without an error. */
  ok: boolean
  /** What it printed. */
  out: string
  /**
   * It ended by itself with a yes, which is 0, or a no, which is 1. Not so when it could not be
   * started, was ended for its time or broke down: then "not ok" does not say that a key is
   * missing, and nothing may follow from it.
   */
  ran: boolean
}

/** Runs Windows' registry tool, hidden, and ends it when it takes longer than limitMs. */
export function createReg(exe: string, limitMs: number): (args: string[]) => Promise<RegAnswer> {
  return (args) =>
    new Promise((resolve) => {
      execFile(exe, args, { windowsHide: true, timeout: limitMs }, (err, out) =>
        resolve({ ok: !err, out, ran: !err || err.code === 1 })
      )
    })
}
