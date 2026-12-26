import type { VaultSelections } from './vault'

export type BackupKind = 'all' | 'database' | 'settings' | 'images'
export type BackupLocation = 'data' | 'settings' | 'images'

export interface BackupInfo {
  defaultDataDirectory: string
  databasePath: string
  settingsPath: string
  imagesPath: string
}

export interface BackupExportResult {
  backupPath: string
  imageCount: number
  databaseBytes: number
  vaultFileCount: number
}

export interface BackupPreview {
  sourcePath: string
  dataDirectory: string
  confirmation: string
  manifest: {
    formatVersion: number
    appVersion: string
    createdAt: number
    databaseSchemaVersion: number
    imageCount: number
    activeFiles?: VaultSelections
    vaultIncluded: boolean
    vaultFileCount: number
    quickNotes?: { noteCount: number; fileCount: number; directoryCount: number }
    contentSha256?: string
  }
}

export interface BackupImportResult {
  sourcePath: string
  rollbackPath: string
  imageCount: number
  vaultFileCount: number
  quickNotePath?: string
}

export interface BackupApi {
  getInfo(): Promise<BackupInfo>
  openLocation(location: BackupLocation): Promise<void>
  chooseExportDirectory(defaultDirectory?: string): Promise<string | null>
  chooseImportDirectory(): Promise<string | null>
  exportTo(destinationDirectory: string, kind: BackupKind): Promise<BackupExportResult>
  preview(sourceDirectory: string): Promise<BackupPreview>
  importFrom(sourceDirectory: string, confirmation: string): Promise<BackupImportResult>
}
