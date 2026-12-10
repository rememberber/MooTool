import { app, BrowserWindow, ipcMain, screen, type Rectangle } from 'electron'
import { join } from 'node:path'
import { pinnedImageToolbarHeight, type ImageAsset, type PinnedImage } from '../../src/shared/contracts/images'
import type { ImageRepository } from './imageRepository'

const minWidth = 144
const minImageHeight = 40
const zoomStep = 1.15
const pinnedImages = new Map<number, { window: BrowserWindow; image: ImageAsset }>()

export function registerPinnedImageWindows(): void {
  ipcMain.handle('pinned-image:get', (event): PinnedImage | null => {
    const image = pinnedImages.get(event.sender.id)?.image
    return image ? { name: image.name, dataUrl: image.dataUrl } : null
  })
  ipcMain.handle('pinned-image:close', event => {
    pinnedImages.get(event.sender.id)?.window.close()
  })
  ipcMain.handle('pinned-image:zoom', (event, direction: unknown) => {
    const pin = pinnedImages.get(event.sender.id)
    if (pin && (direction === 1 || direction === -1)) zoomPinnedImage(pin.window, pin.image, direction)
  })
}

export async function openPinnedImages(repository: ImageRepository, names: string[], workArea: Rectangle, captureBounds?: Rectangle): Promise<void> {
  const windows: BrowserWindow[] = []
  const selection = [...new Set(names)]
  const cascadeSpace = Math.min(workArea.width, workArea.height) * 0.2
  const cascadeStep = Math.min(pinnedImageToolbarHeight, Math.floor(cascadeSpace / Math.max(1, selection.length - 1)))
  try {
    for (const [index, name] of selection.entries()) {
      const image = await repository.read(name)
      const scale = captureBounds
        ? Math.min(captureBounds.width / image.width, captureBounds.height / image.height, maxScale(image, workArea))
        : Math.min(1, maxScale(image, workArea, 0.65))
      const size = windowSize(image, scale)
      const offset = index * cascadeStep
      let bounds: Rectangle
      if (captureBounds) {
        const centerX = captureBounds.x + captureBounds.width / 2
        const centerY = captureBounds.y + (captureBounds.height - pinnedImageToolbarHeight) / 2
        bounds = centeredBounds(size, workArea, centerX, centerY)
      } else if (selection.length === 1) {
        bounds = centeredBounds(size, workArea, workArea.x + workArea.width / 2, workArea.y + workArea.height / 2)
      } else {
        bounds = { ...size, x: workArea.x + Math.round(workArea.width * 0.15) + offset, y: workArea.y + Math.round(workArea.height * 0.15) + offset }
      }
      const window = new BrowserWindow({
        ...bounds,
        title: image.name,
        show: false,
        frame: false,
        alwaysOnTop: true,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        backgroundColor: '#242426',
        webPreferences: {
          preload: join(__dirname, '../preload/index.js'),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false
        }
      })
      windows.push(window)
      const id = window.webContents.id
      pinnedImages.set(id, { window, image })
      window.once('closed', () => pinnedImages.delete(id))
      window.setMenuBarVisibility(false)
      if (process.platform === 'darwin') {
        window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
      }
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-navigate', event => event.preventDefault())
      window.webContents.once('render-process-gone', () => {
        if (!window.isDestroyed()) window.destroy()
      })
      await loadPinnedImage(window)
    }
    for (const window of windows) {
      if (window.isDestroyed()) throw new Error('Unable to open pinned image')
      window.showInactive()
      if (!window.isVisible()) window.show()
    }
  } catch (error) {
    for (const window of windows) {
      if (!window.isDestroyed()) window.destroy()
    }
    throw error
  }
}

async function loadPinnedImage(window: BrowserWindow): Promise<void> {
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    url.searchParams.set('window', 'pinned-image')
    await window.loadURL(url.toString())
  } else {
    await window.loadFile(join(__dirname, '../renderer/index.html'), { query: { window: 'pinned-image' } })
  }
}

function zoomPinnedImage(window: BrowserWindow, image: ImageAsset, direction: 1 | -1): void {
  const bounds = window.getBounds()
  const { workArea } = screen.getDisplayMatching(bounds)
  const scale = Math.min(bounds.width / image.width, (bounds.height - pinnedImageToolbarHeight) / image.height)
  const minimum = Math.min(minWidth / image.width, minImageHeight / image.height)
  const nextScale = Math.min(maxScale(image, workArea), Math.max(minimum, scale * zoomStep ** direction))
  const size = windowSize(image, nextScale)
  window.setBounds(centeredBounds(size, workArea, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))
}

function maxScale(image: ImageAsset, workArea: Rectangle, fraction = 1): number {
  return Math.min(workArea.width * fraction / image.width, (workArea.height * fraction - pinnedImageToolbarHeight) / image.height)
}

function windowSize(image: ImageAsset, scale: number): Pick<Rectangle, 'width' | 'height'> {
  return {
    width: Math.max(minWidth, Math.round(image.width * scale)),
    height: pinnedImageToolbarHeight + Math.max(minImageHeight, Math.round(image.height * scale))
  }
}

function centeredBounds(size: Pick<Rectangle, 'width' | 'height'>, workArea: Rectangle, centerX: number, centerY: number): Rectangle {
  return {
    ...size,
    x: Math.max(workArea.x, Math.min(workArea.x + workArea.width - size.width, Math.round(centerX - size.width / 2))),
    y: Math.max(workArea.y, Math.min(workArea.y + workArea.height - size.height, Math.round(centerY - size.height / 2)))
  }
}
