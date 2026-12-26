import { invoke } from '@tauri-apps/api/core'
import { documentDir } from '@tauri-apps/api/path'
import { open } from '@tauri-apps/plugin-dialog'
import type { BackupApi, BackupExportResult, BackupImportResult, BackupInfo, BackupPreview } from '../contracts/backup'

export const backupApi: BackupApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? {
      getInfo: () => invoke<BackupInfo>('get_backup_info'),
      openLocation: (location) => invoke<void>('open_backup_location', { location }),
      chooseExportDirectory: async (defaultDirectory) => normalizeSelection(await open({ directory: true, multiple: false, defaultPath: defaultDirectory || await documentDir().catch(() => undefined) })),
      chooseImportDirectory: async () => normalizeSelection(await open({ directory: true, multiple: false })),
      exportTo: (destinationDirectory, kind) => invoke<BackupExportResult>('export_product_backup', { destinationDirectory, kind }),
      preview: (sourceDirectory) => invoke<BackupPreview>('preview_product_backup', { sourceDirectory }),
      importFrom: (sourceDirectory, confirmation) => invoke<BackupImportResult>('import_product_backup', { sourceDirectory, confirmation })
    }
  : {
      getInfo: async () => ({ defaultDataDirectory: '', databasePath: '', settingsPath: '', imagesPath: '' }),
      openLocation: async () => undefined,
      chooseExportDirectory: async () => null,
      chooseImportDirectory: async () => null,
      exportTo: async () => { throw new Error('完整备份需要在 Tauri 桌面应用中运行') },
      preview: async () => { throw new Error('完整恢复需要在 Tauri 桌面应用中运行') },
      importFrom: async () => { throw new Error('完整恢复需要在 Tauri 桌面应用中运行') }
    }

function normalizeSelection(value: string | string[] | null): string | null {
  return Array.isArray(value) ? value[0] ?? null : value
}
