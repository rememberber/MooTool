import { Menu, type BaseWindow, type MenuItemConstructorOptions, type WebContents } from 'electron'

export type QuickNoteEditLabels = Readonly<Record<'cut' | 'copy' | 'paste' | 'selectAll', string>>

/**
 * Chromium does not supply a default context menu for Electron WebContents.
 * Limit this to the Quick Note contenteditable surface, leaving its custom
 * file-tree menu and ordinary form controls untouched.
 */
export function installQuickNoteEditMenu(
  contents: WebContents,
  getOwner: () => BaseWindow | null,
  getLabels: () => QuickNoteEditLabels
): void {
  contents.on('context-menu', (_event, params) => {
    const owner = getOwner()
    if (!owner || owner.isDestroyed() || !params.isEditable || params.formControlType !== 'none'
      || !params.frame || params.frame !== contents.mainFrame) return
    const frame = params.frame
    const labels = getLabels()
    // Never read the clipboard or include selected note content in menu
    // labels. Dispatch only the chosen command to this exact live editor.
    const command = (action: keyof QuickNoteEditLabels, enabled: boolean): MenuItemConstructorOptions => ({
      id: action,
      label: labels[action],
      enabled,
      click: () => {
        if (!enabled || owner.isDestroyed() || contents.isDestroyed()
          || getOwner() !== owner || contents.mainFrame !== frame) return
        contents[action]()
      }
    })
    const flags = params.editFlags
    const menu = Menu.buildFromTemplate([
      command('cut', flags.canCut),
      command('copy', flags.canCopy),
      command('paste', flags.canPaste),
      { type: 'separator' },
      command('selectAll', flags.canSelectAll)
    ])
    // Let Electron anchor at the pointer. A docked WebContentsView's
    // coordinates are not the same as the owning BaseWindow's coordinates.
    menu.popup({ window: owner, frame, sourceType: params.menuSourceType })
  })
}
