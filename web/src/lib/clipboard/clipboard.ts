/** Why a copy failed; the interface maps the code to its text. */
export type ClipboardErrorCode = 'copy_busy' | 'copy_manual'

/** A failed copyText call. message is English developer text. */
export class ClipboardError extends Error {
  readonly code: ClipboardErrorCode

  constructor(code: ClipboardErrorCode) {
    super(code.replaceAll('_', ' '))
    this.name = 'ClipboardError'
    this.code = code
  }
}

let copying = false

// LAN HTTP origins have no async Clipboard API. Supply the payload during
// the user-initiated copy event without moving focus or selecting DOM text.
function copyDuringEvent(text: string): boolean {
  let written = false
  function write(event: ClipboardEvent) {
    event.preventDefault()
    if (!event.clipboardData) return
    event.clipboardData.setData('text/plain', text)
    written = true
  }
  document.addEventListener('copy', write, { capture: true, once: true })
  try {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- HTTP origins lack the async API. Use only the user-activated copy command.
    return document.execCommand('copy') && written
  } finally {
    document.removeEventListener('copy', write, true)
  }
}

/** Copies plain text on user activation. Respect explicit permission denials. */
export async function copyText(text: string): Promise<void> {
  if (copying) throw new ClipboardError('copy_busy')
  copying = true
  try {
    if (window.isSecureContext && 'clipboard' in navigator) {
      await navigator.clipboard.writeText(text)
    } else if (!copyDuringEvent(text)) throw new ClipboardError('copy_manual')
  } catch {
    throw new ClipboardError('copy_manual')
  } finally {
    copying = false
  }
}
