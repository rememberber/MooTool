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
  importFrom(sourceDirectory: string): Promise<BackupImportResult>
}
