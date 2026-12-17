import { app, BrowserWindow, dialog, type BaseWindow } from 'electron'
import { join } from 'node:path'
import type { MessageDialogOptions } from '../../src/shared/contracts/app'

// A tool may have crashed or have its own native view covering the workbench.
export async function showMessageDialog(owner: BaseWindow | null, options: MessageDialogOptions): Promise<boolean> {
  const parent = owner && !owner.isDestroyed() && owner.isVisible() ? owner : undefined
  const window = new BrowserWindow({
    parent, modal: Boolean(parent), show: false, frame: false, resizable: false,
    width: 460, height: 420, title: options.title, autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())
  let accepted = false
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Message dialog did not mount')), 10000)
      window.once('closed', () => { clearTimeout(timeout); resolve(accepted) })
      contents.once('render-process-gone', () => reject(new Error('Message dialog renderer exited')))
      contents.ipc.handle('message-dialog:get', () => options)
      contents.ipc.once('message-dialog:ready', (_event, height: number) => {
        if (!Number.isFinite(height)) return reject(new Error('Invalid message dialog height'))
        clearTimeout(timeout)
        const targetHeight = Math.min(420, Math.max(100, Math.ceil(height)))
        window.setContentSize(460, targetHeight)
        window.show()
        // macOS can change the content height when attaching a modal sheet.
        if (window.getContentSize()[1] !== targetHeight) window.setContentSize(460, targetHeight)
      })
      contents.ipc.once('message-dialog:respond', (_event, confirm: boolean) => {
        accepted = confirm === true && Boolean(options.action)
        window.close()
      })
      const query = { window: 'message-dialog' }
      if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
        const url = new URL(process.env.ELECTRON_RENDERER_URL)
        url.searchParams.set('window', query.window)
        void window.loadURL(url.toString()).catch(reject)
      } else {
        void window.loadFile(join(__dirname, '../renderer/index.html'), { query }).catch(reject)
      }
    })
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    console.warn('Unable to display message dialog:', error)
    dialog.showErrorBox(options.title, [options.message, options.detail].filter(Boolean).join('\n\n'))
    return false
  }
}
