import { createContext, useContext, type ReactNode } from 'react'
import type { ToolNavigation } from '@/shared/contracts/app'

const ToolActivityContext = createContext(true)
const ToolNavigationContext = createContext<ToolNavigation | undefined>(undefined)

export function ToolActivityProvider({ active, navigation, children }: { active: boolean; navigation?: ToolNavigation; children: ReactNode }) {
  return <ToolActivityContext.Provider value={active}>
    <ToolNavigationContext.Provider value={navigation}>{children}</ToolNavigationContext.Provider>
  </ToolActivityContext.Provider>
}

export function useToolNavigation() {
  return useContext(ToolNavigationContext)
}

export function useToolActivity(): boolean {
  return useContext(ToolActivityContext)
}
