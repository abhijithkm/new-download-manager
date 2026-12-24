/** The dialogs on screen, the one opened last at the end. The shut-down countdown can open over another. */
export const openDialogs: HTMLElement[] = []

/** Gives the keyboard to a part of a dialog, unless another dialog was opened over that one. */
export function focusUnlessCovered(el: HTMLElement | null): void {
  if (el && openDialogs.at(-1)?.contains(el)) el.focus()
}
