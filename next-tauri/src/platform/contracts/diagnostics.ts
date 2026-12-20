export interface EnvironmentVariable {
  name: string
  value: string
  sensitive: boolean
}

export interface SystemSnapshot {
  collectedAt?: string
  platform?: string
  distribution?: string
  osName: string
  osVersion: string
  kernelVersion: string
  hostName: string
  architecture: string
  serial?: string
  manufacturer?: string
  model?: string
  timeZone?: string
  cpuBrand: string
  cpuVendor?: string
  physicalCores: number
  logicalCores: number
  performanceCores?: number | null
  efficiencyCores?: number | null
  totalMemoryBytes: number
  usedMemoryBytes?: number
  availableMemoryBytes: number
  activeMemoryBytes?: number | null
  processMemoryBytes: number
  uptimeSeconds: number
  cpuUsagePercent: number
  cpuFrequencyMhz: number
  totalSwapBytes: number
  usedSwapBytes: number
  hardware?: HardwareDetails
  disks: SystemDisk[]
  networkInterfaces: SystemNetworkInterface[]
}

export interface HardwareDetails {
  cpuFamily: string
  cpuModel: string
  baseFrequencyMhz: number | null
  maxFrequencyMhz: number | null
  physicalDisks: PhysicalDisk[]
}

export interface PhysicalDisk {
  device: string
  kind: string
  interface: string
  vendor: string
  model: string
  /** Masked before crossing the native bridge. */
  serial: string
  capacityBytes: number
}

export interface SystemDisk {
  device?: string
  usedBytes?: number
  name: string
  mountPoint: string
  fileSystem: string
  kind?: string
  totalBytes: number
  availableBytes: number
  removable: boolean
}

export interface SystemNetworkInterface {
  name: string
  displayName?: string
  kind?: string
  status?: string
  speedMbps?: number | null
  addresses: string[]
  macAddress: string
  mtu?: number
  receivedBytes: number
  transmittedBytes: number
}

export interface FrontendErrorReport {
  code: string
  message: string
  context: string
  retryable: boolean
  stack?: string
}

export interface DiagnosticsExportResult {
  bundlePath: string
  logFileCount: number
  createdAt: number
}

export interface DiagnosticsApi {
  environment(revealSensitive: boolean): Promise<EnvironmentVariable[]>
  system(): Promise<SystemSnapshot>
  reportError(report: FrontendErrorReport): Promise<void>
  chooseExportDirectory(defaultDirectory?: string): Promise<string | null>
  exportBundle(destinationDirectory: string): Promise<DiagnosticsExportResult>
}
