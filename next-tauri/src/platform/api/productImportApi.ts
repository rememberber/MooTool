import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import type {
  ProductImportApi,
  ProductImportLocations,
  ProductImportPreview,
  ProductImportResult
} from '../contracts/productImport'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>
type ChooseDirectory = (defaultPath?: string) => Promise<string | string[] | null>

export function createProductImportApi(
  invokeCommand: Invoke = invoke,
  chooseDirectory: ChooseDirectory = (defaultPath) => open({ directory: true, multiple: false, defaultPath })
): ProductImportApi {
  return {
    openFile: (tool, relativePath, expectedTarget) => (
      invokeCommand<void>('open_product_import_file', { tool, relativePath, expectedTarget })
    ),
    getDefaultJavaSourceDirectory: () => invokeCommand<string>('get_default_java_import_directory'),
    chooseSourceDirectory: async (defaultPath) => {
      const selected = await chooseDirectory(defaultPath)
      return typeof selected === 'string' ? selected : null
    },
    getElectronImportLocations: (sourceDirectory) => (
      invokeCommand<ProductImportLocations | null>('get_electron_import_locations', { sourceDirectory })
    ),
    preview: (sourceProduct, sourceDirectory, electronLocations) => (
      invokeCommand<ProductImportPreview>('preview_product_import', {
        sourceProduct,
        sourceDirectory,
        ...(electronLocations && { electronLocations })
      })
    ),
    run: (sourceProduct, sourceDirectory, expectedFingerprint, expectedTarget, electronLocations) => (
      invokeCommand<ProductImportResult>('run_product_import', {
        sourceProduct,
        sourceDirectory,
        expectedFingerprint,
        expectedTarget,
        ...(electronLocations && { electronLocations })
      })
    )
  }
}

const browserProductImportApi: ProductImportApi = {
  openFile: async () => { throw new Error('Opening imported files requires the desktop application') },
  getDefaultJavaSourceDirectory: async () => null,
  chooseSourceDirectory: async () => null,
  getElectronImportLocations: async () => null,
  preview: async () => { throw new Error('浏览器预览不能扫描其他桌面产品的数据目录') },
  run: async () => { throw new Error('浏览器预览不能执行桌面产品数据导入') }
}

export const productImportApi: ProductImportApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? createProductImportApi()
  : browserProductImportApi
