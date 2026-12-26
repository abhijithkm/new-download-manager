import {
  AppWindow,
  Archive,
  File,
  FileText,
  Film,
  Magnet,
  Music,
  type LucideIcon
} from 'lucide-react'
import type { Category } from '../../../shared/types'

/** The picture on the tile of each kind of file. */
export const CATEGORY_ICONS: Record<Category, LucideIcon> = {
  video: Film,
  music: Music,
  documents: FileText,
  programs: AppWindow,
  archives: Archive,
  torrents: Magnet,
  other: File
}
