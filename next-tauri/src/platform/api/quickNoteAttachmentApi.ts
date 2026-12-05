import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import type { QuickNoteAttachment } from '../contracts/localData'

const imageTypes = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['bmp', 'image/bmp'],
  ['webp', 'image/webp']
])
const supportedImageTypes = new Set(imageTypes.values())

function mimeFromPath(path: string): string | undefined {
  const extension = /\.([a-z]+)$/i.exec(path)?.[1]
  return extension ? imageTypes.get(extension.toLowerCase()) : undefined
}

export function isQuickNoteImageFile(file: File): boolean {
  return supportedImageTypes.has(file.type) || Boolean(mimeFromPath(file.name))
}

interface QuickNoteAttachmentApi {
  chooseAndImport(workspace: string): Promise<QuickNoteAttachment | null>
  importImageFile(workspace: string, file: File): Promise<QuickNoteAttachment>
  read(workspace: string, relativePath: string): Promise<string>
}

const desktopApi: QuickNoteAttachmentApi = {
  chooseAndImport: async (workspace) => {
    const selected = await open({
      multiple: false,
      directory: false,
      title: 'Attach an image to Quick Note',
      filters: [{ name: 'Images', extensions: [...imageTypes.keys()] }]
    })
    const sourcePath = Array.isArray(selected) ? selected[0] : selected
    return sourcePath ? invoke('import_quick_note_attachment', { request: { workspace, sourcePath } }) : null
  },
  importImageFile: async (workspace, file) => {
    const { mimeType, dataUrl } = await readImageFile(file)
    return invoke('import_quick_note_attachment_data', {
      request: { workspace, mimeType, dataBase64: dataUrl.slice(dataUrl.indexOf(',') + 1) }
    })
  },
  read: (workspace, relativePath) => invoke('read_quick_note_attachment_file', { workspace, relativePath })
}

const browserApi: QuickNoteAttachmentApi = {
  chooseAndImport: async () => {
    throw new Error('The image picker requires the Tauri desktop app')
  },
  importImageFile: async (_workspace, file) => {
    const { dataUrl } = await readImageFile(file)
    return {
      name: file.name || 'Pasted-image.png',
      relativePath: '',
      markdown: `![image](${dataUrl})`,
      dataUrl
    }
  },
  read: async () => ''
}

export const quickNoteAttachmentApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__ ? desktopApi : browserApi

async function readImageFile(file: File): Promise<{ mimeType: string; dataUrl: string }> {
  const mimeType = supportedImageTypes.has(file.type) ? file.type : mimeFromPath(file.name)
  if (!mimeType || file.size === 0 || file.size > 20 * 1024 * 1024) {
    throw new Error('Only PNG, JPEG, GIF, BMP, or WebP images up to 20 MB can be attached')
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Unable to read image attachment'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read image attachment'))
    reader.readAsDataURL(file.type === mimeType ? file : new Blob([file], { type: mimeType }))
  })
  return { mimeType, dataUrl }
}
