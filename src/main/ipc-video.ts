import type { IpcMain } from 'electron'
import { CHANNELS } from '../shared/api'
import type { VideoTool } from './video/tool'

export interface VideoIpcDeps {
  ipcMain: Pick<IpcMain, 'handle'>
  tool: Pick<VideoTool, 'started' | 'status' | 'update' | 'onStatus'>
  /** Sends to the window, when there is one. */
  send(channel: string, payload: unknown): void
}

/**
 * What the Settings screen asks about the video engine. The window names
 * nothing here. An update that cannot run rejects with its reason in plain
 * words, and that reason is passed on as it is.
 */
export function registerVideoIpc(deps: VideoIpcDeps): void {
  const { ipcMain, tool, send } = deps

  // An engine that is still starting would be told as one that could not start.
  ipcMain.handle(CHANNELS.videoStatus, async () => {
    await tool.started()
    return tool.status()
  })
  ipcMain.handle(CHANNELS.videoUpdate, () => tool.update())

  tool.onStatus((status) => send(CHANNELS.videoChanged, status))
}
