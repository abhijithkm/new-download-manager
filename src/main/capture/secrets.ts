/** What Windows data protection does for the signed-in user, as Electron's safeStorage offers it. */
export interface Protection {
  available(): boolean
  encrypt(plain: string): Buffer
  /** Throws for anything it did not encrypt for this user on this computer. */
  decrypt(sealed: Buffer): string
}

export interface Secrets {
  seal(plain: string): string
  /** null for text it cannot read. */
  open(sealed: string): string | null
}

/** In front of text that data protection sealed. Text without it was stored as it is. */
const SEALED = 'dp1:'

/**
 * Keeps a cookie unreadable while it lies in the list of downloads: the file on disk
 * then holds nothing another user, or a copy of the file elsewhere, could sign in with.
 */
export function createSecrets(protection: Protection): Secrets {
  return {
    seal(plain) {
      // Nothing to seal with: the text is stored as it is.
      if (!protection.available()) return plain
      return SEALED + protection.encrypt(plain).toString('base64')
    },

    open(sealed) {
      if (!sealed.startsWith(SEALED)) return sealed
      try {
        return protection.decrypt(Buffer.from(sealed.slice(SEALED.length), 'base64'))
      } catch {
        return null
      }
    }
  }
}
