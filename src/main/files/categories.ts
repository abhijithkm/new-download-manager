import { win32 as path } from 'node:path'
import {
  CATEGORY_LABELS,
  type Category,
  type CategoryRules,
  type Settings
} from '../../shared/types'

export const DEFAULT_CATEGORY_RULES: CategoryRules = {
  video: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'wmv', 'flv', 'm4v', 'mpg', 'mpeg', '3gp', 'ts'],
  music: ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus', 'wma'],
  documents: [
    'pdf',
    'doc',
    'docx',
    'xls',
    'xlsx',
    'ppt',
    'pptx',
    'txt',
    'rtf',
    'odt',
    'ods',
    'csv',
    'epub'
  ],
  programs: ['exe', 'msi', 'msix', 'apk'],
  archives: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'zst', 'iso', 'img', 'cab'],
  torrents: ['torrent']
}

/** The category's own folder if it has one, else the folder named after it under the base folder. */
export function folderFor(
  category: Category,
  settings: Pick<Settings, 'baseFolder' | 'categoryFolders'>
): string {
  return (
    settings.categoryFolders[category] || path.join(settings.baseFolder, CATEGORY_LABELS[category])
  )
}
