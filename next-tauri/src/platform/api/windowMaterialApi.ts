import { invoke } from '@tauri-apps/api/core'
import type { WindowMaterial } from '../contracts/settings'
import type { WindowMaterialStatus } from '../contracts/windowMaterial'

export async function getWindowMaterialStatus(initial: WindowMaterial): Promise<Omit<WindowMaterialStatus, 'pendingRestart'>> {
  if (window.__TAURI_INTERNALS__) return invoke('get_window_material_status')
  return { requested: initial, effective: 'solid', reason: initial === 'solid' ? 'selected' : 'platform' }
}
