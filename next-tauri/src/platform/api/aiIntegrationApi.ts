import { invoke } from '@tauri-apps/api/core'
import type {
  AiConnectionResult, AiDataAccess, AiDataAccessRequest, AiInstallPreview, AiInstallRequest,
  AiInstallResult, AiIntegrationStatus
} from '../contracts/aiIntegration'

function desktop<T>(command: string, args: Record<string, unknown>): Promise<T> {
  if (!window.__TAURI_INTERNALS__) return Promise.reject(new Error('AI_DESKTOP_ONLY'))
  return invoke<T>(command, args)
}

export const aiIntegrationApi = {
  inspect: (selection: AiInstallRequest) =>
    desktop<{ status: AiIntegrationStatus; preview?: AiInstallPreview; error?: string }>(
      'ai_integration', { request: { action: 'inspect', ...selection } }
    ),
  install: (selection: AiInstallRequest, id: string) =>
    desktop<AiInstallResult>('ai_integration', { request: { action: 'install', ...selection, id } }),
  uninstall: (selection: AiInstallRequest) =>
    desktop<AiInstallResult>('ai_integration', { request: { action: 'uninstall', ...selection } }),
  test: () => desktop<AiConnectionResult>('ai_integration', { request: { action: 'test' } }),
  access: (change?: AiDataAccessRequest) => desktop<AiDataAccess>('ai_data_access', { change: change ?? null })
}
