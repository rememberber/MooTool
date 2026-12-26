import type { VaultSelections } from './vault'

export type ProductImportSource = 'java' | 'nextElectron'

export interface ProductImportCounts {
  quickNotes: number
  quickNoteFolders: number
  quickNoteAttachments: number
  hostProfiles: number
  translationWords: number
  translationHistory: number
  operationHistory: number
  toolHistory: number
  toolDrafts: number
  runtimeDrafts: number
  toolFavoriteFolders: number
  toolFavorites: number
  httpRequests: number
  httpHistory: number
  vaultFiles: number
  vaultFolders: number
  images: number
  settings: number
  customGroups: number
}

export interface ProductImportLocations {
  database: string
  quickNotes: string
  jsonVault: string
  images: string
}

export interface ProductImportPreview {
  sourceProduct: ProductImportSource
  sourceDirectory: string
  sourceLocations?: ProductImportLocations
  target: { locations: ProductImportLocations; confirmation: string }
  activeFiles?: VaultSelections
  fingerprint: string
  databaseFound: boolean
  settingsFound: boolean
  alreadyImported: boolean
  items: ProductImportCounts
  totalItems: number
  warnings: string[]
}

export interface ProductImportResult {
  importedFiles?: VaultSelections
  preview: ProductImportPreview
  imported: ProductImportCounts
  skipped: ProductImportCounts
  backupPath: string
  reportPath: string
  importedVaultPath: string | null
  importedQuickNotePath: string | null
}

export interface ProductImportApi {
  openFile(tool: 'json' | 'quick-note', relativePath: string, expectedTarget: string): Promise<void>
  getDefaultJavaSourceDirectory(): Promise<string | null>
  chooseSourceDirectory(defaultPath?: string): Promise<string | null>
  getElectronImportLocations(sourceDirectory: string): Promise<ProductImportLocations | null>
  preview(
    sourceProduct: ProductImportSource,
    sourceDirectory: string,
    electronLocations?: ProductImportLocations
  ): Promise<ProductImportPreview>
  run(
    sourceProduct: ProductImportSource,
    sourceDirectory: string,
    expectedFingerprint: string,
    expectedTarget: string,
    electronLocations?: ProductImportLocations
  ): Promise<ProductImportResult>
}
