import { useMemo } from 'react'
import { workspaceLocalData } from '../../platform/api/localDataApi'
import { useSettings } from './SettingsProvider'

export function useWorkspaceData() {
  const { workspace } = useSettings()
  const key = workspace?.key ?? ''
  return useMemo(() => workspaceLocalData(key), [key])
}
