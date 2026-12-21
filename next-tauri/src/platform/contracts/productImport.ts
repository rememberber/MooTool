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

export interface ProductImportPreview {
  sourceProduct: ProductImportSource
  sourceDirectory: string
  sourceLocations?: { database: string; quickNotes: string; jsonVault: string }
  fingerprint: string
  databaseFound: boolean
  settingsFound: boolean
  alreadyImported: boolean
  items: ProductImportCounts
  totalItems: number
  warnings: string[]
}

export interface ProductImportResult {
  preview: ProductImportPreview
  imported: ProductImportCounts
  skipped: ProductImportCounts
  backupPath: string
  reportPath: string
  importedVaultPath: string | null
  importedQuickNotePath: string | null
}

export interface ProductImportApi {
  getDefaultJavaSourceDirectory(): Promise<string | null>
  chooseSourceDirectory(defaultPath?: string): Promise<string | null>
  preview(sourceProduct: ProductImportSource, sourceDirectory: string): Promise<ProductImportPreview>
  run(
    sourceProduct: ProductImportSource,
    sourceDirectory: string,
    expectedFingerprint: string
  ): Promise<ProductImportResult>
}
