import type { TorrentOffer } from '../../../shared/types'

export type TorrentFile = TorrentOffer['files'][number]

export interface FileNode {
  kind: 'file'
  /** The last part of its path. */
  name: string
  file: TorrentFile
}

export interface FolderNode {
  kind: 'folder'
  name: string
  /** Its path in the torrent: "Films/Extra". No two folders have the same. */
  key: string
  /** What all files in it, and in its folders, hold together. */
  bytes: number
  /** The numbers of all those files. */
  numbers: number[]
  inside: TreeNode[]
}

export type TreeNode = FileNode | FolderNode

/** The files of a torrent in their folders. All stand in the torrent's order, a folder where its first file is. */
export function treeOf(files: TorrentFile[]): TreeNode[] {
  const top: TreeNode[] = []
  /** The folders in each list, by name. */
  const foldersIn = new Map<TreeNode[], Map<string, FolderNode>>()
  for (const file of files) {
    const parts = file.path.split('/')
    const name = parts.pop() ?? ''
    let inside = top
    for (const [depth, part] of parts.entries()) {
      let folders = foldersIn.get(inside)
      if (!folders) foldersIn.set(inside, (folders = new Map()))
      let folder = folders.get(part)
      if (!folder) {
        const key = parts.slice(0, depth + 1).join('/')
        folder = { kind: 'folder', name: part, key, bytes: 0, numbers: [], inside: [] }
        folders.set(part, folder)
        inside.push(folder)
      }
      folder.bytes += file.bytes
      folder.numbers.push(file.n)
      inside = folder.inside
    }
    inside.push({ kind: 'file', name, file })
  }
  return top
}

export function everyFolder(nodes: TreeNode[]): FolderNode[] {
  return nodes.flatMap((node) =>
    node.kind === 'folder' ? [node, ...everyFolder(node.inside)] : []
  )
}

/** The lines the list shows: what is in a folder comes under it while the folder is open. */
export function linesOf(
  nodes: TreeNode[],
  isOpen: (key: string) => boolean,
  depth = 0
): { node: TreeNode; depth: number }[] {
  return nodes.flatMap((node) => [
    { node, depth },
    ...(node.kind === 'folder' && isOpen(node.key) ? linesOf(node.inside, isOpen, depth + 1) : [])
  ])
}
