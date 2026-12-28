import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

/** The folder in %APPDATA% that holds the list, the settings and the extension. */
const NAME = 'otter-download-manager'
/** What it was called up to version 0.9.0. */
const OLD_NAME = 'download-manager'
/** The list of downloads. Where it lies is the folder in use: Electron makes folders by itself. */
export const LIST_FILE = 'downloads.db'

/**
 * Where the app keeps its data. A PC that had the app before the new name keeps the old folder:
 * the browsers load the extension from there, and would lose it if it moved. That goes for an old
 * folder whose list was deleted, too.
 */
export function dataFolder(appData: string): string {
  const own = join(appData, NAME)
  const old = join(appData, OLD_NAME)
  if (existsSync(join(own, LIST_FILE))) return own
  return [LIST_FILE, 'extension'].some((name) => existsSync(join(old, name))) ? old : own
}

/**
 * Removes the downloaded updates an app of the old name left in %LOCALAPPDATA%, two installers of
 * over 200 MB. Nothing looks for them any more. Never rejects: while the installer that brought
 * this version still runs from there, a later start removes the rest.
 */
export async function removeOldUpdates(localAppData: string | undefined): Promise<void> {
  if (!localAppData) return
  await rm(join(localAppData, `${OLD_NAME}-updater`), { recursive: true, force: true }).catch(
    () => {}
  )
}
