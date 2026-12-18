import { invoke } from '@tauri-apps/api/core'
import { acceptedTextFiles, defaultTextFileName, textFileLimit, type TextFileKind, type UserFilesApi, type UserTextFile } from '../contracts/userFiles'

export async function readTextFile(file: File, kind: TextFileKind): Promise<UserTextFile> {
  if (file.size > textFileLimit) throw new Error('File exceeds 20 MB limit')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length > textFileLimit) throw new Error('File exceeds 20 MB limit')
  // Electron's file picker uses readFile(..., 'utf8'). Note imports use the stricter OS-open decoder.
  const note = kind === 'note'
  const encoding = note && bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : note && bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  const content = new TextDecoder(encoding, { fatal: note, ignoreBOM: !note }).decode(bytes)
  if (note && content.includes('\0')) throw new Error('Invalid text file')
  if (note && encoding !== 'utf-8' && new TextEncoder().encode(content).length > textFileLimit) throw new Error('File exceeds 20 MB limit')
  return { name: file.name, path: file.name, content }
}

const browserApi: UserFilesApi = {
  pickText: (kind = 'text') => new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = acceptedTextFiles(kind)
    input.oncancel = () => resolve(null)
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) { resolve(null); return }
      void readTextFile(file, kind).then(resolve, reject)
    }
    input.click()
  }),
  exportText: async (defaultName, content) => {
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
    anchor.download = defaultName
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1_000)
    return defaultName
  },
  exportDataUrl: async (defaultName, dataUrl) => {
    const anchor = document.createElement('a')
    anchor.href = dataUrl
    anchor.download = defaultName
    anchor.click()
    return defaultName
  }
}

const files: UserFilesApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? {
      pickText: (kind) => invoke<UserTextFile | null>('pick_text_file', kind ? { kind } : {}),
      exportText: (defaultName, content, kind) => invoke<string | null>('export_text_file', { defaultName, content, kind }),
      exportDataUrl: (defaultName, dataUrl) => invoke<string | null>('export_binary_data_url', { defaultName, dataUrl })
    }
  : browserApi

export const userFilesApi: UserFilesApi = {
  ...files,
  exportText: async (defaultName, content, kind = 'text') => {
    if (content.length > textFileLimit) throw new Error('Invalid text file')
    return files.exportText(defaultTextFileName(defaultName, kind), content, kind)
  }
}
